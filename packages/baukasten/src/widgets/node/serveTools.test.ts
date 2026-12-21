// @vitest-environment node
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, test } from 'vitest';
import { createAcpConnection } from '../../agent/acp/connection';
import { spawnAcpAgent, type AcpAgentProcess } from '../../agent/acp/node/spawn';
import { createWidgetHub, type WidgetHub } from '../createWidgetHub';
import { WIDGET_GUIDE_URI } from '../instructions';
import { widgetTools } from '../tools';
import { createFileRendererStore } from './fileStore';
import { serveToolsOverHttp, type HttpToolEndpoint } from './mcpHttp';
import { serveTools, type ToolServerDeclaration, type ToolTransport } from './serveTools';

const FAKE_AGENT = fileURLToPath(new URL('../../agent/acp/node/fake-agent.mjs', import.meta.url));
const COUNTER = {
    id: 'counter',
    description: 'Shows a number.',
    kind: 'dom',
    source: 'export default { render(element: HTMLElement, data: { n: number }) { element.textContent = String(data.n); } };',
};

const temporary = () => mkdtempSync(path.join(tmpdir(), 'baukasten-widgets-'));

/** Everything started, stopped after each test whatever it did. */
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function hubIn(dir: string, keepaliveMs = 20): WidgetHub {
    const store = createFileRendererStore(dir);
    const hub = createWidgetHub({ store, limits: { keepaliveMs } });
    cleanups.push(
        () => store.dispose(),
        () => hub.dispose(),
    );
    return hub;
}

/** Stands in for a view: reports every widget rendered as soon as it may boot. */
function renderEveryWidget(hub: WidgetHub): void {
    cleanups.push(
        hub.subscribe((update) => {
            if (update.type === 'permissions') hub.report(update.id, { type: 'rendered' });
        }),
    );
}

/** Starts the fake agent in `mode` with the tools served by `serve`, and runs one turn. */
async function runFakeAgent(
    mode: string,
    serve: Pick<ReturnType<typeof serveTools>, 'mcpServers' | 'extMethod' | 'extNotification'>,
): Promise<{ agent: AcpAgentProcess; turn: () => Promise<string> }> {
    const running: { agent?: AcpAgentProcess } = {};
    const acp = createAcpConnection({ port: () => running.agent?.port, agent: 'Fake' });
    const texts: string[] = [];
    acp.subscribe((event) => {
        if (
            event.type === 'transcript' &&
            event.action.type === 'agent/message-chunk' &&
            event.action.role !== 'system'
        ) {
            texts.push(event.action.text);
        }
    });
    const agent = await spawnAcpAgent({
        command: { label: 'Fake', command: process.execPath, args: [FAKE_AGENT, mode] },
        cwd: temporary(),
        session: acp,
        mcpServers: serve.mcpServers,
        extMethod: serve.extMethod,
        extNotification: serve.extNotification,
    });
    running.agent = agent;
    cleanups.push(() => agent.dispose());
    return {
        agent,
        async turn() {
            const ended = new Promise<void>((resolve) => {
                const stop = acp.subscribe((event) => {
                    if (event.type !== 'turn-end') return;
                    stop();
                    resolve();
                });
            });
            await acp.sendPrompt([{ type: 'text', text: 'Show me something.' }], []);
            await ended;
            return texts.join('');
        },
    };
}

describe('serveTools over the ACP connection', () => {
    test('an agent drives the widget tools through mcp/message, with progress and cancellation', async () => {
        const dir = temporary();
        const hub = hubIn(dir);
        renderEveryWidget(hub);
        const served: ToolTransport[] = [];
        const tools = serveTools([widgetTools(hub)], {
            onServe: (transport) => served.push(transport),
        });
        cleanups.push(() => tools.close());

        const { turn } = await runFakeAgent('widgets', tools);
        const report = JSON.parse(await turn());

        expect(served).toEqual(['acp']);
        expect(report).toEqual({
            server: 'acp',
            discovered: {
                versions: ['2026-07-28'],
                capabilities: { tools: {}, resources: {} },
                name: 'widgets',
                instructions: true,
            },
            tools: [
                'list_renderers',
                'get_renderer',
                'save_renderer',
                'show_widget',
                'update_widget',
            ],
            saved: { isError: false, id: 'counter' },
            // For the call it belongs to, on the server it came from.
            progress: {
                serverId: expect.stringMatching(/^widgets:/),
                requestId: 'r4',
                method: 'notifications/progress',
                params: {
                    progressToken: 'show',
                    progress: 1,
                    message: `Waiting on widget ${hub.state.widgets[0].id}`,
                },
            },
            shown: {
                isError: false,
                widgetId: hub.state.widgets[0].id,
                status: 'rendered',
                awaited: 'detached',
            },
            guide: 'text/markdown',
            errors: {
                // Inside the answer: MCP's own errors.
                noVersion: -32602,
                oldVersion: -32022,
                unknownMethod: -32601,
                // The binding's, as the ACP request's error.
                unknownServer: 'outer -33001',
                malformed: 'outer -32602',
            },
        });
        expect(hub.state.widgets[0].await).toBe('detached');

        const saved = path.join(dir, 'counter');
        expect(JSON.parse(readFileSync(path.join(saved, 'manifest.json'), 'utf8'))).toMatchObject({
            id: 'counter',
            kind: 'dom',
            origin: 'agent',
        });
        expect(readFileSync(path.join(saved, 'index.tsx'), 'utf8')).toBe(COUNTER.source);
        expect(readFileSync(path.join(saved, 'index.js'), 'utf8')).not.toContain(': HTMLElement');
    });

    test('an agent that can’t take MCP over ACP gets a loopback endpoint, closed with the agent', async () => {
        const hub = hubIn(temporary());
        const served: [ToolTransport, readonly ToolServerDeclaration[]][] = [];
        const tools = serveTools([widgetTools(hub)], {
            onServe: (transport, servers) => served.push([transport, servers]),
        });
        cleanups.push(() => tools.close());

        const { agent } = await runFakeAgent('chat', tools);

        expect(served).toEqual([
            [
                'http',
                [
                    {
                        type: 'http',
                        name: 'widgets',
                        url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/),
                        headers: [
                            {
                                name: 'Authorization',
                                value: expect.stringMatching(/^Bearer \w{48}$/),
                            },
                        ],
                    },
                ],
            ],
        ]);
        expect(tools.endpoints()).toHaveLength(1);
        agent.dispose();
        expect(tools.endpoints()).toEqual([]);
    });

    test('transport acp refuses an agent that can’t take it', async () => {
        const tools = serveTools([widgetTools(hubIn(temporary()))], { transport: 'acp' });
        await expect(runFakeAgent('chat', tools)).rejects.toThrow(
            'The agent cannot take MCP servers over its ACP connection.',
        );
    });

    test('other extension methods are left to the application', () => {
        const tools = serveTools([widgetTools(hubIn(temporary()))]);
        expect(tools.extMethod('acme/thing', {})).toBeUndefined();
    });
});

