// @vitest-environment node
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import type {
    AgentSessionEvent,
    AgentStatus,
    ApprovalRequest,
    PromptValue,
    TurnStopReason,
} from '../../session';
import { createAcpConnection, type AcpConnection } from '../connection';
import { createAcpAgent, type AcpAgent } from './agent';
import {
    spawnAcpAgent,
    type AcpAgentCommand,
    type AcpAgentProcess,
    type SpawnAcpAgentOptions,
} from './spawn';

const FAKE_AGENT = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));

function fake(mode: string): AcpAgentCommand {
    return { label: 'Fake', command: process.execPath, args: [FAKE_AGENT, mode] };
}

const workspace = () => mkdtempSync(path.join(tmpdir(), 'baukasten-acp-'));

const text = (value: string): PromptValue => [{ type: 'text', text: value }];

const states = (statuses: readonly AgentStatus[]) => statuses.map((status) => status.state);

/** What a connection reported, read back as a test asks for it. */
function recorded(acp: AcpConnection) {
    const events: AgentSessionEvent[] = [];
    acp.subscribe((event) => events.push(event));
    const transcript = () =>
        events.flatMap((event) => (event.type === 'transcript' ? [event.action] : []));
    return {
        statuses: () => events.flatMap((event) => (event.type === 'status' ? [event.status] : [])),
        texts: () =>
            transcript().flatMap((action) =>
                action.type === 'agent/message-chunk' && action.role !== 'system'
                    ? [action.text]
                    : [],
            ),
        approvals: () =>
            transcript().flatMap((action) =>
                action.type === 'agent/approval' ? [action.request] : [],
            ),
        /** Sends a prompt and resolves with why its turn ended. */
        async turn(prompt: PromptValue): Promise<TurnStopReason> {
            const ended = new Promise<TurnStopReason>((resolve) => {
                const stop = acp.subscribe((event) => {
                    if (event.type !== 'turn-end') return;
                    stop();
                    resolve(event.reason);
                });
            });
            await acp.sendPrompt(prompt, []);
            return ended;
        },
    };
}

/** Everything spawned, disposed after each test whatever it did. */
const spawned: { dispose(): void }[] = [];
afterEach(() => {
    for (const agent of spawned.splice(0)) agent.dispose();
});

/**
 * The launcher wired as an application wires it: the agent's session goes to
 * `createAcpConnection`, which sends back through the agent's port. Answers
 * what the agent asks as told, and keeps the files in memory.
 */
function wired(
    options: {
        readonly onApproval?: (request: ApprovalRequest, acp: AcpConnection) => void;
    } & Partial<SpawnAcpAgentOptions> = {},
) {
    const writes: { file: string; content: string }[] = [];
    const files = new Map<string, string>();
    let agent: AcpAgentProcess | undefined;

    const acp = createAcpConnection({ port: () => agent?.port, agent: 'Fake' });
    const record = recorded(acp);
    acp.subscribe((event) => {
        if (event.type === 'transcript' && event.action.type === 'agent/approval') {
            options.onApproval?.(event.action.request, acp);
        }
    });

    return {
        acp,
        writes,
        files,
        ...record,
        async start(mode: string, cwd = workspace()) {
            agent = await spawnAcpAgent({
                command: fake(mode),
                cwd,
                session: acp,
                files: {
                    readTextFile: async (file) => files.get(file) ?? '',
                    writeTextFile: async (file, content) => {
                        writes.push({ file, content });
                    },
                },
                ...options,
            });
            spawned.push(agent);
            return agent;
        },
    };
}

