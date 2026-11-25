/**
 * An {@link AgentConnection}, wired to what the components need.
 *
 * Every application that drove an agent rebuilt the same layer by hand: fold
 * the agent's updates into a transcript, put the user's message on screen
 * before the round trip and settle it after, route each approval and form
 * answer back to the request it belongs to without answering twice, close the
 * cards a cancelled turn took back, and keep a stop button, a mode picker, a
 * `/` menu, a usage readout and a status banner in step with the agent. This
 * is that layer, once, against the protocol-free connection — so the same
 * code drives an ACP agent in a webview, a relayed one in another process, or
 * the scripted one in a story.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
    AgentConnection,
    AgentModes,
    AgentSessionEvent,
    AgentStatus,
    TurnStopReason,
} from './connection';
import { isPromptEmpty } from './prompt';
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
    InputRequest,
    InputRequiredEntry,
    InputResponse,
    MentionSource,
    PromptAttachment,
    PromptValue,
    SessionChange,
    ToolEntry,
    TranscriptEntry,
} from './types';
import { isInputRequiredEntry, isToolEntry } from './types';
import type { UsageReadout } from './servers';
import { useTranscript, type UseTranscriptReturn } from './useTranscript';

/**
 * How a session is driven beyond the connection itself.
 *
 * An object, and every field optional, so what an application plugs in later
 * — its own approvals, more `/` and `@` sources, an attachment picker —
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
     * Each piece is followed for as long as it is the same object, so an
     * inline `{ changes: store }` is fine while `store` is stable. Across a
     * relay, pass the relayed connection's own `services`.
     */
    readonly services?: AgentServices;
}

/** An entry a form can be answered from: one standing alone, or a call blocked on it. */
export type InputEntry = InputRequiredEntry | ToolEntry;

