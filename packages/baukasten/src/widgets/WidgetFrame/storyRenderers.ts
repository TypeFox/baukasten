/**
 * Renderers for the stories, as an agent might write them: plain modules,
 * styled with the host's `--bk-*` tokens, talking to the host through `ctx`.
 */

import type { LibraryDeclaration } from '../types';
import type { MockRenderer } from '../testing';
import type { WidgetLibraries } from '../hostBridge';

/** React, as an application declares it to the hub. */
export const STORY_LIBRARIES: readonly LibraryDeclaration[] = [
    { specifier: 'react', description: 'React 19' },
    { specifier: 'react-dom', imports: ['react'] },
    { specifier: 'react-dom/client', imports: ['react', 'react-dom'] },
    { specifier: 'react/jsx-runtime', imports: ['react'] },
];

const FILES: Readonly<Record<string, string>> = {
    react: 'react.mjs',
    'react-dom': 'react-dom.mjs',
    'react-dom/client': 'react-dom-client.mjs',
    'react/jsx-runtime': 'react-jsx-runtime.mjs',
};

/**
 * Where Storybook serves the runtime (`npm run build:widget-assets`). On
 * `localhost` it is asked for on `127.0.0.1`: the same server, another origin.
 */
export function storyRuntimeUrl(): string {
    const url = new URL('widget-runtime/index.html', window.location.href);
    if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
    return url.href;
}

/** React's modules, fetched by the story's page and posted into frames as Blobs. */
export function storyLibraries(): WidgetLibraries {
    return Object.fromEntries(
        Object.entries(FILES).map(([specifier, file]) => [
            specifier,
            {
                load: () =>
                    fetch(new URL(`widget-runtime/libs/${file}`, window.location.href)).then(
                        (response) => {
                            if (!response.ok)
                                throw new Error(`${file}: run npm run build:widget-assets`);
                            return response.blob();
                        },
                    ),
            },
        ]),
    );
}

/** A bar chart: `{ title, bars: [{ label, value }] }`. A click selects a bar and tells the agent. */
export const BARS: MockRenderer = {
    id: 'bar-chart',
    kind: 'dom',
    description: 'A bar chart. data: { title, bars: [{ label, value }] }',
    code: `export default {
    render(element, data, ctx) {
        element.innerHTML = '';
        const title = document.createElement('div');
        title.style.cssText = 'font-weight: var(--bk-font-weight-semibold); margin-bottom: var(--bk-gap-sm)';
        const chart = document.createElement('div');
        chart.style.cssText = 'display: flex; align-items: flex-end; gap: var(--bk-gap-sm); height: 140px';
        const note = document.createElement('div');
        note.style.cssText = 'margin-top: var(--bk-gap-sm); color: var(--bk-color-foreground-muted); font-size: var(--bk-font-size-sm)';
        element.style.padding = 'var(--bk-padding-md)';
        element.append(title, chart, note);

        const draw = (next) => {
            const selected = ctx.getState()?.selected;
            title.textContent = next.title;
            const max = Math.max(1, ...next.bars.map((bar) => bar.value));
            chart.replaceChildren(...next.bars.map((bar) => {
                const column = document.createElement('button');
                column.type = 'button';
                column.title = bar.label + ': ' + bar.value;
                column.style.cssText = [
                    'flex: 1', 'border: none', 'cursor: pointer', 'border-radius: var(--bk-radius-sm) var(--bk-radius-sm) 0 0',
                    'height: ' + Math.round((bar.value / max) * 100) + '%',
                    'background: ' + (bar.label === selected ? 'var(--bk-color-primary-hover)' : 'var(--bk-color-primary)'),
                ].join(';');
                column.onclick = () => {
                    ctx.setState({ selected: bar.label });
                    ctx.updateContext({ selected: bar.label, value: bar.value });
                    draw(next);
                };
                return column;
            }));
            note.textContent = selected ? 'Selected: ' + selected : 'Click a bar to select it.';
        };
        this.draw = draw;
        draw(data);
    },
    update(data) {
        this.draw(data);
    },
};`,
};

