import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RequestPermissionRequest, SessionModeState } from '@agentclientprotocol/sdk';
import {
    Alert,
    Badge,
    Button,
    Code,
    Icon,
    IconButton,
    Paragraph,
    Select,
    Tag,
    Text,
    Tooltip,
} from 'baukasten-ui/core';
import {
    Approval,
    Composer,
    DensityProvider,
    DiffReview,
    ExpansionProvider,
    InputRequired,
    PromptEditor,
    SessionChanges,
    Transcript,
    TranscriptFilter,
    UsageMeter,
    commandTrigger,
    countByKind,
    createPermissionMemory,
    isInputRequiredEntry,
    serverId,
    defaultRenderers,
    filterEntries,
    isPromptEmpty,
    marksFor,
    mentionTrigger,
    mergeRenderers,
    pendingApprovals,
    promptToText,
    textToPrompt,
    useAttachments,
    useAutoDensity,
    useExpansionStore,
    useTranscript,
    type ApprovalDecision,
    type ApprovalEntry,
    type ApprovalRequest,
    type CommandItem,
    type InputRequiredEntry,
    type InputResponse,
    type ProtocolMessage,
    type SessionChange,
    type PromptValue,
    type TranscriptFilterState,
    type UsageReadout,
} from 'baukasten-ui/agent';
import {
    isAcpAvailableCommands,
    isAcpCurrentMode,
    isAcpUsage,
    toApprovalRequest,
    toCommandItems,
    toInputRequest,
    toPermissionResponse,
    toTranscriptAction,
    toUsageReadout,
} from 'baukasten-ui/agent/acp';
import {
    AcpTraffic,
    AgentStateChanged,
    AgentUpdate,
    AgentsAvailable,
    CancelTurn,
    ChatViewReady,
    ChooseAgent,
    ChooseMode,
    EditApplied,
    EditDecided,
    EditRefused,
    EditReview,
    ElicitationAnswered,
    ElicitationRequested,
    PermissionDecided,
    PermissionRequested,
    PickAttachments,
    SendPrompt,
    SessionOpened,
    StartAgent,
    ToolsServed,
    TurnEnded,
    type AcpTrafficParams,
    type AgentState,
    type AgentUpdateParams,
    type AgentsAvailableParams,
    type ChooseAgentParams,
    type ChooseModeParams,
    type EditAppliedParams,
    type EditDecidedParams,
    type EditRefusedParams,
    type EditReviewParams,
    type ElicitationAnsweredParams,
    type ElicitationRequestedParams,
    type PermissionDecidedParams,
    type PermissionRequestedParams,
    type PickedAttachment,
    type SendPromptParams,
    type SessionOpenedParams,
    type ToolsTransport,
    type TurnEndedParams,
} from '../protocol/agent.js';
import { useSessionChanges } from './changes';
import { DeveloperPanel } from './developer';
import { TRAFFIC_LIMIT, createTrafficReader } from './traffic';
import { EXTENSION, messenger } from './messenger';
import { toContentBlocks, type PickedData } from './prompt';
import { commandSource, mentionSource } from './sources';

const STATE_BADGES = {
    stopped: { label: 'Not started', variant: 'default' },
    starting: { label: 'Starting…', variant: 'info' },
    ready: { label: 'Ready', variant: 'success' },
    working: { label: 'Working…', variant: 'info' },
    failed: { label: 'Failed', variant: 'error' },
} as const;

/** Text files only: the prompt carries them as embedded text resources. */
const MAX_ATTACHMENT = 512_000;
const acceptAttachment = (file: File) =>
    file.size > MAX_ATTACHMENT
        ? 'Larger than 500 KB.'
        : file.type.startsWith('text/') || /\.(sig|md|txt|json)$/i.test(file.name)
          ? null
          : 'Only text files can be attached.';

/**
 * What "always" is remembered against. ACP's tool call has no tool name of
 * its own; Claude's adapter puts one in its metadata, and the title is next best.
 */
function toolNameOf(request: RequestPermissionRequest): string {
    const meta = request.toolCall._meta as { claudeCode?: { toolName?: string } } | undefined;
    return meta?.claudeCode?.toolName ?? request.toolCall.title ?? request.toolCall.kind ?? 'tool';
}