describe('spawnAcpAgent', () => {
    test('starts the agent and opens a session, reporting starting and then ready', async () => {
        const session = wired();
        await session.start('chat');

        expect(states(session.statuses())).toEqual(['stopped', 'starting', 'ready']);
        expect(session.statuses().at(-1)).toEqual({ state: 'ready', agent: 'Fake' });
    });

    test('runs a turn: streams, asks for permission, writes through the app, and ends', async () => {
        const cwd = workspace();
        const session = wired({
            onApproval: (request, acp) =>
                acp.answerApproval(request.id, {
                    optionId: 'allow',
                    outcome: 'allow',
                    scope: { level: 'once' },
                }),
        });
        await session.start('chat', cwd);

        await expect(session.turn(text('Write the notes.'))).resolves.toBe('done');

        expect(session.texts()).toEqual(['Hello from the fake agent.']);
        expect(session.approvals()).toHaveLength(1);
        expect(session.approvals()[0].title).toBe('Write notes.txt');
        expect(session.writes).toEqual([{ file: path.join(cwd, 'notes.txt'), content: 'patched' }]);
        // The launcher says starting and ready; the connection, working.
        expect(states(session.statuses())).toEqual([
            'stopped',
            'starting',
            'ready',
            'working',
            'ready',
        ]);
    });

    test('a permission request waits for the app, and a denial writes nothing', async () => {
        const session = wired({
            onApproval: (request, acp) =>
                setTimeout(
                    () =>
                        acp.answerApproval(request.id, {
                            optionId: 'reject',
                            outcome: 'deny',
                            scope: { level: 'once' },
                        }),
                    20,
                ),
        });
        await session.start('chat');

        await expect(session.turn(text('Write the notes.'))).resolves.toBe('done');
        expect(session.approvals()[0]).toMatchObject({ title: 'Write notes.txt' });
        expect(session.writes).toEqual([]);
    });

    test('says so when the agent is not installed', async () => {
        const session = wired({
            command: { label: 'Missing', command: 'no-such-agent-baukasten' },
        });

        await expect(session.start('chat')).rejects.toThrow(
            "Couldn't run 'no-such-agent-baukasten': it isn't installed or isn't on the PATH.",
        );
        expect(session.statuses().at(-1)).toMatchObject({
            state: 'failed',
            agent: 'Missing',
            reason: 'not-installed',
        });
    });

    test('says how to sign in when the agent needs it', async () => {
        const session = wired();

        await expect(session.start('auth')).rejects.toThrow(
            'Fake needs you to sign in first: Log in (run fake-agent login).',
        );
        expect(session.statuses().at(-1)).toMatchObject({ state: 'failed', reason: 'sign-in' });
    });

    test('gives up on an agent that never answers', async () => {
        const session = wired({ startTimeoutMs: 200 });

        await expect(session.start('hang')).rejects.toThrow(
            "Fake didn't answer within 0.2 seconds.",
        );
        expect(session.statuses().at(-1)).toMatchObject({ state: 'failed', reason: 'timeout' });
    });

    test('reports a crash mid-turn with what the agent wrote, rather than hanging', async () => {
        const session = wired();
        await session.start('crash');

        await expect(session.acp.sendPrompt(text('Hello?'), [])).rejects.toThrow(
            'Fake stopped (exit code 3).',
        );
        expect(session.statuses().at(-1)).toMatchObject({
            state: 'failed',
            message: 'Fake stopped (exit code 3).',
            detail: 'boom: the fake agent fell over',
            reason: 'stopped',
        });
    });

    test('reports an agent that exits on its own between turns', async () => {
        const session = wired();
        await session.start('quit');

        await expect.poll(() => session.statuses().at(-1)?.state).toBe('failed');
        expect(session.statuses().at(-1)).toMatchObject({
            message: 'Fake stopped (exit code 0).',
            reason: 'stopped',
        });
    });

    test('dispose stops the agent and runs the cleanups, and reports nothing', async () => {
        let cleanups = 0;
        const session = wired({
            mcpServers: ({ onDispose }) => {
                onDispose(() => cleanups++);
                return [];
            },
        });
        const agent = await session.start('chat');

        agent.dispose();
        agent.dispose();

        expect(cleanups).toBe(1);
        await expect(
            agent.port.prompt({ sessionId: 'session-1', prompt: [{ type: 'text', text: 'Hi' }] }),
        ).rejects.toThrow(/^Fake stopped/);
        expect(states(session.statuses())).toEqual(['stopped', 'starting', 'ready']);
    });

    test('refuses writes outside the workspace without asking the app', async () => {
        const session = wired();
        await session.start('outside');

        await session.turn(text('Write somewhere else.'));

        expect(session.writes).toEqual([]);
        expect(session.texts()[0]).toMatch(/^refused: /);
    });

    test('reads the lines the agent asks for, from the app', async () => {
        const cwd = workspace();
        const session = wired();
        session.files.set(path.join(cwd, 'lines.txt'), 'one\ntwo\nthree\nfour');
        await session.start('read', cwd);

        await session.turn(text('Read it.'));

        expect(session.texts()).toEqual(['two\nthree']);
    });

    test('declares the app’s MCP servers, and routes extension methods and notifications', async () => {
        const session = wired({
            mcpServers: ({ mcpCapabilities, notify }) => {
                server.notify = notify;
                return mcpCapabilities.acp
                    ? [{ type: 'acp', name: 'tools', serverId: 'tools-1' }]
                    : [];
            },
            extMethod: (method, params) => {
                if (method !== 'mcp/message') return undefined;
                server.notify?.('mcp/message', { progress: 'listing' });
                return { echoed: params.method };
            },
        });
        const server: { notify?: (method: string, params?: unknown) => void } = {};
        await session.start('ext');

        await session.turn(text('Use the tools.'));

        expect(JSON.parse(session.texts()[0])).toEqual({
            server: { type: 'acp', name: 'tools', serverId: 'tools-1' },
            answer: { echoed: 'tools/list' },
            notifications: [{ method: 'mcp/message', params: { progress: 'listing' } }],
            // JSON-RPC's "method not found", for a method the app doesn't answer.
            unknown: -32601,
        });
    });

    test('shows the app every message on the connection', async () => {
        const traffic: { direction: string; method?: string }[] = [];
        const session = wired({
            onTraffic: (direction, message) =>
                traffic.push({ direction, method: (message as { method?: string }).method }),
        });
        await session.start('chat');

        expect(traffic).toContainEqual({ direction: 'outgoing', method: 'initialize' });
        expect(traffic).toContainEqual({ direction: 'outgoing', method: 'session/new' });
        expect(traffic.filter((message) => message.direction === 'incoming')).toHaveLength(2);
    });
});

