import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
    ContentBlock,
    CreateElicitationRequest,
    RequestPermissionRequest,
    SessionModeState,
    SessionNotification,
} from '@agentclientprotocol/sdk';
import { describe, expect, test } from 'vitest';
import { AcpAgent, type AcpHost, type AgentCommand } from '../../src/extension/agent/acp-client.js';
import type { AgentState, ToolsTransport } from '../../src/protocol/agent.js';
import { SignaliumTools } from '../../src/tools/signalium-tools.js';

const FAKE_AGENT = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));

function fake(mode: string): AgentCommand {
    return { label: 'Fake', command: process.execPath, args: [FAKE_AGENT, mode] };
}

/** A host that records everything and answers permissions as told. */
function recordingHost(
    answer?: (requestId: string, agent: () => AcpAgent) => void,
    answerForm?: (requestId: string, agent: () => AcpAgent) => void,
) {
    const states: AgentState[] = [];
    const texts: string[] = [];
    const permissions: RequestPermissionRequest[] = [];
    const writes: { file: string; content: string }[] = [];
    const transports: ToolsTransport[] = [];
    const sessions: (SessionModeState | undefined)[] = [];
    const forms: CreateElicitationRequest[] = [];
    const modeUpdates: string[] = [];
    let agent: AcpAgent | undefined;
    const files = new Map<string, string>();
    const host: AcpHost = {
        onState: (state) => states.push(state),
        onUpdate: ({ update }: SessionNotification) => {
            if (update.sessionUpdate === 'current_mode_update')
                modeUpdates.push(update.currentModeId);
            if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
                texts.push(update.content.text);
            }
        },
        onPermission: (requestId, request) => {
            permissions.push(request);
            answer?.(requestId, () => agent!);
        },
        onTools: (transport) => transports.push(transport),
        onSession: (modes) => sessions.push(modes),
        onElicitation: (requestId, request) => {
            forms.push(request);
            answerForm?.(requestId, () => agent!);
        },
        readTextFile: async (file) => files.get(file) ?? '',
        writeTextFile: async (file, content) => {
            writes.push({ file, content });
        },
    };
    return {
        host,
        states,
        texts,
        permissions,
        writes,
        files,
        transports,
        sessions,
        modeUpdates,
        forms,
        attach: (started: AcpAgent) => (agent = started),
    };
}

const text = (value: string): ContentBlock[] => [{ type: 'text', text: value }];

const workspace = () => mkdtempSync(path.join(tmpdir(), 'signalium-acp-'));

