/**
 * The runtime and the bridge, in a real browser: a widget's frame on a
 * second origin, sandboxed without `allow-same-origin`, under the base CSP
 * and the widget's own.
 */

import { afterEach, describe, expect, inject, test } from 'vitest';
import type { WidgetHub } from './createWidgetHub';
import {
    WIDGET_SANDBOX,
    attachWidgetBridge,
    type ViewActionHandler,
    type WidgetLibraries,
} from './hostBridge';
import { findWidget } from './hubState';
import './runtime.browser.context';
import { createMockWidgetHub, type MockRenderer } from './testing';
import type { WidgetId, WidgetInstance } from './types';

const server = inject('widgetServer');

const LIBRARIES = [
    { specifier: 'react' },
    { specifier: 'react-dom', imports: ['react'] },
    { specifier: 'react-dom/client', imports: ['react', 'react-dom'] },
    { specifier: 'react/jsx-runtime', imports: ['react'] },
    { specifier: 'greet-url' },
    { specifier: 'greet-blob' },
    { specifier: 'big' },
];

const viewLibraries: WidgetLibraries = {
    react: { url: server.libraries.react },
    'react-dom': { url: server.libraries['react-dom'] },
    'react-dom/client': { url: server.libraries['react-dom/client'] },
    'react/jsx-runtime': { url: server.libraries['react/jsx-runtime'] },
    'greet-url': { url: server.libraries['greet-url'] },
    'greet-blob': {
        load: async () => 'export const greet = (name) => `Hello ${name}, by Blob`;',
    },
    big: { load: async () => (await fetch(server.libraries.big)).blob() },
};

const mounted: { frame: HTMLIFrameElement; dispose(): void }[] = [];

afterEach(() => {
    for (const { frame, dispose } of mounted.splice(0)) {
        dispose();
        frame.remove();
    }
});

interface Mounted {
    readonly hub: WidgetHub;
    readonly id: WidgetId;
    readonly frame: HTMLIFrameElement;
    readonly heights: number[];
    readonly bridge: ReturnType<typeof attachWidgetBridge>;
}

/** Shows a widget of `renderer` and mounts its frame as `WidgetFrame` would. */
async function show(
    renderer: MockRenderer,
    data: unknown,
    options: {
        actions?: Parameters<typeof createMockWidgetHub>[0] extends infer O
            ? O extends { actions?: infer A }
                ? A
                : never
            : never;
        viewActions?: Record<string, ViewActionHandler>;
        await?: boolean;
    } = {},
): Promise<Mounted & { shown: ReturnType<WidgetHub['show']> }> {
    const hub = createMockWidgetHub({
        renderers: [renderer],
        libraries: LIBRARIES,
        actions: options.actions,
        limits: { firstRenderTimeoutMs: 10_000 },
    });
    const ready = new Promise<WidgetId>((resolve) => {
        const stop = hub.subscribe((update) => {
            if (update.type !== 'permissions') return;
            stop();
            resolve(update.id);
        });
    });
    const shown = hub.show({ renderer: renderer.id, data, await: options.await });
    const id = await ready;

    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', WIDGET_SANDBOX);
    frame.style.cssText = 'width: 400px; height: 200px; border: 0';
    const heights: number[] = [];
    const bridge = attachWidgetBridge({
        iframe: frame,
        hub,
        widgetId: id,
        libraries: viewLibraries,
        viewActions: options.viewActions,
        hostContext: () => ({
            theme: 'light',
            displayMode: 'inline',
            styles: { variables: { '--bk-color-foreground': 'rgb(1, 2, 3)' } },
        }),
        onSize: (height) => heights.push(height),
    });
    frame.src = server.runtimeUrl;
    document.body.append(frame);
    mounted.push({ frame, dispose: () => bridge.dispose() });
    return { hub, id, frame, heights, bridge, shown };
}

/** Resolves once the widget matches `done`, or rejects after a while. */
function until(
    hub: WidgetHub,
    id: WidgetId,
    done: (widget: WidgetInstance) => boolean,
    timeoutMs = 8000,
): Promise<WidgetInstance> {
    return new Promise((resolve, reject) => {
        const check = () => {
            const widget = findWidget(hub.state, id);
            if (widget && done(widget)) {
                clearTimeout(timer);
                stop();
                resolve(widget);
            }
        };
        const timer = setTimeout(() => {
            stop();
            reject(
                new Error(`Timed out; the widget is ${JSON.stringify(findWidget(hub.state, id))}`),
            );
        }, timeoutMs);
        const stop = hub.subscribe(check);
        check();
    });
}

