import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert,
    Badge,
    Button,
    Code,
    Icon,
    IconButton,
    Paragraph,
    Select,
    Spinner,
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
    connectToAgent,
    countByKind,
    defaultRenderers,
    filterEntries,
    isMessageEntry,
    marksFor,
    mentionTrigger,
    mergeRenderers,
    useAgentSession,
    useAttachments,
    useAutoDensity,
    useExpansionStore,
    type ApprovalDecision,
    type ProtocolMessage,
    type PromptValue,
    type RelayedAgentConnection,
    type TranscriptFilterState,
    type TurnStopReason,
} from 'baukasten-ui/agent';
import {
    AcpTraffic,
    AgentsAvailable,
    ChatViewReady,
    ChooseAgent,
    ToolsServed,
    type AcpTrafficParams,
    type AgentsAvailableParams,
    type ChooseAgentParams,
    type ToolsServedParams,
    type ToolsTransport,
} from '../protocol/agent.js';
import { DeveloperPanel } from './developer';
import { TRAFFIC_LIMIT, createTrafficReader } from './traffic';
import { EXTENSION, messenger, relayChannel } from './messenger';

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
 * Why a turn ended, when it wasn't simply finished. A turn that broke says
 * why in the transcript already.
 */
const STOP_NOTES: Readonly<Record<string, string>> = {
    cancelled: 'Stopped.',
    'max-tokens': 'The agent stopped: it reached its output limit.',
    'max-turn-requests': 'The agent stopped: it reached its limit of requests for one turn.',
    refusal: 'The agent declined to continue.',
};

/**
 * The chat, once the extension is serving the session. Until it answers —
 * on first load, and again after the webview reloads — there is nothing to
 * draw but that it is connecting.
 */
export function App() {
    const [connection, setConnection] = useState<RelayedAgentConnection>();

    useEffect(() => {
        const controller = new AbortController();
        let connected: RelayedAgentConnection | undefined;
        connectToAgent(relayChannel, { signal: controller.signal }).then(
            (made) => {
                connected = made;
                setConnection(made);
            },
            // Aborted: this mount is gone, and the next one connects afresh.
            () => undefined,
        );
        return () => {
            controller.abort();
            connected?.dispose();
        };
    }, []);

    if (!connection) {
        return (
            <div className="chat chat-connecting">
                <Spinner size="sm" />
                <Text>Connecting to the extension…</Text>
            </div>
        );
    }
    return <Chat connection={connection} />;
}

