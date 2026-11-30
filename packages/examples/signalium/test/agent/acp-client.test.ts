import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
    AgentSessionEvent,
    AgentStatus,
    ApprovalRequest,
    InputRequest,
    PromptAttachment,
    PromptValue,
    TurnStopReason,
} from 'baukasten-ui/agent/session';
import { createAcpConnection } from 'baukasten-ui/agent/acp';
import { describe, expect, test } from 'vitest';
import { AcpAgent, type AcpHost, type AgentCommand } from '../../src/extension/agent/acp-client.js';
import type { ToolsTransport } from '../../src/protocol/agent.js';
import { SignaliumTools } from '../../src/tools/signalium-tools.js';

const FAKE_AGENT = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));

function fake(mode: string): AgentCommand {
    return { label: 'Fake', command: process.execPath, args: [FAKE_AGENT, mode] };
}

const workspace = () => mkdtempSync(path.join(tmpdir(), 'signalium-acp-'));

const text = (value: string): PromptValue => [{ type: 'text', text: value }];

/**
 * The client wired as the chat panel wires it: the agent's session goes to
 * `createAcpConnection`, which sends back through the agent's port. Records
 * what the connection reports, and answers what the agent asks as told.
 */
function wired(
    options: {
        readonly onApproval?: (request: ApprovalRequest, acp: Connection) => void;
        readonly onInput?: (request: InputRequest, acp: Connection) => void;
    } = {},
) {
    const events: AgentSessionEvent[] = [];
    const writes: { file: string; content: string }[] = [];
    const transports: ToolsTransport[] = [];
    const files = new Map<string, string>();
    let agent: AcpAgent | undefined;

    const acp = createAcpConnection({ port: () => agent?.port, agent: 'Fake' });
    acp.subscribe((event) => {
        events.push(event);
        if (event.type !== 'transcript') return;
        const { action } = event;
        if (action.type === 'agent/approval') options.onApproval?.(action.request, acp);
        if (action.type === 'agent/input-required') {
            for (const request of action.requests) options.onInput?.(request, acp);
        }
    });
    const host: AcpHost = {
        onStatus: (status) => acp.reportStatus(status),
        session: acp,
        onSession: (opened, capabilities) => acp.sessionOpened(opened, capabilities),
        onTools: (transport) => transports.push(transport),
        readTextFile: async (file) => files.get(file) ?? '',
        writeTextFile: async (file, content) => {
            writes.push({ file, content });
        },
    };

    const transcript = () =>
        events.flatMap((event) => (event.type === 'transcript' ? [event.action] : []));

    return {
        acp,
        writes,
        files,
        transports,
        async start(mode: string, cwd = workspace(), tools?: SignaliumTools) {
            agent = await AcpAgent.start(fake(mode), cwd, host, tools);
            return agent;
        },
        /** Sends a prompt and resolves with why its turn ended. */
        async turn(
            prompt: PromptValue,
            attachments: readonly PromptAttachment[] = [],
        ): Promise<TurnStopReason> {
            const ended = new Promise<TurnStopReason>((resolve) => {
                const stop = acp.subscribe((event) => {
                    if (event.type !== 'turn-end') return;
                    stop();
                    resolve(event.reason);
                });
            });
            await acp.sendPrompt(prompt, attachments);
            return ended;
        },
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
        forms: () =>
            transcript().flatMap((action) =>
                action.type === 'agent/input-required' ? action.requests : [],
            ),
        modes: () => events.flatMap((event) => (event.type === 'modes' ? [event.modes] : [])),
        dispose: () => agent?.dispose(),
    };
}

type Connection = ReturnType<typeof createAcpConnection>;

const states = (statuses: readonly AgentStatus[]) => statuses.map((status) => status.state);

