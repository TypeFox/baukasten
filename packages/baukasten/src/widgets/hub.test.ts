import { afterEach, describe, expect, test, vi } from 'vitest';
import { createChannelPair } from '../agent/testing/createChannelPair';
import { createWidgetHub, type WidgetHub } from './createWidgetHub';
import { connectToWidgetHub, serveWidgetHub, type WidgetRelayChannel } from './relay';
import { WidgetValidationError } from './schema';
import { combineRendererStores, createMemoryRendererStore } from './store';
import { createMockWidgetHub, mockRenderer } from './testing';
import { widgetTools } from './tools';
import type { WidgetApprovalRequest, WidgetFollowUp, WidgetId } from './types';

const FORM = {
    id: 'form',
    kind: 'dom' as const,
    code: 'export default { render(element, data) { element.textContent = data.title; } };',
    dataSchema: {
        type: 'object',
        properties: { title: { type: 'string' }, count: { type: 'integer', minimum: 0 } },
        required: ['title'],
    },
};

const NETWORKED = {
    id: 'weather',
    kind: 'dom' as const,
    code: 'export default { render() {} };',
    connectDomains: ['https://api.weather.example'],
    resourceDomains: ['https://img.weather.example'],
};

/** Lets every pending promise and microtask run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Resolves with the id of the next widget once its network is decided: when a view would boot it. */
function nextReady(hub: WidgetHub): Promise<WidgetId> {
    return new Promise((resolve) => {
        const stop = hub.subscribe((update) => {
            if (update.type !== 'permissions') return;
            stop();
            resolve(update.id);
        });
    });
}

afterEach(() => {
    vi.useRealTimers();
});

describe('show', () => {
    test('resolves once a view reports the widget rendered', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const ready = nextReady(hub);
        const shown = hub.show({
            renderer: 'form',
            data: { title: 'Release' },
            title: 'Release form',
        });
        const id = await ready;

        expect(hub.state.widgets[0]).toMatchObject({
            id,
            rendererId: 'form',
            title: 'Release form',
            data: { title: 'Release' },
            status: 'pending',
            permissions: { connectDomains: [], resourceDomains: [] },
        });
        hub.report(id, { type: 'rendered' });
        await expect(shown).resolves.toEqual({ widgetId: id, status: 'rendered' });
        expect(hub.state.widgets[0].status).toBe('rendered');
    });

    test('says not-displayed when no view renders it in time', async () => {
        vi.useFakeTimers();
        const hub = createMockWidgetHub({
            renderers: [FORM],
            limits: { firstRenderTimeoutMs: 1000 },
        });
        const shown = hub.show({ renderer: 'form', data: { title: 'x' } });
        await vi.advanceTimersByTimeAsync(1000);
        await expect(shown).resolves.toMatchObject({ status: 'not-displayed' });
        // A view that comes later still renders it.
        hub.report(hub.state.widgets[0].id, { type: 'rendered' });
        expect(hub.state.widgets[0].status).toBe('rendered');
    });

    test('refuses data that does not match the schema, saying where', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const error = await hub
            .show({ renderer: 'form', data: { count: -1 } })
            .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(WidgetValidationError);
        expect((error as Error).message).toContain(
            'data: Instance does not have required property "title"',
        );
        expect((error as Error).message).toContain('data.count');
        expect(hub.state.widgets).toEqual([]);
    });

    test('refuses a renderer that does not exist, and data that is not JSON', async () => {
        const hub = createMockWidgetHub({ renderers: [{ ...FORM, dataSchema: undefined }] });
        await expect(hub.show({ renderer: 'nope' })).rejects.toThrow('There is no renderer "nope"');
        await expect(hub.show({ renderer: 'form', data: { when: new Date() } })).rejects.toThrow(
            'data.when is a Date, not plain data.',
        );
        await expect(hub.show({ renderer: 'form', data: { n: Number.NaN } })).rejects.toThrow(
            'NaN',
        );
    });

    test('a first-render error is the call’s error', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const ready = nextReady(hub);
        const shown = hub.show({ renderer: 'form', data: { title: 'x' } });
        const id = await ready;
        hub.report(id, {
            type: 'error',
            error: { phase: 'render', message: 'data.items is undefined', line: 3 },
        });
        await expect(shown).resolves.toMatchObject({
            status: 'error',
            error: { phase: 'render', message: 'data.items is undefined', line: 3 },
        });
        // Returned, not queued for the next turn as well.
        expect(hub.pendingContext()).toEqual([]);
    });
});

