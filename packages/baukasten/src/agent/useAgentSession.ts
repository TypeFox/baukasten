/**
 * An {@link AgentSession}, in the shapes the components take.
 *
 * The session holds the conversation: the transcript, the open turn, the
 * requests waiting for an answer, the changes. This hook holds none of it. It
 * reads the session's state, re-renders when it changes, and hands the
 * components what they need — so a view that mounts, reloads or opens beside
 * another draws the same conversation, because there is only one.
 *
 * Given an {@link AgentConnection} instead, it makes the session itself, in
 * this view: what a story or an application with its agent in the same
 * process needs. Given a relayed session (`connectToAgent`), it is driving a
 * copy of one held beside the agent.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createAgentSession, type AgentSession, type LocalAgentSession } from './agentSession';
import type { AgentConnection, AgentModes, AgentStatus, TurnStopReason } from './connection';
import {
    mergeCommandSources,
    type AgentServices,
    type PickedAttachment,
    type ServerSnapshot,
} from './services';
import type {
    ApprovalDecision,
    CommandItem,
    CommandSource,
    InputRequiredEntry,
    InputResponse,
    MentionSource,
    PromptAttachment,
    PromptValue,
    SessionChange,
    ToolEntry,
    TranscriptEntry,
} from './types';
import type { UsageReadout } from './servers';

/**
 * How a session is driven beyond the session itself.
 *
 * An object, and every field optional, so what an application plugs in later
 * arrives as a new field rather than a new signature.
 */
export interface UseAgentSessionOptions {
    /**
     * Called when a turn ends, with why.
     *
     * For what an application does *after* a turn rather than during one —
     * saying why it stopped, or sending what it held back until the agent was
     * free to listen. Read when the turn ends, so an inline function is fine.
     */
    readonly onTurnEnd?: (reason: TurnStopReason) => void;

    /**
     * What the application plugs in beside the agent: its own `@` and `/`
     * sources, an attachment picker, the session's changes, its servers.
     *
     * For a session the hook makes from a connection. A session made
     * elsewhere has its own, which are used when this is absent — a relayed
     * session's are proxies for the host's.
     *
     * Each piece is followed for as long as it is the same object, so an
     * inline `{ changes: store }` is fine while `store` is stable.
     */
    readonly services?: AgentServices;
}

/** An entry a form can be answered from: one standing alone, or a call blocked on it. */
export type InputEntry = InputRequiredEntry | ToolEntry;

export interface UseAgentSessionReturn {
    /** The folded, render-ready list, for `Transcript`. */
    readonly entries: readonly TranscriptEntry[];
    /**
     * The session underneath, for what this does not do itself: dispatching
     * the application's own entries, or `reset` when the conversation starts
     * over.
     */
    readonly session: AgentSession;

    /** Where the agent is, for a status badge or a failure banner. */
    readonly status: AgentStatus;
    /**
     * A turn is running: from a send until the turn ends, and whenever the
     * agent says it is working. Drives `Composer`'s `running`, which makes its
     * primary control a stop button.
     */
    readonly working: boolean;
    /**
     * Whether a prompt can go now: no turn running and the agent not still
     * starting. A stopped or failed agent can still be sent to — the send
     * fails with the agent's own explanation, on the message, where the user
     * is looking.
     */
    readonly canSend: boolean;
    /** Why the last turn ended. Cleared by the next send. */
    readonly stopReason: TurnStopReason | undefined;

    /**
     * Sends a prompt: the message appears pending, and is marked sent or
     * failed when the agent has it or could not be given it. Resolves `true`
     * once the agent has it and `false` when it could not be sent; never
     * rejects, so a handler can fire it and forget.
     *
     * The message keeps its attachments without their `file`, `previewUrl`
     * or `contents`: the bytes are the agent's business, not the
     * transcript's.
     */
    readonly send: (
        value: PromptValue,
        attachments?: readonly PromptAttachment[],
    ) => Promise<boolean>;
    /**
     * Stops the turn. What is still pending is answered as cancelled and
     * withdrawn, which closes those cards; the turn is over when it ends.
     */
    readonly cancel: () => void;
    /** Starts or restarts the agent. Absent when the application owns its lifetime. */
    readonly start: (() => void) | undefined;

    /** The agent's modes and the one in force. Empty until it reports some. */
    readonly modes: AgentModes;
    /** Asks for a mode. The picker moves when the agent confirms it. */
    readonly setMode: (modeId: string) => void;

