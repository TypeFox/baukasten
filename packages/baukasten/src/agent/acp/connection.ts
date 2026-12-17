/**
 * An {@link AgentConnection} over ACP, without the transport.
 *
 * What an ACP client does between the wire and the screen is the same in every
 * application: map each `session/update` onto the transcript or onto the
 * session state around it, answer each permission request and elicitation as
 * the user did, word the stop reason. This is that part, once, on top of what
 * every agent's connection does (`createAgentConnection`).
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
 * const acp = createAcpConnection({ port: () => agent, agent: 'Helper' });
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

import type {
    AgentConnection,
    AgentModes,
    AgentStatus,
    AgentTranscriptAction,
    TurnStopReason,
} from '../connection';
import { createAgentConnection } from '../createAgentConnection';
import type { SessionChangeStore } from '../services';
import type { TranscriptAction } from '../transcript';
import type { UsageReadout } from '../servers';
import type { FileChange, InputResponse, ServerId } from '../types';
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

/** What the user gave a form, as ACP answers an elicitation. */
function toElicitationResponse(response: InputResponse | undefined): AcpElicitationResponse {
    if (!response) return { action: 'cancel' };
    if (response.action !== 'accept') return { action: response.action };
    const { content } = response;
    return typeof content === 'object' && content !== null && !Array.isArray(content)
        ? { action: 'accept', content: content as Record<string, unknown> }
        : { action: 'accept' };
}

// ─── The connection ─────────────────────────────────────────────────────────

export function createAcpConnection(options: AcpConnectionOptions): AcpConnection {
    const { serverId } = options;
    const port = (): AcpPort | undefined =>
        typeof options.port === 'function' ? options.port() : options.port;

    let sessionId: string | undefined;
    let capabilities: AcpPromptCapabilities | undefined;
    let usage: UsageReadout = {};
    let nextRequest = 1;
    // A call's diffs, by call, until it completes: an agent usually shows the
    // diff while the call is pending and only then says it is done.
    const diffs = new Map<string, readonly FileChange[]>();

    const agent = createAgentConnection({
        agent: options.agent ?? 'The agent',
        status: options.status ?? { state: 'stopped' },
        now: options.now,
        start: options.start,
        // The session being open is what makes a prompt possible, whatever the
        // application has reported the agent to be.
        ready: () => sessionId !== undefined && port() !== undefined,

        async prompt(prompt, attachments, { signal }) {
            const blocks = await toAcpPrompt(prompt, attachments, {
                ...options.prompt,
                capabilities,
            });
            // Stopped, or the session gone, while the attachments were read.
            const target = port();
            const session = sessionId;
            if (signal.aborted || session === undefined || !target) return 'cancelled';

            signal.addEventListener('abort', () => {
                if (sessionId === undefined) return;
                // Nothing to report if this fails: the turn's own reply says
                // how it ended, and a dead agent is reported by its status.
                Promise.resolve(target.cancel({ sessionId: session })).catch(() => undefined);
            });
            const { stopReason } = await target.prompt({ sessionId: session, prompt: blocks });
            return toTurnStopReason(stopReason);
        },

        async setMode(modeId) {
            const target = port();
            if (sessionId === undefined || !target?.setSessionMode) {
                throw new Error('The agent has no session to switch.');
            }
            await target.setSessionMode({ sessionId, modeId });
        },
    });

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

    return {
        subscribe: agent.subscribe,
        sendPrompt: agent.sendPrompt,
        cancel: agent.cancel,
        setMode: agent.setMode,
        answerApproval: agent.answerApproval,
        answerInput: agent.answerInput,
        ...(agent.start ? { start: agent.start } : {}),

        async sessionUpdate({ sessionId: about, update }) {
            if (!isOurs(about)) return;
            // Any update is the agent working on the prompt, one this version
            // has nothing to show for included.
            agent.promptReceived();

            if (isAcpAvailableCommands(update)) {
                agent.reportCommands(toCommandItems(update, { serverId }));
                return;
            }
            if (isAcpCurrentMode(update)) {
                agent.reportMode(update.currentModeId);
                return;
            }
            if (isAcpUsage(update)) {
                usage = toUsageReadout(update, usage);
                agent.reportUsage(usage);
                return;
            }

            trackChanges(update);
            const action = toTranscriptAction(update, { serverId });
            if (action && isReportable(action)) agent.report(action);
        },

        async requestPermission(params) {
            // Another session's request is not this one's to answer, and an
            // agent blocked on it must hear something.
            if (!isOurs(params.sessionId)) return toPermissionResponse('cancelled');

            const request = toApprovalRequest(params, `permission-${nextRequest++}`, { serverId });
            return toPermissionResponse((await agent.requestApproval(request)) ?? 'cancelled');
        },

        async createElicitation(params) {
            if (!isOurs(params.sessionId ?? undefined)) return { action: 'cancel' };

            const request = toInputRequest(params, `elicitation-${nextRequest++}`, { serverId });
            return toElicitationResponse(
                await agent.requestInput(request, { correlationId: elicitationToolCall(params) }),
            );
        },

        reportStatus(next) {
            // Forgotten first: nothing more is sent to an agent that has gone.
            if (next.state === 'stopped' || next.state === 'failed') {
                sessionId = undefined;
                diffs.clear();
            }
            agent.reportStatus(next);
        },

        sessionOpened(session, promptCapabilities) {
            sessionId = session.sessionId;
            capabilities = promptCapabilities;
            agent.reportModes(toAgentModes(session.modes));
        },
    };
}
