/**
 * The application's own approvals, in the same transcript as the agent's.
 *
 * An application often has something to ask the user that the agent did not:
 * whether to write an edit the agent made through it, whether the agent may
 * start something the application owns. It also answers some of the agent's
 * requests itself — refusing an edit that would not compile — and the user
 * should see that it did. Both are approvals, with the cards, keyboard and
 * overview marks every approval has, so both belong in the transcript beside
 * the agent's rather than in a dialog of their own.
 *
 * **Composed onto the connection, not added to it.** A transcript's requests
 * arrive as connection events and are answered through the connection, so the
 * application's are put there too: {@link withAppApprovals} wraps a connection,
 * reports the application's requests among the agent's events, and routes an
 * answer to whichever asked — the application's to the application, every
 * other to the agent. The wrapped connection is still an
 * {@link AgentConnection}, so the session hook drives it unchanged, and a relay
 * serves it unchanged: across a process boundary the application asks in the
 * process that owns the agent and hears the answer there, with no message of
 * its own.
 */

import type {
    AgentConnection,
    AgentSessionEvent,
    AgentSessionListener,
    AgentTranscriptAction,
} from './connection';
import type { ApprovalDecision, ApprovalRequest } from './types';

/** A connection that also carries the application's approvals. */
export interface AppApprovalConnection extends AgentConnection {
    /**
     * Asks the user, in the transcript, and resolves with their decision — or
     * with `undefined` when the request is withdrawn first: by
     * {@link withdrawApproval}, or when the turn is stopped or the agent
     * stops (see {@link AppApprovalOptions.settleWithTurn}).
     *
     * The id must not collide with the agent's request ids; a prefix of the
     * application's own is the easy way. Asking again under an id still
     * waiting is the same request: it is not shown twice, and both callers
     * hear the one answer.
     */
    requestApproval(request: ApprovalRequest): Promise<ApprovalDecision | undefined>;
    /**
     * Shows a request the application answered itself, already decided — a
     * validator refusing an edit, a remembered "always". The decision is
     * recorded as the client's unless it says otherwise, and its `reason` is
     * what the card shows the user.
     *
     * The request may be the agent's own, mapped by its adapter: answering
     * the agent is then the application's, done before or after this.
     */
    reportApproval(request: ApprovalRequest, decision: ApprovalDecision): void;
    /** Takes back a request still waiting; its card reads as not answered. */
    withdrawApproval(id: string, reason?: string): void;
    /**
     * Adds anything else to the transcript as the application — a note in a
     * system message, say, or an entry of its own kind.
     */
    report(action: AgentTranscriptAction): void;
    /**
     * Stops watching the connection's status. Requests still waiting are
     * withdrawn. The connection itself is not ended: it is the application's.
     */
    dispose(): void;
}

export interface AppApprovalOptions {
    /**
     * Withdraws the application's waiting requests when the user stops the
     * turn, or the agent stops or fails, as the agent's own are. Turn it off
     * for a request that outlives turns.
     *
     * @default true
     */
    readonly settleWithTurn?: boolean;
    /** The clock stamped on the requests. Defaults to `Date.now`. */
    readonly now?: () => number;
}

interface Waiting {
    readonly promise: Promise<ApprovalDecision | undefined>;
    readonly settle: (decision: ApprovalDecision | undefined) => void;
}

/**
 * Wraps `connection` so the application can raise approvals beside the
 * agent's. See the module's description.
 *
 * Answers are routed by id: an answer to one of the application's requests
 * settles it, once — later answers, and answers after a withdrawal, do
 * nothing — and never reaches the agent.
 *
 * @example
 * ```ts
 * const connection = withAppApprovals(createAcpConnection({ … }));
 *
 * // Where the agent's write arrives:
 * const decision = await connection.requestApproval({
 *     id: `review-${next++}`,
 *     title: `Review the edit to ${name}`,
 *     change: { path, original, modified },
 *     options: [ACCEPT, REJECT],
 * });
 * if (decision?.outcome !== 'allow') throw rejected(path);
 * ```
 */
export function withAppApprovals(
    connection: AgentConnection,
    options: AppApprovalOptions = {},
): AppApprovalConnection {
    const settleWithTurn = options.settleWithTurn ?? true;
    const now = options.now ?? Date.now;
    const listeners = new Set<AgentSessionListener>();
    const waiting = new Map<string, Waiting>();
    let disposed = false;

    const emit = (event: AgentSessionEvent) => {
        for (const listener of [...listeners]) listener(event);
    };

    const withdraw = (id: string, reason?: string) => {
        const request = waiting.get(id);
        if (!request) return;
        waiting.delete(id);
        emit({ type: 'withdrawn', kind: 'approval', id, ...(reason ? { reason } : {}) });
        request.settle(undefined);
    };

    const withdrawAll = (reason: string) => {
        for (const id of [...waiting.keys()]) withdraw(id, reason);
    };

    // Watched for the whole life of the wrapper, not per listener: a request
    // must be settled when the agent stops even while no view is listening.
    const unwatch = connection.subscribe((event) => {
        if (!settleWithTurn || event.type !== 'status') return;
        const { status } = event;
        if (status.state === 'failed') withdrawAll(status.message);
        else if (status.state === 'stopped') withdrawAll('The agent stopped.');
    });

    const report = (action: AgentTranscriptAction) => {
        if (!disposed) emit({ type: 'transcript', action });
    };

    const wrapped: AppApprovalConnection = {
        subscribe(listener) {
            // The connection's own subscription tells the new listener the
            // current state; the application's requests reach it from here on.
            const unsubscribe = connection.subscribe(listener);
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
                unsubscribe();
            };
        },
        sendPrompt: (prompt, attachments) => connection.sendPrompt(prompt, attachments),
        cancel() {
            connection.cancel();
            if (settleWithTurn) withdrawAll('The turn was stopped.');
        },
        setMode: (modeId) => connection.setMode(modeId),
        answerApproval(id, decision) {
            const request = waiting.get(id);
            if (!request) {
                connection.answerApproval(id, decision);
                return;
            }
            waiting.delete(id);
            request.settle(decision);
        },
        answerInput: (response) => connection.answerInput(response),
        ...(connection.start ? { start: () => connection.start?.() } : {}),

        requestApproval(request) {
            const already = waiting.get(request.id);
            if (already) return already.promise;
            if (disposed) return Promise.resolve(undefined);

            let settle: Waiting['settle'] = () => undefined;
            const promise = new Promise<ApprovalDecision | undefined>((resolve) => {
                settle = resolve;
            });
            waiting.set(request.id, { promise, settle });
            report({ type: 'agent/approval', request, at: now() });
            return promise;
        },

        reportApproval(request, decision) {
            report({ type: 'agent/approval', request, at: now() });
            report({
                type: 'approval/resolve',
                id: request.id,
                decision: { ...decision, by: decision.by ?? 'client' },
            });
        },

        withdrawApproval: withdraw,
        report,

        dispose() {
            if (disposed) return;
            withdrawAll('The session ended.');
            disposed = true;
            unwatch();
        },
    };

    return wrapped;
}
