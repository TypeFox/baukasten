/**
 * The session's state, held in one place: beside the agent.
 *
 * A connection reports what the agent does as events and forgets them. Some
 * one has to fold them into a transcript, put the user's message in it, keep
 * a turn open from the send to its end, answer each request once and close
 * the cards a cancelled turn took back. When that someone was the view, the
 * conversation lived only in the view that happened to be open: a page that
 * reloaded came back empty, and a second page saw the agent's answers but
 * not the prompts that asked for them.
 *
 * An {@link AgentSession} is that someone, without React, so it runs where
 * the agent does. Its state is plain data, changed only by
 * {@link agentSessionReducer}, which is pure: whoever holds a copy of the
 * state and applies the same updates holds the same state. That is what the
 * relay does — a view gets the state once, then every update — and what makes
 * a view a projection of the session rather than its owner.
 */

import type {
    AgentConnection,
    AgentModes,
    AgentSessionEvent,
    AgentStatus,
    TurnStopReason,
} from './connection';
import { isPromptEmpty, promptToText } from './prompt';
import type { ServerSnapshot, AgentServices } from './services';
import type { UsageReadout } from './servers';
import { createTranscriptState, transcriptReducer } from './transcript';
import type { TranscriptAction, TranscriptState } from './transcript';
import type {
    ApprovalDecision,
    CommandItem,
    InputRequest,
    InputResponse,
    MessageSource,
    PromptAttachment,
    PromptValue,
    SessionChange,
    TranscriptEntry,
} from './types';
import { isInputRequiredEntry, isToolEntry } from './types';

// ─── State ──────────────────────────────────────────────────────────────────

/** A decision on a change, and the content it was made on. */
export interface ChangeDecisionRecord {
    readonly modified: string;
    readonly decision: ApprovalDecision;
}

/** Everything a view draws, as plain data. */
export interface AgentSessionState {
    readonly transcript: TranscriptState;
    /** Where the agent is, for a status badge or a failure banner. */
    readonly status: AgentStatus;
    readonly modes: AgentModes;
    /** The agent's own commands, as last reported. */
    readonly commands: readonly CommandItem[];
    /** Absent until the agent reports any. */
    readonly usage?: UsageReadout;
    /** Whether the connection can be started from a view: a retry on a failure banner. */
    readonly canStart: boolean;
    /**
     * A turn is open: from a send until the turn ends. Kept beside the
     * agent's status, which says `working` only once the agent has the
     * prompt: a stop button that appeared a round trip late would leave a
     * send button to press twice.
     */
    readonly turnOpen: boolean;
    /** Why the last turn ended. Cleared by the next send. */
    readonly stopReason?: TurnStopReason;
    /** What the application's changes service reported last. */
    readonly reportedChanges: readonly SessionChange[];
    /** Decisions made in this session, by path. */
    readonly changeDecisions: Readonly<Record<string, ChangeDecisionRecord>>;
    /**
     * The reported changes with the decisions made here: a decision holds
     * for the content it was made on, so a file changed again is undecided
     * again.
     */
    readonly changes: readonly SessionChange[];
    /** What the application's server service reported last. */
    readonly servers?: ServerSnapshot;
}

/**
 * One change to the state. The host applies each and tells every view, which
 * applies the same one: the updates are the session's history, the state is
 * where it has got to.
 */
export type AgentSessionUpdate =
    | { readonly type: 'transcript'; readonly action: TranscriptAction }
    | { readonly type: 'status'; readonly status: AgentStatus }
    | { readonly type: 'modes'; readonly modes: AgentModes }
    | { readonly type: 'commands'; readonly commands: readonly CommandItem[] }
    | { readonly type: 'usage'; readonly usage?: UsageReadout }
    | { readonly type: 'can-start'; readonly canStart: boolean }
    /** A prompt was sent: the turn is open. */
    | { readonly type: 'turn-start' }
    /** The turn is over, and why. Whatever was still streaming is finished. */
    | { readonly type: 'turn-end'; readonly reason: TurnStopReason }
    /** The prompt never reached the agent, so no turn started and none will end. */
    | { readonly type: 'turn-unsent' }
    | { readonly type: 'changes'; readonly changes: readonly SessionChange[] }
    | {
          readonly type: 'change-decided';
          readonly path: string;
          readonly record: ChangeDecisionRecord;
      }
    | { readonly type: 'servers'; readonly servers?: ServerSnapshot }
    /**
     * The whole state at once, in place of whatever was there: a view's copy
     * when the host it follows starts serving afresh.
     */
    | { readonly type: 'replace'; readonly state: AgentSessionState };

