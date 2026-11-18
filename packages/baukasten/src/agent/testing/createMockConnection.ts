/**
 * A scripted agent behind an {@link AgentConnection}, for driving a whole
 * session — `useAgentSession` and everything it feeds — with no agent running.
 *
 * {@link createMockAgent} plays a transcript; this plays the other side of a
 * conversation. Each prompt starts a turn that plays a script of
 * {@link MockStep}s, and the parts a transcript alone cannot show behave as a
 * real connection's do: an approval or a form *blocks* the turn until it is
 * answered, Stop withdraws whatever is still waiting and ends the turn as
 * cancelled, and the agent has a status, modes, commands and usage that a
 * late subscriber is told on joining.
 *
 * The step vocabulary is the mock agent's, so a script written for one plays
 * on the other. Its `user` steps are skipped: here the user's side comes from
 * the UI.
 */

import {
    createPendingRequests,
    type AgentConnection,
    type AgentFailureReason,
    type AgentModes,
    type AgentSessionEvent,
    type AgentSessionListener,
    type AgentStatus,
    type AgentTranscriptAction,
} from '../connection';
import { promptToText } from '../prompt';
import type { UsageReadout } from '../servers';
import type {
    ApprovalDecision,
    CommandItem,
    InputResponse,
    PromptAttachment,
    PromptValue,
} from '../types';
import type { MockStep } from './createMockAgent';

export interface MockConnectionOptions {
    /** The agent's display name, as status reports carry it. @default 'Mock agent' */
    readonly agent?: string;
    /**
     * What the agent does with a prompt: the same steps every turn, or steps
     * chosen per prompt. Turns are counted from 1.
     */
    readonly reply?:
        | readonly MockStep[]
        | ((
              prompt: PromptValue,
              turn: number,
              attachments: readonly PromptAttachment[],
          ) => readonly MockStep[]);
    /** @default 'ready' */
    readonly status?: 'ready' | 'stopped';
    readonly modes?: AgentModes;
    readonly commands?: readonly CommandItem[];
    /** What the session has cost after `turns` completed turns. Absent reports nothing. */
    readonly usage?: (turns: number) => UsageReadout | undefined;
    /**
     * Makes the first start fail this way, so a failure banner can be seen
     * and its retry exercised: the next start succeeds.
     */
    readonly startFailure?: {
        readonly reason: AgentFailureReason;
        readonly message: string;
        readonly detail?: string;
        readonly help?: string;
    };
    /** How long a start takes, in ms. @default 600 */
    readonly startDelay?: number;
    /** Refuses a prompt, with the message returned, so a failed send can be seen. */
    readonly refuse?: (prompt: PromptValue, turn: number) => string | undefined;
    /** Divides every delay. Read late, so it takes effect mid-turn. @default 1 */
    readonly speed?: number;
    /** Replaces the delay mechanism; tests pass a resolved promise to run instantly. */
    readonly wait?: (ms: number) => Promise<void>;
}

export interface MockConnection extends AgentConnection {
    start(): void;
    setSpeed(speed: number): void;
    /** Ends the agent as if its process exited, failing any turn in progress. */
    crash(message?: string): void;
    /** Listeners currently subscribed. */
    readonly listenerCount: number;
}

const DEFAULT_STEP_DELAY = 300;
const DEFAULT_DURATION = 900;
const TYPING_CHUNK = 3;
const TYPING_INTERVAL_MS = 14;

/** The reply when none is given: says what it was told. */
const echo = (prompt: PromptValue): readonly MockStep[] => [
    {
        kind: 'message',
        text: `You said: ${promptToText(prompt).trim()}`,
    },
];

/** Waits on one blocking request, resolved by its answer or by its withdrawal. */
type Waiter<T> = (answer: T | 'withdrawn') => void;

