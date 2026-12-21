/**
 * The session beside the agent, driven without React or a relay: what it
 * holds, what each call does to it, and that its updates replay exactly.
 */

import { describe, expect, it, vi } from 'vitest';
import {
    agentSessionReducer,
    createAgentSession,
    createAgentSessionState,
    type AgentSessionState,
    type AgentSessionUpdate,
} from './agentSession';
import type { AgentConnection } from './connection';
import { textToPrompt } from './prompt';
import { createServerStore, createSessionChanges } from './services';
import type { MockStep } from './testing/createMockAgent';
import { createMockConnection, type MockConnectionOptions } from './testing/createMockConnection';
import { isMessageEntry } from './types';

/** Lets every zero-delay step run. */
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
const deny = { optionId: 'deny', outcome: 'deny', scope: { level: 'once' } } as const;

function make(options: MockConnectionOptions = {}) {
    const agent = createMockConnection({ ...instant, agent: 'Echo', ...options });
    const session = createAgentSession(agent);
    const updates: AgentSessionUpdate[] = [];
    session.subscribe((update) => updates.push(update));
    return { agent, session, updates };
}

function kinds(state: AgentSessionState): string[] {
    return state.transcript.entries.map((entry) =>
        entry.kind === 'message' ? `${entry.role}:${entry.text}` : entry.kind,
    );
}