const STOPPED: AgentStatus = { state: 'stopped' };

export function createAgentSessionState(): AgentSessionState {
    return {
        transcript: createTranscriptState(),
        status: STOPPED,
        modes: { available: [] },
        commands: [],
        canStart: false,
        turnOpen: false,
        reportedChanges: [],
        changeDecisions: {},
        changes: [],
    };
}

/** The state without one of its optional parts: absent, not `undefined`, so it stays plain JSON. */
function without(
    state: AgentSessionState,
    key: 'usage' | 'stopReason' | 'servers',
): AgentSessionState {
    const copy: { -readonly [P in keyof AgentSessionState]: AgentSessionState[P] } = { ...state };
    delete copy[key];
    return copy;
}

function decided(
    reported: readonly SessionChange[],
    decisions: Readonly<Record<string, ChangeDecisionRecord>>,
): readonly SessionChange[] {
    return reported.map((change) => {
        const record = decisions[change.path];
        return !change.decision && record && record.modified === change.modified
            ? { ...change, decision: record.decision }
            : change;
    });
}

/**
 * Applies one update. Pure and clock-free, like {@link transcriptReducer}
 * underneath it, so every copy of the state that sees the same updates stays
 * the same.
 */
export function agentSessionReducer(
    state: AgentSessionState,
    update: AgentSessionUpdate,
): AgentSessionState {
    switch (update.type) {
        case 'transcript':
            return { ...state, transcript: transcriptReducer(state.transcript, update.action) };
        case 'status': {
            // A turn cannot outlive its agent, and one that stopped or failed
            // will not report the turn's end.
            const gone = update.status.state === 'stopped' || update.status.state === 'failed';
            return { ...state, status: update.status, turnOpen: gone ? false : state.turnOpen };
        }
        case 'modes':
            return { ...state, modes: update.modes };
        case 'commands':
            return { ...state, commands: update.commands };
        case 'usage':
            return update.usage ? { ...state, usage: update.usage } : without(state, 'usage');
        case 'can-start':
            return { ...state, canStart: update.canStart };
        case 'turn-start':
            return { ...without(state, 'stopReason'), turnOpen: true };
        case 'turn-end': {
            // The agent will not say on its own that its message is over.
            const ended = transcriptReducer(
                transcriptReducer(state.transcript, { type: 'agent/message-end' }),
                { type: 'agent/thought-end' },
            );
            return { ...state, transcript: ended, turnOpen: false, stopReason: update.reason };
        }
        case 'turn-unsent':
            return { ...state, turnOpen: false };
        case 'changes':
            return {
                ...state,
                reportedChanges: update.changes,
                changes: decided(update.changes, state.changeDecisions),
            };
        case 'change-decided': {
            const changeDecisions = { ...state.changeDecisions, [update.path]: update.record };
            return {
                ...state,
                changeDecisions,
                changes: decided(state.reportedChanges, changeDecisions),
            };
        }
        case 'servers':
            return update.servers
                ? { ...state, servers: update.servers }
                : without(state, 'servers');
        case 'replace':
            return update.state;
    }
}

// ─── Session ────────────────────────────────────────────────────────────────

/** How a prompt is sent, beyond what it says. */
export interface SendOptions {
    /** Who sends it on the user's behalf, shown on the message. See {@link MessageSource}. */
    readonly source?: MessageSource;
}

/**
 * Something beside the agent that adds to the next prompt.
 *
 * Neither ACP nor MCP lets anything reach the agent between turns, so what a
 * service learns meanwhile — a widget's latest state, an error it reported —
 * travels with whatever the user sends next, as attachments the message shows
 * as chips. The session asks every provider once per send, and tells each
 * once the prompt carrying its attachments reached the agent; a send that
 * fails consumes nothing, so the next one carries them again.
 */
export interface PromptContextProvider {
    /** What to attach to the prompt being sent. */
    collect(): readonly PromptAttachment[];
    /** The prompt carrying `attachments`, which `collect` gave, reached the agent. */
    consumed?(attachments: readonly PromptAttachment[]): void;
}

/** Hears every update, after it is applied, with the state it made. */
export type AgentSessionStateListener = (
    update: AgentSessionUpdate,
    state: AgentSessionState,
) => void;

/**
 * A session: its state, and what a view can do to it.
 *
 * Made beside the agent by {@link createAgentSession}, or in a view by the
 * relay's `connectToAgent`, which holds a copy of the host's and sends every
 * call to it. `useAgentSession` drives either without knowing which.
 *
 * Answers are idempotent here, as on a connection: the first answer to a
 * request wins, from whichever view gave it, and every view is shown it.
 */
