/**
 * The application's approvals, composed onto a connection: reported among
 * the agent's events, answered to whoever asked, settled once.
 */

import { describe, expect, it, vi } from 'vitest';
import { withAppApprovals } from './appApprovals';
import type { AgentConnection, AgentSessionEvent, AgentSessionListener } from './connection';
import type { ApprovalDecision, ApprovalRequest } from './types';

/** The item `back` from the end: 1 is the last. */
const last = <T>(items: readonly T[], back = 1): T | undefined => items[items.length - back];

function fakeConnection() {
    const listeners = new Set<AgentSessionListener>();
    const connection = {
        subscribe: vi.fn((listener: AgentSessionListener) => {
            listeners.add(listener);
            listener({ type: 'status', status: { state: 'ready', agent: 'Fake' } });
            return () => {
                listeners.delete(listener);
            };
        }),
        sendPrompt: vi.fn<AgentConnection['sendPrompt']>(() => Promise.resolve()),
        cancel: vi.fn(),
        setMode: vi.fn(),
        answerApproval: vi.fn<AgentConnection['answerApproval']>(),
        answerInput: vi.fn(),
    };
    const emit = (event: AgentSessionEvent) => {
        for (const listener of [...listeners]) listener(event);
    };
    return { connection, emit, listeners };
}

const review: ApprovalRequest = {
    id: 'review-1',
    title: 'Review the edit to a.sig',
    change: { path: 'a.sig', original: 'x', modified: 'y' },
    options: [
        { id: 'accept', label: 'Accept', outcome: 'allow', scope: 'once' },
        { id: 'reject', label: 'Reject', outcome: 'deny', scope: 'once' },
    ],
};

const accept: ApprovalDecision = {
    optionId: 'accept',
    outcome: 'allow',
    scope: { level: 'once' },
    by: 'user',
};

function listen(connection: AgentConnection) {
    const events: AgentSessionEvent[] = [];
    connection.subscribe((event) => events.push(event));
    return events;
}

