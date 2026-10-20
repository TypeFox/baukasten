// A scripted ACP agent for the client's tests: `node fake-agent.mjs <mode>`.
//
//   chat     streams a message, asks to write a file, writes it if allowed
//   wait     asks permission and waits; reports how it was answered
//   crash    dies with exit code 3 when prompted, after writing to stderr
//   auth     requires sign-in: session/new answers auth_required
//   late-auth  opens a session, then asks for a sign-in when prompted
//   outside  tries to write outside the workspace, and reports the error
//   read     reads lines 2–3 of a file and reports them
//   tools-acp   takes MCP over ACP; lists the declared server's tools
//   tools-http  takes no MCP over ACP; reports the server it was given
//   modes    opens a session with two modes, and confirms a switch
//   echo     reports the prompt's block types and its text
//   elicit   asks for a tempo with a form, and reports the answer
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

const say = (conn, sessionId, text) =>
    conn.sessionUpdate({
        sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
    });

const askToWrite = (conn, sessionId) =>
    conn.requestPermission({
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

new AgentSideConnection(
    (conn) => ({
        initialize: async () => ({
            protocolVersion: PROTOCOL_VERSION,
            agentCapabilities: mode === 'tools-acp' ? { mcpCapabilities: { acp: true } } : {},
            authMethods:
                mode === 'auth'
                    ? [{ id: 'login', name: 'Log in', description: 'run fake-agent login' }]
                    : [],
        }),
        newSession: async (params) => {
            if (mode === 'auth') throw RequestError.authRequired();
            cwd = params.cwd;
            mcpServers = params.mcpServers;
            if (mode === 'modes') {
                return {
                    sessionId: 'session-1',
                    modes: {
                        currentModeId: 'ask',
                        availableModes: [
                            { id: 'ask', name: 'Ask' },
                            { id: 'code', name: 'Code' },
                        ],
                    },
                };
            }
            return { sessionId: 'session-1' };
        },
        authenticate: async () => {},
        setSessionMode: async ({ sessionId, modeId }) => {
            await conn.sessionUpdate({
                sessionId,
                update: { sessionUpdate: 'current_mode_update', currentModeId: modeId },
            });
            return {};
        },
        prompt: async ({ sessionId, prompt }) => {
            switch (mode) {
                case 'elicit': {
                    const answer = await conn.createElicitation({
                        mode: 'form',
                        sessionId,
                        message: 'Which tempo?',
                        requestedSchema: {
                            type: 'object',
                            properties: { tempo: { type: 'integer', minimum: 40 } },
                            required: ['tempo'],
                        },
                    });
                    await say(conn, sessionId, JSON.stringify(answer));
                    return { stopReason: 'end_turn' };
                }
                case 'echo': {
                    const types = prompt.map((block) => block.type).join(',');
                    const text = prompt
                        .filter((block) => block.type === 'text')
                        .map((block) => block.text)
                        .join('');
                    await say(conn, sessionId, `${types} | ${text}`);
                    return { stopReason: 'end_turn' };
                }
                case 'chat': {
                    await say(conn, sessionId, 'Hello from the fake agent.');
                    await conn.sessionUpdate({
                        sessionId,
                        update: {
                            sessionUpdate: 'tool_call',
                            toolCallId: 'call_1',
                            title: 'Write notes.txt',
                            kind: 'edit',
                            status: 'pending',
                        },
                    });
                    const { outcome } = await askToWrite(conn, sessionId);
                    if (outcome.outcome === 'selected' && outcome.optionId === 'allow') {
                        await conn.writeTextFile({
                            sessionId,
                            path: path.join(cwd, 'notes.txt'),
                            content: 'patched',
                        });
                    }
                    return { stopReason: 'end_turn' };
                }
                case 'wait': {
                    const { outcome } = await askToWrite(conn, sessionId);
                    await say(conn, sessionId, `permission: ${outcome.outcome}`);
                    return {
                        stopReason: outcome.outcome === 'cancelled' ? 'cancelled' : 'end_turn',
                    };
                }
                case 'late-auth':
                    throw RequestError.authRequired();
                case 'crash':
                    process.stderr.write('boom: the fake agent fell over\n');
                    process.exit(3);
                    break;
                case 'outside':
                    try {
                        await conn.writeTextFile({
                            sessionId,
                            path: '/tmp/outside-the-workspace.txt',
                            content: 'x',
                        });
                        await say(conn, sessionId, 'written');
                    } catch (error) {
                        await say(conn, sessionId, `refused: ${error.message}`);
                    }
                    return { stopReason: 'end_turn' };
                case 'tools-acp': {
                    const { result } = await conn.extMethod('mcp/message', {
                        serverId: mcpServers[0].serverId,
                        requestId: 'list-1',
                        method: 'tools/list',
                        params: {
                            _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' },
                        },
                    });
                    await say(conn, sessionId, result.tools.map((tool) => tool.name).join(','));
                    return { stopReason: 'end_turn' };
                }
                case 'tools-http': {
                    const [server] = mcpServers;
                    await say(
                        conn,
                        sessionId,
                        `${server.type} ${server.name} ${new URL(server.url).hostname} ${server.headers[0].name}`,
                    );
                    return { stopReason: 'end_turn' };
                }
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
            }
            return { stopReason: 'end_turn' };
        },
        cancel: async () => {},
    }),
    ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)),
);