    /** The agent's own commands, as last reported. */
    readonly commands: readonly CommandItem[];
    /**
     * {@link commands} as a source for `commandTrigger`, followed by the
     * application's own when it gave a command source. One object for the
     * life of the hook that always searches the latest list, so a trigger
     * built from it once never needs rebuilding when the agent's commands
     * change.
     *
     * Argument completion goes to the source that listed the command. Sending
     * one of the application's commands is the sender's to expand: see
     * {@link AgentServices}.
     */
    readonly commandSource: CommandSource;

    /** What the conversation is costing, for `UsageMeter`. Absent until reported. */
    readonly usage: UsageReadout | undefined;

    /**
     * The application's `@` source, for `mentionTrigger`. Absent when it
     * gave none.
     */
    readonly mentionSource: MentionSource | undefined;
    /**
     * The application's attachment picker, for an attach button: what it
     * returns goes to `useAttachments().attach`. Absent when it gave none.
     */
    readonly pickAttachments: (() => Promise<readonly PickedAttachment[]>) | undefined;
    /**
     * What the session changed, file by file, for `SessionChanges`: the
     * application's list with the decisions made in the session. Empty when
     * the application reports none.
     */
    readonly changes: readonly SessionChange[];
    /**
     * Keeps or rejects one change — `SessionChanges`' `onDecide`. A rejection
     * reverts the file first, through the application, and is recorded only
     * if it did: resolves `false` when it would not (the file has changed
     * since, typically) or failed, so the caller can say so. Never rejects.
     *
     * A decision holds for the content it was made on: if the file changes
     * again, the change is undecided again.
     */
    readonly decideChange: (path: string, decision: ApprovalDecision) => Promise<boolean>;
    /**
     * The application's servers, for a server panel. Absent when it reports
     * none. Their actions — refresh, enabling tools, reading a resource — are
     * the service's own methods.
     */
    readonly servers: ServerSnapshot | undefined;

    /**
     * Answers an approval — `Approval`'s `onDecide`, given the request's id.
     *
     * The first answer wins, from whichever view gave it: the card shows it
     * and the agent is sent it; later answers, and answers to a request
     * already settled or withdrawn, do nothing. A decision with no `by` is
     * recorded as the user's.
     */
    readonly answerApproval: (id: string, decision: ApprovalDecision) => void;
    /**
     * Answers the requests on an entry — `InputRequired`'s `onComplete`.
     *
     * Takes the entry the form was rendered for: an `input-required` entry,
     * or a tool call blocked on input (`defaultRenderers`' `toolInput`). Each
     * response goes to the agent under its key, once; the entry then reads
     * as answered.
     */
    readonly answerInput: (entry: InputEntry, responses: readonly InputResponse[]) => void;
    /** Abandons every request on an entry — `InputRequired`'s `onCancel`. */
    readonly cancelInput: (entry: InputEntry) => void;
}

function isSession(source: AgentSession | AgentConnection): source is AgentSession {
    return 'state' in source && typeof (source as AgentSession).send === 'function';
}

/**
 * Drives a session, returning what the agent components need in the shapes
 * they take.
 *
 * Given a connection, makes a session for it in this view, which lives as
 * long as the component does. The transcript survives a change of
 * connection: whether a new connection is a new conversation is the
 * application's call, made with `session.reset()`.
 *
 * Headless: it renders nothing and chooses no components. Approvals and
 * forms are wired by the application, the same way `defaultRenderers` leaves
 * them to it.
 *
 * @example
 * ```tsx
 * const session = useAgentSession(connection);
 *
 * const renderers = mergeRenderers(
 *   defaultRenderers({
 *     toolInput: (entry) => (
 *       <InputRequired
 *         requests={entry.inputRequests ?? []}
 *         onComplete={(responses) => session.answerInput(entry, responses)}
 *         onCancel={() => session.cancelInput(entry)}
 *       />
 *     ),
 *   }),
 *   {
 *     approval: ({ entry }) => (
 *       <Approval
 *         entry={entry}
 *         onDecide={(decision) => session.answerApproval(entry.request.id, decision)}
 *       />
 *     ),
 *   },
 * );
 *
 * <Transcript entries={session.entries} renderers={renderers} />
 * <Composer value={draft} running={session.working} onSend={send} onStop={session.cancel}>
 *   <PromptEditor value={draft} onChange={setDraft} onSubmit={send} />
 * </Composer>
 * ```
 */