export function createMockConnection(options: MockConnectionOptions = {}): MockConnection {
    const agent = options.agent ?? 'Mock agent';
    const listeners = new Set<AgentSessionListener>();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const approvals = createPendingRequests<Waiter<ApprovalDecision>>();
    const inputs = createPendingRequests<Waiter<InputResponse>>();

    let status: AgentStatus =
        options.status === 'stopped' ? { state: 'stopped' } : { state: 'ready', agent };
    let modes: AgentModes = options.modes ?? { available: [] };
    const commands = options.commands ?? [];
    let usage = options.usage?.(0);
    let speed = options.speed ?? 1;
    let starts = 0;
    let turns = 0;
    // Bumped whenever a turn is abandoned, so a walk still awaiting a timer
    // finds out and stops instead of talking over the next turn.
    let runId = 0;
    let inTurn = false;
    let messages = 0;

    function emit(event: AgentSessionEvent): void {
        for (const listener of [...listeners]) listener(event);
    }

    function setStatus(next: AgentStatus): void {
        status = next;
        emit({ type: 'status', status });
    }

    function transcript(action: AgentTranscriptAction): void {
        emit({ type: 'transcript', action });
    }

    function wait(ms: number): Promise<void> {
        if (options.wait) return options.wait(ms);
        if (ms <= 0) return Promise.resolve();
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                timers.delete(timer);
                resolve();
            }, ms / speed);
            timers.add(timer);
        });
    }

    /** Settles everything still waiting as withdrawn, oldest first. */
    function withdrawAll(reason?: string): void {
        for (const [id, waiter] of approvals.withdrawAll()) {
            emit({ type: 'withdrawn', kind: 'approval', id, reason });
            waiter('withdrawn');
        }
        for (const [key, waiter] of inputs.withdrawAll()) {
            emit({ type: 'withdrawn', kind: 'input', id: key, reason });
            waiter('withdrawn');
        }
    }

    function abandon(): void {
        runId++;
        timers.forEach(clearTimeout);
        timers.clear();
        inTurn = false;
    }

    /**
     * Plays one step. Ids are scoped to the turn, so a script replayed every
     * turn asks new questions rather than re-asking answered ones.
     */
    async function play(step: MockStep, turn: number, alive: () => boolean): Promise<void> {
        const scoped = (id: string) => `${turn}:${id}`;

        switch (step.kind) {
            case 'user':
                return;

            case 'message': {
                const messageId = scoped(`message-${messages++}`);
                const chunk = step.typing === false ? step.text.length : TYPING_CHUNK;
                for (let at = 0; at < step.text.length; at += chunk) {
                    if (step.typing !== false) await wait(TYPING_INTERVAL_MS);
                    if (!alive()) return;
                    transcript({
                        type: 'agent/message-chunk',
                        text: step.text.slice(at, at + chunk),
                        messageId,
                    });
                }
                transcript({ type: 'agent/message-end' });
                return;
            }

            case 'thought': {
                const duration = step.duration ?? DEFAULT_DURATION;
                transcript({ type: 'agent/thought-chunk', text: step.text });
                await wait(duration);
                if (!alive()) return;
                transcript({ type: 'agent/thought-end', durationMs: duration });
                return;
            }

            case 'tool': {
                const correlationId = scoped(step.correlationId ?? step.title);
                transcript({
                    type: 'agent/tool-call',
                    tool: {
                        correlationId,
                        kind: step.toolKind ?? 'other',
                        title: step.title,
                        target: step.target,
                        status: 'running',
                        arguments: step.arguments,
                    },
                });
                await wait(step.duration ?? DEFAULT_DURATION);
                if (!alive()) return;
                transcript({
                    type: 'agent/tool-update',
                    correlationId,
                    patch: step.error
                        ? { status: 'failed', error: step.error }
                        : { status: 'completed', result: step.result },
                });
                return;
            }

            case 'plan':
                transcript({ type: 'agent/plan', items: step.items });
                return;

            case 'approval': {
                const request = {
                    ...step.request,
                    id: scoped(step.request.id),
                    tool: step.request.tool && {
                        ...step.request.tool,
                        correlationId: scoped(step.request.tool.correlationId),
                    },
                };
                const answered = new Promise<unknown>((resolve) =>
                    approvals.add(request.id, resolve),
                );
                transcript({ type: 'agent/approval', request });
                await answered;
                return;
            }

            case 'input-required': {
                const requests = step.requests.map((request) => ({
                    ...request,
                    key: scoped(request.key),
                }));
                const answered = Promise.all(
                    requests.map(
                        ({ key }) => new Promise<unknown>((resolve) => inputs.add(key, resolve)),
                    ),
                );
                transcript({
                    type: 'agent/input-required',
                    requests,
                    correlationId: step.correlationId && scoped(step.correlationId),
                });
                await answered;
                return;
            }
        }
    }

    async function runTurn(steps: readonly MockStep[], turn: number): Promise<void> {
        const id = ++runId;
        const alive = () => id === runId;

        for (const step of steps) {
            if (step.kind === 'user') continue;
            await wait(step.delay ?? DEFAULT_STEP_DELAY);
            if (!alive()) return;
            await play(step, turn, alive);
            if (!alive()) return;
        }

        inTurn = false;
        turns = turn;
        emit({ type: 'turn-end', reason: 'done' });
        reportUsage();
        setStatus({ state: 'ready', agent });
    }

    function reportUsage(): void {
        const next = options.usage?.(turns);
        if (!next) return;
        usage = next;
        emit({ type: 'usage', usage });
    }

    return {
        get listenerCount() {
            return listeners.size;
        },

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
            if (status.state !== 'ready') {
                throw new Error(
                    status.state === 'working'
                        ? `${agent} is still working on the last prompt.`
                        : `${agent} is not running.`,
                );
            }
            const turn = turns + 1;
            const refused = options.refuse?.(prompt, turn);
            if (refused) throw new Error(refused);

            const steps =
                typeof options.reply === 'function'
                    ? options.reply(prompt, turn, attachments)
                    : (options.reply ?? echo(prompt));

            inTurn = true;
            setStatus({ state: 'working', agent });
            // Started after this resolves: the agent has the prompt first.
            void Promise.resolve().then(() => runTurn(steps, turn));
        },

        cancel() {
            if (!inTurn) return;
            abandon();
            turns++;
            withdrawAll('The turn was stopped.');
            emit({ type: 'turn-end', reason: 'cancelled' });
            setStatus({ state: 'ready', agent });
        },

        setMode(modeId) {
            if (!modes.available.some((mode) => mode.id === modeId)) return;
            modes = { ...modes, current: modeId };
            emit({ type: 'modes', modes });
        },

        answerApproval(id, decision) {
            approvals.settle(id)?.(decision);
        },

        answerInput(response) {
            inputs.settle(response.key)?.(response);
        },

        start() {
            const attempt = ++starts;
            abandon();
            withdrawAll('The agent restarted.');
            setStatus({ state: 'starting', agent });

            void wait(options.startDelay ?? 600).then(() => {
                // A later start superseded this one.
                if (attempt !== starts) return;
                const failure = attempt === 1 ? options.startFailure : undefined;
                setStatus(
                    failure ? { state: 'failed', agent, ...failure } : { state: 'ready', agent },
                );
            });
        },

        setSpeed(next) {
            speed = next <= 0 ? 1 : next;
        },

        crash(message = `${agent} exited unexpectedly.`) {
            abandon();
            withdrawAll('The agent stopped.');
            setStatus({ state: 'failed', agent, reason: 'stopped', message });
        },
    };
}