describe('update', () => {
    test('gives a widget new data, checked against the schema', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const ready = nextReady(hub);
        void hub.show({ renderer: 'form', data: { title: 'a' } });
        const id = await ready;

        await hub.update(id, { title: 'b', count: 2 });
        expect(hub.state.widgets[0].data).toEqual({ title: 'b', count: 2 });
        await expect(hub.update(id, { title: 3 })).rejects.toThrow('data.title');
        expect(hub.state.widgets[0].data).toEqual({ title: 'b', count: 2 });
    });

    test('refuses a closed widget', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const ready = nextReady(hub);
        void hub.show({ renderer: 'form', data: { title: 'a' } });
        const id = await ready;
        hub.close(id);
        await expect(hub.update(id, { title: 'b' })).rejects.toThrow('was closed');
    });
});

describe('await', () => {
    test('returns what the widget submitted, keeping the call alive meanwhile', async () => {
        vi.useFakeTimers();
        const hub = createMockWidgetHub({ renderers: [FORM], limits: { keepaliveMs: 1000 } });
        const progress = vi.fn();
        const ready = nextReady(hub);
        const shown = hub.show(
            { renderer: 'form', data: { title: 'x' }, await: true },
            { progress },
        );
        const id = await ready;
        hub.report(id, { type: 'rendered' });

        await vi.advanceTimersByTimeAsync(3500);
        expect(progress).toHaveBeenCalledTimes(3);
        expect(hub.state.widgets[0].await).toBe('waiting');

        await hub.submit(id, { version: '1.2.0' });
        await expect(shown).resolves.toEqual({
            widgetId: id,
            status: 'rendered',
            awaited: 'resolved',
            result: { version: '1.2.0' },
        });
        expect(hub.state.widgets[0].await).toBe('resolved');
        await vi.advanceTimersByTimeAsync(5000);
        expect(progress).toHaveBeenCalledTimes(3);
    });

    test('a cancelled call detaches, and the later submit is a follow-up', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const followUps: WidgetFollowUp[] = [];
        hub.onFollowUp((followUp) => followUps.push(followUp));
        const controller = new AbortController();
        const ready = nextReady(hub);
        const shown = hub.show(
            { renderer: 'form', data: { title: 'x' }, title: 'Release', await: true },
            { signal: controller.signal },
        );
        const id = await ready;
        hub.report(id, { type: 'rendered' });
        await settle();

        controller.abort();
        await expect(shown).resolves.toMatchObject({ status: 'rendered', awaited: 'detached' });
        expect(hub.state.widgets[0].await).toBe('detached');
        expect(followUps).toEqual([]);

        await hub.submit(id, { version: '2.0.0' });
        expect(followUps).toHaveLength(1);
        expect(followUps[0]).toMatchObject({
            widgetId: id,
            kind: 'submit',
            result: { version: '2.0.0' },
        });
        expect(followUps[0].text).toContain('"Release"');
        expect(followUps[0].text).toContain('had already ended');
        expect(followUps[0].text).toContain('"version": "2.0.0"');
    });

    test('the end of the turn detaches every waiting widget', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const ready = nextReady(hub);
        const shown = hub.show({ renderer: 'form', data: { title: 'x' }, await: true });
        const id = await ready;
        hub.report(id, { type: 'rendered' });
        await settle();
        hub.detachAwaits();
        await expect(shown).resolves.toMatchObject({ awaited: 'detached' });
    });

    test('closing a waiting widget ends the call as closed', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const ready = nextReady(hub);
        const shown = hub.show({ renderer: 'form', data: { title: 'x' }, await: true });
        const id = await ready;
        hub.report(id, { type: 'rendered' });
        await settle();
        hub.close(id);
        await expect(shown).resolves.toEqual({ widgetId: id, status: 'closed' });
    });

    test('follow-ups that came while nobody listened are delivered to the first listener', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const ready = nextReady(hub);
        void hub.show({ renderer: 'form', data: { title: 'x' } });
        const id = await ready;
        await hub.sendMessage(id, 'Show me more.');
        const heard: WidgetFollowUp[] = [];
        hub.onFollowUp((followUp) => heard.push(followUp));
        expect(heard).toEqual([
            { widgetId: id, rendererId: 'form', kind: 'message', text: 'Show me more.' },
        ]);
    });
});