describe('AcpAgent', () => {
    test('runs a whole turn: streams, asks, writes through the host, and ends', async () => {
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
        session.dispose();

        expect(session.texts()).toEqual(['Hello from the fake agent.']);
        expect(session.approvals()[0].title).toBe('Write notes.txt');
        expect(session.writes).toEqual([{ file: path.join(cwd, 'notes.txt'), content: 'patched' }]);
        // The client says starting and ready; the connection, working.
        expect(states(session.statuses())).toEqual([
            'stopped',
            'starting',
            'ready',
            'working',
            'ready',
        ]);
    });

    test('says so when the agent is not installed', async () => {
        const session = wired();
        const missing = { label: 'Missing', command: 'no-such-agent-signalium', args: [] };
        const host = {
            onStatus: (status: AgentStatus) => session.acp.reportStatus(status),
            session: session.acp,
            onSession: () => undefined,
            readTextFile: async () => '',
            writeTextFile: async () => undefined,
        };

        await expect(AcpAgent.start(missing, workspace(), host)).rejects.toThrow(
            "Couldn't run 'no-such-agent-signalium': it isn't installed or isn't on the PATH.",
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

    test('says so when the agent asks for a sign-in only once prompted', async () => {
        const session = wired();
        await session.start('late-auth');

        // The prompt is what failed: the composer marks it so and offers it back.
        await expect(session.acp.sendPrompt(text('Hello?'), [])).rejects.toThrow(
            'Fake needs you to sign in first.',
        );
        // Failed, and not reported ready again after the failed turn.
        expect(session.statuses().at(-1)).toMatchObject({ state: 'failed', reason: 'sign-in' });
        session.dispose();
    });

    test('reports a crash with what the agent wrote, rather than hanging', async () => {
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

    test('cancel answers the open permission request as cancelled and ends the turn', async () => {
        const session = wired();
        await session.start('wait');

        const turn = session.turn(text('Wait for me.'));
        await expect.poll(() => session.approvals().length).toBe(1);
        session.acp.cancel();

        await expect(turn).resolves.toBe('cancelled');
        expect(session.texts()).toEqual(['permission: cancelled']);
        session.dispose();
    });

    test('refuses writes outside the workspace without asking the host', async () => {
        const session = wired();
        await session.start('outside');

        await session.turn(text('Write somewhere else.'));
        session.dispose();

        expect(session.writes).toEqual([]);
        expect(session.texts()[0]).toMatch(/^refused: /);
    });

    test('reads the lines the agent asks for', async () => {
        const cwd = workspace();
        const session = wired();
        session.files.set(path.join(cwd, 'lines.txt'), 'one\ntwo\nthree\nfour');
        writeFileSync(path.join(cwd, 'lines.txt'), 'unused: the host is asked, not the disk');
        await session.start('read', cwd);

        await session.turn(text('Read it.'));
        session.dispose();

        expect(session.texts()).toEqual(['two\nthree']);
    });

    describe('offers the Signalium tools', () => {
        const signalium = () =>
            new SignaliumTools(
                {
                    current: async () => undefined,
                    read: async () => {
                        throw new Error('no files');
                    },
                    render: async () => {
                        throw new Error('no renders');
                    },
                    play: async () => 'not here',
                    stop: async () => {},
                },
                { language: '', presets: {} },
            );

        test('over the ACP connection when the agent takes MCP that way', async () => {
            const session = wired();
            await session.start('tools-acp', workspace(), signalium());
            await session.turn(text('List the tools.'));
            session.dispose();

            expect(session.transports).toEqual([
                { transport: 'acp', serverId: expect.stringMatching(/^signalium:/) },
            ]);
            expect(session.texts()).toEqual([
                'validate,list_modules,describe_patch,render,start_patch,play,stop',
            ]);
        });

        test('over loopback HTTP, with a token, when it does not', async () => {
            const session = wired();
            await session.start('tools-http', workspace(), signalium());
            await session.turn(text('Which server?'));
            session.dispose();

            expect(session.transports).toEqual([
                { transport: 'http', url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:/) },
            ]);
            expect(session.texts()).toEqual(['http signalium 127.0.0.1 Authorization']);
        });
    });

    test('reports the session modes and switches between them', async () => {
        const session = wired();
        await session.start('modes');
        expect(session.modes().at(-1)).toEqual({
            available: [
                { id: 'ask', name: 'Ask' },
                { id: 'code', name: 'Code' },
            ],
            current: 'ask',
        });

        session.acp.setMode('code');
        await expect.poll(() => session.modes().at(-1)?.current).toBe('code');
        session.dispose();
    });

    test('keeps the prompt to what the agent said it takes', async () => {
        const session = wired();
        // The fake agent declares no embeddedContext, so an embedded file
        // goes as text.
        await session.start('echo');
        await session.turn(text('Look at this.'), [
            {
                id: 'a1',
                kind: 'text',
                name: 'x.sig',
                contents: { uri: 'signalium://presets/x', text: 'tempo 90' },
            },
        ]);
        session.dispose();
        expect(session.texts()).toEqual([
            'text,text | Look at this.signalium://presets/x:\ntempo 90',
        ]);
    });

    test('relays a form to the host and returns its answer', async () => {
        const session = wired({
            onInput: (request, acp) =>
                acp.answerInput({ key: request.key, action: 'accept', content: { tempo: 128 } }),
        });
        await session.start('elicit');
        await session.turn(text('Ask me.'));
        session.dispose();
        expect(session.forms()[0]).toMatchObject({ kind: 'form', message: 'Which tempo?' });
        expect(JSON.parse(session.texts()[0])).toEqual({
            action: 'accept',
            content: { tempo: 128 },
        });
    });

    test('answers an open form as cancelled when the turn is cancelled', async () => {
        const session = wired({ onInput: (_request, acp) => acp.cancel() });
        await session.start('elicit');
        await session.turn(text('Ask me.'));
        session.dispose();
        expect(JSON.parse(session.texts()[0])).toEqual({ action: 'cancel' });
    });
});