export interface AgentSession {
    /** The state as of the last update. A new object whenever it changes. */
    readonly state: AgentSessionState;
    /** Listens until the returned function is called. */
    subscribe(listener: AgentSessionStateListener): () => void;

    /**
     * Sends a prompt. The message appears at once, pending, and is marked
     * sent or failed when the agent has it or could not be given it.
     * Resolves `true` once the agent has it and `false` when it could not be
     * sent; never rejects.
     *
     * The message keeps its attachments without their `file`, `previewUrl`
     * or `contents`: the bytes are the agent's business, not the
     * transcript's, which every view is sent whole.
     */
    send(
        prompt: PromptValue,
        attachments?: readonly PromptAttachment[],
        options?: SendOptions,
    ): Promise<boolean>;
    /** Stops the turn. What is still pending is withdrawn, which closes its cards. */
    cancel(): void;
    /** Asks for a mode; the picker moves when the agent confirms it. */
    setMode(modeId: string): void;
    /** Starts or restarts the agent, when {@link AgentSessionState.canStart} says it can be. */
    start(): void;

    /** Answers an approval by its request's id. A decision with no `by` is the user's. */
    answerApproval(id: string, decision: ApprovalDecision): void;
    /**
     * Answers the requests on an entry: an `input-required` entry, or a tool
     * call blocked on input. Each response goes to the agent once.
     */
    answerInput(entryId: string, responses: readonly InputResponse[]): void;
    /** Abandons every request still open on an entry. */
    cancelInput(entryId: string): void;

    /**
     * Keeps or rejects one change. A rejection reverts the file first,
     * through the application, and is recorded only if it did: resolves
     * `false` when it would not or failed. Never rejects.
     */
    decideChange(path: string, decision: ApprovalDecision): Promise<boolean>;

    /** Adds the application's own entry to the transcript, for every view. */
    dispatch(action: TranscriptAction): void;
    /** Starts the conversation over: an empty transcript, for every view. */
    reset(): void;

    /**
     * The application's services: its `@` and `/` sources, its picker, its
     * changes and servers. Beside the agent they are the ones it was given;
     * in a relayed view, proxies that call across.
     */
    readonly services: AgentServices;
}

/** A session made beside the agent, whose connection can be swapped. */
export interface LocalAgentSession extends AgentSession {
    /**
     * Drives another connection, or none. The transcript stays: whether a new
     * agent is a new conversation is the application's call, made with
     * {@link AgentSession.reset}. What belongs to the old agent — its status,
     * modes, commands and usage, its open turn — goes with it.
     */
    setConnection(connection: AgentConnection | undefined): void;
    /**
     * Follows other services. Each is subscribed to for as long as it is the
     * same object, so passing the same ones again changes nothing.
     */
    setServices(services: AgentServices): void;
    /**
     * Adds to every prompt sent from now on, until the returned function is
     * called. See {@link PromptContextProvider}.
     */
    addPromptContext(provider: PromptContextProvider): () => void;
    /** Stops listening to the connection and the services. The state stays readable. */
    dispose(): void;
}

export interface CreateAgentSessionOptions {
    /** What the application plugs in beside the agent. */
    readonly services?: AgentServices;
}

/** The requests still waiting on an entry, or none once it has been answered. */
function openRequests(entry: TranscriptEntry): readonly InputRequest[] {
    if (isInputRequiredEntry(entry)) return entry.responses ? [] : entry.requests;
    if (isToolEntry(entry)) return entry.inputRequests ?? [];
    return [];
}

/** Shows an entry's requests as answered. */
function resolved(entry: TranscriptEntry, responses: readonly InputResponse[]): TranscriptAction {
    return isToolEntry(entry)
        ? { type: 'agent/input-resolved', responses, correlationId: entry.tool.correlationId }
        : { type: 'agent/input-resolved', responses, entryId: entry.id };
}

/** An attachment as the transcript keeps it: see {@link AgentSession.send}. */
function forMessage(attachment: PromptAttachment): PromptAttachment {
    const rest = { ...attachment };
    delete rest.file;
    delete rest.previewUrl;
    delete rest.contents;
    return rest;
}

/**
 * A session over `connection`, held where the connection is.
 *
 * Subscribes to the connection and to the application's changes and server
 * services, folding what they report into the state; runs a view's calls
 * against them. Without a connection it is a session with no agent: its
 * status is stopped, and a send fails saying so.
 */
