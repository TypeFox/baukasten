/**
 * An {@link AgentConnection} over ACP, without the transport.
 *
 * What an ACP client does between the wire and the screen is the same in every
 * application: map each `session/update` onto the transcript or onto the
 * session state around it, park each permission request and elicitation until
 * the user answers, answer them all as cancelled when the turn is stopped,
 * word the stop reason. This is that part, once.
 *
 * **It does not own the transport.** Spawning the agent, framing JSON-RPC,
 * `initialize` and `session/new` stay with the application, which already has
 * a connection — usually the SDK's `ClientSideConnection` — and knows things
 * this cannot: how to find the agent, when the process died, how to sign in.
 * The application gives this an {@link AcpPort} to send through, and calls
 * the inbound methods when the agent sends something. Those are named and
 * shaped as the SDK's `Client` methods are, and use no `this`, so they drop
 * into one unchanged:
 *
 * ```ts
 * let agent: ClientSideConnection | undefined;
 * const acp = createAcpConnection({ port: () => agent, agent: 'Claude' });
 * agent = new ClientSideConnection(() => ({
 *     sessionUpdate: acp.sessionUpdate,
 *     requestPermission: acp.requestPermission,
 *     createElicitation: acp.createElicitation,
 *     // …file system, terminals: the application's own
 * }), stream);
 * ```
 *
 * No Node API is used, so it runs wherever the application's ACP client does:
 * in an extension host beside the process, or in a webview that receives the
 * agent's messages relayed.
 */

import { createPendingRequests } from '../connection';
import type {
    AgentConnection,
    AgentModes,
    AgentSessionEvent,
    AgentSessionListener,
    AgentStatus,
    AgentTranscriptAction,
    TurnStopReason,
} from '../connection';
import type { SessionChangeStore } from '../services';
import type { TranscriptAction } from '../transcript';
import type { UsageReadout } from '../servers';
import type {
    ApprovalDecision,
    CommandItem,
    FileChange,
    InputResponse,
    PromptAttachment,
    PromptValue,
    ServerId,
} from '../types';
import {
    elicitationToolCall,
    toApprovalRequest,
    toCommandItems,
    toInputRequest,
    toPermissionResponse,
    toSessionChanges,
    toTranscriptAction,
    toUsageReadout,
} from './map';
import { toAcpPrompt, type AcpPromptOptions } from './prompt';
import {
    isAcpAvailableCommands,
    isAcpCurrentMode,
    isAcpToolCall,
    isAcpToolCallProgress,
    isAcpUsage,
} from './protocol';
import type {
    AcpCancelNotification,
    AcpElicitation,
    AcpElicitationResponse,
    AcpNewSessionResponse,
    AcpPromptCapabilities,
    AcpPromptRequest,
    AcpPromptResponse,
    AcpRequestPermission,
    AcpRequestPermissionResponse,
    AcpSessionModeState,
    AcpSessionNotification,
    AcpSetSessionModeRequest,
    AcpStopReason,
} from './protocol';

// ─── The port ───────────────────────────────────────────────────────────────

/**
 * The agent methods a connection calls, over whatever the application has.
 *
 * Named and typed as the SDK's `ClientSideConnection` methods are, so that
 * object is a port as it stands. Anything else — a relay posting to the
 * process that owns the agent — implements these three.
 */
export interface AcpPort {
    /**
     * `session/prompt`. Resolves when the turn ends, with why; rejects when
     * the agent refused the prompt or went away.
     */
    prompt(params: AcpPromptRequest): Promise<AcpPromptResponse>;
    /** `session/cancel`, a notification. */
    cancel(params: AcpCancelNotification): void | Promise<void>;
    /** `session/set_mode`. Absent when the application offers no way to switch. */
    setSessionMode?(params: AcpSetSessionModeRequest): Promise<unknown>;
}