describe('withAppApprovals', () => {
    it('shows the application’s request in the transcript and hears the answer', async () => {
        const { connection } = fakeConnection();
        const wrapped = withAppApprovals(connection, { now: () => 5 });
        const events = listen(wrapped);

        const decided = wrapped.requestApproval(review);
        expect(last(events)).toEqual({
            type: 'transcript',
            action: { type: 'agent/approval', request: review, at: 5 },
        });

        wrapped.answerApproval('review-1', accept);
        await expect(decided).resolves.toEqual(accept);
        // The agent never heard of it.
        expect(connection.answerApproval).not.toHaveBeenCalled();
    });

    it('passes the agent’s own answers, and everything else, through', () => {
        const { connection, emit } = fakeConnection();
        const wrapped = withAppApprovals(connection);
        const events = listen(wrapped);
        emit({ type: 'turn-end', reason: 'done' });

        wrapped.answerApproval('permission-1', accept);
        wrapped.setMode('code');
        void wrapped.sendPrompt([], []);

        expect(events.map(({ type }) => type)).toEqual(['status', 'turn-end']);
        expect(connection.answerApproval).toHaveBeenCalledWith('permission-1', accept);
        expect(connection.setMode).toHaveBeenCalledWith('code');
        expect(connection.sendPrompt).toHaveBeenCalled();
        expect(wrapped.start).toBeUndefined();
    });

    it('settles a request once: a second answer goes nowhere', async () => {
        const { connection } = fakeConnection();
        const wrapped = withAppApprovals(connection);
        const decided = wrapped.requestApproval(review);

        wrapped.answerApproval('review-1', accept);
        wrapped.answerApproval('review-1', { ...accept, optionId: 'reject', outcome: 'deny' });

        await expect(decided).resolves.toEqual(accept);
        // Not even to the agent, which would take it for one of its own.
        expect(connection.answerApproval).toHaveBeenCalledTimes(1);
    });

    it('treats a request asked again while waiting as the same one', async () => {
        const { connection } = fakeConnection();
        const wrapped = withAppApprovals(connection);
        const events = listen(wrapped);

        const first = wrapped.requestApproval(review);
        const second = wrapped.requestApproval(review);
        expect(second).toBe(first);
        expect(events.filter(({ type }) => type === 'transcript')).toHaveLength(1);
    });

    it('withdraws a request, closing its card and resolving it with nothing', async () => {
        const { connection } = fakeConnection();
        const wrapped = withAppApprovals(connection);
        const events = listen(wrapped);
        const decided = wrapped.requestApproval(review);

        wrapped.withdrawApproval('review-1', 'The file was closed.');

        await expect(decided).resolves.toBeUndefined();
        expect(last(events)).toEqual({
            type: 'withdrawn',
            kind: 'approval',
            id: 'review-1',
            reason: 'The file was closed.',
        });
    });

    it('withdraws what is waiting when the turn is stopped, or the agent stops', async () => {
        const { connection, emit } = fakeConnection();
        const wrapped = withAppApprovals(connection);
        const stopped = wrapped.requestApproval(review);

        wrapped.cancel();
        expect(connection.cancel).toHaveBeenCalled();
        await expect(stopped).resolves.toBeUndefined();

        const failed = wrapped.requestApproval({ ...review, id: 'review-2' });
        emit({
            type: 'status',
            status: { state: 'failed', agent: 'Fake', reason: 'stopped', message: 'It crashed.' },
        });
        await expect(failed).resolves.toBeUndefined();
    });

    it('keeps waiting through a stopped turn when asked to', () => {
        const { connection } = fakeConnection();
        const wrapped = withAppApprovals(connection, { settleWithTurn: false });
        const settled = vi.fn();
        void wrapped.requestApproval(review).then(settled);

        wrapped.cancel();
        wrapped.answerApproval('review-1', accept);
        return Promise.resolve().then(() => expect(settled).toHaveBeenCalledWith(accept));
    });

    it('shows a request the application answered itself, as the client’s', () => {
        const { connection } = fakeConnection();
        const wrapped = withAppApprovals(connection, { now: () => 1 });
        const events = listen(wrapped);

        wrapped.reportApproval(review, {
            optionId: 'reject',
            outcome: 'deny',
            scope: { level: 'once' },
            reason: 'It would not compile.',
        });

        expect(events.slice(-2)).toEqual([
            {
                type: 'transcript',
                action: { type: 'agent/approval', request: review, at: 1 },
            },
            {
                type: 'transcript',
                action: {
                    type: 'approval/resolve',
                    id: 'review-1',
                    decision: {
                        optionId: 'reject',
                        outcome: 'deny',
                        scope: { level: 'once' },
                        reason: 'It would not compile.',
                        by: 'client',
                    },
                },
            },
        ]);
    });

    it('adds the application’s own notes to the transcript', () => {
        const { connection } = fakeConnection();
        const wrapped = withAppApprovals(connection);
        const events = listen(wrapped);

        wrapped.report({ type: 'agent/message-chunk', role: 'system', text: 'Noted.' });
        expect(last(events)).toMatchObject({ action: { role: 'system', text: 'Noted.' } });
    });

    it('lets go of the connection on dispose, withdrawing what was waiting', async () => {
        const { connection, listeners } = fakeConnection();
        const wrapped = withAppApprovals(connection);
        const decided = wrapped.requestApproval(review);
        expect(listeners.size).toBe(1);

        wrapped.dispose();

        await expect(decided).resolves.toBeUndefined();
        expect(listeners.size).toBe(0);
        await expect(wrapped.requestApproval({ ...review, id: 'later' })).resolves.toBeUndefined();
    });

    it('offers start exactly when the connection does', () => {
        const { connection } = fakeConnection();
        const start = vi.fn();
        const wrapped = withAppApprovals({ ...connection, start });

        wrapped.start?.();
        expect(start).toHaveBeenCalled();
    });
});