describe('serveToolsOverHttp', () => {
    async function connect(endpoint: HttpToolEndpoint): Promise<Client> {
        const client = new Client({ name: 'test-agent', version: '1.0.0' });
        await client.connect(
            new StreamableHTTPClientTransport(new URL(endpoint.url), {
                requestInit: {
                    headers: Object.fromEntries(
                        endpoint.headers.map(({ name, value }) => [name, value]),
                    ),
                },
            }),
        );
        cleanups.push(() => client.close());
        return client;
    }

    const parse = (result: Awaited<ReturnType<Client['callTool']>>) =>
        JSON.parse((result.content as { text: string }[])[0].text);

    test('serves the widget tools to an MCP client: save, show awaiting a submit, the guide', async () => {
        const hub = hubIn(temporary());
        renderEveryWidget(hub);
        const endpoint = await serveToolsOverHttp(widgetTools(hub));
        cleanups.push(() => endpoint.close());
        const client = await connect(endpoint);

        expect(client.getInstructions()).toContain('save_renderer');
        expect((await client.listTools()).tools.map((tool) => tool.name)).toContain('show_widget');
        expect(endpoint.clients()).toEqual([
            { name: 'test-agent', version: '1.0.0', protocolVersion: expect.any(String) },
        ]);

        const saved = await client.callTool({ name: 'save_renderer', arguments: COUNTER });
        expect(saved.isError).toBe(false);

        const progress: unknown[] = [];
        const shown = client.callTool(
            {
                name: 'show_widget',
                arguments: { renderer: 'counter', data: { n: 2 }, await: true },
            },
            undefined,
            { onprogress: (update) => progress.push(update), resetTimeoutOnProgress: true },
        );
        while (progress.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
        await hub.submit(hub.state.widgets[0].id, { picked: 2 });

        expect(parse(await shown)).toEqual({
            widgetId: hub.state.widgets[0].id,
            status: 'rendered',
            awaited: 'resolved',
            result: { picked: 2 },
        });
        expect(progress[0]).toMatchObject({
            progress: 1,
            message: expect.stringContaining('Waiting'),
        });

        const guide = await client.readResource({ uri: WIDGET_GUIDE_URI });
        expect(guide.contents[0]).toMatchObject({
            uri: WIDGET_GUIDE_URI,
            mimeType: 'text/markdown',
        });
    });

    test('a cancelled call detaches the widget', async () => {
        const hub = hubIn(temporary());
        renderEveryWidget(hub);
        const endpoint = await serveToolsOverHttp(widgetTools(hub));
        cleanups.push(() => endpoint.close());
        const client = await connect(endpoint);
        await client.callTool({ name: 'save_renderer', arguments: COUNTER });

        const controller = new AbortController();
        const progress: unknown[] = [];
        const shown = client.callTool(
            {
                name: 'show_widget',
                arguments: { renderer: 'counter', data: { n: 3 }, await: true },
            },
            undefined,
            { signal: controller.signal, onprogress: (update) => progress.push(update) },
        );
        while (progress.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
        controller.abort();

        await expect(shown).rejects.toThrow();
        await expect.poll(() => hub.state.widgets[0].await).toBe('detached');
    });

    test('refuses a request without the token, from a browser, or without a session', async () => {
        const endpoint = await serveToolsOverHttp(widgetTools(hubIn(temporary())));
        cleanups.push(() => endpoint.close());
        const authorization = endpoint.headers[0].value;
        const post = (headers: Record<string, string>) =>
            fetch(endpoint.url, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    accept: 'application/json, text/event-stream',
                    ...headers,
                },
                body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
            }).then((response) => response.status);

        expect(await post({})).toBe(401);
        expect(await post({ authorization: 'Bearer nope' })).toBe(401);
        expect(await post({ authorization, origin: 'https://evil.example' })).toBe(403);
        expect(await post({ authorization })).toBe(400);
        expect(await post({ authorization, 'mcp-session-id': 'made-up' })).toBe(404);
    });

    test('closing stops the endpoint', async () => {
        const endpoint = await serveToolsOverHttp(widgetTools(hubIn(temporary())));
        await endpoint.close();
        await expect(fetch(endpoint.url)).rejects.toThrow();
    });
});