export interface AcpConnectionOptions {
    /**
     * How to reach the agent.
     *
     * A function, so the connection can be made before the transport exists —
     * `session/new` can only be answered by a client that is already listening,
     * and the client's handlers are this connection's methods.
     */
    readonly port: AcpPort | (() => AcpPort | undefined);
    /**
     * The agent's display name, for the status while a turn runs when the
     * application has not reported one yet.
     */
    readonly agent?: string;
    /** The status to start from. Defaults to `stopped`. */
    readonly status?: AgentStatus;
    /** Stamped on every request and tool call, for an application that runs several agents. */
    readonly serverId?: ServerId;
    /**
     * How a prompt becomes content blocks: the application's own commands,
     * mentions and attachments. The agent's capabilities come from
     * {@link AcpConnection.sessionOpened} rather than from here.
     */
    readonly prompt?: Omit<AcpPromptOptions, 'capabilities'>;
    /**
     * Starts the agent, or restarts it. Becomes the connection's `start`; when
     * absent, so is that, and a failure banner offers no retry.
     */
    readonly start?: () => void;
    /** The clock stamped on transcript actions. Defaults to `Date.now`. */
    readonly now?: () => number;
    /**
     * Where to report the edits the agent's tool calls show as diffs — how
     * ACP tells a client what an agent changed on its own. A call's diffs
     * are reported once it completes; one that fails changed nothing the
     * client can trust. Usually a `createSessionChanges` store, which keeps
     * the application's own record of a file ahead of the agent's.
     */
    readonly changes?: Pick<SessionChangeStore, 'addReported'>;
}

/**
 * The connection, plus what the application tells it.
 *
 * The {@link AgentConnection} half is the UI's. The rest is the transport's:
 * what the agent sent, and what the application knows about the agent that
 * ACP does not say.
 *
 * **When the prompt has been had.** ACP answers `session/prompt` only when the
 * turn is over, so `sendPrompt` resolves on the first sign the agent is working
 * on it — an update, a permission request, an elicitation — or on the turn's
 * end, whichever comes first. A rejection before then is the prompt failing,
 * and `sendPrompt` rejects with it. One after is the turn failing: the reason
 * is added to the transcript as a system message and the turn ends with the
 * reason `error`, which no agent sends — an agent stopping on purpose and a
 * turn that broke are different things to tell the user.
 */
export interface AcpConnection extends AgentConnection {
    /** A `session/update` arrived. */
    sessionUpdate(params: AcpSessionNotification): Promise<void>;
    /**
     * A `session/request_permission` arrived. Resolves with the reply when the
     * UI answers, or as cancelled when the turn is stopped or the agent goes
     * away first.
     */
    requestPermission(params: AcpRequestPermission): Promise<AcpRequestPermissionResponse>;
    /** An `elicitation/create` arrived. Resolves like {@link requestPermission}. */
    createElicitation(params: AcpElicitation): Promise<AcpElicitationResponse>;

    /**
     * Where the agent is, as the application knows it: starting when it spawns
     * the process, ready once the session is open, failed with the reason when
     * it can say one.
     *
     * The connection reports `working` itself while a turn runs and returns
     * to `ready` when it ends; a status reported here always wins. A `stopped`
     * or `failed` agent will answer nothing, so the requests still waiting are
     * withdrawn, and the session is forgotten until the next one opens.
     */
    reportStatus(status: AgentStatus): void;

    /**
     * `session/new` answered: the session to prompt, its modes, and what the
     * agent said in `initialize` it accepts in a prompt.
     */
    sessionOpened(session: AcpNewSessionResponse, capabilities?: AcpPromptCapabilities): void;
}

// ─── Mapping ────────────────────────────────────────────────────────────────

/**
 * ACP's stop reasons, as the library words them.
 *
 * A reason this version does not know passes through unchanged: it is the
 * agent's to give, and {@link TurnStopReason} is open for exactly that.
 */
export function toTurnStopReason(reason: AcpStopReason | string): TurnStopReason {
    switch (reason) {
        case 'end_turn':
            return 'done';
        case 'cancelled':
            return 'cancelled';
        case 'max_tokens':
            return 'max-tokens';
        case 'max_turn_requests':
            return 'max-turn-requests';
        case 'refusal':
            return 'refusal';
        default:
            return reason;
    }
}

/** A session's modes, as the picker shows them. */
export function toAgentModes(state: AcpSessionModeState | null | undefined): AgentModes {
    if (!state) return { available: [] };
    return {
        available: state.availableModes.map((mode) => ({
            id: mode.id,
            name: mode.name,
            ...(mode.description != null ? { description: mode.description } : {}),
        })),
        current: state.currentModeId,
    };
}

/**
 * The transcript actions a connection may not report.
 *
 * `toTranscriptAction` never produces them — it maps what the agent says, and
 * these are what the user did or the application decided — but its return
 * type is the whole union, and a cast would be a claim with nothing behind it.
 */
