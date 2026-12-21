/**
 * The relay, end to end over an in-memory channel that copies every message
 * through JSON and refuses anything that is not plain data — so a test that
 * passes here has sent nothing postMessage would mangle.
 *
 * The host serves a session over the scripted connection from `testing`; the
 * view is what a webview or a browser page would hold. Assertions are made
 * on the view's side, where the user is.
 */

import { File as NodeFile } from 'node:buffer';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createAgentSession, type AgentSession } from './agentSession';
import type { AgentConnection } from './connection';
import { textToPrompt } from './prompt';
import {
    AGENT_RELAY,
    AGENT_RELAY_VERSION,
    connectToAgent,
    isAgentRelayMessage,
    serveAgentSession,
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
    const host = createAgentSession(agent);
    const stop = serveAgentSession(host, pair.host);
    return { pair, agent, host, stop };
}

/** The transcript as a user reads it, one line per entry. */
function lines(session: AgentSession): string[] {
    return session.state.transcript.entries.map((entry) =>
        entry.kind === 'message'
            ? `${entry.role}: ${entry.text}${entry.delivery ? ` (${entry.delivery})` : ''}`
            : entry.kind === 'approval'
              ? `approval ${entry.request.id} ${entry.decision?.outcome ?? (entry.withdrawn ? 'withdrawn' : 'open')}`
              : entry.kind,
    );
}

afterEach(cleanup);

