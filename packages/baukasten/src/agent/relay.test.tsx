/**
 * The relay, end to end over an in-memory channel that copies every message
 * through JSON and refuses anything that is not plain data — so a test that
 * passes here has sent nothing postMessage would mangle.
 *
 * The host serves the scripted connection from `testing`; the view is what a
 * webview would hold. Assertions are made on the view's side, where the user
 * is.
 */

import { File as NodeFile } from 'node:buffer';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentConnection, AgentSessionEvent } from './connection';
import { textToPrompt } from './prompt';
import {
    AGENT_RELAY,
    AGENT_RELAY_VERSION,
    connectToAgent,
    isAgentRelayMessage,
    serveAgentConnection,
    type AgentRelayChannel,
} from './relay';
import type { MockStep } from './testing/createMockAgent';
import { createChannelPair } from './testing/createChannelPair';
import { createMockConnection, type MockConnectionOptions } from './testing/createMockConnection';
import type { PromptAttachment } from './types';
import { useAgentSession, type UseAgentSessionReturn } from './useAgentSession';

/**
 * jsdom's `File` has no `arrayBuffer`, which every browser and Node have; the
 * relay reads with it, so the test uses Node's.
 */
const File = NodeFile as unknown as typeof globalThis.File;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

/** Lets every pending delivery, and every zero-delay step, run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const instant = { wait: () => Promise.resolve() } satisfies MockConnectionOptions;

const ask: MockStep = {
    kind: 'approval',
    request: {
        id: 'run',
        title: 'Run it',
        options: [
            { id: 'allow', label: 'Allow', outcome: 'allow', scope: 'once' },
            { id: 'deny', label: 'Deny', outcome: 'deny', scope: 'once' },
        ],
    },
};

const allow = { optionId: 'allow', outcome: 'allow', scope: { level: 'once' } } as const;

const modes = {
    available: [
        { id: 'ask', name: 'Ask' },
        { id: 'code', name: 'Code' },
    ],
    current: 'ask',
};

function serve(options: MockConnectionOptions = {}) {
    const pair = createChannelPair();
    const agent = createMockConnection({ ...instant, agent: 'Echo', modes, ...options });
    const stop = serveAgentConnection(agent, pair.host);
    return { pair, agent, stop };
}

async function connect(channel: AgentRelayChannel) {
    const connection = await connectToAgent(channel);
    const events: AgentSessionEvent[] = [];
    connection.subscribe((event) => events.push(event));
    return { connection, events, types: () => events.map((event) => event.type) };
}

function text(events: readonly AgentSessionEvent[]): string {
    return events
        .flatMap((event) =>
            event.type === 'transcript' && event.action.type === 'agent/message-chunk'
                ? [event.action.text]
                : [],
        )
        .join('');
}

afterEach(cleanup);

describe('relay', () => {
    it('plays a whole turn across the channel, approval answered from the view', async () => {
        const { pair } = serve({
            reply: [ask, { kind: 'message', text: 'Ran it.', typing: false }],
        });
        const { connection, events, types } = await connect(pair.view);

        expect(events.slice(0, 3)).toEqual([
            { type: 'status', status: { state: 'ready', agent: 'Echo' } },
            { type: 'modes', modes },
            { type: 'commands', commands: [] },
        ]);
        events.length = 0;

        await connection.sendPrompt(textToPrompt('go'), []);
        await settle();

        const approval = events.find(
            (event) => event.type === 'transcript' && event.action.type === 'agent/approval',
        );
        expect(approval).toMatchObject({ action: { request: { id: '1:run', title: 'Run it' } } });
        expect(types()).not.toContain('turn-end');

        connection.answerApproval('1:run', allow);
        await settle();

        expect(text(events)).toBe('Ran it.');
        expect(types().slice(-2)).toEqual(['turn-end', 'status']);
        expect(events.find((event) => event.type === 'turn-end')).toEqual({
            type: 'turn-end',
            reason: 'done',
        });
    });

    it('rejects a prompt with the error the host’s connection gave', async () => {
        const { pair } = serve({ refuse: () => 'No network.' });
        const { connection } = await connect(pair.view);

        await expect(connection.sendPrompt(textToPrompt('hi'), [])).rejects.toThrow('No network.');
    });

    it('sends attachments as plain data, read from their files, without previews', async () => {
        let received: readonly PromptAttachment[] = [];
        const { pair } = serve({
            reply: (_prompt, _turn, attachments) => {
                received = attachments;
                return [];
            },
        });
        const { connection } = await connect(pair.view);

        await connection.sendPrompt(textToPrompt('look'), [
            {
                id: 'a1',
                kind: 'file',
                name: 'notes.md',
                mimeType: 'text/markdown',
                previewUrl: 'blob:nowhere/1',
                file: new File(['# hi'], 'notes.md', { type: 'text/markdown' }),
                data: { mine: true },
            },
            {
                id: 'a2',
                kind: 'image',
                name: 'shot.png',
                previewUrl: 'blob:nowhere/2',
                file: new File([PNG], 'shot.png', { type: 'image/png' }),
            },
            {
                id: 'a3',
                kind: 'file',
                name: 'big.log',
                contents: { uri: 'file:///w/big.log' },
            },
        ]);
        await settle();

        expect(received).toEqual([
            {
                id: 'a1',
                kind: 'file',
                name: 'notes.md',
                mimeType: 'text/markdown',
                contents: { text: '# hi', mimeType: 'text/markdown' },
                data: { mine: true },
            },
            {
                id: 'a2',
                kind: 'image',
                name: 'shot.png',
                contents: { blob: btoa(String.fromCharCode(...PNG)), mimeType: 'image/png' },
            },
            { id: 'a3', kind: 'file', name: 'big.log', contents: { uri: 'file:///w/big.log' } },
        ]);
    });

    it('cancels the turn from the view, withdrawing what was waiting', async () => {
        const { pair } = serve({ reply: [ask] });
        const { connection, events } = await connect(pair.view);

        await connection.sendPrompt(textToPrompt('go'), []);
        await settle();
        connection.cancel();
        await settle();

        expect(events.filter((event) => event.type === 'withdrawn')).toEqual([
            { type: 'withdrawn', kind: 'approval', id: '1:run', reason: 'The turn was stopped.' },
        ]);
        expect(events).toContainEqual({ type: 'turn-end', reason: 'cancelled' });
    });

    it('switches mode from the view, and hears it confirmed', async () => {
        const { pair } = serve();
        const { connection, events } = await connect(pair.view);
        events.length = 0;

        connection.setMode('code');
        await settle();

        expect(events).toEqual([{ type: 'modes', modes: { ...modes, current: 'code' } }]);
    });

    it('gives a view that connects late, or reloads, the current state', async () => {
        const { pair, agent } = serve({ usage: (turns) => ({ used: turns * 10, total: 100 }) });
        agent.setMode('code');
        await agent.sendPrompt(textToPrompt('one'), []);
        await settle();

        // Nobody was listening for any of that.
        const first = await connect(pair.view);
        expect(first.events).toEqual([
            { type: 'status', status: { state: 'ready', agent: 'Echo' } },
            { type: 'modes', modes: { ...modes, current: 'code' } },
            { type: 'commands', commands: [] },
            { type: 'usage', usage: { used: 10, total: 100 } },
        ]);

        // A reload: the old view goes, a new one says hello on the same channel.
        first.connection.dispose();
        await agent.sendPrompt(textToPrompt('two'), []);
        await settle();
        const reloaded = await connect(pair.view);
        expect(reloaded.events).toContainEqual({
            type: 'usage',
            usage: { used: 20, total: 100 },
        });
        // The transcript is the UI's: none of it is replayed.
        expect(reloaded.types()).not.toContain('transcript');
    });

    it('waits for a host that is not serving yet', async () => {
        const pair = createChannelPair();
        const pending = connectToAgent(pair.view);
        await settle();

        serveAgentConnection(createMockConnection({ ...instant, agent: 'Late' }), pair.host);
        const connection = await pending;

        const events: AgentSessionEvent[] = [];
        connection.subscribe((event) => events.push(event));
        expect(events[0]).toEqual({ type: 'status', status: { state: 'ready', agent: 'Late' } });
    });

    it('stops all traffic to a view once it is disposed', async () => {
        const { pair, agent } = serve();
        const { connection, events } = await connect(pair.view);
        events.length = 0;

        connection.dispose();
        await agent.sendPrompt(textToPrompt('hi'), []);
        await settle();

        expect(events).toEqual([]);
        await expect(connection.sendPrompt(textToPrompt('again'), [])).rejects.toThrow(
            'The connection to the agent was closed.',
        );
    });

    it('stops the host on dispose: the view hears it has gone, then nothing', async () => {
        const { pair, agent, stop } = serve({ reply: [ask] });
        const { connection, events } = await connect(pair.view);
        events.length = 0;

        stop();
        await settle();
        expect(events).toEqual([{ type: 'status', status: { state: 'stopped' } }]);
        expect(agent.listenerCount).toBe(0);

        const sent = pair.log.length;
        // The request goes out, and no one answers it.
        const prompt = connection.sendPrompt(textToPrompt('hi'), []);
        await settle();
        expect(pair.log.slice(sent).map(({ from }) => from)).toEqual(['view']);
        connection.dispose();
        await expect(prompt).rejects.toThrow('The connection to the agent was closed.');
    });

    it('ignores what is not the relay’s, or is another version of it', async () => {
        const { pair, agent } = serve();
        const { connection, events } = await connect(pair.view);
        events.length = 0;
        const sent = pair.log.length;

        for (const message of [
            null,
            'hello',
            { method: 'agent/prompt', params: {} },
            { relay: AGENT_RELAY, version: AGENT_RELAY_VERSION + 1, kind: 'hello', view: 'x' },
            { relay: 'someone-else', version: 1, kind: 'request', method: 'cancel' },
        ]) {
            pair.inject('host', message);
            pair.inject('views', message);
        }
        // A kind this version does not know, as a later one might send.
        pair.inject('views', { relay: AGENT_RELAY, version: AGENT_RELAY_VERSION, kind: 'novel' });
        await settle();

        expect(events).toEqual([]);
        expect(pair.log.length).toBe(sent);
        expect(isAgentRelayMessage({ kind: 'hello' })).toBe(false);

        // And it still works.
        connection.setMode('code');
        await settle();
        expect(agent.listenerCount).toBe(1);
        expect(events).toEqual([{ type: 'modes', modes: { ...modes, current: 'code' } }]);
    });

    it('answers a request it does not know with an error, not silence', async () => {
        const { pair } = serve();
        pair.inject('host', {
            relay: AGENT_RELAY,
            version: AGENT_RELAY_VERSION,
            kind: 'request',
            view: 'future',
            id: 7,
            method: 'searchMentions',
            params: { query: 'a' },
        });
        await settle();

        expect(pair.log[pair.log.length - 1].message).toEqual({
            relay: AGENT_RELAY,
            version: AGENT_RELAY_VERSION,
            kind: 'response',
            view: 'future',
            id: 7,
            ok: false,
            error: 'Unknown request: searchMentions.',
        });
    });

    it('serves two views at once, each answered on its own', async () => {
        const { pair } = serve({ reply: [{ kind: 'message', text: 'Hi.', typing: false }] });
        const one = await connect(pair.view);
        const two = await connect(pair.addView());

        const sent = one.connection.sendPrompt(textToPrompt('go'), []);
        // The agent is busy with the first: the second view's prompt is refused,
        // and the refusal reaches the second view only.
        const refused = two.connection.sendPrompt(textToPrompt('me too'), []);
        await expect(sent).resolves.toBeUndefined();
        await expect(refused).rejects.toThrow('Echo is still working on the last prompt.');
        await settle();

        expect(text(one.events)).toBe('Hi.');
        expect(text(two.events)).toBe('Hi.');
    });

    it('offers start only when the host’s connection has one', async () => {
        const { pair } = serve({ status: 'stopped' });
        const { connection, events } = await connect(pair.view);
        expect(connection.start).toBeTypeOf('function');
        connection.start?.();
        await settle();
        expect(events.filter((event) => event.type === 'status').at(-1)).toEqual({
            type: 'status',
            status: { state: 'ready', agent: 'Echo' },
        });

        const owned = createChannelPair();
        const mock = createMockConnection(instant);
        const withoutStart: AgentConnection = {
            subscribe: (listener) => mock.subscribe(listener),
            sendPrompt: (prompt, attachments) => mock.sendPrompt(prompt, attachments),
            cancel: () => mock.cancel(),
            setMode: (id) => mock.setMode(id),
            answerApproval: (id, decision) => mock.answerApproval(id, decision),
            answerInput: (response) => mock.answerInput(response),
        };
        serveAgentConnection(withoutStart, owned.host);
        const view = await connectToAgent(owned.view);
        expect(view.start).toBeUndefined();
    });

    it('gives up waiting for a host when aborted', async () => {
        const pair = createChannelPair();
        const controller = new AbortController();
        const pending = connectToAgent(pair.view, { signal: controller.signal });
        controller.abort(new Error('unmounted'));
        await expect(pending).rejects.toThrow('unmounted');
    });
});

// ─── The session hook, on a relayed connection ──────────────────────────────

function Chat({
    connection,
    out,
}: {
    connection: AgentConnection;
    out: { s?: UseAgentSessionReturn };
}) {
    const session = useAgentSession(connection);
    out.s = session;
    return (
        <>
            <ul>
                {session.entries.map((entry) => (
                    <li key={entry.id}>
                        {entry.kind === 'message'
                            ? `${entry.role}: ${entry.text} (${entry.delivery ?? '-'})`
                            : entry.kind === 'approval'
                              ? `approval ${entry.request.id} ${entry.decision?.outcome ?? 'open'}`
                              : entry.kind}
                    </li>
                ))}
            </ul>
            <output aria-label="turn">{session.working ? 'working' : 'idle'}</output>
            <button
                type="button"
                onClick={() => session.answerApproval('1:run', { ...allow, by: 'user' })}
            >
                Allow
            </button>
        </>
    );
}

describe('relay: driving useAgentSession', () => {
    it('runs a turn from the composer to its end, approval clicked in the view', async () => {
        const { pair } = serve({
            reply: [ask, { kind: 'message', text: 'Done.', typing: false }],
        });
        const connection = await connectToAgent(pair.view);
        const out: { s?: UseAgentSessionReturn } = {};
        render(<Chat connection={connection} out={out} />);

        expect(out.s?.status).toEqual({ state: 'ready', agent: 'Echo' });
        expect(out.s?.modes).toEqual(modes);

        await act(async () => {
            await out.s?.send(textToPrompt('go'));
            await settle();
        });
        expect(screen.getByText('user: go (sent)')).toBeTruthy();
        expect(screen.getByText('approval 1:run open')).toBeTruthy();
        expect(screen.getByLabelText('turn').textContent).toBe('working');

        await act(async () => {
            fireEvent.click(screen.getByText('Allow'));
            await settle();
        });

        expect(screen.getByText('approval 1:run allow')).toBeTruthy();
        expect(screen.getByText('agent: Done. (-)')).toBeTruthy();
        expect(screen.getByLabelText('turn').textContent).toBe('idle');
        expect(out.s?.stopReason).toBe('done');
    });
});