describe('createAgentSession', () => {
    it('starts from the connection’s current status', () => {
        const { session } = make();
        expect(session.state.status).toEqual({ state: 'ready', agent: 'Echo' });
        expect(session.state.canStart).toBe(true);
    });

    it('shows the message pending at once, then sent, and keeps the turn open until it ends', async () => {
        const { session } = make({ reply: [{ kind: 'message', text: 'Hi.', typing: false }] });

        const sent = session.send(textToPrompt('hello'));
        expect(session.state.transcript.entries[0]).toMatchObject({
            kind: 'message',
            role: 'user',
            text: 'hello',
            delivery: 'pending',
        });
        expect(session.state.turnOpen).toBe(true);

        await expect(sent).resolves.toBe(true);
        await settle();
        expect(kinds(session.state)).toEqual(['user:hello', 'agent:Hi.']);
        expect(session.state.turnOpen).toBe(false);
        expect(session.state.stopReason).toBe('done');
    });

    it('marks a refused prompt failed, and opens no turn', async () => {
        const { session } = make({ refuse: () => 'No network.' });

        await expect(session.send(textToPrompt('hi'))).resolves.toBe(false);
        expect(session.state.transcript.entries[0]).toMatchObject({
            delivery: 'failed',
            error: 'No network.',
        });
        expect(session.state.turnOpen).toBe(false);
    });

    it('sends nothing for an empty prompt, and fails without an agent', async () => {
        const alone = createAgentSession();
        await expect(alone.send([])).resolves.toBe(false);
        expect(alone.state.transcript.entries).toEqual([]);

        await expect(alone.send(textToPrompt('anyone?'))).resolves.toBe(false);
        expect(alone.state.transcript.entries[0]).toMatchObject({
            delivery: 'failed',
            error: 'No agent is connected.',
        });
    });

    it('adds what the prompt-context providers give, and tells them once it was sent', async () => {
        let refuse = true;
        const { agent, session } = make({ refuse: () => (refuse ? 'Not now.' : undefined) });
        const sendPrompt = vi.spyOn(agent, 'sendPrompt');
        const widget = { id: 'w', kind: 'text', name: 'Chart', contents: { text: '{"zoom":2}' } };
        const consumed = vi.fn();
        const remove = session.addPromptContext({ collect: () => [widget], consumed });
        session.addPromptContext({
            collect: () => {
                throw new Error('broken');
            },
        });

        // Refused: nothing is consumed, so the next send carries it again.
        await session.send(textToPrompt('first'), [{ id: 'f', kind: 'file', name: 'a.txt' }]);
        expect(consumed).not.toHaveBeenCalled();

        refuse = false;
        await session.send(textToPrompt('second'));
        expect(sendPrompt).toHaveBeenLastCalledWith(textToPrompt('second'), [widget]);
        expect(consumed).toHaveBeenCalledWith([widget]);
        // The message shows it as a chip, without its contents.
        const second = session.state.transcript.entries.find(
            (entry) => isMessageEntry(entry) && entry.text === 'second',
        );
        expect(second).toMatchObject({
            attachments: [{ id: 'w', kind: 'text', name: 'Chart' }],
        });
        expect(sendPrompt.mock.calls[0][1]).toEqual([
            { id: 'f', kind: 'file', name: 'a.txt' },
            widget,
        ]);

        remove();
        await session.send(textToPrompt('third'));
        expect(sendPrompt).toHaveBeenLastCalledWith(textToPrompt('third'), []);
    });

    it('marks a message sent on the user’s behalf with its source', async () => {
        const { session } = make();
        await session.send(textToPrompt('Submitted.'), [], {
            source: { label: 'From the chart', icon: 'graph' },
        });
        expect(session.state.transcript.entries[0]).toMatchObject({
            text: 'Submitted.',
            source: { label: 'From the chart', icon: 'graph' },
        });
        await session.send(textToPrompt('typed'));
        const typed = session.state.transcript.entries.find(
            (entry) => isMessageEntry(entry) && entry.text === 'typed',
        );
        expect(typed).toBeDefined();
        expect(typed).not.toHaveProperty('source');
    });

    it('takes the first answer to an approval, and ignores the rest', async () => {
        const { agent, session } = make({ reply: [ask] });
        const answer = vi.spyOn(agent, 'answerApproval');
        await session.send(textToPrompt('go'));
        await settle();

        session.answerApproval('1:run', allow);
        session.answerApproval('1:run', deny);

        expect(answer).toHaveBeenCalledTimes(1);
        expect(session.state.transcript.entries[1]).toMatchObject({
            kind: 'approval',
            decision: { outcome: 'allow', by: 'user' },
        });
    });

    it('closes the cards of a cancelled turn', async () => {
        const { session } = make({
            reply: [
                ask,
                {
                    kind: 'input-required',
                    requests: [{ key: 'name', kind: 'form', message: 'Name?', schema: {} }],
                },
            ],
        });
        await session.send(textToPrompt('go'));
        await settle();
        session.answerApproval('1:run', allow);
        await settle();
        expect(kinds(session.state)).toEqual(['user:go', 'approval', 'input-required']);

        session.cancel();
        await settle();

        expect(session.state.transcript.entries[2]).toMatchObject({
            kind: 'input-required',
            responses: [{ key: '1:name', action: 'cancel' }],
        });
        expect(session.state.stopReason).toBe('cancelled');
    });

    it('answers a form by its entry, once', async () => {
        const { agent, session } = make({
            reply: [
                {
                    kind: 'input-required',
                    requests: [{ key: 'name', kind: 'form', message: 'Name?', schema: {} }],
                },
            ],
        });
        const answer = vi.spyOn(agent, 'answerInput');
        await session.send(textToPrompt('ask'));
        await settle();
        const form = session.state.transcript.entries[1];

        const response = { key: '1:name', action: 'accept', content: { name: 'Ada' } } as const;
        session.answerInput(form.id, [response]);
        session.answerInput(form.id, [response]);
        session.cancelInput(form.id);

        expect(answer).toHaveBeenCalledTimes(1);
        expect(session.state.transcript.entries[1]).toMatchObject({ responses: [response] });
    });

    it('keeps the transcript when the connection changes, and drops the old agent’s state', async () => {
        const { session } = make({ reply: [{ kind: 'message', text: 'One.', typing: false }] });
        await session.send(textToPrompt('first'));
        await settle();

        const withoutStart: AgentConnection = {
            ...createMockConnection({ ...instant, agent: 'Next' }),
            start: undefined,
        };
        session.setConnection(withoutStart);

        expect(kinds(session.state)).toEqual(['user:first', 'agent:One.']);
        expect(session.state.status).toEqual({ state: 'ready', agent: 'Next' });
        expect(session.state.modes).toEqual({ available: [] });
        expect(session.state.canStart).toBe(false);

        session.reset();
        expect(session.state.transcript.entries).toEqual([]);
    });

    it('records a decision on a change for the content it was made on', async () => {
        const changes = createSessionChanges({ revert: () => true });
        changes.add({ path: 'a.sig', original: 'old', modified: 'new' });
        const session = createAgentSession(undefined, { services: { changes } });

        await expect(session.decideChange('a.sig', allow)).resolves.toBe(true);
        expect(session.state.changes[0].decision?.outcome).toBe('allow');
        // Decided already.
        await expect(session.decideChange('a.sig', deny)).resolves.toBe(false);

        changes.add({ path: 'a.sig', original: 'new', modified: 'newer' });
        expect(session.state.changes[0]).toEqual({
            path: 'a.sig',
            original: 'old',
            modified: 'newer',
        });
    });

    it('records a rejection only when the revert worked', async () => {
        const changes = createSessionChanges({ revert: () => false });
        changes.add({ path: 'a.sig', original: 'old', modified: 'new' });
        const session = createAgentSession(undefined, { services: { changes } });

        await expect(session.decideChange('a.sig', deny)).resolves.toBe(false);
        expect(session.state.changes[0].decision).toBeUndefined();
    });

    it('follows the same services once, however often they are given', () => {
        const changes = createSessionChanges();
        const servers = createServerStore();
        const session = createAgentSession(undefined, { services: { changes, servers } });
        const updates: string[] = [];
        session.subscribe((update) => updates.push(update.type));

        session.setServices({ changes, servers });
        changes.add({ path: 'a', original: '', modified: 'x' });
        servers.set({ servers: [] });

        expect(updates).toEqual(['changes', 'servers']);

        session.setServices({});
        expect(session.state.changes).toEqual([]);
        expect(session.state.servers).toBeUndefined();
    });

    it('stops listening when disposed, and keeps its state readable', async () => {
        const { agent, session } = make();
        session.dispose();
        expect(agent.listenerCount).toBe(0);
        expect(session.state.status.state).toBe('ready');
    });
});

