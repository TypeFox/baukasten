// A scripted ACP agent for the launcher's tests: `node fake-agent.mjs <mode>`.
//
//   chat     streams a message, asks to write a file, writes it if allowed
//   crash    dies with exit code 3 when prompted, after writing to stderr
//   quit     exits on its own a moment after the session opens
//   auth     requires sign-in: session/new answers auth_required
//   hang     never answers initialize
//   outside  tries to write outside the workspace, and reports the error
//   read     reads lines 2–3 of a file and reports them
//   session  reports what session/new was asked for
//   ext      takes MCP over ACP; sends mcp/message to the declared server, and
//            reports the answer and the notification that came before it
//   widgets  takes MCP over ACP and drives the widget tools served there:
//            discovers, lists, saves a renderer, shows it awaiting a submit,
//            cancels that call after its first progress, and reports it all
import { Readable, Writable } from 'node:stream';
import * as path from 'node:path';
import {
    AgentSideConnection,
    PROTOCOL_VERSION,
    RequestError,
    ndJsonStream,
} from '@agentclientprotocol/sdk';

const mode = process.argv[2];
let cwd = process.cwd();
let mcpServers = [];
let asked;
const notifications = [];

const say = (conn, sessionId, text) =>
    conn.sessionUpdate({
        sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
    });

const VERSION = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' };

/** Resolves once `check` holds, looking every few milliseconds. */
const until = async (check) => {
    while (!check()) await new Promise((resolve) => setTimeout(resolve, 5));
};

async function driveWidgets(conn) {
    const [server] = mcpServers;
    const { serverId } = server;
    let next = 0;
    const mcp = (method, params = {}, meta = {}, requestId = `r${++next}`) =>
        conn.extMethod('mcp/message', {
            serverId,
            requestId,
            method,
            params: { ...params, _meta: { ...VERSION, ...meta } },
        });
    const call = async (name, args, meta) => {
        const { result } = await mcp('tools/call', { name, arguments: args }, meta);
        return { isError: result.isError, text: result.content[0].text };
    };
    const code = async (promise) =>
        promise.then(
            (answer) => answer.error?.code,
            (error) => `outer ${error.code}`,
        );

    const discovered = (await mcp('server/discover')).result;
    const tools = (await mcp('tools/list')).result.tools.map((tool) => tool.name);
    const saved = await call('save_renderer', {
        id: 'counter',
        description: 'Shows a number.',
        kind: 'dom',
        source: 'export default { render(element: HTMLElement, data: { n: number }) { element.textContent = String(data.n); } };',
    });

    const showing = call(
        'show_widget',
        { renderer: 'counter', data: { n: 1 }, await: true },
        {
            progressToken: 'show',
        },
    );
    const progressed = () =>
        notifications.find((note) => note.params.method === 'notifications/progress');
    await until(progressed);
    await conn.extNotification('mcp/message', {
        serverId,
        requestId: `r${next}`,
        method: 'notifications/cancelled',
        params: { requestId: `r${next}`, reason: 'The user moved on.' },
    });
    const shown = await showing;

    return {
        server: server.type,
        discovered: {
            versions: discovered.supportedVersions,
            capabilities: discovered.capabilities,
            name: discovered._meta['io.modelcontextprotocol/serverInfo'].name,
            instructions: typeof discovered.instructions === 'string',
        },
        tools,
        saved: { isError: saved.isError, id: JSON.parse(saved.text).saved.id },
        progress: progressed().params,
        shown: { isError: shown.isError, ...JSON.parse(shown.text) },
        guide: (await mcp('resources/read', { uri: 'baukasten-widgets://guide' })).result
            .contents[0].mimeType,
        errors: {
            noVersion: await code(
                conn.extMethod('mcp/message', { serverId, requestId: 'x', method: 'ping' }),
            ),
            oldVersion: await code(
                mcp('ping', {}, { 'io.modelcontextprotocol/protocolVersion': '2025-06-18' }),
            ),
            unknownMethod: await code(mcp('prompts/list')),
            unknownServer: await code(
                conn.extMethod('mcp/message', {
                    serverId: 'nobody',
                    requestId: 'y',
                    method: 'ping',
                }),
            ),
            malformed: await code(conn.extMethod('mcp/message', { serverId })),
        },
    };
}

new AgentSideConnection(
    (conn) => ({
        initialize: async () => {
            if (mode === 'hang') return new Promise(() => {});
            return {
                protocolVersion: PROTOCOL_VERSION,
                agentCapabilities:
                    mode === 'ext' || mode === 'widgets' ? { mcpCapabilities: { acp: true } } : {},
                authMethods:
                    mode === 'auth'
                        ? [{ id: 'login', name: 'Log in', description: 'run fake-agent login' }]
                        : [],
            };
        },
        newSession: async (params) => {
            if (mode === 'auth') throw RequestError.authRequired();
            cwd = params.cwd;
            mcpServers = params.mcpServers;
            asked = params;
            if (mode === 'quit') setTimeout(() => process.exit(0), 50);
            return { sessionId: 'session-1' };
        },
        authenticate: async () => {},
        extNotification: async (method, params) => {
            notifications.push({ method, params });
        },
        prompt: async ({ sessionId }) => {
            switch (mode) {
                case 'chat': {
                    await say(conn, sessionId, 'Hello from the fake agent.');
                    const { outcome } = await conn.requestPermission({
                        sessionId,
                        toolCall: {
                            toolCallId: 'call_1',
                            title: 'Write notes.txt',
                            kind: 'edit',
                            status: 'pending',
                        },
                        options: [
                            { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
                            { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
                        ],
                    });
                    if (outcome.outcome === 'selected' && outcome.optionId === 'allow') {
                        await conn.writeTextFile({
                            sessionId,
                            path: path.join(cwd, 'notes.txt'),
                            content: 'patched',
                        });
                    }
                    return { stopReason: 'end_turn' };
                }
                case 'crash':
                    process.stderr.write('boom: the fake agent fell over\n');
                    process.exit(3);
                    break;
                case 'outside':
                    try {
                        await conn.writeTextFile({
                            sessionId,
                            path: path.resolve(cwd, '..', 'outside-the-workspace.txt'),
                            content: 'x',
                        });
                        await say(conn, sessionId, 'written');
                    } catch (error) {
                        await say(conn, sessionId, `refused: ${error.message}`);
                    }
                    return { stopReason: 'end_turn' };
                case 'read': {
                    const { content } = await conn.readTextFile({
                        sessionId,
                        path: path.join(cwd, 'lines.txt'),
                        line: 2,
                        limit: 2,
                    });
                    await say(conn, sessionId, content);
                    return { stopReason: 'end_turn' };
                }
                case 'session':
                    await say(conn, sessionId, JSON.stringify(asked));
                    return { stopReason: 'end_turn' };
                case 'ext': {
                    const [server] = mcpServers;
                    const answer = await conn.extMethod('mcp/message', {
                        serverId: server.serverId,
                        method: 'tools/list',
                    });
                    let unknown;
                    try {
                        await conn.extMethod('unknown/method', {});
                    } catch (error) {
                        unknown = error.code;
                    }
                    await say(
                        conn,
                        sessionId,
                        JSON.stringify({ server, answer, notifications, unknown }),
                    );
                    return { stopReason: 'end_turn' };
                }
                case 'widgets':
                    await say(conn, sessionId, JSON.stringify(await driveWidgets(conn)));
                    return { stopReason: 'end_turn' };
            }
            return { stopReason: 'end_turn' };
        },
        cancel: async () => {},
    }),
    ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
);
