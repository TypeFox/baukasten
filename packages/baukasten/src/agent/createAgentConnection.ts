/**
 * An {@link AgentConnection} from the one thing that differs between agents:
 * how a prompt is run.
 *
 * Every adapter owes the same contract, whatever it speaks to. A late listener
 * is told where things stand. One turn runs at a time, and its prompt counts as
 * delivered once the agent shows it has it. A request waits for the first
 * answer and ignores the rest. Stopping a turn answers what it was waiting on
 * before the agent hears of it, and so does the agent going away. This is that
 * contract, kept once; an adapter maps its agent's messages onto
 * {@link AgentTranscriptAction}s and says how to send a prompt.
 *
 * A complete adapter, for an agent that streams text and may ask before it
 * acts:
 *
 * ```ts
 * const connection = createAgentConnection({
 *     agent: 'Helper',
 *     async prompt(prompt, attachments, turn) {
 *         const events = helper.run(promptToText(prompt), { signal: turn.signal });
 *         for await (const event of events) {
 *             if (event.type === 'text') {
 *                 turn.report({ type: 'agent/message-chunk', text: event.text });
 *             } else if (event.type === 'ask') {
 *                 const decision = await turn.requestApproval({
 *                     id: event.id,
 *                     title: event.question,
 *                     options: [
 *                         { id: 'yes', label: 'Allow', outcome: 'allow', scope: 'once' },
 *                         { id: 'no', label: 'Deny', outcome: 'deny', scope: 'once' },
 *                     ],
 *                 });
 *                 event.reply(decision?.outcome === 'allow');
 *             }
 *         }
 *         return 'done';
 *     },
 * });
 * const session = createAgentSession(connection);
 * ```
 *
 * No React and no Node API, so it runs wherever the agent does.
 */

import type {
    AgentConnection,
    AgentModes,
    AgentSessionEvent,
    AgentSessionListener,
    AgentStatus,
    AgentTranscriptAction,
    PendingRequestKind,
    TurnStopReason,
} from './connection';
import type { UsageReadout } from './servers';
import type {
    ApprovalDecision,
    ApprovalRequest,
    CommandItem,
    InputRequest,
    InputResponse,
    PromptAttachment,
    PromptValue,
} from './types';

// ─── What an adapter says ───────────────────────────────────────────────────

export interface AgentRequestOptions {
    /**
     * Takes the request back when it aborts, for an agent that says it no
     * longer needs an answer. The card closes, and the request resolves with
     * `undefined`.
     */
    readonly signal?: AbortSignal;
}

export interface AgentInputRequestOptions extends AgentRequestOptions {
    /** The tool call the request blocks, which then shows it. */
    readonly correlationId?: string;
}

/** What the agent tells the user, and asks. */
export interface AgentReporter {
    /** Something for the transcript. Stamped with the time when it has none. */
    report(action: AgentTranscriptAction): void;
    /** The modes the agent offers and the one in force, whole. */
    reportModes(modes: AgentModes): void;
    /** The agent is in this mode now. Says nothing when it already was. */
    reportMode(modeId: string): void;
    /** The agent's own commands, whole. */
    reportCommands(commands: readonly CommandItem[]): void;
    /** What the conversation costs so far, whole. */
    reportUsage(usage: UsageReadout): void;
    /**
     * Asks the user to approve something, and resolves with their decision.
     *
     * Resolves with `undefined` when nobody will answer: the turn was stopped,
     * the agent went away, or the request was taken back. Tell the agent it
     * was cancelled then, or whatever its protocol calls it.
     *
     * The id must be new for each request. Asking under one still waiting is
     * the same request: it is shown once, and both callers hear the answer.
     */
    requestApproval(
        request: ApprovalRequest,
        options?: AgentRequestOptions,
    ): Promise<ApprovalDecision | undefined>;
    /** Asks the user for input. Resolves as {@link requestApproval} does, by the request's `key`. */
    requestInput(
        request: InputRequest,
        options?: AgentInputRequestOptions,
    ): Promise<InputResponse | undefined>;
    /**
     * Asks for several things at once, on one card. Resolves once each has its
     * answer, in the order asked.
     */
    requestInputs(
        requests: readonly InputRequest[],
        options?: AgentInputRequestOptions,
    ): Promise<readonly (InputResponse | undefined)[]>;
}