describe('context and later errors', () => {
    test('the latest context and errors since go with the next prompt, once', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const ready = nextReady(hub);
        void hub.show({ renderer: 'form', data: { title: 'x' }, title: 'Diagram' });
        const id = await ready;
        hub.report(id, { type: 'rendered' });

        await hub.updateContext(id, { selected: 'a' });
        await hub.updateContext(id, { selected: 'b' });
        hub.report(id, { type: 'error', error: { phase: 'runtime', message: 'boom', line: 9 } });
        hub.report(id, { type: 'error', error: { phase: 'runtime', message: 'boom', line: 9 } });

        expect(hub.state.widgets[0]).toMatchObject({
            status: 'rendered',
            error: { message: 'boom' },
        });
        const items = hub.pendingContext();
        expect(items).toEqual([
            {
                widgetId: id,
                rendererId: 'form',
                title: 'Diagram',
                kind: 'context',
                text: JSON.stringify({ selected: 'b' }, null, 2),
            },
            {
                widgetId: id,
                rendererId: 'form',
                title: 'Diagram',
                kind: 'errors',
                text: 'runtime error at line 9: boom',
            },
        ]);

        hub.consumeContext(items);
        expect(hub.pendingContext()).toEqual([]);
        expect(hub.state.widgets[0].context).toBeUndefined();
    });

    test('a context that changed after it was collected is kept', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const ready = nextReady(hub);
        void hub.show({ renderer: 'form', data: { title: 'x' } });
        const id = await ready;
        await hub.updateContext(id, { selected: 'a' });
        const items = hub.pendingContext();
        await hub.updateContext(id, { selected: 'b' });
        hub.consumeContext(items);
        expect(hub.state.widgets[0].context).toEqual({ selected: 'b' });
    });

    test('a context over the limit is refused, and the total is held to it', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM], limits: { contextBytes: 60 } });
        const ready = nextReady(hub);
        void hub.show({ renderer: 'form', data: { title: 'x' } });
        const id = await ready;
        await expect(hub.updateContext(id, { text: 'x'.repeat(100) })).rejects.toThrow(
            'the limit is 60',
        );
        await hub.updateContext(id, { text: 'x'.repeat(40) });
        expect(hub.pendingContext()[0].text).toMatch(/over what this prompt can carry/);
    });

    test('view state is JSON within its limit', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM], limits: { viewStateBytes: 20 } });
        const ready = nextReady(hub);
        void hub.show({ renderer: 'form', data: { title: 'x' } });
        const id = await ready;
        await hub.setViewState(id, { zoom: 2 });
        expect(hub.state.widgets[0].viewState).toEqual({ zoom: 2 });
        await expect(hub.setViewState(id, { zoom: 'x'.repeat(30) })).rejects.toThrow('limit is 20');
        await expect(hub.setViewState(id, { f: () => 1 })).rejects.toThrow('not plain data');
    });
});

describe('approvals', () => {
    test('asks for each domain, and the widget gets what was allowed', async () => {
        const asked: WidgetApprovalRequest[] = [];
        const hub = createMockWidgetHub({
            renderers: [NETWORKED],
            approve: async (request) => {
                asked.push(request);
                return request.kind === 'network' && request.domain.includes('api')
                    ? 'allow'
                    : 'deny';
            },
        });
        const ready = nextReady(hub);
        void hub.show({ renderer: 'weather' });
        const id = await ready;
        expect(asked.map((request) => request.kind === 'network' && request.domain)).toEqual([
            'https://api.weather.example',
            'https://img.weather.example',
        ]);
        expect(hub.state.widgets.find((widget) => widget.id === id)?.permissions).toEqual({
            connectDomains: ['https://api.weather.example'],
            resourceDomains: [],
        });
    });

    test('with no approver, nothing is allowed', async () => {
        const hub = createWidgetHub({
            store: createMemoryRendererStore({ renderers: [mockRenderer(NETWORKED)] }),
        });
        const ready = nextReady(hub);
        void hub.show({ renderer: 'weather' });
        await ready;
        expect(hub.state.widgets[0].permissions).toEqual({
            connectDomains: [],
            resourceDomains: [],
        });
    });

    test('an approver that throws refuses', async () => {
        const hub = createMockWidgetHub({
            renderers: [NETWORKED],
            approve: async () => {
                throw new Error('no UI');
            },
        });
        const ready = nextReady(hub);
        void hub.show({ renderer: 'weather' });
        await ready;
        expect(hub.state.widgets[0].permissions?.connectDomains).toEqual([]);
    });
});