const DOM_LIST = {
    id: 'list',
    kind: 'dom' as const,
    code: `export default {
    render(element, data, ctx) {
        const list = document.createElement('ul');
        list.style.margin = '0';
        element.append(list);
        this.draw = (next) => {
            list.replaceChildren(...next.items.map((item) => {
                const li = document.createElement('li');
                li.textContent = item;
                li.style.height = '40px';
                return li;
            }));
            ctx.setState({ count: next.items.length, color: getComputedStyle(document.body).color });
        };
        this.draw(data);
        return () => ctx.setState({ tornDown: true });
    },
    update(data) {
        this.draw(data);
    },
};`,
};

describe('the runtime', () => {
    test('boots a dom renderer with its data, then reports it rendered and its size', async () => {
        const { hub, id, heights, shown } = await show(DOM_LIST, { items: ['a', 'b', 'c'] });
        await expect(shown).resolves.toMatchObject({ status: 'rendered' });

        const widget = await until(
            hub,
            id,
            (w) => (w.viewState as { count?: number })?.count === 3,
        );
        // The theme's variables reached the frame.
        expect(widget.viewState).toEqual({ count: 3, color: 'rgb(1, 2, 3)' });
        await until(hub, id, () => heights[heights.length - 1] === 120);
        await until(hub, id, (w) => w.height === 120);
    });

    test('new data reaches update(), and the size follows', async () => {
        const { hub, id, heights, bridge, shown } = await show(DOM_LIST, { items: ['a'] });
        await shown;
        await hub.update(id, { items: ['a', 'b', 'c', 'd', 'e'] });
        bridge.sendData(findWidget(hub.state, id)!.data);
        await until(hub, id, (w) => (w.viewState as { count?: number })?.count === 5);
        await until(hub, id, () => heights[heights.length - 1] === 200);
    });

    test('teardown runs the renderer’s cleanup', async () => {
        const { hub, id, bridge, shown } = await show(DOM_LIST, { items: ['a'] });
        await shown;
        await bridge.teardown(2000);
        await until(hub, id, (w) => (w.viewState as { tornDown?: boolean })?.tornDown === true);
    });

    test('the widget’s CSP blocks a domain that was not approved', async () => {
        const allowed = new URL(server.allowedApi).origin;
        const { shown, hub, id } = await show(
            {
                id: 'probe',
                kind: 'dom',
                connectDomains: [allowed],
                code: `export default {
    async render(element, data, ctx) {
        const probe = (url) => fetch(url).then((r) => r.text(), (e) => 'blocked');
        ctx.setState({ allowed: await probe(data.allowed), blocked: await probe(data.blocked) });
    },
};`,
            },
            { allowed: server.allowedApi, blocked: server.blockedApi },
        );
        await shown;
        const widget = await until(hub, id, (w) => w.viewState !== undefined);
        expect(widget.permissions?.connectDomains).toEqual([allowed]);
        expect(widget.viewState).toEqual({ allowed: 'ok', blocked: 'blocked' });
    });

    test('imports libraries by URL and from a Blob, through the import map', async () => {
        const { hub, id, shown } = await show(
            {
                id: 'greetings',
                kind: 'dom',
                code: `import { greet as byUrl } from 'greet-url';
import { greet as byBlob } from 'greet-blob';
export default {
    render(element, data, ctx) {
        ctx.setState([byUrl(data.name), byBlob(data.name)]);
    },
};`,
            },
            { name: 'Ada' },
        );
        await expect(shown).resolves.toMatchObject({ status: 'rendered' });
        const widget = await until(hub, id, (w) => w.viewState !== undefined);
        expect(widget.viewState).toEqual(['Hello Ada, by URL', 'Hello Ada, by Blob']);
    });

    test('mounts a react renderer with the application’s React, and its submit answers the await', async () => {
        const { shown } = await show(
            {
                id: 'react-form',
                kind: 'react',
                code: `import { jsx as _jsx } from 'react/jsx-runtime';
import { useEffect } from 'react';
export default function Form({ data, ctx }) {
    useEffect(() => { ctx.submit({ answer: data.question.length }); }, []);
    return _jsx('p', { children: data.question });
}`,
            },
            { question: 'Ready?' },
            { await: true },
        );
        await expect(shown).resolves.toMatchObject({
            status: 'rendered',
            awaited: 'resolved',
            result: { answer: 6 },
        });
    });

    test('an error in the first render is reported with the line of the source', async () => {
        const { shown } = await show(
            {
                id: 'broken',
                kind: 'dom',
                code: `export default {
    render(element, data) {
        const items = data.missing;
        element.textContent = items.length;
    },
};`,
            },
            {},
        );
        await expect(shown).resolves.toMatchObject({
            status: 'error',
            error: { phase: 'render', line: 4, message: expect.stringContaining('TypeError') },
        });
    });

    test('a later error is reported as a runtime error, and queued for the agent', async () => {
        const { hub, id, shown } = await show(
            {
                id: 'later',
                kind: 'dom',
                code: `export default {
    render(element) {
        element.textContent = 'fine';
        setTimeout(() => {
            throw new Error('later');
        }, 10);
    },
};`,
            },
            {},
        );
        await expect(shown).resolves.toMatchObject({ status: 'rendered' });
        const widget = await until(hub, id, (w) => w.error !== undefined);
        expect(widget.status).toBe('rendered');
        expect(widget.error).toMatchObject({ phase: 'runtime', message: 'later', line: 5 });
        expect(hub.pendingContext()).toEqual([
            expect.objectContaining({ kind: 'errors', text: 'runtime error at line 5: later' }),
        ]);
    });

    test('a library the view has no source for is a load error', async () => {
        const hub = createMockWidgetHub({
            renderers: [
                { id: 'x', kind: 'dom', code: "import 'nowhere'; export default { render() {} };" },
            ],
            libraries: [{ specifier: 'nowhere' }],
            limits: { firstRenderTimeoutMs: 10_000 },
        });
        const shown = hub.show({ renderer: 'x' });
        await new Promise((resolve) => setTimeout(resolve, 0));
        const id = hub.state.widgets[0].id;
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', WIDGET_SANDBOX);
        const bridge = attachWidgetBridge({
            iframe: frame,
            hub,
            widgetId: id,
            libraries: {},
            hostContext: () => ({}),
        });
        frame.src = server.runtimeUrl;
        document.body.append(frame);
        mounted.push({ frame, dispose: () => bridge.dispose() });
        await expect(shown).resolves.toMatchObject({
            status: 'error',
            error: { phase: 'load', message: expect.stringContaining('"nowhere"') },
        });
    });

    test('calls host actions: a hub action’s result, a view action’s handler', async () => {
        const opened: unknown[] = [];
        const { hub, id, shown } = await show(
            {
                id: 'actions',
                kind: 'dom',
                code: `export default {
    async render(element, data, ctx) {
        const read = await ctx.actions.readFile({ path: 'a.txt' });
        const opened = await ctx.actions.openFile({ path: 'b.txt' });
        const refused = await ctx.actions.readFile({ wrong: 1 }).catch((e) => e.message);
        ctx.setState({ read, opened, refused, names: Object.keys(ctx.actions) });
    },
};`,
            },
            {},
            {
                actions: [
                    {
                        name: 'readFile',
                        description: 'Reads a file.',
                        where: 'hub',
                        inputSchema: { type: 'object', required: ['path'] },
                        run: (args) => `text of ${(args as { path: string }).path}`,
                    },
                    { name: 'openFile', description: 'Opens a file.', where: 'view' },
                ],
                viewActions: {
                    openFile: (args) => {
                        opened.push(args);
                        return 'opened';
                    },
                },
            },
        );
        await shown;
        const widget = await until(hub, id, (w) => w.viewState !== undefined);
        expect(widget.viewState).toMatchObject({
            read: 'text of a.txt',
            opened: 'opened',
            refused: expect.stringContaining('The arguments of readFile does not match its schema'),
            names: ['readFile', 'openFile'],
        });
        expect(opened).toEqual([{ path: 'b.txt' }]);
    });

    test('boot time with about 1.5 MB of libraries, posted as a Blob', async () => {
        const renderer = {
            id: 'big',
            kind: 'dom' as const,
            code: `import { size } from 'big';
export default { render(element, data, ctx) { element.textContent = String(size); } };`,
        };
        const times: number[] = [];
        for (let run = 0; run < 3; run++) {
            const started = performance.now();
            const { shown } = await show(renderer, {});
            await expect(shown).resolves.toMatchObject({ status: 'rendered' });
            times.push(Math.round(performance.now() - started));
        }
        // The first includes loading the library once; the others reuse its Blob.
        console.log(`widget boot with 1.5 MB of libraries (ms): ${times.join(', ')}`);
        expect(times.every((time) => time < 5000)).toBe(true);
    });
});