/**
 * One prompt being worked on.
 *
 * It reports and asks like the connection does, for as long as the turn lasts.
 * After that it is silent: what it reports is dropped and what it asks resolves
 * with `undefined`, so a stream that outlives its turn cannot talk over the
 * next one.
 */
export interface AgentTurn extends AgentReporter {
    /**
     * Aborts when the user stops the turn, or the agent stops or fails under
     * it. What the turn was waiting on has been answered by then. Pass it to
     * an API that takes one, or tell the agent yourself:
     *
     * ```ts
     * turn.signal.addEventListener('abort', () => void query.interrupt());
     * ```
     *
     * The turn is over when `prompt` settles, not when this aborts: an agent
     * may still have something to say about where it stopped.
     */
    readonly signal: AbortSignal;
    /**
     * The agent has the prompt. Implied by anything the turn reports or asks;
     * call it when the agent confirms it some other way, since until then a
     * failure means the prompt was never delivered.
     */
    received(): void;
}

// ─── The adapter ────────────────────────────────────────────────────────────

export interface CreateAgentConnectionOptions {
    /** The agent's display name, "Claude", for its status and for error messages. */
    readonly agent: string;
    /**
     * Runs one turn: sends the prompt, reports what comes back, and resolves
     * when the turn is over with why it ended. Resolving with nothing means
     * `done`, or `cancelled` when the user stopped it.
     *
     * A rejection is worded for the user from the error's message. Before the
     * agent has the prompt it means the prompt could not be sent, and the user
     * is offered it back. After, it means the turn broke: the message goes in
     * the transcript, and the turn ends with `error`.
     */
    readonly prompt: (
        prompt: PromptValue,
        attachments: readonly PromptAttachment[],
        turn: AgentTurn,
    ) => Promise<TurnStopReason | void>;
    /**
     * Switches the agent to one of the modes it reported. The switch is
     * reported once this resolves; when it rejects, the picker goes back to
     * the mode still in force. Without it, the agent's modes cannot be changed.
     */
    readonly setMode?: (modeId: string) => void | Promise<unknown>;
    /**
     * Starts the agent, or restarts it, reporting its status as it goes.
     * Absent when the application owns the agent's lifetime, and a failure
     * banner then offers no retry.
     */
    readonly start?: () => void;
    /**
     * Whether the agent can take a prompt now, when its status does not say.
     * Defaults to the status being `ready`.
     */
    readonly ready?: () => boolean;
    /** Where the agent is to begin with. Defaults to `stopped` with a `start`, and `ready` without. */
    readonly status?: AgentStatus;
    /** The clock stamped on transcript actions. Defaults to `Date.now`. */
    readonly now?: () => number;
}

/** An {@link AgentConnection}, and the agent's side of it. */
export interface AdapterConnection extends AgentConnection, AgentReporter {
    /**
     * Where the agent is, as the adapter knows it: starting, ready, failed and
     * why. `working` is reported by the connection itself while a turn runs.
     *
     * A `stopped` or `failed` agent will answer nothing more, so what is
     * waiting is withdrawn and a running turn ends.
     */
    reportStatus(status: AgentStatus): void;
    /** {@link AgentTurn.received}, for an agent whose messages arrive outside `prompt`. */
    promptReceived(): void;
}

// ─── Implementation ─────────────────────────────────────────────────────────

interface Turn {
    readonly controller: AbortController;
    /** Whether the agent has shown it has the prompt, so `sendPrompt` has resolved. */
    delivered: boolean;
    cancelled: boolean;
    readonly deliver: () => void;
    readonly refuse: (error: Error) => void;
}

/** A question the user has not answered. */
interface Waiting<TAnswer> {
    readonly answer: Promise<TAnswer | undefined>;
    readonly settle: (answer: TAnswer | undefined) => void;
}