export function useAgentSession(
    source: AgentSession | AgentConnection,
    options: UseAgentSessionOptions = {},
): UseAgentSessionReturn {
    // Made once, used only when the source is a connection.
    const [local] = useState<LocalAgentSession>(() => createAgentSession());
    const given = isSession(source) ? source : undefined;
    const connection = given ? undefined : (source as AgentConnection);
    const session: AgentSession = given ?? local;

    useEffect(() => {
        if (!connection) return;
        local.setConnection(connection);
        return () => local.setConnection(undefined);
    }, [local, connection]);

    const services = options.services ?? (given ? given.services : undefined);
    const { mentions, commands: appCommands, attachments, changes, servers } = services ?? {};
    useEffect(() => {
        if (given) return;
        local.setServices({ mentions, commands: appCommands, attachments, changes, servers });
        return () => local.setServices({});
    }, [local, given, mentions, appCommands, attachments, changes, servers]);

    const subscribe = useCallback(
        (onChange: () => void) => session.subscribe(() => onChange()),
        [session],
    );
    const getState = useCallback(() => session.state, [session]);
    const state = useSyncExternalStore(subscribe, getState, getState);

    const onTurnEnd = useRef(options.onTurnEnd);
    onTurnEnd.current = options.onTurnEnd;
    useEffect(
        () =>
            session.subscribe((update) => {
                if (update.type === 'turn-end') onTurnEnd.current?.(update.reason);
            }),
        [session],
    );

    const commandsRef = useRef(state.commands);
    commandsRef.current = state.commands;
    const appCommandsRef = useRef(appCommands);
    appCommandsRef.current = appCommands;

    const commandSource = useMemo<CommandSource>(() => {
        const agentSource: CommandSource = {
            async search({ query, cursor }) {
                // One page: a later page belongs to the application's source.
                if (cursor !== undefined) return { items: [] };
                const wanted = query.toLowerCase();
                return {
                    items: commandsRef.current.filter(
                        ({ name, label }) =>
                            name.toLowerCase().includes(wanted) ||
                            label.toLowerCase().includes(wanted),
                    ),
                    // The list is ours and changes when the agent says so; a
                    // cached page would offer commands it no longer has.
                    ttlMs: 0,
                };
            },
        };
        // Merged once per application source, so completion remembers which
        // source listed each command between one search and the next.
        let merged: { readonly app: CommandSource; readonly source: CommandSource } | undefined;
        const current = (): CommandSource => {
            const app = appCommandsRef.current;
            if (!app) return agentSource;
            if (merged?.app !== app) {
                merged = { app, source: mergeCommandSources([agentSource, app]) };
            }
            return merged.source;
        };
        return {
            search: (query) => current().search(query),
            completeArgument: (command, argument, partial, signal, filled) =>
                current().completeArgument?.(command, argument, partial, signal, filled) ??
                Promise.resolve([]),
        };
    }, []);

    const send = useCallback(
        (value: PromptValue, sent?: readonly PromptAttachment[]) => session.send(value, sent),
        [session],
    );
    const cancel = useCallback(() => session.cancel(), [session]);
    const setMode = useCallback((modeId: string) => session.setMode(modeId), [session]);
    const start = useMemo(
        () => (state.canStart ? () => session.start() : undefined),
        [session, state.canStart],
    );
    const answerApproval = useCallback(
        (id: string, decision: ApprovalDecision) => session.answerApproval(id, decision),
        [session],
    );
    const answerInput = useCallback(
        (entry: InputEntry, responses: readonly InputResponse[]) =>
            session.answerInput(entry.id, responses),
        [session],
    );
    const cancelInput = useCallback(
        (entry: InputEntry) => session.cancelInput(entry.id),
        [session],
    );
    const decideChange = useCallback(
        (path: string, decision: ApprovalDecision) => session.decideChange(path, decision),
        [session],
    );
    const pickAttachments = useMemo(
        () => (attachments ? () => attachments.pick() : undefined),
        [attachments],
    );

    const working = state.turnOpen || state.status.state === 'working';

    return {
        entries: state.transcript.entries,
        session,
        status: state.status,
        working,
        canSend: !working && state.status.state !== 'starting',
        stopReason: state.stopReason,
        send,
        cancel,
        start,
        modes: state.modes,
        setMode,
        commands: state.commands,
        commandSource,
        usage: state.usage,
        mentionSource: mentions,
        pickAttachments,
        changes: state.changes,
        decideChange,
        servers: state.servers,
        answerApproval,
        answerInput,
        cancelInput,
    };
}