export interface UseAgentSessionReturn {
    /** The folded, render-ready list, for `Transcript`. */
    readonly entries: readonly TranscriptEntry[];
    /**
     * The transcript underneath, for what the session does not do itself:
     * dispatching the application's own entries, or `reset` when the
     * conversation starts over.
     */
    readonly transcript: UseTranscriptReturn;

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
     * Sends a prompt: the message appears at once, pending, and is marked sent
     * or failed when the connection answers. Resolves `true` once the agent
     * has it and `false` when it could not be sent; never rejects, so a
     * handler can fire it and forget.
     *
     * The message keeps its attachments without their `file` or `previewUrl`.
     * The bytes are the connection's business, not the transcript's, and a
     * preview from `useAttachments` is revoked by the `clear()` that normally
     * follows a send — kept, it would be a broken image.
     */
    readonly send: (
        value: PromptValue,
        attachments?: readonly PromptAttachment[],
    ) => Promise<boolean>;
    /**
     * Stops the turn. The connection answers what is still pending as
     * cancelled and reports it withdrawn, which closes those cards; the turn
     * is over when it reports `turn-end`.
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
     * application's list with the decisions made here. Empty when the
     * application reports none.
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
     * The first answer wins: the card shows it and the agent is sent it;
     * later answers, and answers to a request already settled or withdrawn,
     * do nothing. A decision with no `by` is recorded as the user's.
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

const STOPPED: AgentStatus = { state: 'stopped' };
const NO_MODES: AgentModes = { available: [] };
const NO_COMMANDS: readonly CommandItem[] = [];
const NO_CHANGES: readonly SessionChange[] = [];

/** A decision on a change, and the content it was made on. */
interface ChangeDecision {
    readonly modified: string;
    readonly decision: ApprovalDecision;
}

/** The requests still waiting on an entry, or none once it has been answered. */
function openRequests(entry: TranscriptEntry): readonly InputRequest[] {
    if (isInputRequiredEntry(entry)) return entry.responses ? [] : entry.requests;
    if (isToolEntry(entry)) return entry.inputRequests ?? [];
    return [];
}

/** A file kept off the message: see {@link UseAgentSessionReturn.send}. */
function forMessage(attachment: PromptAttachment): PromptAttachment {
    const rest = { ...attachment };
    delete rest.file;
    delete rest.previewUrl;
    return rest;
}

/**
 * Drives an {@link AgentConnection}, returning what the agent components need
 * in the shapes they take.
 *
 * Subscribes on mount and whenever `connection` changes, and unsubscribes on
 * unmount — so a StrictMode double mount subscribes twice and is told the
 * current status twice, which is harmless. The transcript survives a change
 * of connection: whether a new connection is a new conversation is the
 * application's call, made with `transcript.reset()`.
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
    connection: AgentConnection,
    options: UseAgentSessionOptions = {},
): UseAgentSessionReturn {
    const transcript = useTranscript();
    const { dispatch, sendUserMessage, markSent, markFailed } = transcript;

    const [status, setStatus] = useState<AgentStatus>(STOPPED);
    const [modes, setModes] = useState<AgentModes>(NO_MODES);
    const [commands, setCommands] = useState<readonly CommandItem[]>(NO_COMMANDS);
    const [usage, setUsage] = useState<UsageReadout>();
    const [stopReason, setStopReason] = useState<TurnStopReason>();
    // Our own record of a turn, beside the agent's status: the status says
    // `working` only once the agent has the prompt, and a stop button that
    // appeared a round trip late would leave the user a send button to press
    // twice.
    const [turnOpen, setTurnOpen] = useState(false);

    const onTurnEnd = useRef(options.onTurnEnd);
    onTurnEnd.current = options.onTurnEnd;

    const commandsRef = useRef(commands);
    commandsRef.current = commands;

    // Requests this side has settled, by approval id and by input key. The
    // connection ignores a second answer too, but a double click should not
    // reach it — nor a card's answer arriving after its request was withdrawn.
    const settledApprovals = useRef(new Set<string>());
    const settledInputs = useRef(new Set<string>());

    // Input withdrawals waiting to be shown, by key. An input card can only be
    // closed through the reducer by its entry's id, which the reducer mints
    // and the connection never sees, so the entry is found in the transcript
    // after the render that holds it — the request and its withdrawal can
    // arrive in the same tick, before either has rendered. A withdrawal's
    // reason is not kept: an input entry has nowhere to show one, and reads
    // as cancelled.
    const withdrawnInputs = useRef(new Set<string>());
    const [withdrawals, setWithdrawals] = useState(0);

    useEffect(() => {
        let active = true;
        setStatus(STOPPED);
        setModes(NO_MODES);
        setCommands(NO_COMMANDS);
        setUsage(undefined);
        setTurnOpen(false);
        settledApprovals.current = new Set();
        settledInputs.current = new Set();
        withdrawnInputs.current = new Set();

        const handle = (event: AgentSessionEvent) => {
            // A connection that is mid-dispatch when we unsubscribe may still
            // call us; a listener that is gone must not touch the next one's state.
            if (!active) return;

            switch (event.type) {
                case 'transcript': {
                    const { action } = event;
                    if (action.type === 'agent/input-required') {
                        // A key asked again is a new request — two rounds may
                        // legitimately ask the same question — so its earlier
                        // answer no longer stands in the way of this one's.
                        for (const { key } of action.requests) {
                            settledInputs.current.delete(key);
                            withdrawnInputs.current.delete(key);
                        }
                    } else if (action.type === 'approval/resolve') {
                        // Answered by the client: the user's click comes too late.
                        settledApprovals.current.add(action.id);
                    }
                    dispatch(action);
                    return;
                }

                case 'withdrawn':
                    if (event.kind === 'approval') {
                        settledApprovals.current.add(event.id);
                        dispatch({ type: 'approval/withdraw', id: event.id, reason: event.reason });
                    } else {
                        settledInputs.current.add(event.id);
                        withdrawnInputs.current.add(event.id);
                        setWithdrawals((count) => count + 1);
                    }
                    return;

                case 'status':
                    setStatus(event.status);
                    // A turn cannot outlive its agent, and one that stopped or
                    // failed will not report the turn's end.
                    if (event.status.state === 'stopped' || event.status.state === 'failed') {
                        setTurnOpen(false);
                    }
                    return;

                case 'modes':
                    setModes(event.modes);
                    return;

                case 'commands':
                    setCommands(event.commands);
                    return;

                case 'usage':
                    setUsage(event.usage);
                    return;

                case 'turn-end':
                    // Whatever was still streaming is finished: the agent
                    // will not say so on its own.
                    dispatch({ type: 'agent/message-end' });
                    dispatch({ type: 'agent/thought-end' });
                    setTurnOpen(false);
                    setStopReason(event.reason);
                    onTurnEnd.current?.(event.reason);
                    return;
            }
        };

        const unsubscribe = connection.subscribe(handle);
        return () => {
            active = false;
            unsubscribe();
        };
    }, [connection, dispatch]);

    const { entries } = transcript;

    // Closes the cards of withdrawn input requests, once they have rendered.
    useEffect(() => {
        const pending = withdrawnInputs.current;
        if (pending.size === 0) return;
        withdrawnInputs.current = new Set();

        // Latest first: a key asked in several rounds is withdrawn from the
        // round still open, which is the last.
        for (let at = entries.length - 1; at >= 0 && pending.size > 0; at--) {
            const entry = entries[at];
            const open = openRequests(entry);
            const withdrawn = open.filter(({ key }) => pending.has(key));
            if (withdrawn.length === 0) continue;
            for (const { key } of withdrawn) pending.delete(key);

            // A set is answered whole, so a form missing one answer can never
            // complete: what is left of it is abandoned, and the agent told.
            for (const { key } of open) {
                if (settledInputs.current.has(key)) continue;
                settledInputs.current.add(key);
                connection.answerInput({ key, action: 'cancel' });
            }
            resolveEntry(
                dispatch,
                entry as InputEntry,
                open.map(({ key }) => ({ key, action: 'cancel' })),
            );
        }
        // Keys found nowhere were already answered, or never shown: nothing to close.
    }, [connection, dispatch, entries, withdrawals]);

    const send = useCallback(
        async (value: PromptValue, attachments: readonly PromptAttachment[] = []) => {
            if (isPromptEmpty(value) && attachments.length === 0) return false;

            const id = sendUserMessage(value, { attachments: attachments.map(forMessage) });
            setStopReason(undefined);
            setTurnOpen(true);
            try {
                await connection.sendPrompt(value, attachments);
                markSent(id);
                return true;
            } catch (error) {
                markFailed(id, error instanceof Error ? error.message : String(error));
                // Never received, so no turn started and none will end.
                setTurnOpen(false);
                return false;
            }
        },
        [connection, sendUserMessage, markSent, markFailed],
    );

    const cancel = useCallback(() => connection.cancel(), [connection]);
    const setMode = useCallback((modeId: string) => connection.setMode(modeId), [connection]);

    const answerApproval = useCallback(
        (id: string, decision: ApprovalDecision) => {
            if (settledApprovals.current.has(id)) return;
            settledApprovals.current.add(id);
            dispatch({
                type: 'approval/resolve',
                id,
                decision: decision.by ? decision : { ...decision, by: 'user' },
            });
            connection.answerApproval(id, decision);
        },
        [connection, dispatch],
    );

    const answerInput = useCallback(
        (entry: InputEntry, responses: readonly InputResponse[]) => {
            const fresh = responses.filter(({ key }) => !settledInputs.current.has(key));
            if (fresh.length === 0) return;
            for (const response of fresh) {
                settledInputs.current.add(response.key);
                connection.answerInput(response);
            }
            resolveEntry(dispatch, entry, responses);
        },
        [connection, dispatch],
    );

    const cancelInput = useCallback(
        (entry: InputEntry) =>
            answerInput(
                entry,
                openRequests(entry).map(({ key }) => ({ key, action: 'cancel' })),
            ),
        [answerInput],
    );

    const appCommands = options.services?.commands;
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

    // ─── The application's services ─────────────────────────────────────────

    const mentionSource = options.services?.mentions;
    const picker = options.services?.attachments;
    const pickAttachments = useMemo(() => (picker ? () => picker.pick() : undefined), [picker]);

    const changeService = options.services?.changes;
    const [reportedChanges, setReportedChanges] = useState<readonly SessionChange[]>(NO_CHANGES);
    const [changeDecisions, setChangeDecisions] = useState<ReadonlyMap<string, ChangeDecision>>(
        () => new Map(),
    );
    useEffect(() => {
        if (!changeService) {
            setReportedChanges(NO_CHANGES);
            return;
        }
        let active = true;
        const unsubscribe = changeService.subscribe((next) => {
            if (active) setReportedChanges(next);
        });
        return () => {
            active = false;
            unsubscribe();
        };
    }, [changeService]);

    const changes = useMemo(
        () =>
            reportedChanges.map((change) => {
                const decided = changeDecisions.get(change.path);
                return !change.decision && decided && decided.modified === change.modified
                    ? { ...change, decision: decided.decision }
                    : change;
            }),
        [reportedChanges, changeDecisions],
    );
    const changesRef = useRef(changes);
    changesRef.current = changes;
    const changeServiceRef = useRef(changeService);
    changeServiceRef.current = changeService;
    // Files being reverted, so a second click does not revert twice.
    const deciding = useRef(new Set<string>());

    const decideChange = useCallback(async (path: string, decision: ApprovalDecision) => {
        const change = changesRef.current.find((candidate) => candidate.path === path);
        if (!change || change.decision || deciding.current.has(path)) return false;
        deciding.current.add(path);
        try {
            const service = changeServiceRef.current;
            if (decision.outcome === 'deny' && service?.revert) {
                const reverted = await new Promise<boolean>((resolve) =>
                    resolve(service.revert?.(change) ?? false),
                ).catch(() => false);
                if (!reverted) return false;
            }
            setChangeDecisions((current) =>
                new Map(current).set(path, { modified: change.modified, decision }),
            );
            return true;
        } finally {
            deciding.current.delete(path);
        }
    }, []);

    const serverService = options.services?.servers;
    const [servers, setServers] = useState<ServerSnapshot>();
    useEffect(() => {
        setServers(undefined);
        if (!serverService) return;
        let active = true;
        const unsubscribe = serverService.subscribe((next) => {
            if (active) setServers(next);
        });
        return () => {
            active = false;
            unsubscribe();
        };
    }, [serverService]);

    const working = turnOpen || status.state === 'working';
    const start = useMemo(
        () => (connection.start ? () => connection.start?.() : undefined),
        [connection],
    );

    return {
        entries,
        transcript,
        status,
        working,
        canSend: !working && status.state !== 'starting',
        stopReason,
        send,
        cancel,
        start,
        modes,
        setMode,
        commands,
        commandSource,
        usage,
        mentionSource,
        pickAttachments,
        changes,
        decideChange,
        servers,
        answerApproval,
        answerInput,
        cancelInput,
    };
}

/** Shows an entry's requests as answered. */
function resolveEntry(
    dispatch: UseTranscriptReturn['dispatch'],
    entry: InputEntry,
    responses: readonly InputResponse[],
): void {
    dispatch(
        isToolEntry(entry)
            ? { type: 'agent/input-resolved', responses, correlationId: entry.tool.correlationId }
            : { type: 'agent/input-resolved', responses, entryId: entry.id },
    );
}