/** Words the user can read, from whatever an agent's library rejected with. */
function readable(error: unknown, fallback: string): string {
    if (typeof error === 'string' && error) return error;
    if (typeof error === 'object' && error !== null) {
        const { message } = error as { message?: unknown };
        if (typeof message === 'string' && message) return message;
    }
    return fallback;
}

export function createAgentConnection(options: CreateAgentConnectionOptions): AdapterConnection {
    const now = options.now ?? Date.now;
    const listeners = new Set<AgentSessionListener>();

    let status: AgentStatus =
        options.status ??
        (options.start ? { state: 'stopped' } : { state: 'ready', agent: options.agent });
    let modes: AgentModes = { available: [] };
    let commands: readonly CommandItem[] = [];
    let usage: UsageReadout | undefined;
    let turn: Turn | undefined;
    let notices = 0;

    // Kept per kind, so that an input's key given to `answerApproval` finds
    // nothing, rather than taking the request out with an answer its agent
    // cannot read. The order is across both: a stopped turn answers them as
    // they were asked.
    const approvals = new Map<string, Waiting<ApprovalDecision>>();
    const inputs = new Map<string, Waiting<InputResponse>>();
    const asked: {
        readonly kind: PendingRequestKind;
        readonly id: string;
        /** The turn that asked, when one did, rather than the agent outside any. */
        readonly by: Turn | undefined;
    }[] = [];

    const emit = (event: AgentSessionEvent) => {
        for (const listener of [...listeners]) listener(event);
    };
    const setStatus = (next: AgentStatus) => {
        status = next;
        emit({ type: 'status', status });
    };
    const setModes = (next: AgentModes) => {
        modes = next;
        emit({ type: 'modes', modes });
    };
    const name = () => ('agent' in status ? status.agent : options.agent);

    // ─── Requests ───────────────────────────────────────────────────────────

    /** Takes a request out to answer it: once, so the first answer is the one. */
    function settle<TAnswer>(
        kind: PendingRequestKind,
        waiting: Map<string, Waiting<TAnswer>>,
        id: string,
        answer: TAnswer | undefined,
    ): boolean {
        const request = waiting.get(id);
        if (!request) return false;
        waiting.delete(id);
        asked.splice(
            asked.findIndex((one) => one.kind === kind && one.id === id),
            1,
        );
        request.settle(answer);
        return true;
    }

    function withdraw(kind: PendingRequestKind, id: string, reason?: string) {
        const was =
            kind === 'approval'
                ? settle(kind, approvals, id, undefined)
                : settle(kind, inputs, id, undefined);
        if (was) emit({ type: 'withdrawn', kind, id, ...(reason ? { reason } : {}) });
    }

    function withdrawAll(reason?: string) {
        for (const { kind, id } of [...asked]) withdraw(kind, id, reason);
    }

    /**
     * Shows `action`, which asks for everything in `ids`, and resolves with an
     * answer for each.
     */
    function ask<TAnswer>(
        kind: PendingRequestKind,
        waiting: Map<string, Waiting<TAnswer>>,
        ids: readonly string[],
        action: AgentTranscriptAction,
        signal: AbortSignal | undefined,
        by: Turn | undefined,
    ): Promise<readonly (TAnswer | undefined)[]> {
        // Nobody is left to ask in a turn the user has stopped.
        if (signal?.aborted || turn?.cancelled) return Promise.resolve(ids.map(() => undefined));
        delivered();

        const known = ids.every((id) => waiting.has(id));
        const answers = ids.map((id) => {
            const already = waiting.get(id);
            if (already) return already.answer;

            let settleAnswer: Waiting<TAnswer>['settle'] = () => undefined;
            const answer = new Promise<TAnswer | undefined>((resolve) => {
                settleAnswer = resolve;
            });
            const takeBack = () => withdraw(kind, id);
            waiting.set(id, {
                answer,
                settle: (given) => {
                    signal?.removeEventListener('abort', takeBack);
                    settleAnswer(given);
                },
            });
            asked.push({ kind, id, by });
            signal?.addEventListener('abort', takeBack, { once: true });
            return answer;
        });
        if (!known) report(action);
        return Promise.all(answers);
    }

    async function askApproval(
        request: ApprovalRequest,
        { signal }: AgentRequestOptions = {},
        by: Turn | undefined,
    ) {
        const action = { type: 'agent/approval', request } as const;
        const [answer] = await ask('approval', approvals, [request.id], action, signal, by);
        return answer;
    }

    function askInputs(
        requests: readonly InputRequest[],
        { signal, correlationId }: AgentInputRequestOptions = {},
        by: Turn | undefined,
    ) {
        const action: AgentTranscriptAction = {
            type: 'agent/input-required',
            requests,
            ...(correlationId !== undefined ? { correlationId } : {}),
        };
        const keys = requests.map(({ key }) => key);
        return ask('input', inputs, keys, action, signal, by);
    }

    // ─── Turns ──────────────────────────────────────────────────────────────

    function delivered() {
        if (!turn || turn.delivered) return;
        turn.delivered = true;
        turn.deliver();
    }

    function endTurn(ended: Turn, reason: TurnStopReason) {
        if (turn !== ended) return;
        delivered();
        // What the turn asked and did not wait for has nobody to answer to now.
        for (const { kind, id, by } of [...asked]) if (by === ended) withdraw(kind, id);
        turn = undefined;
        // Ready before the turn's end is reported, so whoever sends the next
        // prompt on hearing it finds the agent free.
        if (status.state === 'working') setStatus({ state: 'ready', agent: status.agent });
        emit({ type: 'turn-end', reason });
    }

    /** Ends a turn that never reached the agent: no turn, only a prompt to offer back. */
    function refuseTurn(refused: Turn, message: string) {
        turn = undefined;
        if (status.state === 'working') setStatus({ state: 'ready', agent: status.agent });
        refused.refuse(new Error(message));
    }

    function failTurn(failed: Turn, error: unknown) {
        if (turn !== failed) return;
        // An agent that breaks while being stopped has still been stopped,
        // which is all the user asked for.
        if (failed.cancelled) return endTurn(failed, 'cancelled');

        const message = readable(error, `${name()} couldn't finish.`);
        if (!failed.delivered) return refuseTurn(failed, message);

        // Under an id of its own, so it cannot run on from the agent's last
        // sentence.
        report({
            type: 'agent/message-chunk',
            role: 'system',
            text: message,
            messageId: `turn-error-${++notices}`,
        });
        endTurn(failed, 'error');
    }

    // ─── Reporting ──────────────────────────────────────────────────────────

    function report(action: AgentTranscriptAction) {
        emit({
            type: 'transcript',
            action: isTimed(action) ? { ...action, at: action.at ?? now() } : action,
        });
    }

    const reporter: AgentReporter = {
        report(action) {
            delivered();
            report(action);
        },
        reportModes(next) {
            delivered();
            setModes(next);
        },
        reportMode(modeId) {
            delivered();
            if (modes.current !== modeId) setModes({ ...modes, current: modeId });
        },
        reportCommands(next) {
            delivered();
            commands = next;
            emit({ type: 'commands', commands });
        },
        reportUsage(next) {
            delivered();
            usage = next;
            emit({ type: 'usage', usage });
        },
        requestApproval: (request, asking) => askApproval(request, asking, undefined),
        requestInput: async (request, asking) => (await askInputs([request], asking, undefined))[0],
        requestInputs: (requests, asking) => askInputs(requests, asking, undefined),
    };

    /** The reporter, for as long as `current` is the turn running. */
    function reporterFor(current: Turn): AgentTurn {
        const live = () => turn === current;
        const during =
            <TArgs extends readonly unknown[]>(run: (...args: TArgs) => void) =>
            (...args: TArgs) => {
                if (live()) run(...args);
            };
        return {
            signal: current.controller.signal,
            received: during(delivered),
            report: during(reporter.report),
            reportModes: during(reporter.reportModes),
            reportMode: during(reporter.reportMode),
            reportCommands: during(reporter.reportCommands),
            reportUsage: during(reporter.reportUsage),
            requestApproval: async (request, asking) =>
                live() ? askApproval(request, asking, current) : undefined,
            requestInput: async (request, asking) =>
                live() ? (await askInputs([request], asking, current))[0] : undefined,
            requestInputs: async (requests, asking) =>
                live() ? askInputs(requests, asking, current) : requests.map(() => undefined),
        };
    }

    return {
        ...reporter,

        subscribe(listener) {
            listeners.add(listener);
            listener({ type: 'status', status });
            listener({ type: 'modes', modes });
            listener({ type: 'commands', commands });
            if (usage) listener({ type: 'usage', usage });
            return () => {
                listeners.delete(listener);
            };
        },

        async sendPrompt(prompt, attachments) {
            if (turn) {
                throw new Error(`${name()} is still working. Stop it, or wait for it to finish.`);
            }
            if (!(options.ready?.() ?? status.state === 'ready')) {
                throw new Error(`${name()} isn't ready for a prompt yet.`);
            }

            return new Promise<void>((deliver, refuse) => {
                const started: Turn = {
                    controller: new AbortController(),
                    delivered: false,
                    cancelled: false,
                    deliver,
                    refuse,
                };
                turn = started;
                setStatus({ state: 'working', agent: name() });

                // Called at once, and in a promise, so that an adapter which
                // throws instead of rejecting fails the same way.
                new Promise<TurnStopReason | void>((resolve) => {
                    resolve(options.prompt(prompt, attachments, reporterFor(started)));
                }).then(
                    (reason) =>
                        endTurn(started, reason ?? (started.cancelled ? 'cancelled' : 'done')),
                    (error: unknown) => failTurn(started, error),
                );
            });
        },

        cancel() {
            const waiting = asked.length > 0;
            withdrawAll();

            const running = turn;
            if (!running || running.cancelled) return;
            running.cancelled = true;

            const abort = () => {
                if (turn === running) running.controller.abort();
            };
            // An agent should have its answers before it hears the turn was
            // stopped, and some protocols insist on it. The answers above only
            // resolve promises, and an adapter sends them a few ticks later,
            // so the stop waits a task behind them.
            if (waiting) setTimeout(abort, 0);
            else abort();
        },

        setMode(modeId) {
            if (!options.setMode) return;
            if (modes.current === modeId) return;
            if (!modes.available.some((mode) => mode.id === modeId)) return;

            // An agent need not echo the switch, so success is taken as it. An
            // echo that follows finds nothing changed and says nothing.
            const confirm = () => {
                if (modes.current !== modeId) setModes({ ...modes, current: modeId });
            };
            // Refused: a picker that moved ahead of the agent moves back.
            const refuse = () => emit({ type: 'modes', modes });
            try {
                const switched = options.setMode(modeId);
                if (switched) switched.then(confirm, refuse);
                else confirm();
            } catch {
                refuse();
            }
        },

        answerApproval(id, decision) {
            settle('approval', approvals, id, decision);
        },

        answerInput(response) {
            settle('input', inputs, response.key, response);
        },

        ...(options.start ? { start: options.start } : {}),

        reportStatus(next) {
            setStatus(next);
            if (next.state !== 'stopped' && next.state !== 'failed') return;

            const reason = next.state === 'failed' ? next.message : `${name()} stopped.`;
            withdrawAll(reason);

            // Nothing more will come of a turn the agent was in the middle of,
            // and its library may never settle the prompt.
            const running = turn;
            if (!running) return;
            if (!running.delivered) refuseTurn(running, reason);
            else endTurn(running, running.cancelled ? 'cancelled' : 'error');
            running.controller.abort();
        },

        promptReceived: delivered,
    };
}

/** The actions that carry a time. */
const TIMED = [
    'agent/message-chunk',
    'agent/thought-chunk',
    'agent/tool-call',
    'agent/input-required',
    'agent/plan',
    'agent/approval',
    'agent/custom',
] as const;

type TimedAction = Extract<AgentTranscriptAction, { readonly type: (typeof TIMED)[number] }>;

function isTimed(action: AgentTranscriptAction): action is TimedAction {
    return (TIMED as readonly string[]).includes(action.type);
}