/** An edit refused because the patch would not validate, as a transcript entry. */
interface RefusedEdit {
    readonly path: string;
    readonly problems: readonly string[];
}

/** A held write, as an approval the transcript can show and the ruler can mark. */
function reviewApproval({ reviewId, path }: EditReviewParams): ApprovalRequest {
    return {
        id: reviewId,
        title: `Review the edit to ${path.slice(path.lastIndexOf('/') + 1)}`,
        description: 'Nothing is written until you accept.',
        options: [
            { id: 'accept', label: 'Accept', outcome: 'allow', scope: 'once', shortcut: 'accept' },
            { id: 'reject', label: 'Reject', outcome: 'deny', scope: 'once', shortcut: 'reject' },
        ],
    };
}

/** Why a turn ended, when it wasn't simply finished. */
const STOP_NOTES: Partial<Record<TurnEndedParams['stopReason'], string>> = {
    cancelled: 'Stopped.',
    max_tokens: 'The agent stopped: it reached its output limit.',
    max_turn_requests: 'The agent stopped: it reached its limit of requests for one turn.',
    refusal: 'The agent declined to continue.',
};

export function App() {
    const { entries, dispatch, sendUserMessage, reset } = useTranscript();
    const [agents, setAgents] = useState<AgentsAvailableParams>({ agents: [], current: '' });
    const [agent, setAgent] = useState<AgentState>({ state: 'stopped' });
    const [draft, setDraft] = useState<PromptValue>([]);
    const [note, setNote] = useState<string>();
    const [tools, setTools] = useState<ToolsTransport>();
    const [modes, setModes] = useState<SessionModeState>();
    const [usage, setUsage] = useState<UsageReadout>();
    const [filter, setFilter] = useState<TranscriptFilterState>({});
    // Approvals answered as cancelled when the turn was stopped. The
    // transcript can't record that yet, so they are tracked here.
    const [withdrawn, setWithdrawn] = useState<ReadonlySet<string>>(new Set());
    const [showChanges, setShowChanges] = useState(false);
    const [developer, setDeveloper] = useState(false);
    const [traffic, setTraffic] = useState<readonly ProtocolMessage[]>([]);
    const readTraffic = useRef(createTrafficReader());
    const sessionChanges = useSessionChanges(setNote);

    // Kept in refs: the messenger's handlers are registered once.
    const agentId = useRef(serverId(''));
    agentId.current = serverId(agents.current);
    /** "Always" decisions, per agent session and tool. */
    const memory = useRef(createPermissionMemory());
    /** Writes held for review, and the diffs edit permissions show, by approval id. */
    const diffs = useRef(new Map<string, SessionChange>());
    const reviews = useRef(new Set<string>());
    /** Why edits were refused at their permission request, to send when the turn ends. */
    const followUps = useRef<string[]>([]);
    const answered = useRef(new Set<string>());

    // The agent's commands arrive whenever it likes; the source reads the latest.
    const agentCommands = useRef<readonly CommandItem[]>([]);
    const triggers = useMemo(
        () => [
            mentionTrigger(mentionSource, {
                label: 'Declarations, modules and presets',
                icon: 'symbol-misc',
            }),
            commandTrigger(
                commandSource(() => agentCommands.current),
                { icon: 'terminal' },
            ),
        ],
        [],
    );

    const {
        attachments,
        add,
        attach: attachPicked,
        remove,
        clear,
        isDraggingOver,
        dropProps,
    } = useAttachments({
        accept: acceptAttachment,
        onReject: (item, reason) => setNote(`${item.name}: ${reason}`),
        max: 8,
    });

    const expansion = useExpansionStore();
    const { ref: sizeRef, density } = useAutoDensity();

    useEffect(() => {
        messenger.onNotification<AgentState>(AgentStateChanged, setAgent);
        messenger.onNotification<AgentsAvailableParams>(AgentsAvailable, setAgents);
        messenger.onNotification<ToolsTransport>(ToolsServed, setTools);
        messenger.onNotification<AcpTrafficParams>(AcpTraffic, (params) => {
            const message = readTraffic.current(params);
            setTraffic((current) => [...current.slice(-(TRAFFIC_LIMIT - 1)), message]);
        });
        messenger.onNotification<SessionOpenedParams>(SessionOpened, ({ modes }) =>
            setModes(modes ?? undefined),
        );
        messenger.onNotification<AgentUpdateParams>(AgentUpdate, ({ update }) => {
            // Session state the transcript doesn't hold.
            if (isAcpAvailableCommands(update)) {
                agentCommands.current = toCommandItems(update);
            } else if (isAcpCurrentMode(update)) {
                setModes((current) =>
                    current ? { ...current, currentModeId: update.currentModeId } : current,
                );
            } else if (isAcpUsage(update)) {
                setUsage((previous) => toUsageReadout(update, previous));
            }
            sessionChanges.fromUpdate({ sessionId: '', update });
            const action = toTranscriptAction(update);
            if (action) dispatch(action);
        });
        messenger.onNotification<PermissionRequestedParams>(
            PermissionRequested,
            ({ requestId, request }) => {
                const mapped = toApprovalRequest(request, requestId, { serverId: agentId.current });
                const approval = { ...mapped, toolName: mapped.toolName ?? toolNameOf(request) };
                // toSessionChanges wants a session update; a permission's call is the bare call.
                const diff = request.toolCall.content?.find((content) => content.type === 'diff');
                if (diff?.type === 'diff') {
                    diffs.current.set(requestId, {
                        path: diff.path,
                        original: diff.oldText ?? '',
                        modified: diff.newText,
                    });
                }
                dispatch({ type: 'agent/approval', request: approval });

                // Already answered "always" for this tool in this session.
                const remembered = memory.current.lookup({
                    serverId: agentId.current,
                    toolName: approval.toolName,
                });
                const option =
                    remembered &&
                    approval.options.find(
                        (candidate) =>
                            candidate.outcome === remembered.outcome &&
                            candidate.scope === remembered.scope.level,
                    );
                if (remembered && option) {
                    answer(requestId, {
                        optionId: option.id,
                        outcome: option.outcome,
                        scope: remembered.scope,
                    });
                }
            },
        );
        messenger.onNotification<ElicitationRequestedParams>(
            ElicitationRequested,
            ({ requestId, request }) =>
                dispatch({
                    type: 'agent/input-required',
                    requests: [toInputRequest(request, requestId, { serverId: agentId.current })],
                }),
        );
        messenger.onNotification<EditReviewParams>(EditReview, (review) => {
            reviews.current.add(review.reviewId);
            diffs.current.set(review.reviewId, review);
            dispatch({ type: 'agent/approval', request: reviewApproval(review) });
        });
        messenger.onNotification<EditAppliedParams>(EditApplied, sessionChanges.applied);
        messenger.onNotification<EditRefusedParams>(EditRefused, ({ path, problems, followUp }) => {
            dispatch({ type: 'agent/custom', kind: 'refused', data: { path, problems } });
            if (followUp) followUps.current.push(followUp);
        });
        messenger.onNotification<TurnEndedParams>(TurnEnded, ({ stopReason }) => {
            dispatch({ type: 'agent/message-end' });
            dispatch({ type: 'agent/thought-end' });
            setNote(STOP_NOTES[stopReason]);
            // Reasons the agent couldn't be given mid-turn, as the next prompt.
            const reasons = followUps.current.splice(0);
            if (reasons.length && stopReason !== 'cancelled') sendText(reasons.join('\n\n'));
        });
        messenger.sendNotification(ChatViewReady, EXTENSION);
    }, [dispatch]);

    // Declared before the handlers above run: they only call it after mount.
    function answer(requestId: string, decision: ApprovalDecision) {
        // The first answer stands: a second click on a card that has just
        // been decided must not change what it shows.
        if (answered.current.has(requestId)) return;
        answered.current.add(requestId);
        dispatch({ type: 'approval/resolve', id: requestId, decision });
        if (reviews.current.has(requestId)) {
            messenger.sendNotification<EditDecidedParams>(EditDecided, EXTENSION, {
                reviewId: requestId,
                accept: decision.outcome === 'allow',
            });
            return;
        }
        memory.current.remember(decision);
        messenger.sendNotification<PermissionDecidedParams>(PermissionDecided, EXTENSION, {
            requestId,
            response: toPermissionResponse(decision),
        });
    }

    const decide = useCallback(
        (entry: ApprovalEntry, decision: ApprovalDecision) => answer(entry.request.id, decision),
        // answer reads only refs and dispatch, so it never goes stale.
        [dispatch],
    );

    const answerForm = useCallback(
        (entry: InputRequiredEntry, responses: readonly InputResponse[]) => {
            dispatch({ type: 'agent/input-resolved', responses, entryId: entry.id });
            for (const { key, action, content } of responses) {
                messenger.sendNotification<ElicitationAnsweredParams>(
                    ElicitationAnswered,
                    EXTENSION,
                    {
                        requestId: key,
                        response:
                            action === 'accept'
                                ? { action, content: content as Record<string, never> }
                                : { action },
                    },
                );
            }
        },
        [dispatch],
    );

    const open = useMemo(
        () => pendingApprovals(entries).filter((entry) => !withdrawn.has(entry.request.id)),
        [entries, withdrawn],
    );

    // ACP requires an answer to every open request before the turn stops.
    const cancel = useCallback(() => {
        for (const entry of open) {
            messenger.sendNotification<PermissionDecidedParams>(PermissionDecided, EXTENSION, {
                requestId: entry.request.id,
                response: toPermissionResponse('cancelled'),
            });
        }
        setWithdrawn((current) => new Set([...current, ...open.map((entry) => entry.request.id)]));
        // Forms still open are cancelled by the extension; the transcript says so here.
        for (const entry of entries) {
            if (isInputRequiredEntry(entry) && !entry.responses) {
                dispatch({
                    type: 'agent/input-resolved',
                    entryId: entry.id,
                    responses: entry.requests.map(({ key }) => ({ key, action: 'cancel' })),
                });
            }
        }
        messenger.sendNotification(CancelTurn, EXTENSION);
    }, [dispatch, entries, open]);

    const busy = agent.state === 'working' || agent.state === 'starting';

    // Sent by the chat itself, so it bypasses the composer.
    function sendText(text: string) {
        sendUserMessage(textToPrompt(text));
        messenger.sendNotification<SendPromptParams>(SendPrompt, EXTENSION, {
            prompt: [{ type: 'text', text }],
        });
    }

    const submit = useCallback(
        async (value: PromptValue) => {
            if ((isPromptEmpty(value) && attachments.length === 0) || busy) return;
            const sent = attachments;
            // The transcript's message holds no attachments, so it names them.
            sendUserMessage(
                value,
                sent.length
                    ? `${promptToText(value)}\n\nAttached: ${sent.map((file) => file.name).join(', ')}`
                    : undefined,
            );
            setNote(undefined);
            setDraft([]);
            clear();
            messenger.sendNotification<SendPromptParams>(SendPrompt, EXTENSION, {
                prompt: await toContentBlocks(value, sent),
            });
        },
        [attachments, busy, clear, sendUserMessage],
    );

    // Files and presets come from VS Code's own picker, then join the dropped ones.
    const attach = useCallback(async () => {
        const picked = await messenger.sendRequest<void, readonly PickedAttachment[]>(
            PickAttachments,
            EXTENSION,
        );
        // `accept` judges only pasted and dropped files, so the size limit is
        // applied to picked ones here.
        const fitting = picked.flatMap(({ name, text, mimeType, uri }) => {
            const size = new TextEncoder().encode(text).length;
            if (size > MAX_ATTACHMENT) {
                setNote(`${name}: Larger than 500 KB.`);
                return [];
            }
            const data: PickedData = { uri, text };
            return [{ kind: 'text' as const, name, mimeType, size, data }];
        });
        attachPicked(fitting);
    }, [attachPicked]);

    const renderers = useMemo(
        () =>
            mergeRenderers(defaultRenderers(), {
                approval: ({ entry }) =>
                    withdrawn.has(entry.request.id) && !entry.decision ? (
                        <div className="chat-withdrawn">
                            <Icon name="circle-slash" size="sm" />
                            <Text size="sm">
                                {entry.request.title}: not answered, the turn was cancelled.
                            </Text>
                        </div>
                    ) : diffs.current.has(entry.request.id) ? (
                        // An edit, as the change itself: what is allowed is what is seen.
                        <DiffReview
                            entry={entry}
                            {...diffs.current.get(entry.request.id)!}
                            onDecide={(decision) => decide(entry, decision)}
                        />
                    ) : (
                        <Approval entry={entry} onDecide={(decision) => decide(entry, decision)} />
                    ),
                custom: {
                    refused: ({ entry }) => {
                        const { path, problems } = entry.data as RefusedEdit;
                        return (
                            <Alert
                                variant="warning"
                                title={`Refused an edit to ${path.slice(path.lastIndexOf('/') + 1)}: it would not validate`}
                            >
                                <Code block>{problems.join('\n')}</Code>
                                <Paragraph>
                                    The agent gets these reasons when its turn ends.
                                </Paragraph>
                            </Alert>
                        );
                    },
                },
                'input-required': ({ entry }) =>
                    entry.responses ? (
                        <Text size="sm" className="chat-answered">
                            <Icon name="check" size="sm" /> {entry.requests[0]?.message}:{' '}
                            {entry.responses[0]?.action === 'accept'
                                ? 'answered'
                                : entry.responses[0]?.action === 'decline'
                                  ? 'declined'
                                  : 'cancelled'}
                        </Text>
                    ) : (
                        <InputRequired
                            requests={entry.requests}
                            onComplete={(responses) => answerForm(entry, responses)}
                            onCancel={() =>
                                answerForm(
                                    entry,
                                    entry.requests.map(({ key }) => ({ key, action: 'cancel' })),
                                )
                            }
                        />
                    ),
            }),
        [answerForm, decide, withdrawn],
    );

    const shown = useMemo(() => filterEntries(entries, filter), [entries, filter]);
    // The ruler marks the whole session, so a filter never hides where things are.
    const marks = useMemo(() => marksFor(entries), [entries]);
    const counts = useMemo(() => countByKind(entries), [entries]);
    const badge = STATE_BADGES[agent.state];

    // Shown at once: not every agent confirms a switch with current_mode_update.
    const chooseMode = (modeId: string) => {
        setModes((current) => (current ? { ...current, currentModeId: modeId } : current));
        messenger.sendNotification<ChooseModeParams>(ChooseMode, EXTENSION, { modeId });
    };

    // A new session: "always" answers and the session's changes don't carry over.
    const forgetSession = () => {
        memory.current = createPermissionMemory();
        sessionChanges.reset();
        setShowChanges(false);
    };

    // Another agent is another session: the conversation starts over.
    const choose = (id: string) => {
        if (id === agents.current) return;
        reset();
        setNote(undefined);
        setTools(undefined);
        setModes(undefined);
        setUsage(undefined);
        agentCommands.current = [];
        forgetSession();
        messenger.sendNotification<ChooseAgentParams>(ChooseAgent, EXTENSION, { id });
    };

    return (
        <DensityProvider density={density}>
            <div className="chat" ref={sizeRef}>
                <header className="chat-header">
                    <Select
                        aria-label="Agent"
                        size="sm"
                        options={agents.agents.map(({ id, name, description }) => ({
                            value: id,
                            label: name,
                            description,
                        }))}
                        value={agents.current}
                        onChange={choose}
                        disabled={busy}
                    />
                    <Badge variant={badge.variant} size="sm">
                        {badge.label}
                    </Badge>
                    {tools && (
                        <Tooltip
                            content={
                                tools.transport === 'acp'
                                    ? 'Signalium tools over the agent connection (MCP-over-ACP)'
                                    : `Signalium tools over HTTP at ${tools.url}`
                            }
                        >
                            <Tag size="sm">
                                <Icon name="tools" size="sm" />{' '}
                                {tools.transport === 'acp' ? 'ACP' : 'HTTP'}
                            </Tag>
                        </Tooltip>
                    )}
                    <span className="chat-spacer" />
                    <Tooltip
                        content={
                            developer
                                ? 'Back to the conversation'
                                : 'Developer: ACP traffic and the MCP server'
                        }
                    >
                        <IconButton
                            icon={developer ? 'comment-discussion' : 'debug-console'}
                            aria-label={
                                developer ? 'Show the conversation' : 'Show the developer panel'
                            }
                            aria-pressed={developer}
                            size="sm"
                            variant="ghost"
                            onClick={() => setDeveloper((shown) => !shown)}
                        />
                    </Tooltip>
                    <Tooltip content={agent.state === 'stopped' ? 'Start' : 'Restart'}>
                        <IconButton
                            icon={agent.state === 'stopped' ? 'play' : 'debug-restart'}
                            aria-label={agent.state === 'stopped' ? 'Start' : 'Restart'}
                            size="sm"
                            variant="ghost"
                            disabled={agent.state === 'starting'}
                            onClick={() => {
                                if (agent.state !== 'stopped') forgetSession();
                                messenger.sendNotification(StartAgent, EXTENSION);
                            }}
                        />
                    </Tooltip>
                </header>

                {agent.state === 'failed' && (
                    <Alert variant="error" title={agent.message} className="chat-alert">
                        {agent.help && <Paragraph>{agent.help}</Paragraph>}
                        {agent.detail && <Code block>{agent.detail}</Code>}
                    </Alert>
                )}

                {developer ? (
                    <main className="chat-developer">
                        <DeveloperPanel traffic={traffic} />
                    </main>
                ) : (
                    <>
                        {entries.length > 0 && (
                            <TranscriptFilter
                                className="chat-filter"
                                value={filter}
                                onChange={setFilter}
                                counts={counts}
                                density={density}
                                onCollapseAll={expansion.collapseAll}
                                onExpandAll={expansion.expandAll}
                            />
                        )}

                        <main className="chat-transcript">
                            <ExpansionProvider store={expansion}>
                                <Transcript
                                    entries={shown}
                                    renderers={renderers}
                                    marks={marks}
                                    density={density}
                                    label="Conversation with the agent"
                                    empty={
                                        <Text className="chat-empty">
                                            {entries.length > 0
                                                ? 'Nothing matches the filter.'
                                                : 'Ask the agent about this workspace. Type @ to mention a declaration, module or preset, and / for commands. It asks before it changes anything.'}
                                        </Text>
                                    }
                                />
                            </ExpansionProvider>
                        </main>
                    </>
                )}

                {note && <Text className="chat-note">{note}</Text>}

                {sessionChanges.changes.length > 0 && (
                    <section className="chat-changes" aria-label="Changes this session">
                        <Button
                            size="sm"
                            variant="ghost"
                            aria-expanded={showChanges}
                            onClick={() => setShowChanges((shown) => !shown)}
                        >
                            <Icon name={showChanges ? 'chevron-down' : 'chevron-right'} size="sm" />
                            Changes ({sessionChanges.changes.length})
                        </Button>
                        {showChanges && (
                            <SessionChanges
                                changes={sessionChanges.changes}
                                density={density}
                                acceptLabel="Keep"
                                rejectLabel="Revert"
                                onDecide={(path, decision) =>
                                    void sessionChanges.decide(path, decision)
                                }
                                onDecideAll={(decision) => {
                                    for (const change of sessionChanges.changes) {
                                        if (!change.decision)
                                            void sessionChanges.decide(change.path, decision);
                                    }
                                }}
                            />
                        )}
                    </section>
                )}

                <Composer
                    className="chat-composer"
                    value={draft}
                    attachments={attachments}
                    onRemoveAttachment={remove}
                    dropProps={dropProps}
                    isDraggingOver={isDraggingOver}
                    running={busy}
                    onSend={() => void submit(draft)}
                    onStop={cancel}
                    footer={
                        <div className="chat-composer-footer">
                            <Tooltip content="Attach a .sig file or a preset">
                                <IconButton
                                    icon="attach"
                                    aria-label="Attach a file or preset"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => void attach()}
                                />
                            </Tooltip>
                            {modes && modes.availableModes.length > 0 && (
                                <Select
                                    aria-label="Mode"
                                    size="xs"
                                    options={modes.availableModes.map((mode) => ({
                                        value: mode.id,
                                        label: mode.name,
                                        description: mode.description ?? undefined,
                                    }))}
                                    value={modes.currentModeId}
                                    onChange={chooseMode}
                                />
                            )}
                            {usage && <UsageMeter usage={usage} />}
                        </div>
                    }
                >
                    <PromptEditor
                        value={draft}
                        onChange={setDraft}
                        onSubmit={(value) => void submit(value)}
                        triggers={triggers}
                        placeholder="Ask the agent… @ to mention, / for commands"
                        disabled={agent.state === 'starting'}
                        onPasteFiles={(files) => add(files)}
                    />
                </Composer>
            </div>
        </DensityProvider>
    );
}