describe('sessionMeta', () => {
    const sessionMeta = {
        systemPrompt: { append: 'Be brief.' },
        claudeCode: { options: { maxTurns: 3 } },
    };

    test('is sent as the _meta of session/new', async () => {
        const session = wired({ sessionMeta });
        await session.start('session');
        await session.turn(text('What were you asked for?'));

        expect(JSON.parse(session.texts().join(''))).toMatchObject({ _meta: sessionMeta });
    });

    test('is left out when there is none', async () => {
        const session = wired();
        await session.start('session');
        await session.turn(text('What were you asked for?'));

        expect(Object.keys(JSON.parse(session.texts().join(''))).sort()).toEqual([
            'cwd',
            'mcpServers',
        ]);
    });

    test('goes through createAcpAgent', async () => {
        const agent = createAcpAgent({ command: fake('session'), cwd: workspace(), sessionMeta });
        spawned.push({ dispose: agent.stop });
        const session = recorded(agent.connection);
        await agent.start();
        await session.turn(text('What were you asked for?'));

        expect(JSON.parse(session.texts().join(''))).toMatchObject({ _meta: sessionMeta });
    });
});

describe('createAcpAgent', () => {
    function created(mode: string) {
        const agent: AcpAgent = createAcpAgent({
            command: fake(mode),
            cwd: workspace(),
            files: {
                readTextFile: async () => 'one\ntwo\nthree',
                writeTextFile: async () => undefined,
            },
        });
        spawned.push({ dispose: agent.stop });
        return { agent, ...recorded(agent.connection) };
    }

    test('starts the agent behind its connection, and a prompt goes the whole way', async () => {
        const session = created('read');
        await session.agent.start();

        await expect(session.turn(text('Read it.'))).resolves.toBe('done');
        expect(session.texts()).toEqual(['two\nthree']);
        expect(states(session.statuses())).toEqual([
            'stopped',
            'starting',
            'ready',
            'working',
            'ready',
        ]);
    });

    test('a failed agent is started again through its connection', async () => {
        const session = created('crash');
        await session.agent.start();
        await expect(session.agent.connection.sendPrompt(text('Hello?'), [])).rejects.toThrow(
            'Fake stopped (exit code 3).',
        );

        // What a failure banner's retry calls.
        session.agent.connection.start?.();

        await expect
            .poll(() => states(session.statuses()).slice(-2))
            .toEqual(['starting', 'ready']);
    });

    test('stop reports the agent stopped, and abandons a start under way', async () => {
        const session = created('chat');
        const starting = session.agent.start();
        session.agent.stop();

        await expect(starting).rejects.toThrow('Fake was stopped before it was ready.');
        expect(session.statuses().at(-1)).toEqual({ state: 'stopped' });
        expect(states(session.statuses())).not.toContain('ready');
    });
});