/** A checklist in React; submitting answers the agent's waiting call. */
export const CHECKLIST: MockRenderer = {
    id: 'checklist',
    kind: 'react',
    description: 'A checklist the user ticks and submits. data: { items: string[] }',
    code: `import { createElement as h, useState } from 'react';

export default function Checklist({ data, ctx }) {
    const [done, setDone] = useState(() => ctx.getState()?.done ?? []);
    const [sent, setSent] = useState(false);
    const toggle = (item) => {
        const next = done.includes(item) ? done.filter((d) => d !== item) : [...done, item];
        setDone(next);
        ctx.setState({ done: next });
    };
    const row = { display: 'flex', alignItems: 'center', gap: 'var(--bk-gap-sm)', padding: 'var(--bk-padding-xs) 0' };
    const button = {
        marginTop: 'var(--bk-gap-sm)', padding: 'var(--bk-padding-xs) var(--bk-padding-md)', border: 'none',
        borderRadius: 'var(--bk-radius-sm)', background: 'var(--bk-color-primary)',
        color: 'var(--bk-color-primary-foreground)', cursor: 'pointer', font: 'inherit',
    };
    return h('form', {
        style: { padding: 'var(--bk-padding-md)' },
        onSubmit: (event) => {
            event.preventDefault();
            setSent(true);
            ctx.submit({ done, left: data.items.filter((item) => !done.includes(item)) });
        },
    },
        data.items.map((item) => h('label', { key: item, style: row },
            h('input', { type: 'checkbox', checked: done.includes(item), onChange: () => toggle(item), disabled: sent }),
            item)),
        h('button', { type: 'submit', style: button, disabled: sent }, sent ? 'Submitted' : 'Submit'),
    );
}`,
};

/** A note that asks to fill the screen. */
export const ZOOMABLE: MockRenderer = {
    id: 'zoomable',
    kind: 'dom',
    description: 'Text that can be read in full screen. data: { text }',
    code: `export default {
    render(element, data, ctx) {
        element.style.padding = 'var(--bk-padding-md)';
        const text = document.createElement('p');
        text.style.margin = '0 0 var(--bk-gap-sm)';
        text.textContent = data.text;
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.style.cssText = 'font: inherit; padding: var(--bk-padding-xs) var(--bk-padding-md); border-radius: var(--bk-radius-sm); border: var(--bk-border-width-1) solid var(--bk-color-border); background: var(--bk-color-background-secondary); color: var(--bk-color-foreground); cursor: pointer';
        const label = () => (toggle.textContent = ctx.displayMode === 'fullscreen' ? 'Back to the conversation' : 'Full screen');
        label();
        toggle.onclick = () => ctx.requestDisplayMode(ctx.displayMode === 'fullscreen' ? 'inline' : 'fullscreen');
        ctx.onDisplayModeChange(label);
        element.append(text, toggle);
    },
};`,
};

/** Breaks on its first render. */
export const BROKEN: MockRenderer = {
    id: 'broken',
    kind: 'dom',
    description: 'Reads a field the data does not have.',
    code: `export default {
    render(element, data) {
        element.textContent = data.rows.length + ' rows';
    },
};`,
};

/** Renders, then fails later: the widget stays, with the error below it. */
export const FLAKY: MockRenderer = {
    id: 'flaky',
    kind: 'dom',
    description: 'Fails a moment after rendering.',
    code: `export default {
    render(element) {
        element.style.padding = 'var(--bk-padding-md)';
        element.textContent = 'Fetching the forecast…';
        setTimeout(() => {
            throw new Error('The forecast service answered 503.');
        }, 300);
    },
};`,
};

/** Never draws anything until told: the spinner stays. */
export const SLOW: MockRenderer = {
    id: 'slow',
    kind: 'dom',
    description: 'Takes its time.',
    code: `export default {
    render() {
        return new Promise(() => {});
    },
};`,
};
