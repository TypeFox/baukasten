/**
 * The session behind the screen: what the UI can ask of an agent, and what
 * the agent tells the UI.
 *
 * Everything else in this entry describes what is *on* the screen. Without
 * this, every application rebuilt the part in between by hand — the agent's
 * status, sending a prompt, stopping a turn, routing each answer back to the
 * request it belongs to — and each rebuild named its protocol on every line.
 * An {@link AgentConnection} is that part, named once and protocol-free, so an
 * adapter implements it over a wire and a UI drives it without knowing which.
 *
 * **Everything reported is plain data.** The agent may live in another
 * process from its UI — an editor's extension host on one side, a webview on
 * the other — and a connection reported across that gap has to survive being
 * posted as a message. So events carry no functions, no class instances and
 * no host objects; they round-trip through `JSON.stringify` and
 * `structuredClone` unchanged.
 *
 * **One way to say each thing.** Requests the user answers already have a
 * vocabulary — `agent/approval` and `agent/input-required` in
 * {@link TranscriptAction} — and adapters already map onto it. A connection
 * reports a request with those actions rather than with an event of its own,
 * so there is never a question of which of two arrivals to believe. What the
 * transcript cannot say, the session events say instead.
 */

import type { TranscriptAction } from './transcript';
import type {
    ApprovalDecision,
    CommandItem,
    InputResponse,
    Open,
    PromptAttachment,
    PromptValue,
} from './types';
import type { UsageReadout } from './servers';

// ─── Status ─────────────────────────────────────────────────────────────────

/** Why an agent failed, for the reasons the library knows how to explain. */
export const AGENT_FAILURE_REASONS = [
    /** The agent's program isn't there to run. */
    'not-installed',
    /** It runs, but wants the user to sign in first. */
    'sign-in',
    /** It exited on its own, or was killed. */
    'stopped',
    /** It never answered. */
    'timeout',
    'other',
] as const;

export type KnownAgentFailureReason = (typeof AGENT_FAILURE_REASONS)[number];

/**
 * Open — an adapter for an agent this version has never met may know a more
 * precise reason than any here, and a status banner should still show it
 * rather than refuse to compile.
 */
export type AgentFailureReason = Open<KnownAgentFailureReason>;

/** Narrows an open reason to the known set, for choosing an icon or a remedy. */
export function isKnownAgentFailureReason(
    reason: AgentFailureReason,
): reason is KnownAgentFailureReason {
    return (AGENT_FAILURE_REASONS as readonly string[]).includes(reason);
}

/**
 * Where the agent is, as the UI shows it.
 *
 * Closed: this is a value adapters normalise *to*, and a banner or a stop
 * button switches over it exhaustively. `working` is the one that matters for
 * the composer — it means a turn is running and can be cancelled.
 *
 * `agent` is the agent's display name, not an identity: it is for a sentence
 * like "Helper is starting", and nothing should be keyed off it.
 */
export type AgentStatus =
    | { readonly state: 'stopped' }
    | { readonly state: 'starting'; readonly agent: string }
    | { readonly state: 'ready'; readonly agent: string }
    | { readonly state: 'working'; readonly agent: string }
    | {
          readonly state: 'failed';
          readonly agent: string;
          readonly reason: AgentFailureReason;
          /** What went wrong, in words the user can act on. */
          readonly message: string;
          /**
           * What a developer needs to see, such as the tail of the agent's
           * stderr. Shown on request rather than as the message, because it is
           * rarely written for the person reading the banner.
           */
          readonly detail?: string;
          /** How to fix it, when there is a known way. */
          readonly help?: string;
      };

// ─── Modes ──────────────────────────────────────────────────────────────────

/** One way of working the agent offers — "ask before editing", "plan only". */
export interface AgentMode {
    /** Passed back to {@link AgentConnection.setMode}. */
    readonly id: string;
    readonly name: string;
    readonly description?: string;
}

/**
 * The agent's modes and the one in force.
 *
 * Reported whole on every change rather than as a separate "current mode"
 * event, so the last report is always the truth and a listener that joined
 * late never has to merge two streams to find it.
 */
export interface AgentModes {
    /** Empty when the agent has no modes; the picker then has nothing to show. */
    readonly available: readonly AgentMode[];
    /** The {@link AgentMode.id} in force. Absent only when there are none. */
    readonly current?: string;
}