describe('AcpAgent', () => {
    test('runs a whole turn: streams, asks, writes through the host, and ends', async () => {
        const cwd = workspace();
        const recorded = recordingHost((requestId, agent) =>
            agent().answerPermission(requestId, {
                outcome: { outcome: 'selected', optionId: 'allow' },
            }),
        );
        const agent = recorded.attach(await AcpAgent.start(fake('chat'), cwd, recorded.host));

        await expect(agent.prompt(text('Write the notes.'))).resolves.toBe('end_turn');
        agent.dispose();

        expect(recorded.texts).toEqual(['Hello from the fake agent.']);
        expect(recorded.permissions[0].toolCall.title).toBe('Write notes.txt');
        expect(recorded.writes).toEqual([
            { file: path.join(cwd, 'notes.txt'), content: 'patched' },
        ]);
        expect(recorded.states.map((state) => state.state)).toEqual([
            'starting',
            'ready',
            'working',
            'ready',
        ]);
    });

    test('says so when the agent is not installed', async () => {
        const recorded = recordingHost();
        const missing = { label: 'Missing', command: 'no-such-agent-signalium', args: [] };

        await expect(AcpAgent.start(missing, workspace(), recorded.host)).rejects.toThrow(
            "Couldn't run 'no-such-agent-signalium': it isn't installed or isn't on the PATH.",
        );
        expect(recorded.states.at(-1)).toMatchObject({
            state: 'failed',
            agent: 'Missing',
            reason: 'not-installed',
        });
    });

    test('says how to sign in when the agent needs it', async () => {
        const recorded = recordingHost();

        await expect(AcpAgent.start(fake('auth'), workspace(), recorded.host)).rejects.toThrow(
            'Fake needs you to sign in first: Log in (run fake-agent login).',
        );
        expect(recorded.states.at(-1)).toMatchObject({ state: 'failed', reason: 'sign-in' });
    });

    test('says so when the agent asks for a sign-in only once prompted', async () => {
        const recorded = recordingHost();
        const agent = await AcpAgent.start(fake('late-auth'), workspace(), recorded.host);

        await expect(agent.prompt(text('Hello?'))).rejects.toThrow(
            'Fake needs you to sign in first.',
        );
        // Failed, and not reported ready again after the failed turn.
        expect(recorded.states.at(-1)).toMatchObject({ state: 'failed', reason: 'sign-in' });
        agent.dispose();
    });

    test('reports a crash with what the agent wrote, rather than hanging', async () => {
        const recorded = recordingHost();
        const agent = await AcpAgent.start(fake('crash'), workspace(), recorded.host);

        await expect(agent.prompt(text('Hello?'))).rejects.toThrow('Fake stopped (exit code 3).');
        expect(recorded.states.at(-1)).toMatchObject({
            state: 'failed',
            message: 'Fake stopped (exit code 3).',
            detail: 'boom: the fake agent fell over',
            reason: 'stopped',
        });
    });

    test('cancel answers the open permission request as cancelled and ends the turn', async () => {
        const recorded = recordingHost();
        const agent = await AcpAgent.start(fake('wait'), workspace(), recorded.host);

        const turn = agent.prompt(text('Wait for me.'));
        await expect.poll(() => recorded.permissions.length).toBe(1);
        await agent.cancel();

        await expect(turn).resolves.toBe('cancelled');
        expect(recorded.texts).toEqual(['permission: cancelled']);
        agent.dispose();
    });

    test('refuses writes outside the workspace without asking the host', async () => {
        const recorded = recordingHost();
        const agent = await AcpAgent.start(fake('outside'), workspace(), recorded.host);

        await agent.prompt(text('Write somewhere else.'));
        agent.dispose();

        expect(recorded.writes).toEqual([]);
        expect(recorded.texts[0]).toMatch(/^refused: /);
    });

    test('reads the lines the agent asks for', async () => {
        const cwd = workspace();
        const recorded = recordingHost();
        recorded.files.set(path.join(cwd, 'lines.txt'), 'one\ntwo\nthree\nfour');
        writeFileSync(path.join(cwd, 'lines.txt'), 'unused: the host is asked, not the disk');
        const agent = await AcpAgent.start(fake('read'), cwd, recorded.host);

        await agent.prompt(text('Read it.'));
        agent.dispose();

        expect(recorded.texts).toEqual(['two\nthree']);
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
            const recorded = recordingHost();
            const agent = await AcpAgent.start(
                fake('tools-acp'),
                workspace(),
                recorded.host,
                signalium(),
            );
            await agent.prompt(text('List the tools.'));
            agent.dispose();

            expect(recorded.transports).toEqual([
                { transport: 'acp', serverId: expect.stringMatching(/^signalium:/) },
            ]);
            expect(recorded.texts).toEqual([
                'validate,list_modules,describe_patch,render,start_patch,play,stop',
            ]);
        });

        test('over loopback HTTP, with a token, when it does not', async () => {
            const recorded = recordingHost();
            const agent = await AcpAgent.start(
                fake('tools-http'),
                workspace(),
                recorded.host,
                signalium(),
            );
            await agent.prompt(text('Which server?'));
            agent.dispose();

            expect(recorded.transports).toEqual([
                { transport: 'http', url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:/) },
            ]);
            expect(recorded.texts).toEqual(['http signalium 127.0.0.1 Authorization']);
        });
    });

    test('reports the session modes and switches between them', async () => {
        const recorded = recordingHost();
        const agent = await AcpAgent.start(fake('modes'), workspace(), recorded.host);
        expect(recorded.sessions[0]?.currentModeId).toBe('ask');
        expect(recorded.sessions[0]?.availableModes.map((mode) => mode.id)).toEqual([
            'ask',
            'code',
        ]);

        await agent.setMode('code');
        // The update is a notification: give it a moment to arrive.
        await new Promise((resolve) => setTimeout(resolve, 100));
        agent.dispose();
        expect(recorded.modeUpdates).toEqual(['code']);
    });

    test('sends embedded resources as text to an agent without embeddedContext', async () => {
        const recorded = recordingHost();
        const agent = await AcpAgent.start(fake('echo'), workspace(), recorded.host);
        await agent.prompt([
            { type: 'text', text: 'Look at ' },
            { type: 'resource', resource: { uri: 'signalium://presets/x', text: 'tempo 90' } },
            { type: 'resource_link', uri: 'file:///w/a.sig', name: 'a.sig' },
        ]);
        agent.dispose();
        expect(recorded.texts).toEqual([
            'text,text,resource_link | Look at \nsignalium://presets/x:\ntempo 90\n',
        ]);
    });

    test('relays a form to the host and returns its answer', async () => {
        const recorded = recordingHost(undefined, (requestId, agent) =>
            agent().answerElicitation(requestId, { action: 'accept', content: { tempo: 128 } }),
        );
        const agent = recorded.attach(
            await AcpAgent.start(fake('elicit'), workspace(), recorded.host),
        );
        await agent.prompt(text('Ask me.'));
        agent.dispose();
        expect(recorded.forms[0]).toMatchObject({ mode: 'form', message: 'Which tempo?' });
        expect(JSON.parse(recorded.texts[0])).toEqual({
            action: 'accept',
            content: { tempo: 128 },
        });
    });

    test('answers an open form as cancelled when the turn is cancelled', async () => {
        let started: AcpAgent | undefined;
        const recorded = recordingHost(undefined, () => void started!.cancel());
        started = recorded.attach(await AcpAgent.start(fake('elicit'), workspace(), recorded.host));
        await started.prompt(text('Ask me.'));
        started.dispose();
        expect(JSON.parse(recorded.texts[0])).toEqual({ action: 'cancel' });
    });
});
