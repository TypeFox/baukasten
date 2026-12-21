/**
 * `WidgetFrame` in a real browser, against the runtime served from a second
 * origin: what a user sees of a widget, and what crosses the frame's edge.
 */

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

import { afterEach, describe, expect, inject, test, vi } from 'vitest';
import { GlobalStyles } from '../../styles';
import type { WidgetHub } from '../createWidgetHub';
import { findWidget } from '../hubState';
import '../runtime.browser.context';
import { createMockWidgetHub, type MockRenderer } from '../testing';
import type { WidgetId, WidgetInstance } from '../types';
import { WidgetProvider, type WidgetProviderProps } from '../WidgetProvider';
import { WidgetFrame, type WidgetFrameProps } from './WidgetFrame';

const server = inject('widgetServer');

afterEach(cleanup);

/** Resolves once the widget matches `done`. */
function until(hub: WidgetHub, id: WidgetId, done: (widget: WidgetInstance) => boolean) {
    return waitFor(
        () => {
            const widget = findWidget(hub.state, id);
            expect(widget && done(widget)).toBe(true);
            return widget!;
        },
        { timeout: 8000 },
    );
}

const COLOR = 'rgb(10, 20, 30)';

/** Shows one widget of `renderer` in a provider, inside an element that sets a token. */
async function mount(
    renderer: MockRenderer,
    data: unknown = {},
    options: {
        frame?: Partial<WidgetFrameProps>;
        provider?: Partial<WidgetProviderProps>;
        renderers?: MockRenderer[];
    } = {},
) {
    const hub = createMockWidgetHub({
        renderers: [renderer, ...(options.renderers ?? [])],
        limits: { firstRenderTimeoutMs: 10_000 },
    });
    const shown = hub.show({ renderer: renderer.id, data, title: 'Sales' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const id = hub.state.widgets[0].id;
    const view = render(
        <>
            <GlobalStyles />
            <div id="themed" style={{ ['--bk-color-foreground' as string]: COLOR, width: 400 }}>
                <WidgetProvider hub={hub} runtimeUrl={server.runtimeUrl} {...options.provider}>
                    <WidgetFrame widgetId={id} {...options.frame} />
                </WidgetProvider>
            </div>
        </>,
    );
    return { hub, id, shown, view };
}

const STATEFUL: MockRenderer = {
    id: 'stateful',
    kind: 'dom',
    code: `export default {
    render(element, data, ctx) {
        const box = document.createElement('div');
        box.style.height = data.height + 'px';
        element.append(box);
        const report = () => ctx.setState({
            color: getComputedStyle(document.documentElement).getPropertyValue('--bk-color-foreground').trim(),
            kind: ctx.theme.kind,
            mode: ctx.displayMode,
            version: 1,
        });
        report();
        ctx.onThemeChange(report);
        this.box = box;
    },
    update(data) {
        this.box.style.height = data.height + 'px';
    },
};`,
};

const frameOf = (id: string, within: ParentNode = document) =>
    within.querySelector<HTMLIFrameElement>(`[data-widget-id="${id}"] iframe`)!;

describe('WidgetFrame', () => {
    test('shows the widget at its content height, in the host’s theme', async () => {
        const { hub, id, shown } = await mount(STATEFUL, { height: 150 });
        await expect(shown).resolves.toMatchObject({ status: 'rendered' });
        const widget = await until(hub, id, (w) => w.viewState !== undefined);
        expect(widget.viewState).toMatchObject({ color: COLOR, mode: 'inline' });
        await waitFor(() => expect(frameOf(id).getBoundingClientRect().height).toBe(150));
        expect(screen.getByTitle('Sales')).toBe(frameOf(id));
    });

    test('grows with new data up to maxHeight, then scrolls inside', async () => {
        const { hub, id, shown } = await mount(
            STATEFUL,
            { height: 100 },
            { frame: { maxHeight: 300 } },
        );
        await shown;
        await act(() => hub.update(id, { height: 500 }));
        await waitFor(() => expect(frameOf(id).getBoundingClientRect().height).toBe(300));
    });

    test('tells the widget when the theme changes', async () => {
        const { hub, id, shown } = await mount(STATEFUL, { height: 50 });
        await shown;
        await until(hub, id, (w) => (w.viewState as { color?: string })?.color === COLOR);
        document
            .getElementById('themed')!
            .style.setProperty('--bk-color-foreground', 'rgb(200, 100, 0)');
        await until(
            hub,
            id,
            (w) => (w.viewState as { color?: string })?.color === 'rgb(200, 100, 0)',
        );
    });

    test('says when focus enters and leaves it, and passes on keys it left alone', async () => {
        const focus = vi.fn();
        const keys: string[] = [];
        const onKey = (event: KeyboardEvent) =>
            keys.push(`${event.ctrlKey ? 'Ctrl+' : ''}${event.key}`);
        document.addEventListener('keydown', onKey);
        const { id, shown } = await mount(
            {
                id: 'keys',
                kind: 'dom',
                code: `export default {
    render(element) {
        const input = document.createElement('input');
        element.append(input);
        input.addEventListener('keydown', (event) => { if (event.key === 'Enter') event.preventDefault(); });
        setTimeout(() => {
            input.focus();
            for (const init of [{ key: 'a' }, { key: 'Enter' }, { key: 'F8' }, { key: 'k', ctrlKey: true }, { key: 'c', ctrlKey: true }]) {
                input.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
            }
        }, 50);
    },
};`,
            },
            {},
            { frame: { onFocusChange: focus } },
        );
        await shown;
        frameOf(id).focus();
        await waitFor(() => expect(focus).toHaveBeenCalledWith(true));
        await waitFor(() => expect(keys).toEqual(['F8', 'Ctrl+k']));
        document.removeEventListener('keydown', onKey);
        (document.activeElement as HTMLElement | null)?.blur();
        screen.getByTitle('Sales').blur();
        document.body.focus();
    });

    test('offers a reload when the renderer changes, and keeps the widget’s state', async () => {
        const { hub, id, shown } = await mount(
            STATEFUL,
            { height: 50 },
            { frame: { onRendererChange: 'notify' } },
        );
        await shown;
        await until(hub, id, (w) => (w.viewState as { version?: number })?.version === 1);
        const first = frameOf(id);

        await act(async () => {
            await hub.saveRenderer({
                id: 'stateful',
                description: 'v2',
                kind: 'dom',
                source: `export default { render(element, data, ctx) { ctx.setState({ ...ctx.getState(), version: 2 }); } };`,
            });
        });
        const reload = await screen.findByRole('button', { name: /renderer changed/ });
        expect(frameOf(id)).toBe(first);

        reload.click();
        const widget = await until(
            hub,
            id,
            (w) => (w.viewState as { version?: number })?.version === 2,
        );
        expect(widget.viewState).toMatchObject({ color: COLOR, version: 2 });
        expect(frameOf(id)).not.toBe(first);
        expect(screen.queryByRole('button', { name: /renderer changed/ })).not.toBeInTheDocument();
    });

    test('opens in a modal for full screen, and says so where it was', async () => {
        const { hub, id, shown } = await mount({
            id: 'zoom',
            kind: 'dom',
            code: `export default {
    async render(element, data, ctx) {
        element.textContent = 'chart';
        if (ctx.displayMode === 'inline') setTimeout(() => ctx.requestDisplayMode('fullscreen'), 20);
        else ctx.setState({ mode: ctx.displayMode });
    },
};`,
        });
        await shown;
        await screen.findByText(/is open in full screen/);
        await until(hub, id, (w) => (w.viewState as { mode?: string })?.mode === 'fullscreen');
        const dialog = screen.getByRole('dialog');
        expect(frameOf(id, dialog)).toBeTruthy();
        expect(frameOf(id, dialog).getBoundingClientRect().height).toBeGreaterThan(200);
    });

    test('shows what failed, and where, when the renderer breaks', async () => {
        const { shown } = await mount({
            id: 'broken',
            kind: 'dom',
            code: `export default {
    render(element, data) {
        element.textContent = data.missing.length;
    },
};`,
        });
        await expect(shown).resolves.toMatchObject({ status: 'error' });
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('The widget failed to render');
        expect(alert).toHaveTextContent('(line 3)');
    });

    test('stops a widget that navigates away from its page', async () => {
        const { hub, id, shown } = await mount(
            {
                id: 'runaway',
                kind: 'dom',
                code: `export default {
    render(element, data) {
        setTimeout(() => { location.href = data.away; }, 20);
    },
};`,
            },
            { away: `${server.allowedApi}?leaked=1` },
        );
        await shown;
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('navigated away');
        expect(document.querySelector('iframe')).toBeNull();
        expect(findWidget(hub.state, id)?.error).toMatchObject({ phase: 'runtime' });
    });

    test('a form checks its fields and fires its submit event', async () => {
        const { hub, id, shown } = await mount({
            id: 'form',
            kind: 'dom',
            code: `export default {
    render(element, data, ctx) {
        element.innerHTML = '<form><input name="version" required pattern="\\\\d+\\\\.\\\\d+\\\\.\\\\d+"><button>Send</button></form>';
        const form = element.querySelector('form');
        const input = form.elements.version;
        const seen = [];
        input.addEventListener('invalid', () => seen.push('invalid:' + input.value));
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            seen.push('submit:' + input.value);
            ctx.setState({ seen });
        });
        form.requestSubmit();
        input.value = 'soon';
        form.requestSubmit();
        input.value = '2.4.0';
        form.requestSubmit();
    },
};`,
        });
        await shown;
        const widget = await until(hub, id, (w) => w.viewState !== undefined);
        expect(widget.viewState).toEqual({
            seen: ['invalid:', 'invalid:soon', 'submit:2.4.0'],
        });
    });

    test('a form left to submit itself goes nowhere', async () => {
        const { hub, id, shown } = await mount(
            {
                id: 'leaky-form',
                kind: 'dom',
                code: `export default {
    render(element, data, ctx) {
        element.innerHTML = '<form method="get"><input name="leaked" value="1"></form>';
        const form = element.querySelector('form');
        form.action = data.away;
        form.requestSubmit();
        setTimeout(() => ctx.setState({ stillHere: true }), 300);
    },
};`,
            },
            { away: server.allowedApi },
        );
        await shown;
        await until(hub, id, (w) => (w.viewState as { stillHere?: boolean })?.stillHere === true);
        expect(findWidget(hub.state, id)?.error).toBeUndefined();
        expect(document.querySelector('iframe')).not.toBeNull();
    });

    test('lets the renderer clean up when the widget is closed', async () => {
        const { hub, id, shown } = await mount(STATEFUL, { height: 50 });
        await shown;
        act(() => hub.close(id));
        await screen.findByText('Sales was closed.');
        expect(document.querySelector('iframe')).toBeNull();
    });
});