describe('relay', () => {
    it('carries the source of a message sent on the user’s behalf', async () => {
        const { pair, host } = serve();
        const view = await connectToAgent(pair.view);
        await view.send(textToPrompt('Done.'), [], { source: { label: 'From a widget' } });
        expect(host.state.transcript.entries[0]).toMatchObject({
            text: 'Done.',
            source: { label: 'From a widget' },
        });
    });

    it('plays a whole turn across the channel, approval answered from the view', async () => {
        const { pair } = serve({
            reply: [ask, { kind: 'message', text: 'Ran it.', typing: false }],
        });
        const view = await connectToAgent(pair.view);
        expect(view.state.status).toEqual({ state: 'ready', agent: 'Echo' });
        expect(view.state.modes).toEqual(modes);

        await expect(view.send(textToPrompt('go'))).resolves.toBe(true);
        await settle();
        expect(lines(view)).toEqual(['user: go (sent)', 'approval 1:run open']);
        expect(view.state.turnOpen).toBe(true);

        view.answerApproval('1:run', allow);
        await settle();

        expect(lines(view)).toEqual(['user: go (sent)', 'approval 1:run allow', 'agent: Ran it.']);
        expect(view.state.turnOpen).toBe(false);
        expect(view.state.stopReason).toBe('done');
    });

    it('marks a prompt failed with the error the host’s connection gave', async () => {
        const { pair } = serve({ refuse: () => 'No network.' });
        const view = await connectToAgent(pair.view);

        await expect(view.send(textToPrompt('hi'))).resolves.toBe(false);
        await settle();
        expect(view.state.transcript.entries[0]).toMatchObject({
            kind: 'message',
            delivery: 'failed',
            error: 'No network.',
        });
        expect(view.state.turnOpen).toBe(false);
    });

    it('sends attachments as plain data, read from their files, without previews', async () => {
        let received: readonly PromptAttachment[] = [];
        const { pair } = serve({
            reply: (_prompt, _turn, attachments) => {
                received = attachments;
                return [];
            },
        });
        const view = await connectToAgent(pair.view);

        await view.send(textToPrompt('look'), [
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
        // The transcript keeps what the message carried, not the bytes.
        expect(view.state.transcript.entries[0]).toMatchObject({
            attachments: [
                { id: 'a1', name: 'notes.md', data: { mine: true } },
                { id: 'a2', name: 'shot.png' },
                { id: 'a3', name: 'big.log' },
            ],
        });
        const kept = JSON.stringify(view.state.transcript.entries[0]);
        expect(kept).not.toContain('contents');
        expect(kept).not.toContain('blob:');
    });

    it('cancels the turn from the view, withdrawing what was waiting', async () => {
        const { pair } = serve({ reply: [ask] });
        const view = await connectToAgent(pair.view);

        await view.send(textToPrompt('go'));
        await settle();
        view.cancel();
        await settle();

        expect(lines(view)).toEqual(['user: go (sent)', 'approval 1:run withdrawn']);
        expect(view.state.stopReason).toBe('cancelled');
    });

    it('switches mode from the view, and hears it confirmed', async () => {
        const { pair } = serve();
        const view = await connectToAgent(pair.view);

        view.setMode('code');
        await settle();

        expect(view.state.modes).toEqual({ ...modes, current: 'code' });
    });

    it('gives a view that connects late, or reloads, the whole conversation', async () => {
        const { pair, host } = serve({
            reply: [ask, { kind: 'message', text: 'Ran it.', typing: false }],
            usage: (turns) => ({ used: turns * 10, total: 100 }),
        });
        host.setMode('code');
        await host.send(textToPrompt('go'));
        await settle();

        // Nobody was listening for any of that, and the approval is still open.
        const first = await connectToAgent(pair.view);
        expect(lines(first)).toEqual(['user: go (sent)', 'approval 1:run open']);
        expect(first.state.modes.current).toBe('code');
        expect(first.state.turnOpen).toBe(true);

        // A reload: the old view goes, a new one says hello on the same
        // channel, and can still answer what was waiting.
        first.dispose();
        const reloaded = await connectToAgent(pair.view);
        expect(lines(reloaded)).toEqual(['user: go (sent)', 'approval 1:run open']);
        reloaded.answerApproval('1:run', allow);
        await settle();

        expect(lines(reloaded)).toEqual([
            'user: go (sent)',
            'approval 1:run allow',
            'agent: Ran it.',
        ]);
        expect(reloaded.state.usage).toEqual({ used: 10, total: 100 });
        // And the host holds exactly what the view does.
        expect(reloaded.state).toEqual(JSON.parse(JSON.stringify(host.state)));
    });

    it('shows every view the prompt another sent, and the answer another gave', async () => {
        const { pair } = serve({
            reply: [ask, { kind: 'message', text: 'Hi.', typing: false }],
        });
        const one = await connectToAgent(pair.view);
        const two = await connectToAgent(pair.addView());

        await one.send(textToPrompt('go'));
        await settle();
        expect(lines(two)).toEqual(['user: go (sent)', 'approval 1:run open']);
        expect(two.state.turnOpen).toBe(true);

        // Answered in one; a late click in the other does nothing.
        two.answerApproval('1:run', allow);
        one.answerApproval('1:run', { ...allow, optionId: 'deny', outcome: 'deny' });
        await settle();

        for (const view of [one, two]) {
            expect(lines(view)).toEqual(['user: go (sent)', 'approval 1:run allow', 'agent: Hi.']);
        }
    });

    it('answers a form from the view by its entry', async () => {
        const { pair } = serve({
            reply: [
                {
                    kind: 'input-required',
                    requests: [{ key: 'name', kind: 'form', message: 'Your name?', schema: {} }],
                },
                { kind: 'message', text: 'Thanks.', typing: false },
            ],
        });
        const view = await connectToAgent(pair.view);
        await view.send(textToPrompt('ask me'));
        await settle();

        const form = view.state.transcript.entries.find((entry) => entry.kind === 'input-required');
        expect(form).toBeDefined();
        const answer = { key: '1:name', action: 'accept', content: { name: 'Ada' } } as const;
        view.answerInput(form?.id ?? '', [answer]);
        await settle();

        expect(view.state.transcript.entries.find((entry) => entry.id === form?.id)).toMatchObject({
            responses: [answer],
        });
        expect(lines(view).at(-1)).toBe('agent: Thanks.');
    });

    it('adds the application’s own entries, and starts over, for every view', async () => {
        const { pair } = serve();
        const one = await connectToAgent(pair.view);
        const two = await connectToAgent(pair.addView());

        one.dispatch({ type: 'agent/message-chunk', role: 'system', text: 'Saved.' });
        await settle();
        expect(lines(two)).toEqual(['system: Saved.']);

        two.reset();
        await settle();
        expect(lines(one)).toEqual([]);
    });

    it('waits for a host that is not serving yet', async () => {
        const pair = createChannelPair();
        const pending = connectToAgent(pair.view);
        await settle();

        const agent = createMockConnection({ ...instant, agent: 'Late' });
        serveAgentSession(createAgentSession(agent), pair.host);
        const view = await pending;

        expect(view.state.status).toEqual({ state: 'ready', agent: 'Late' });
    });

    it('takes a host’s whole state when it serves afresh', async () => {
        const pair = createChannelPair();
        const before = createAgentSession(createMockConnection({ ...instant, agent: 'Old' }));
        const stop = serveAgentSession(before, pair.host);
        const view = await connectToAgent(pair.view);
        stop();

        const after = createAgentSession(createMockConnection({ ...instant, agent: 'New' }));
        after.dispatch({ type: 'agent/message-chunk', role: 'system', text: 'Welcome back.' });
        serveAgentSession(after, pair.host);
        await settle();

        expect(view.state.status).toEqual({ state: 'ready', agent: 'New' });
        expect(lines(view)).toEqual(['system: Welcome back.']);
    });

    it('stops all traffic to a view once it is disposed', async () => {
        const { pair, host } = serve();
        const view = await connectToAgent(pair.view);
        const heard: string[] = [];
        view.subscribe((update) => heard.push(update.type));

        view.dispose();
        await host.send(textToPrompt('hi'));
        await settle();

        expect(heard).toEqual([]);
        await expect(view.send(textToPrompt('again'))).resolves.toBe(false);
    });

    it('stops the host on dispose: the view hears it has gone, then nothing', async () => {
        const { pair, agent, stop } = serve({ reply: [ask] });
        const view = await connectToAgent(pair.view);

        stop();
        await settle();
        expect(view.state.status).toEqual({ state: 'stopped' });
        // The session goes on; only the serving stopped.
        expect(agent.listenerCount).toBe(1);

        const sent = pair.log.length;
        // The request goes out, and no one answers it.
        const prompt = view.send(textToPrompt('hi'));
        await settle();
        expect(pair.log.slice(sent).map(({ from }) => from)).toEqual(['view']);
        view.dispose();
        await expect(prompt).resolves.toBe(false);
    });

    it('ignores what is not the relay’s, or is another version of it', async () => {
        const { pair } = serve();
        const view = await connectToAgent(pair.view);
        // The state the host broadcast on serving arrives too, as well as its answer.
        await settle();
        const heard: string[] = [];
        view.subscribe((update) => heard.push(update.type));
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

        expect(heard).toEqual([]);
        expect(pair.log.length).toBe(sent);
        expect(isAgentRelayMessage({ kind: 'hello' })).toBe(false);

        // And it still works.
        view.setMode('code');
        await settle();
        expect(view.state.modes.current).toBe('code');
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
        const one = await connectToAgent(pair.view);
        const two = await connectToAgent(pair.addView());

        const sent = one.send(textToPrompt('go'));
        // The agent is busy with the first: the second view's prompt is
        // refused, and the answer reaches the second view only.
        const refused = two.send(textToPrompt('me too'));
        await expect(sent).resolves.toBe(true);
        await expect(refused).resolves.toBe(false);
        await settle();

        expect(lines(one)).toEqual(lines(two));
        expect(lines(one)).toContain('agent: Hi.');
    });

    it('offers start only when the host’s connection has one', async () => {
        const { pair, agent } = serve({ status: 'stopped' });
        const view = await connectToAgent(pair.view);
        expect(view.state.canStart).toBe(true);
        view.start();
        await settle();
        expect(view.state.status).toEqual({ state: 'ready', agent: 'Echo' });
        expect(agent.listenerCount).toBe(1);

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
        serveAgentSession(createAgentSession(withoutStart), owned.host);
        const other = await connectToAgent(owned.view);
        expect(other.state.canStart).toBe(false);
    });

    it('gives up waiting for a host when aborted', async () => {
        const pair = createChannelPair();
        const controller = new AbortController();
        const pending = connectToAgent(pair.view, { signal: controller.signal });
        controller.abort(new Error('unmounted'));
        await expect(pending).rejects.toThrow('unmounted');
    });
});

// ─── The session hook, on a relayed session ─────────────────────────────────

function Chat({ session, out }: { session: AgentSession; out: { s?: UseAgentSessionReturn } }) {
    const driven = useAgentSession(session);
    out.s = driven;
    return (
        <>
            <ul>
                {lines(session).map((line, at) => (
                    <li key={at}>{line}</li>
                ))}
            </ul>
            <output aria-label="turn">{driven.working ? 'working' : 'idle'}</output>
            <button
                type="button"
                onClick={() => driven.answerApproval('1:run', { ...allow, by: 'user' })}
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
        const session = await connectToAgent(pair.view);
        const out: { s?: UseAgentSessionReturn } = {};
        render(<Chat session={session} out={out} />);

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
        expect(screen.getByText('agent: Done.')).toBeTruthy();
        expect(screen.getByLabelText('turn').textContent).toBe('idle');
        expect(out.s?.stopReason).toBe('done');
    });
});