describe('host actions', () => {
    const actions = [
        {
            name: 'readFile',
            description: 'Reads a file.',
            where: 'hub' as const,
            inputSchema: {
                type: 'object',
                properties: { path: { type: 'string' } },
                required: ['path'],
            },
            run: (args: unknown) => ({ text: `contents of ${(args as { path: string }).path}` }),
        },
        {
            name: 'openFile',
            description: 'Opens a file.',
            where: 'view' as const,
            approval: 'ask' as const,
        },
    ];

    async function shown(approve: (request: WidgetApprovalRequest) => Promise<'allow' | 'deny'>) {
        const hub = createMockWidgetHub({ renderers: [FORM], actions, approve });
        const ready = nextReady(hub);
        void hub.show({ renderer: 'form', data: { title: 'x' } });
        return { hub, id: await ready };
    }

    test('a hub action runs with checked arguments', async () => {
        const { hub, id } = await shown(async () => 'allow');
        await expect(hub.invokeAction(id, 'readFile', { path: 'a.ts' })).resolves.toEqual({
            where: 'hub',
            result: { text: 'contents of a.ts' },
        });
        await expect(hub.invokeAction(id, 'readFile', { file: 'a.ts' })).rejects.toThrow(
            'The arguments of readFile does not match its schema',
        );
        await expect(hub.invokeAction(id, 'deleteAll', {})).rejects.toThrow(
            'There is no host action "deleteAll"',
        );
    });

    test('a view action that asks is allowed, or refused, by the approver', async () => {
        const allowed = await shown(async () => 'allow');
        await expect(
            allowed.hub.invokeAction(allowed.id, 'openFile', { path: 'a' }),
        ).resolves.toEqual({
            where: 'view',
        });
        const refused = await shown(async () => 'deny');
        await expect(
            refused.hub.invokeAction(refused.id, 'openFile', { path: 'a' }),
        ).rejects.toThrow('The user did not allow openFile.');
    });

    test('the state tells views every action, without its handler', async () => {
        const { hub } = await shown(async () => 'allow');
        expect(hub.state.actions).toEqual([
            {
                name: 'readFile',
                description: 'Reads a file.',
                where: 'hub',
                inputSchema: actions[0].inputSchema,
            },
            { name: 'openFile', description: 'Opens a file.', where: 'view', approval: 'ask' },
        ]);
    });
});