describe('agentSessionReducer', () => {
    it('makes the same state from the same updates, wherever they are applied', async () => {
        const { session, updates } = make({
            reply: [ask, { kind: 'message', text: 'Done.', typing: false }],
            usage: (turns) => ({ used: turns, total: 10 }),
        });
        const start = JSON.parse(JSON.stringify(session.state)) as AgentSessionState;
        updates.length = 0;

        await session.send(textToPrompt('go'));
        await settle();
        session.answerApproval('1:run', allow);
        await settle();

        // A copy that crossed as JSON, as a view's does.
        const copy = updates
            .map((update) => JSON.parse(JSON.stringify(update)) as AgentSessionUpdate)
            .reduce(agentSessionReducer, start);
        expect(copy).toEqual(JSON.parse(JSON.stringify(session.state)));
    });

    it('ends a turn by closing what was still streaming', () => {
        let state = createAgentSessionState();
        state = agentSessionReducer(state, { type: 'turn-start' });
        state = agentSessionReducer(state, {
            type: 'transcript',
            action: { type: 'agent/message-chunk', text: 'Half' },
        });
        state = agentSessionReducer(state, { type: 'turn-end', reason: 'cancelled' });

        expect(state.turnOpen).toBe(false);
        expect(state.transcript.openMessage).toBeNull();
        expect(state.stopReason).toBe('cancelled');
    });

    it('closes the turn when the agent stops or fails', () => {
        let state = agentSessionReducer(createAgentSessionState(), { type: 'turn-start' });
        state = agentSessionReducer(state, {
            type: 'status',
            status: { state: 'failed', agent: 'Echo', reason: 'stopped', message: 'Gone.' },
        });
        expect(state.turnOpen).toBe(false);
    });
});
