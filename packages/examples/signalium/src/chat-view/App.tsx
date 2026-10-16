import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SessionModeState } from '@agentclientprotocol/sdk';
import {
    Alert,
    Badge,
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
    ExpansionProvider,
    PromptEditor,
    Transcript,
    TranscriptFilter,
    UsageMeter,
    commandTrigger,
    countByKind,
    defaultRenderers,
    filterEntries,
    isPromptEmpty,
    marksFor,
    mentionTrigger,
    mergeRenderers,
    pendingApprovals,
    promptToText,
    useAttachments,
    useAutoDensity,
    useExpansionStore,
    useTranscript,
    type ApprovalDecision,
    type ApprovalEntry,
    type CommandItem,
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
    toPermissionResponse,
    toTranscriptAction,
    toUsageReadout,
} from 'baukasten-ui/agent/acp';
import {
    AgentStateChanged,
    AgentUpdate,
    AgentsAvailable,
    CancelTurn,
    ChatViewReady,
    ChooseAgent,
    ChooseMode,
    PermissionDecided,
    PermissionRequested,
    PickAttachments,
    SendPrompt,
    SessionOpened,
    StartAgent,
    ToolsServed,
    TurnEnded,
    type AgentState,
    type AgentUpdateParams,
    type AgentsAvailableParams,
    type ChooseAgentParams,
    type ChooseModeParams,
    type PermissionDecidedParams,
    type PermissionRequestedParams,
    type PickedAttachment,
    type SendPromptParams,
    type SessionOpenedParams,
    type ToolsTransport,
    type TurnEndedParams,
} from '../protocol/agent.js';
import { EXTENSION, messenger } from './messenger';
import { attachmentFile, toContentBlocks } from './prompt';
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

    const { attachments, add, remove, clear, isDraggingOver, dropProps } = useAttachments({
        accept: acceptAttachment,
        onReject: (file, reason) => setNote(`${file.name}: ${reason}`),
        max: 8,
    });

    const expansion = useExpansionStore();
    const { ref: sizeRef, density } = useAutoDensity();

    useEffect(() => {
        messenger.onNotification<AgentState>(AgentStateChanged, setAgent);
        messenger.onNotification<AgentsAvailableParams>(AgentsAvailable, setAgents);
        messenger.onNotification<ToolsTransport>(ToolsServed, setTools);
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
            const action = toTranscriptAction(update);
            if (action) dispatch(action);
        });
        messenger.onNotification<PermissionRequestedParams>(
            PermissionRequested,
            ({ requestId, request }) =>
                dispatch({
                    type: 'agent/approval',
                    request: toApprovalRequest(request, requestId),
                }),
        );
        messenger.onNotification<TurnEndedParams>(TurnEnded, ({ stopReason }) => {
            dispatch({ type: 'agent/message-end' });
            dispatch({ type: 'agent/thought-end' });
            setNote(STOP_NOTES[stopReason]);
        });
        messenger.sendNotification(ChatViewReady, EXTENSION);
    }, [dispatch]);

    const decide = useCallback(
        (entry: ApprovalEntry, decision: ApprovalDecision) => {
            dispatch({ type: 'approval/resolve', id: entry.request.id, decision });
            messenger.sendNotification<PermissionDecidedParams>(PermissionDecided, EXTENSION, {
                requestId: entry.request.id,
                response: toPermissionResponse(decision),
            });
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
        messenger.sendNotification(CancelTurn, EXTENSION);
    }, [open]);

    const busy = agent.state === 'working' || agent.state === 'starting';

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
        add(
            picked.map(({ name, text, mimeType, uri }) =>
                attachmentFile(name, text, mimeType, uri),
            ),
        );
    }, [add]);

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
                    ) : (
                        <Approval entry={entry} onDecide={(decision) => decide(entry, decision)} />
                    ),
            }),
        [decide, withdrawn],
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

    // Another agent is another session: the conversation starts over.
    const choose = (id: string) => {
        if (id === agents.current) return;
        reset();
        setNote(undefined);
        setTools(undefined);
        setModes(undefined);
        setUsage(undefined);
        agentCommands.current = [];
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
                    <Tooltip content={agent.state === 'stopped' ? 'Start' : 'Restart'}>
                        <IconButton
                            icon={
                                <Icon name={agent.state === 'stopped' ? 'play' : 'debug-restart'} />
                            }
                            aria-label={agent.state === 'stopped' ? 'Start' : 'Restart'}
                            size="sm"
                            variant="ghost"
                            disabled={agent.state === 'starting'}
                            onClick={() => messenger.sendNotification(StartAgent, EXTENSION)}
                        />
                    </Tooltip>
                </header>

                {agent.state === 'failed' && (
                    <Alert variant="error" title={agent.message} className="chat-alert">
                        {agent.help && <Paragraph>{agent.help}</Paragraph>}
                        {agent.detail && <Code block>{agent.detail}</Code>}
                    </Alert>
                )}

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

                {note && <Text className="chat-note">{note}</Text>}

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
                                    icon={<Icon name="attach" />}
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