describe('saving renderers', () => {
    const hub = () =>
        createWidgetHub({
            store: createMemoryRendererStore(),
            libraries: [
                { specifier: 'react', description: 'React 19' },
                { specifier: 'react-dom/client' },
                { specifier: 'react/jsx-runtime', imports: ['react'] },
            ],
        });

    test('transpiles TSX, keeping its lines, and records what it imports', async () => {
        const widgets = hub();
        const manifest = await widgets.saveRenderer({
            id: 'greeting',
            description: 'Says hello.',
            kind: 'react',
            source: [
                "import { useState } from 'react';",
                'type Data = { name: string };',
                'export default function Hello({ data }: { data: Data }) {',
                '    const [n] = useState(1);',
                '    return <p>Hello {data.name} {n}</p>;',
                '}',
            ].join('\n'),
        });
        expect(manifest).toMatchObject({ id: 'greeting', kind: 'react', origin: 'agent' });
        expect(manifest.imports).toEqual(['react/jsx-runtime', 'react']);
        const stored = await widgets.getRenderer('greeting');
        expect(stored?.code.split('\n')[4]).toMatch(/_jsxs?\(['"]p['"]/);
        expect(stored?.code).not.toContain(': Data');
        expect(widgets.state.renderers.greeting).toBe(manifest.updatedAt);
    });

    test('a syntax error is the save’s error, with the line', async () => {
        await expect(
            hub().saveRenderer({
                id: 'broken',
                description: 'x',
                kind: 'dom',
                source: 'export default {\n  render(el) { el.textContent = ; }\n};',
            }),
        ).rejects.toThrow(
            /^The renderer's source does not compile: Unexpected token at line 2, column \d+\.\n2 \| {3}render\(el\)/,
        );
    });

    test('refuses imports no library provides, and paths', async () => {
        const error = await hub()
            .saveRenderer({
                id: 'chart',
                description: 'x',
                kind: 'dom',
                source: "import * as d3 from 'd3';\nimport x from './x';\nexport default { render() { d3.select(x); } };",
            })
            .then(
                () => new Error('saved'),
                (e: Error) => e,
            );
        expect(error.message).toContain('"d3" is not a library this application provides.');
        expect(error.message).toContain('"./x" is a path or a URL.');
        expect(error.message).toContain(
            'libraries available: "react", "react-dom/client", "react/jsx-runtime"',
        );
    });

    test('the react kind needs react and react-dom/client', async () => {
        const widgets = createWidgetHub({
            store: createMemoryRendererStore(),
            transpile: (s) => s,
        });
        await expect(
            widgets.saveRenderer({
                id: 'r',
                description: 'x',
                kind: 'react',
                source: 'export default function W() { return null; }',
            }),
        ).rejects.toThrow('The react kind needs "react"');
    });

    test('refuses a bad id, a module without a default export, and domains that are not origins', async () => {
        const widgets = createWidgetHub({
            store: createMemoryRendererStore(),
            transpile: (s) => s,
        });
        const base = {
            description: 'x',
            kind: 'dom' as const,
            source: 'export default { render() {} };',
        };
        await expect(widgets.saveRenderer({ ...base, id: 'Bad Id' })).rejects.toThrow(
            'is not lower-case words',
        );
        await expect(
            widgets.saveRenderer({ ...base, id: 'a', source: 'export const x = 1;' }),
        ).rejects.toThrow('must `export default`');
        await expect(
            widgets.saveRenderer({
                ...base,
                id: 'a',
                connectDomains: ['api.example.com', 'https://ok.example'],
            }),
        ).rejects.toThrow('"api.example.com" is not an origin');
    });

    test('an application renderer cannot be replaced by the agent’s', async () => {
        const app = createMemoryRendererStore({ renderers: [mockRenderer(FORM)], readOnly: true });
        const widgets = createWidgetHub({
            store: combineRendererStores(app, createMemoryRendererStore()),
            transpile: (s) => s,
        });
        await expect(
            widgets.saveRenderer({
                id: 'form',
                description: 'x',
                kind: 'dom',
                source: 'export default {};',
            }),
        ).rejects.toThrow('belongs to the application');
        await widgets.saveRenderer({
            id: 'mine',
            description: 'x',
            kind: 'dom',
            source: 'export default {};',
        });
        expect((await widgets.listRenderers()).map((m) => [m.id, m.origin])).toEqual([
            ['form', 'app'],
            ['mine', 'agent'],
        ]);
    });

    test('each save is a new revision', async () => {
        const widgets = createWidgetHub({
            store: createMemoryRendererStore(),
            transpile: (s) => s,
            now: () => 1_000,
        });
        const input = {
            id: 'a',
            description: 'x',
            kind: 'dom' as const,
            source: 'export default {};',
        };
        const first = await widgets.saveRenderer(input);
        const second = await widgets.saveRenderer(input);
        expect(second.updatedAt > first.updatedAt).toBe(true);
    });
});

describe('the tools', () => {
    test('show_widget returns the render error with the line of the source', async () => {
        const hub = createMockWidgetHub({
            renderers: [
                {
                    ...FORM,
                    dataSchema: undefined,
                    code: 'export default {\n  render(el, data) {\n    el.textContent = data.items.length;\n  }\n};',
                },
            ],
        });
        const tools = widgetTools(hub);
        const ready = nextReady(hub);
        const called = tools.call('show_widget', { renderer: 'form', data: {} });
        const id = await ready;
        hub.report(id, {
            type: 'error',
            error: { phase: 'render', message: 'Cannot read properties of undefined', line: 3 },
        });
        const result = await called;
        expect(result.isError).toBe(true);
        expect(result.content[0]).toMatchObject({ type: 'text' });
        const message = (result.content[0] as { text: string }).text;
        expect(message).toContain(
            'The widget failed to render (render): Cannot read properties of undefined',
        );
        expect(message).toContain('at line 3: el.textContent = data.items.length;');
    });

    test('a validation error is a tool error, not a rejection', async () => {
        const tools = widgetTools(createMockWidgetHub({ renderers: [FORM] }));
        const result = await tools.call('show_widget', { renderer: 'form', data: {} });
        expect(result.isError).toBe(true);
        expect((result.content[0] as { text: string }).text).toContain('required property "title"');
        await expect(tools.call('nope', {})).resolves.toMatchObject({ isError: true });
    });

    test('list_renderers and get_renderer describe what there is', async () => {
        const tools = widgetTools(createMockWidgetHub({ renderers: [FORM, NETWORKED] }));
        const listed = await tools.call('list_renderers', {});
        expect(listed.structuredContent).toMatchObject({
            renderers: [
                { id: 'form', kind: 'dom', origin: 'app' },
                {
                    id: 'weather',
                    domains: ['https://api.weather.example', 'https://img.weather.example'],
                },
            ],
        });
        const got = await tools.call('get_renderer', { id: 'form' });
        expect(got.structuredContent).toMatchObject({ source: FORM.code });
    });

    test('the instructions and the guide name what the application registered', () => {
        const tools = widgetTools(
            createMockWidgetHub({
                libraries: [{ specifier: 'elkjs', description: 'Graph layout.' }],
                actions: [
                    { name: 'openFile', description: 'Opens a file in the editor.', where: 'view' },
                ],
                guidance: 'Prefer diagrams.',
            }),
        );
        // The instructions name them; what each is and takes is in the guide.
        expect(tools.instructions).toContain('by name (no URLs or relative paths): `elkjs`.');
        expect(tools.instructions).toContain('`ctx.actions.<name>(args)`: `openFile`.');
        expect(tools.instructions).not.toContain('Graph layout.');
        expect(tools.instructions).toContain('react: not available here');
        expect(tools.instructions).toContain('Prefer diagrams.');
        const guide = tools.readResource?.('baukasten-widgets://guide');
        expect(guide?.text).toContain('## ctx');
        expect(guide?.text).toContain('- `elkjs`: Graph layout.');
        expect(guide?.text).toContain('`ctx.actions.openFile(args)`: Opens a file in the editor.');
        expect(guide?.text).toContain('Prefer diagrams.');
    });
});

describe('the relay', () => {
    const channels = () => {
        const pair = createChannelPair();
        return {
            pair,
            host: pair.host as unknown as WidgetRelayChannel,
            view: pair.view as unknown as WidgetRelayChannel,
            addView: () => pair.addView() as unknown as WidgetRelayChannel,
        };
    };

    test('a view holds the hub’s state, and what its frames report reaches the hub', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const { host, view } = channels();
        serveWidgetHub(hub, host);
        const relayed = await connectToWidgetHub(view);

        const ready = nextReady(hub);
        const shown = hub.show({ renderer: 'form', data: { title: 'x' }, await: true });
        const id = await ready;
        await settle();
        expect(relayed.state).toEqual(hub.state);

        await expect(relayed.loadRenderer('form')).resolves.toMatchObject({ code: FORM.code });
        relayed.report(id, { type: 'rendered' });
        await relayed.setViewState(id, { zoom: 2 });
        await relayed.submit(id, { ok: true });
        await expect(shown).resolves.toMatchObject({ awaited: 'resolved', result: { ok: true } });
        await settle();
        expect(relayed.state).toEqual(hub.state);
        expect(relayed.state.widgets[0]).toMatchObject({
            status: 'rendered',
            viewState: { zoom: 2 },
            await: 'resolved',
        });
    });

    test('a hub’s error reaches the view as a rejection', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const { host, view } = channels();
        serveWidgetHub(hub, host);
        const relayed = await connectToWidgetHub(view);
        await expect(relayed.loadRenderer('nope')).rejects.toThrow('There is no renderer "nope"');
        await expect(relayed.invokeAction('x' as WidgetId, 'a', {})).rejects.toThrow(
            'There is no widget x',
        );
    });

    test('a second view, and one that connects late, see the same widgets', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const { host, view, addView } = channels();
        const first = connectToWidgetHub(view);
        serveWidgetHub(hub, host);
        const one = await first;
        const ready = nextReady(hub);
        void hub.show({ renderer: 'form', data: { title: 'x' } });
        await ready;
        const two = await connectToWidgetHub(addView());
        await settle();
        expect(one.state).toEqual(hub.state);
        expect(two.state).toEqual(hub.state);
    });

    test('when the hub stops serving, waiting calls reject', async () => {
        const hub = createMockWidgetHub({ renderers: [FORM] });
        const { host, view } = channels();
        const stop = serveWidgetHub(hub, host);
        const relayed = await connectToWidgetHub(view);
        stop();
        await settle();
        expect(relayed.connected).toBe(false);
    });
});