function Chat({ connection }: { readonly connection: RelayedAgentConnection }) {
    const [note, setNote] = useState<string>();
    const session = useAgentSession(connection, {
        // Signalium's `@`, `/`, picker, changes and server, served by the extension.
        services: connection.services,
        onTurnEnd: (reason: TurnStopReason) => setNote(STOP_NOTES[reason]),
    });
    const [agents, setAgents] = useState<AgentsAvailableParams>({ agents: [], current: '' });
    const [draft, setDraft] = useState<PromptValue>([]);
    const [tools, setTools] = useState<ToolsTransport>();
    const [filter, setFilter] = useState<TranscriptFilterState>({});
    const [showChanges, setShowChanges] = useState(false);
    const [developer, setDeveloper] = useState(false);
    const [traffic, setTraffic] = useState<readonly ProtocolMessage[]>([]);
    const readTraffic = useRef(createTrafficReader());

    // Signalium's own messages; the session comes over the relay.
    useEffect(() => {
        messenger.onNotification<AgentsAvailableParams>(AgentsAvailable, setAgents);
        messenger.onNotification<ToolsServedParams>(ToolsServed, ({ tools: served }) =>
            setTools(served),
        );
        messenger.onNotification<AcpTrafficParams>(AcpTraffic, (params) => {
            const message = readTraffic.current(params);
            setTraffic((current) => [...current.slice(-(TRAFFIC_LIMIT - 1)), message]);
        });
        messenger.sendNotification(ChatViewReady, EXTENSION);
    }, []);

    const {
        entries,
        status,
        working,
        canSend,
        send,
        cancel,
        start,
        modes,
        setMode,
        usage,
        mentionSource,
        commandSource,
        pickAttachments,
        changes,
        decideChange,
        servers,
        answerApproval,
        answerInput,
        cancelInput,
        transcript,
    } = session;

    const triggers = useMemo(
        () => [
            ...(mentionSource
                ? [
                      mentionTrigger(mentionSource, {
                          label: 'Declarations, modules and presets',
                          icon: 'symbol-misc',
                      }),
                  ]
                : []),
            commandTrigger(commandSource, { icon: 'terminal' }),
        ],
        [mentionSource, commandSource],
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

    const submit = useCallback(
        (value: PromptValue) => {
            if (!canSend) return;
            setNote(undefined);
            // Sent before clear(), which revokes the previews; the files
            // themselves are read on the way to the extension.
            void send(value, attachments);
            setDraft([]);
            clear();
        },
        [attachments, canSend, clear, send],
    );

    // Files and presets come from VS Code's own picker, then join the dropped ones.
    const attach = useCallback(async () => {
        if (!pickAttachments) return;
        try {
            attachPicked(await pickAttachments());
        } catch (error) {
            setNote(error instanceof Error ? error.message : String(error));
        }
    }, [attachPicked, pickAttachments]);

    // Rejecting after the fact puts the file back, if nothing changed it since.
    const decide = useCallback(
        async (path: string, decision: ApprovalDecision) => {
            const decided = await decideChange(path, decision);
            if (!decided && decision.outcome === 'deny') {
                setNote(`${path} has changed since the agent's edit, so it was left as it is.`);
            }
        },
        [decideChange],
    );

    // Read when a retry is clicked, so the renderers need not change with every entry.
    const latest = useRef(entries);
    latest.current = entries;
    const renderers = useMemo(
        () =>
            mergeRenderers(
                defaultRenderers({
                    // A message that never reached the agent comes back to the composer.
                    onRetryMessage: (id) => {
                        const entry = latest.current.find((candidate) => candidate.id === id);
                        if (entry && isMessageEntry(entry) && entry.value) setDraft(entry.value);
                    },
                    toolInput: (entry) => (
                        <InputRequired
                            requests={entry.inputRequests ?? []}
                            onComplete={(responses) => answerInput(entry, responses)}
                            onCancel={() => cancelInput(entry)}
                        />
                    ),
                }),
                {
                    approval: ({ entry }) =>
                        entry.request.change ? (
                            // An edit, as the change itself: what is allowed is what is seen.
                            <DiffReview
                                entry={entry}
                                clientName="Signalium"
                                {...entry.request.change}
                                onDecide={(decision) => answerApproval(entry.request.id, decision)}
                            />
                        ) : (
                            <Approval
                                entry={entry}
                                clientName="Signalium"
                                onDecide={(decision) => answerApproval(entry.request.id, decision)}
                            />
                        ),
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
                                onComplete={(responses) => answerInput(entry, responses)}
                                onCancel={() => cancelInput(entry)}
                            />
                        ),
                },
            ),
        [answerApproval, answerInput, cancelInput],
    );

    const shown = useMemo(() => filterEntries(entries, filter), [entries, filter]);
    // The ruler marks the whole session, so a filter never hides where things are.
    const marks = useMemo(() => marksFor(entries), [entries]);
    const counts = useMemo(() => countByKind(entries), [entries]);
    const badge = STATE_BADGES[status.state];
    const busy = working || status.state === 'starting';
    // A connection reports an empty readout before the agent has said anything.
    const usageReported = usage && Object.keys(usage).length > 0;

    // Another agent is another session: the conversation starts over.
    const choose = (id: string) => {
        if (id === agents.current) return;
        transcript.reset();
        setNote(undefined);
        setTools(undefined);
        setShowChanges(false);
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
                    <Tooltip content={status.state === 'stopped' ? 'Start' : 'Restart'}>
                        <IconButton
                            icon={status.state === 'stopped' ? 'play' : 'debug-restart'}
                            aria-label={status.state === 'stopped' ? 'Start' : 'Restart'}
                            size="sm"
                            variant="ghost"
                            disabled={status.state === 'starting' || !start}
                            onClick={() => {
                                // A restart is a new session: its changes start over.
                                if (status.state !== 'stopped') setShowChanges(false);
                                start?.();
                            }}
                        />
                    </Tooltip>
                </header>

                {status.state === 'failed' && (
                    <Alert variant="error" title={status.message} className="chat-alert">
                        {status.help && <Paragraph>{status.help}</Paragraph>}
                        {status.detail && <Code block>{status.detail}</Code>}
                    </Alert>
                )}

                {developer ? (
                    <main className="chat-developer">
                        <DeveloperPanel
                            traffic={traffic}
                            servers={servers}
                            service={connection.services.servers}
                        />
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

                {changes.length > 0 && (
                    <section className="chat-changes" aria-label="Changes this session">
                        <Button
                            size="sm"
                            variant="ghost"
                            aria-expanded={showChanges}
                            onClick={() => setShowChanges((shown) => !shown)}
                        >
                            <Icon name={showChanges ? 'chevron-down' : 'chevron-right'} size="sm" />
                            Changes ({changes.length})
                        </Button>
                        {showChanges && (
                            <SessionChanges
                                changes={changes}
                                density={density}
                                acceptLabel="Keep"
                                rejectLabel="Revert"
                                onDecide={(path, decision) => void decide(path, decision)}
                                onDecideAll={(decision) => {
                                    for (const change of changes) {
                                        if (!change.decision) void decide(change.path, decision);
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
                    running={working}
                    onSend={() => submit(draft)}
                    onStop={cancel}
                    footer={
                        <div className="chat-composer-footer">
                            {pickAttachments && (
                                <Tooltip content="Attach a .sig file or a preset">
                                    <IconButton
                                        icon="attach"
                                        aria-label="Attach a file or preset"
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => void attach()}
                                    />
                                </Tooltip>
                            )}
                            {modes.available.length > 0 && (
                                <Select
                                    aria-label="Mode"
                                    size="xs"
                                    options={modes.available.map((mode) => ({
                                        value: mode.id,
                                        label: mode.name,
                                        description: mode.description,
                                    }))}
                                    value={modes.current}
                                    onChange={setMode}
                                />
                            )}
                            {usage && usageReported && <UsageMeter usage={usage} />}
                        </div>
                    }
                >
                    <PromptEditor
                        value={draft}
                        onChange={setDraft}
                        onSubmit={submit}
                        triggers={triggers}
                        placeholder="Ask the agent… @ to mention, / for commands"
                        disabled={status.state === 'starting'}
                        onPasteFiles={(files) => add(files)}
                    />
                </Composer>
            </div>
        </DensityProvider>
    );
}
