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

import type { AgentConnection, AgentFailureReason, AgentModes } from '../connection';
import { createAgentConnection, type AgentTurn } from '../createAgentConnection';
import { promptToText } from '../prompt';
import type { UsageReadout } from '../servers';
import type { CommandItem, PromptAttachment, PromptValue } from '../types';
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

export function createMockConnection(options: MockConnectionOptions = {}): MockConnection {
    const agent = options.agent ?? 'Mock agent';
    let speed = options.speed ?? 1;
    let starts = 0;
    let turns = 0;
    let messages = 0;
    let listening = 0;
    let running = false;

    const connection = createAgentConnection({
        agent,
        status: options.status === 'stopped' ? { state: 'stopped' } : { state: 'ready', agent },
        start,
        setMode: () => undefined,

        async prompt(prompt, attachments, turn) {
            const number = ++turns;
            const steps =
                typeof options.reply === 'function'
                    ? options.reply(prompt, number, attachments)
                    : (options.reply ?? echo(prompt));

            // The agent has the prompt before it says anything.
            turn.received();
            running = true;
            try {
                await Promise.resolve();
                for (const step of steps) {
                    if (step.kind === 'user') continue;
                    await wait(step.delay ?? DEFAULT_STEP_DELAY, turn.signal);
                    if (turn.signal.aborted) return;
                    await play(step, number, turn);
                    if (turn.signal.aborted) return;
                }
                reportUsage(number);
            } finally {
                running = false;
            }
        },
    });

    let ready = options.status !== 'stopped';
    connection.subscribe((event) => {
        if (event.type !== 'status') return;
        ready = event.status.state === 'ready' || event.status.state === 'working';
    });

    if (options.modes) connection.reportModes(options.modes);
    if (options.commands) connection.reportCommands(options.commands);
    reportUsage(0);

    function reportUsage(completed: number): void {
        const usage = options.usage?.(completed);
        if (usage) connection.reportUsage(usage);
    }

    /** Waits, or stops waiting as soon as the turn is stopped. */
    function wait(ms: number, signal?: AbortSignal): Promise<void> {
        if (options.wait) return options.wait(ms);
        if (ms <= 0 || signal?.aborted) return Promise.resolve();
        return new Promise((resolve) => {
            const done = () => {
                clearTimeout(timer);
                signal?.removeEventListener('abort', done);
                resolve();
            };
            const timer = setTimeout(done, ms / speed);
            signal?.addEventListener('abort', done);
        });
    }

    /**
     * Plays one step. Ids are scoped to the turn, so a script replayed every
     * turn asks new questions rather than re-asking answered ones.
     */
    async function play(step: MockStep, number: number, turn: AgentTurn): Promise<void> {
        const { signal } = turn;
        const scoped = (id: string) => `${number}:${id}`;

        switch (step.kind) {
            case 'user':
                return;

            case 'message': {
                const messageId = scoped(`message-${messages++}`);
                const chunk = step.typing === false ? step.text.length : TYPING_CHUNK;
                for (let at = 0; at < step.text.length; at += chunk) {
                    if (step.typing !== false) await wait(TYPING_INTERVAL_MS, signal);
                    if (signal.aborted) return;
                    turn.report({
                        type: 'agent/message-chunk',
                        text: step.text.slice(at, at + chunk),
                        messageId,
                    });
                }
                turn.report({ type: 'agent/message-end' });
                return;
            }

            case 'thought': {
                const duration = step.duration ?? DEFAULT_DURATION;
                turn.report({ type: 'agent/thought-chunk', text: step.text });
                await wait(duration, signal);
                if (signal.aborted) return;
                turn.report({ type: 'agent/thought-end', durationMs: duration });
                return;
            }

            case 'tool': {
                const correlationId = scoped(step.correlationId ?? step.title);
                turn.report({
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
                await wait(step.duration ?? DEFAULT_DURATION, signal);
                if (signal.aborted) return;
                turn.report({
                    type: 'agent/tool-update',
                    correlationId,
                    patch: step.error
                        ? { status: 'failed', error: step.error }
                        : { status: 'completed', result: step.result },
                });
                return;
            }

            case 'plan':
                turn.report({ type: 'agent/plan', items: step.items });
                return;

            case 'approval':
                await turn.requestApproval({
                    ...step.request,
                    id: scoped(step.request.id),
                    tool: step.request.tool && {
                        ...step.request.tool,
                        correlationId: scoped(step.request.tool.correlationId),
                    },
                });
                return;

            case 'input-required':
                await turn.requestInputs(
                    step.requests.map((request) => ({ ...request, key: scoped(request.key) })),
                    { correlationId: step.correlationId && scoped(step.correlationId) },
                );
                return;
        }
    }

    function start(): void {
        const attempt = ++starts;
        // What the last run was in the middle of goes with it.
        if (running) connection.reportStatus({ state: 'stopped' });
        connection.reportStatus({ state: 'starting', agent });

        void wait(options.startDelay ?? 600).then(() => {
            // A later start superseded this one.
            if (attempt !== starts) return;
            const failure = attempt === 1 ? options.startFailure : undefined;
            connection.reportStatus(
                failure ? { state: 'failed', agent, ...failure } : { state: 'ready', agent },
            );
        });
    }

    return {
        ...connection,
        start,

        async sendPrompt(prompt, attachments) {
            // Said before a turn opens, as an agent that is not there would be
            // found out.
            if (!ready) throw new Error(`${agent} is not running.`);
            const refused = options.refuse?.(prompt, turns + 1);
            if (refused) throw new Error(refused);
            return connection.sendPrompt(prompt, attachments);
        },

        setSpeed(next) {
            speed = next <= 0 ? 1 : next;
        },

        crash(message = `${agent} exited unexpectedly.`) {
            connection.reportStatus({ state: 'failed', agent, reason: 'stopped', message });
        },

        get listenerCount() {
            return listening;
        },

        subscribe(listener) {
            const unsubscribe = connection.subscribe(listener);
            listening++;
            let subscribed = true;
            return () => {
                if (subscribed) listening--;
                subscribed = false;
                unsubscribe();
            };
        },
    };
}