// ─── Turns ──────────────────────────────────────────────────────────────────

/** Why a turn ended, for the reasons the library knows how to word. */
export const TURN_STOP_REASONS = [
    /** The agent finished what it was asked. */
    'done',
    /** The user stopped it. */
    'cancelled',
    /** It ran out of room to answer in. */
    'max-tokens',
    /** It made as many requests in one turn as it may. */
    'max-turn-requests',
    /** It declined to continue. */
    'refusal',
    /**
     * It broke partway: the agent went away or the turn's request failed.
     * Not an agent's reason — no agent stops on purpose with it — but the
     * connection's, so the UI can tell a turn that broke from one that ended.
     */
    'error',
] as const;

export type KnownTurnStopReason = (typeof TURN_STOP_REASONS)[number];

/** Open — the agent decides why it stopped, and may have a reason of its own. */
export type TurnStopReason = Open<KnownTurnStopReason>;

/** Narrows an open reason to the known set, for choosing what to tell the user. */
export function isKnownTurnStopReason(reason: TurnStopReason): reason is KnownTurnStopReason {
    return (TURN_STOP_REASONS as readonly string[]).includes(reason);
}

// ─── Events ─────────────────────────────────────────────────────────────────

/**
 * The transcript actions a connection may report.
 *
 * The rest are the UI's own. `user/*` describe what the user did, which the UI
 * knew first, and `user/send` carries attachments that may hold a `File` —
 * not plain data. `reset` is the application's decision. The two ways of
 * settling a request without an answer, `approval/withdraw` and
 * `agent/input-resolved`, are reported as a {@link AgentSessionEvent}
 * `withdrawn` instead: an input request can only be resolved through the
 * transcript by the id of its entry, which the reducer mints and a connection
 * never sees, and a withdrawal of either kind has to settle the request's
 * pending answer as well as its card.
 *
 * `approval/resolve` stays: it is how a connection reports an approval the
 * client answered itself (`by: 'client'`) — a policy, a validator, a
 * remembered "always" — after reporting the request with `agent/approval`.
 */
export type AgentTranscriptAction = Exclude<
    TranscriptAction,
    {
        readonly type:
            | 'user/send'
            | 'user/sent'
            | 'user/failed'
            | 'reset'
            | 'approval/withdraw'
            | 'agent/input-resolved';
    }
>;

/** Which kind of request a {@link AgentSessionEvent} `withdrawn` takes back. */
export type PendingRequestKind = 'approval' | 'input';

/**
 * What a connection tells the UI.
 *
 * - `transcript` — something for the transcript, including the requests the
 *   user answers: an {@link ApprovalRequest} arrives as `agent/approval` and is
 *   answered by its `id`; an {@link InputRequest} arrives as
 *   `agent/input-required` and is answered by its `key`.
 * - `withdrawn` — a request will not be answered after all, because its turn
 *   was cancelled, the agent went away, or it took the request back. The
 *   connection has already told the agent whatever the protocol requires; the
 *   UI only closes the card. Withdrawing an answered request does nothing.
 * - `status`, `modes`, `commands`, `usage` — the latest value, whole. Each
 *   replaces the one before rather than patching it.
 * - `turn-end` — the turn is over, and why. Open message and thought entries
 *   are closed by the UI on receiving it, not reported separately.
 */
export type AgentSessionEvent =
    | { readonly type: 'transcript'; readonly action: AgentTranscriptAction }
    | {
          readonly type: 'withdrawn';
          readonly kind: PendingRequestKind;
          /** The approval's `id`, or the input request's `key`. */
          readonly id: string;
          /** Shown on the card in place of the default explanation. */
          readonly reason?: string;
      }
    | { readonly type: 'status'; readonly status: AgentStatus }
    | { readonly type: 'modes'; readonly modes: AgentModes }
    | { readonly type: 'commands'; readonly commands: readonly CommandItem[] }
    | { readonly type: 'usage'; readonly usage: UsageReadout }
    | { readonly type: 'turn-end'; readonly reason: TurnStopReason };

export type AgentSessionListener = (event: AgentSessionEvent) => void;

// ─── Connection ─────────────────────────────────────────────────────────────