const NOT_REPORTED: ReadonlySet<string> = new Set([
    'user/send',
    'user/sent',
    'user/failed',
    'reset',
    'approval/withdraw',
    'agent/input-resolved',
]);

function isReportable(action: TranscriptAction): action is AgentTranscriptAction {
    return !NOT_REPORTED.has(action.type);
}

/** Words the user can read, from whatever a transport rejected with. */
function readable(error: unknown, fallback: string): Error {
    if (error instanceof Error && error.message) return new Error(error.message);
    if (typeof error === 'object' && error !== null) {
        const message = (error as { message?: unknown }).message;
        if (typeof message === 'string' && message) return new Error(message);
    }
    if (typeof error === 'string' && error) return new Error(error);
    return new Error(fallback);
}

// ─── The connection ─────────────────────────────────────────────────────────

/** A reply owed to the agent, and when it was asked, to answer a cancelled turn in order. */
interface Pending<TResponse> {
    readonly asked: number;
    readonly reply: (response: TResponse) => void;
}

interface Turn {
    /** Whether the agent has shown it has the prompt, so `sendPrompt` has resolved. */
    acknowledged: boolean;
    cancelled: boolean;
    readonly acknowledge: () => void;
    readonly refuse: (error: Error) => void;
}

export function createAcpConnection(options: AcpConnectionOptions): AcpConnection {
    const { serverId } = options;
    const now = options.now ?? Date.now;
    const port = (): AcpPort | undefined =>
        typeof options.port === 'function' ? options.port() : options.port;

    const listeners = new Set<AgentSessionListener>();
    // One registry per kind, so that answering a request as the wrong kind —
    // an input key passed to answerApproval — finds nothing, rather than
    // taking the request out and leaving the agent waiting for a reply that
    // can now never be sent.
    const approvals = createPendingRequests<Pending<AcpRequestPermissionResponse>>();
    const inputs = createPendingRequests<Pending<AcpElicitationResponse>>();
    let nextRequest = 1;
    let nextNotice = 1;

    let status: AgentStatus = options.status ?? { state: 'stopped' };
    let modes: AgentModes = { available: [] };
    let commands: readonly CommandItem[] = [];
    let usage: UsageReadout = {};
    let sessionId: string | undefined;
    let capabilities: AcpPromptCapabilities | undefined;
    let turn: Turn | undefined;
    // A call's diffs, by call, until it completes: an agent usually shows the
    // diff while the call is pending and only then says it is done.
    const diffs = new Map<string, readonly FileChange[]>();

    function trackChanges(update: AcpSessionNotification['update']) {
        const store = options.changes;
        if (!store || !(isAcpToolCall(update) || isAcpToolCallProgress(update))) return;
        const shown = toSessionChanges(update);
        if (shown.length > 0) diffs.set(update.toolCallId, shown);
        if (update.status === 'failed') diffs.delete(update.toolCallId);
        if (update.status !== 'completed') return;
        for (const change of diffs.get(update.toolCallId) ?? []) store.addReported(change);
        diffs.delete(update.toolCallId);
    }

    function emit(event: AgentSessionEvent) {
        for (const listener of [...listeners]) listener(event);
    }

    function setStatus(next: AgentStatus) {
        status = next;
        emit({ type: 'status', status });
    }

    function setModes(next: AgentModes) {
        modes = next;
        emit({ type: 'modes', modes });
    }

    function agentName(): string {
        return 'agent' in status ? status.agent : (options.agent ?? 'The agent');
    }

    /**
     * Whether something from the agent is about this session.
     *
     * Before `session/new` has been answered there is nothing to compare with,
     * and agents commonly announce their commands in that gap — so anything
     * arriving then is taken as this session's.
     */
    function isOurs(id: string | undefined): boolean {
        return sessionId === undefined || id === undefined || id === sessionId;
    }

    /** The agent has shown it has the prompt: it is speaking or asking. */
    function heardFromAgent() {
        if (turn && !turn.acknowledged) {
            turn.acknowledged = true;
            turn.acknowledge();
        }
    }

    function withdrawAll(reason?: string) {
        const withdrawn = [
            ...approvals.withdrawAll().map(([id, request]) => ({
                kind: 'approval' as const,
                id,
                asked: request.asked,
                answer: () => request.reply(toPermissionResponse('cancelled')),
            })),
            ...inputs.withdrawAll().map(([id, request]) => ({
                kind: 'input' as const,
                id,
                asked: request.asked,
                answer: () => request.reply({ action: 'cancel' }),
            })),
        ];
        // Answered in the order they were asked, whatever their kind.
        withdrawn.sort((a, b) => a.asked - b.asked);
        for (const { kind, id, answer } of withdrawn) {
            answer();
            emit({ type: 'withdrawn', kind, id, ...(reason ? { reason } : {}) });
        }
    }

    function endTurn(ended: Turn, reason: TurnStopReason) {
        if (turn !== ended) return;
        turn = undefined;
        if (!ended.acknowledged) {
            ended.acknowledged = true;
            ended.acknowledge();
        }
        if (status.state === 'working') setStatus({ state: 'ready', agent: status.agent });
        emit({ type: 'turn-end', reason });
    }

    function failTurn(failed: Turn, error: unknown) {
        if (turn !== failed) return;

        // An agent that dies or errors while being cancelled has still been
        // cancelled, which is all the user asked for.
        if (failed.cancelled) {
            endTurn(failed, 'cancelled');
            return;
        }

        const problem = readable(error, `${agentName()} couldn't finish.`);
        if (!failed.acknowledged) {
            // Never got going: the prompt is what failed, and the UI marks
            // the message so and offers it back.
            turn = undefined;
            failed.acknowledged = true;
            failed.refuse(problem);
            if (status.state === 'working') setStatus({ state: 'ready', agent: status.agent });
            return;
        }

        // Failed partway: the message was delivered, so the failure is the
        // turn's. Said in the transcript, under an id of its own so it cannot
        // run on from the agent's last sentence.
        emit({
            type: 'transcript',
            action: {
                type: 'agent/message-chunk',
                role: 'system',
                text: problem.message,
                messageId: `acp-error-${nextNotice++}`,
                at: now(),
            },
        });
        endTurn(failed, 'error');
    }

    const connection: AcpConnection = {
        subscribe(listener) {
            listeners.add(listener);
            listener({ type: 'status', status });
            listener({ type: 'modes', modes });
            listener({ type: 'commands', commands });
            listener({ type: 'usage', usage });
            return () => {
                listeners.delete(listener);
            };
        },

        async sendPrompt(prompt: PromptValue, attachments: readonly PromptAttachment[]) {
            const target = port();
            if (sessionId === undefined || !target) {
                throw new Error(`${agentName()} isn't ready for a prompt yet.`);
            }
            if (turn) {
                throw new Error(
                    `${agentName()} is still working. Stop it, or wait for it to finish.`,
                );
            }

            let blocks: AcpPromptRequest['prompt'];
            try {
                blocks = await toAcpPrompt(prompt, attachments, {
                    ...options.prompt,
                    capabilities,
                });
            } catch (error) {
                throw readable(error, "Couldn't put the prompt together.");
            }
            // The session may have gone, or another prompt started, while the
            // attachments were being read.
            if (sessionId === undefined) {
                throw new Error(`${agentName()} stopped before the prompt could be sent.`);
            }
            if (turn) {
                throw new Error(
                    `${agentName()} is still working. Stop it, or wait for it to finish.`,
                );
            }

            return new Promise<void>((resolve, reject) => {
                const started: Turn = {
                    acknowledged: false,
                    cancelled: false,
                    acknowledge: resolve,
                    refuse: reject,
                };
                turn = started;
                if (status.state === 'ready' || status.state === 'starting') {
                    setStatus({ state: 'working', agent: status.agent });
                } else if (status.state === 'stopped') {
                    setStatus({ state: 'working', agent: agentName() });
                }

                let response: Promise<AcpPromptResponse>;
                try {
                    response = target.prompt({ sessionId: sessionId as string, prompt: blocks });
                } catch (error) {
                    failTurn(started, error);
                    return;
                }
                response.then(
                    (result) => endTurn(started, toTurnStopReason(result.stopReason)),
                    (error: unknown) => failTurn(started, error),
                );
            });
        },

        cancel() {
            const hadPending = approvals.size + inputs.size > 0;
            withdrawAll();

            const running = turn;
            const target = port();
            if (!running || sessionId === undefined || !target) return;
            running.cancelled = true;

            const params = { sessionId };
            const send = () => {
                // Nothing to report if this fails: the turn's own reply says
                // how it ended, and a dead agent is reported by its status.
                Promise.resolve()
                    .then(() => target.cancel(params))
                    .catch(() => undefined);
            };
            // ACP wants every open request answered before the turn is
            // cancelled. The answers above only resolve promises; the
            // transport writes them a few ticks later, so the cancellation
            // waits a task behind them rather than overtaking them.
            if (hadPending) setTimeout(send, 0);
            else send();
        },

        setMode(modeId) {
            const target = port();
            if (sessionId === undefined || !target?.setSessionMode) return;
            if (!modes.available.some((mode) => mode.id === modeId)) return;
            if (modes.current === modeId) return;

            target.setSessionMode({ sessionId, modeId }).then(
                () => {
                    // Agents need not echo the switch as `current_mode_update`,
                    // so success is taken as the switch. An echo that follows
                    // finds nothing changed and says nothing.
                    if (modes.current !== modeId) setModes({ ...modes, current: modeId });
                },
                () => {
                    // Refused: a picker that moved ahead of the agent moves
                    // back to the mode actually in force.
                    emit({ type: 'modes', modes });
                },
            );
        },

        answerApproval(id: string, decision: ApprovalDecision) {
            approvals.settle(id)?.reply(toPermissionResponse(decision));
        },

        answerInput(response: InputResponse) {
            const request = inputs.settle(response.key);
            if (!request) return;
            if (response.action === 'accept') {
                const content = response.content;
                request.reply(
                    typeof content === 'object' && content !== null && !Array.isArray(content)
                        ? { action: 'accept', content: content as Record<string, unknown> }
                        : { action: 'accept' },
                );
            } else {
                request.reply({ action: response.action });
            }
        },

        ...(options.start ? { start: options.start } : {}),

        async sessionUpdate({ sessionId: about, update }) {
            if (!isOurs(about)) return;
            heardFromAgent();

            if (isAcpAvailableCommands(update)) {
                commands = toCommandItems(update, { serverId });
                emit({ type: 'commands', commands });
                return;
            }
            if (isAcpCurrentMode(update)) {
                if (modes.current !== update.currentModeId) {
                    setModes({ ...modes, current: update.currentModeId });
                }
                return;
            }
            if (isAcpUsage(update)) {
                usage = toUsageReadout(update, usage);
                emit({ type: 'usage', usage });
                return;
            }

            trackChanges(update);
            const action = toTranscriptAction(update, { serverId, at: now() });
            if (action && isReportable(action)) emit({ type: 'transcript', action });
        },

        requestPermission(params) {
            // Another session's request is not this one's to answer, and an
            // agent blocked on it must hear something.
            if (!isOurs(params.sessionId)) {
                return Promise.resolve(toPermissionResponse('cancelled'));
            }
            heardFromAgent();

            const asked = nextRequest++;
            const id = `permission-${asked}`;
            return new Promise((resolve) => {
                approvals.add(id, { asked, reply: resolve });
                emit({
                    type: 'transcript',
                    action: {
                        type: 'agent/approval',
                        request: toApprovalRequest(params, id, { serverId }),
                        at: now(),
                    },
                });
            });
        },

        createElicitation(params) {
            if (!isOurs(params.sessionId ?? undefined)) {
                return Promise.resolve({ action: 'cancel' } as const);
            }
            heardFromAgent();

            const asked = nextRequest++;
            const key = `elicitation-${asked}`;
            const correlationId = elicitationToolCall(params);
            return new Promise((resolve) => {
                inputs.add(key, { asked, reply: resolve });
                emit({
                    type: 'transcript',
                    action: {
                        type: 'agent/input-required',
                        requests: [toInputRequest(params, key, { serverId })],
                        ...(correlationId !== undefined ? { correlationId } : {}),
                        at: now(),
                    },
                });
            });
        },

        reportStatus(next) {
            setStatus(next);
            if (next.state !== 'stopped' && next.state !== 'failed') return;

            sessionId = undefined;
            diffs.clear();
            const reason = next.state === 'failed' ? next.message : `${agentName()} stopped.`;
            withdrawAll(reason);

            // Nothing more will come from a turn the agent was in the middle
            // of, and a transport that dies may never reject its prompt.
            const running = turn;
            if (!running) return;
            if (!running.acknowledged) {
                turn = undefined;
                running.acknowledged = true;
                running.refuse(new Error(reason));
            } else {
                endTurn(running, running.cancelled ? 'cancelled' : 'error');
            }
        },

        sessionOpened(session, promptCapabilities) {
            sessionId = session.sessionId;
            capabilities = promptCapabilities;
            setModes(toAgentModes(session.modes));
        },
    };

    return connection;
}