export function createAgentSession(
    connection?: AgentConnection,
    options: CreateAgentSessionOptions = {},
): LocalAgentSession {
    let state = createAgentSessionState();
    const listeners = new Set<AgentSessionStateListener>();
    let current: AgentConnection | undefined;
    let unsubscribeConnection: (() => void) | undefined;
    let services: AgentServices = {};
    let unsubscribeChanges: (() => void) | undefined;
    let unsubscribeServers: (() => void) | undefined;

    // Requests settled here, by approval id and by input key. The connection
    // ignores a second answer too, but a second view's click should not reach
    // it — nor an answer to a request that was withdrawn.
    let settledApprovals = new Set<string>();
    let settledInputs = new Set<string>();
    // Files being reverted, so a second click does not revert twice.
    const deciding = new Set<string>();
    // Prefixed so it can never collide with an id the reducer generated.
    let nextUserId = 0;
    const contextProviders = new Set<PromptContextProvider>();

    /** What each provider adds to this send. One that throws adds nothing. */
    const collectContext = () =>
        [...contextProviders].map((provider) => {
            try {
                return { provider, attachments: provider.collect() };
            } catch {
                return { provider, attachments: [] as readonly PromptAttachment[] };
            }
        });

    const apply = (update: AgentSessionUpdate) => {
        state = agentSessionReducer(state, update);
        for (const listener of [...listeners]) listener(update, state);
    };

    const fromConnection = (event: AgentSessionEvent) => {
        switch (event.type) {
            case 'transcript': {
                const { action } = event;
                if (action.type === 'agent/input-required') {
                    // A key asked again is a new request — two rounds may
                    // legitimately ask the same question — so its earlier
                    // answer no longer stands in the way of this one's.
                    for (const { key } of action.requests) settledInputs.delete(key);
                } else if (action.type === 'approval/resolve') {
                    // Answered by the client: a user's click comes too late.
                    settledApprovals.add(action.id);
                }
                apply({ type: 'transcript', action });
                return;
            }
            case 'withdrawn':
                if (event.kind === 'approval') {
                    settledApprovals.add(event.id);
                    apply({
                        type: 'transcript',
                        action: { type: 'approval/withdraw', id: event.id, reason: event.reason },
                    });
                } else {
                    withdrawInput(event.id);
                }
                return;
            case 'status':
                apply({ type: 'status', status: event.status });
                return;
            case 'modes':
                apply({ type: 'modes', modes: event.modes });
                return;
            case 'commands':
                apply({ type: 'commands', commands: event.commands });
                return;
            case 'usage':
                apply({ type: 'usage', usage: event.usage });
                return;
            case 'turn-end':
                apply({ type: 'turn-end', reason: event.reason });
                return;
        }
    };

    /**
     * Closes the card of a withdrawn input request. A set is answered whole,
     * so a form missing one answer can never complete: what is left of it is
     * abandoned, and the agent told. Latest first: a key asked in several
     * rounds is withdrawn from the round still open, which is the last.
     */
    const withdrawInput = (key: string) => {
        const { entries } = state.transcript;
        for (let at = entries.length - 1; at >= 0; at--) {
            const entry = entries[at];
            const open = openRequests(entry);
            if (!open.some((request) => request.key === key)) continue;
            for (const request of open) {
                if (settledInputs.has(request.key)) continue;
                settledInputs.add(request.key);
                // The withdrawn one the connection has settled already.
                if (request.key !== key)
                    current?.answerInput({ key: request.key, action: 'cancel' });
            }
            apply({
                type: 'transcript',
                action: resolved(
                    entry,
                    open.map((request) => ({ key: request.key, action: 'cancel' })),
                ),
            });
            return;
        }
        // Found nowhere: already answered, or never shown. Nothing to close.
        settledInputs.add(key);
    };

    const setConnection = (next: AgentConnection | undefined) => {
        if (next === current && unsubscribeConnection) return;
        unsubscribeConnection?.();
        unsubscribeConnection = undefined;
        current = next;
        settledApprovals = new Set();
        settledInputs = new Set();
        apply({ type: 'status', status: STOPPED });
        apply({ type: 'modes', modes: { available: [] } });
        apply({ type: 'commands', commands: [] });
        apply({ type: 'usage' });
        apply({ type: 'can-start', canStart: typeof next?.start === 'function' });
        // Tells its current status, modes, commands and usage at once.
        if (next) unsubscribeConnection = next.subscribe(fromConnection);
    };

    // The services followed: `null` until the first are given, so that an
    // absent one is reported empty once, and not again on every call.
    let followedChanges: AgentServices['changes'] | null = null;
    let followedServers: AgentServices['servers'] | null = null;

    const setServices = (next: AgentServices) => {
        services = next;
        if (next.changes !== followedChanges) {
            followedChanges = next.changes;
            unsubscribeChanges?.();
            unsubscribeChanges = undefined;
            if (next.changes) {
                unsubscribeChanges = next.changes.subscribe((changes) =>
                    apply({ type: 'changes', changes }),
                );
            } else apply({ type: 'changes', changes: [] });
        }
        if (next.servers !== followedServers) {
            followedServers = next.servers;
            unsubscribeServers?.();
            unsubscribeServers = undefined;
            if (next.servers) {
                unsubscribeServers = next.servers.subscribe((servers) =>
                    apply({ type: 'servers', servers }),
                );
            } else apply({ type: 'servers' });
        }
    };

    const answerInput = (entryId: string, responses: readonly InputResponse[]) => {
        const entry = state.transcript.entries.find((candidate) => candidate.id === entryId);
        if (!entry) return;
        const fresh = responses.filter(({ key }) => !settledInputs.has(key));
        if (fresh.length === 0) return;
        for (const response of fresh) {
            settledInputs.add(response.key);
            current?.answerInput(response);
        }
        apply({ type: 'transcript', action: resolved(entry, responses) });
    };

    const session: LocalAgentSession = {
        get state() {
            return state;
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },

        async send(prompt, attachments = [], options = {}) {
            if (isPromptEmpty(prompt) && attachments.length === 0) return false;
            const id = `u:${nextUserId++}`;
            const context = collectContext();
            const all = [...attachments, ...context.flatMap((each) => each.attachments)];
            apply({
                type: 'transcript',
                action: {
                    type: 'user/send',
                    id,
                    value: prompt,
                    text: promptToText(prompt).trim(),
                    attachments: all.map(forMessage),
                    ...(options.source && { source: options.source }),
                },
            });
            apply({ type: 'turn-start' });
            try {
                if (!current) throw new Error('No agent is connected.');
                await current.sendPrompt(prompt, all);
                apply({ type: 'transcript', action: { type: 'user/sent', id } });
                for (const { provider, attachments: added } of context) {
                    if (added.length > 0) provider.consumed?.(added);
                }
                return true;
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                apply({ type: 'transcript', action: { type: 'user/failed', id, error: message } });
                apply({ type: 'turn-unsent' });
                return false;
            }
        },
        cancel: () => current?.cancel(),
        setMode: (modeId) => current?.setMode(modeId),
        start: () => current?.start?.(),

        answerApproval(id, decision) {
            if (settledApprovals.has(id)) return;
            settledApprovals.add(id);
            apply({
                type: 'transcript',
                action: {
                    type: 'approval/resolve',
                    id,
                    decision: decision.by ? decision : { ...decision, by: 'user' },
                },
            });
            current?.answerApproval(id, decision);
        },
        answerInput,
        cancelInput(entryId) {
            const entry = state.transcript.entries.find((candidate) => candidate.id === entryId);
            if (!entry) return;
            answerInput(
                entryId,
                openRequests(entry).map(({ key }) => ({ key, action: 'cancel' })),
            );
        },

        async decideChange(path, decision) {
            const change = state.changes.find((candidate) => candidate.path === path);
            if (!change || change.decision || deciding.has(path)) return false;
            deciding.add(path);
            try {
                const service = services.changes;
                if (decision.outcome === 'deny' && service?.revert) {
                    // Called as a method, so a service that is a class keeps its `this`.
                    const reverted = await new Promise<boolean>((resolve) =>
                        resolve(service.revert?.(change) ?? false),
                    ).catch(() => false);
                    if (!reverted) return false;
                }
                apply({
                    type: 'change-decided',
                    path,
                    record: { modified: change.modified, decision },
                });
                return true;
            } finally {
                deciding.delete(path);
            }
        },

        dispatch: (action) => apply({ type: 'transcript', action }),
        reset: () => apply({ type: 'transcript', action: { type: 'reset' } }),

        get services() {
            return services;
        },
        setConnection,
        setServices,
        addPromptContext(provider) {
            contextProviders.add(provider);
            return () => {
                contextProviders.delete(provider);
            };
        },
        dispose() {
            unsubscribeConnection?.();
            unsubscribeConnection = undefined;
            unsubscribeChanges?.();
            unsubscribeServers?.();
            listeners.clear();
        },
    };

    setServices(options.services ?? {});
    setConnection(connection);
    return session;
}