/**
 * A live session with one agent, as the UI drives it.
 *
 * Implemented by an adapter over a wire, or by the view half of a relay over a
 * message channel, and consumed by the UI without knowing which. An adapter
 * gets all of the below from `createAgentConnection`, for the one function that
 * runs a prompt. The methods
 * are the UI's requests; everything the agent says comes back through
 * {@link AgentConnection.subscribe}.
 *
 * Answers are idempotent at this boundary: the first answer to a request wins
 * and later ones are ignored, as is an answer to a request that was withdrawn
 * or never asked. Two cards for one request, a double click, or a client
 * policy racing the user then cannot answer the agent twice — which most
 * protocols treat as an error, and some as a second decision.
 */
export interface AgentConnection {
    /**
     * Listens until the returned function is called.
     *
     * A new listener is first told the current `status`, `modes`, `commands`
     * and `usage`, so whoever subscribes mid-session starts from the truth
     * rather than waiting for the next change. The transcript is not
     * replayed: an `AgentSession` keeps it, beside the connection.
     */
    subscribe(listener: AgentSessionListener): () => void;

    /**
     * Sends a prompt, starting a turn.
     *
     * Resolves once the agent has the prompt, not when the turn ends — that is
     * reported as `turn-end`. Rejects with an `Error` whose message the user
     * can read when the prompt could not be sent, so the UI can mark the
     * message failed and offer it back.
     *
     * An attachment may carry a `File` or an object URL, which mean nothing in
     * another process: a relay reads them into data before they cross.
     */
    sendPrompt(prompt: PromptValue, attachments: readonly PromptAttachment[]): Promise<void>;

    /**
     * Stops the turn in progress. Requests still pending are answered as
     * cancelled by the connection and reported `withdrawn`, so the UI does not
     * answer them itself.
     */
    cancel(): void;

    /** Switches to one of the reported {@link AgentModes}; the change comes back as `modes`. */
    setMode(modeId: string): void;

    /**
     * Answers the approval whose {@link ApprovalRequest.id} is `id`.
     *
     * The whole decision rather than an option id: an adapter for a protocol
     * without option ids answers from `outcome`, and `scope` is what a
     * standing grant is remembered under.
     */
    answerApproval(id: string, decision: ApprovalDecision): void;

    /**
     * Answers one input request: the one whose {@link InputRequest.key} is
     * `response.key`. The key is not passed separately, so the two cannot
     * disagree.
     */
    answerInput(response: InputResponse): void;

    /**
     * Starts the agent, or restarts it after it stopped or failed.
     *
     * Optional: absent when the application owns the agent's lifetime, in
     * which case a failure banner offers no retry.
     */
    start?(): void;
}

// ─── Pending requests ───────────────────────────────────────────────────────

/**
 * Requests waiting for an answer, by id, each answerable once.
 *
 * What an adapter keeps beside a protocol: the reply to send for each request
 * the agent is blocked on. Settling takes the request out, so the second of
 * two answers finds nothing and does nothing — first answer wins without any
 * caller remembering what it already answered. Withdrawing takes them all out,
 * for the answers a cancelled turn still owes.
 */
export interface PendingRequests<T> {
    /**
     * Parks a request. Returns false, keeping the first, when `id` is already
     * pending: a request re-sent under the same id is still one request, and
     * its first reply is the one waiting.
     */
    add(id: string, value: T): boolean;
    /**
     * Takes a request out to answer it. Undefined when it is not pending —
     * already answered, withdrawn, or never asked — and the caller then sends
     * nothing.
     */
    settle(id: string): T | undefined;
    /** Takes every pending request out, oldest first, to answer as cancelled. */
    withdrawAll(): readonly (readonly [id: string, value: T])[];
    has(id: string): boolean;
    readonly size: number;
}

export function createPendingRequests<T>(): PendingRequests<T> {
    // A Map iterates in insertion order, which is the order the requests were
    // asked in — the order a cancelled turn should answer them.
    const pending = new Map<string, T>();

    return {
        add(id, value) {
            if (pending.has(id)) return false;
            pending.set(id, value);
            return true;
        },
        settle(id) {
            if (!pending.has(id)) return undefined;
            const value = pending.get(id) as T;
            pending.delete(id);
            return value;
        },
        withdrawAll() {
            const all = [...pending];
            pending.clear();
            return all;
        },
        has(id) {
            return pending.has(id);
        },
        get size() {
            return pending.size;
        },
    };
}
