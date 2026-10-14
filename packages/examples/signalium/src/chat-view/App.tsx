import { useCallback, useEffect, useMemo, useState } from 'react';
import { Messenger, type VsCodeApi } from 'vscode-messenger-webview';
import {
    Alert,
    Badge,
    Button,
    Code,
    Icon,
    Paragraph,
    Select,
    Tag,
    Text,
    Tooltip,
} from 'baukasten-ui/core';
import {
    Approval,
    PromptEditor,
    Transcript,
    defaultRenderers,
    isPromptEmpty,
    mergeRenderers,
    pendingApprovals,
    promptToText,
    useTranscript,
    type ApprovalDecision,
    type ApprovalEntry,
    type PromptValue,
} from 'baukasten-ui/agent';
import {
    toApprovalRequest,
    toPermissionResponse,
    toTranscriptAction,
} from 'baukasten-ui/agent/acp';
import {
    AgentStateChanged,
    AgentUpdate,
    AgentsAvailable,
    CancelTurn,
    ChatViewReady,
    ChooseAgent,
    PermissionDecided,
    PermissionRequested,
    SendPrompt,
    StartAgent,
    ToolsServed,
    TurnEnded,
    type AgentState,
    type AgentUpdateParams,
    type AgentsAvailableParams,
    type ChooseAgentParams,
    type PermissionDecidedParams,
    type PermissionRequestedParams,
    type SendPromptParams,
    type ToolsTransport,
    type TurnEndedParams,
} from '../protocol/agent.js';

// Provided by VS Code in every webview, and only once per page.
declare function acquireVsCodeApi(): VsCodeApi;

const messenger = new Messenger(acquireVsCodeApi());
messenger.start();
const EXTENSION = { type: 'extension' } as const;

const STATE_BADGES = {
    stopped: { label: 'Not started', variant: 'default' },
    starting: { label: 'Starting…', variant: 'info' },
    ready: { label: 'Ready', variant: 'success' },
    working: { label: 'Working…', variant: 'info' },
    failed: { label: 'Failed', variant: 'error' },
} as const;

export function App() {
    const { entries, dispatch, sendUserMessage, reset } = useTranscript();
    const [agents, setAgents] = useState<AgentsAvailableParams>({ agents: [], current: '' });
    const [agent, setAgent] = useState<AgentState>({ state: 'stopped' });
    const [draft, setDraft] = useState<PromptValue>([]);
    const [stopNote, setStopNote] = useState<string>();
    const [tools, setTools] = useState<ToolsTransport>();
    // Approvals answered as cancelled when the turn was stopped. The
    // transcript can't record that yet, so they are tracked here.
    const [withdrawn, setWithdrawn] = useState<ReadonlySet<string>>(new Set());

    useEffect(() => {
        messenger.onNotification<AgentState>(AgentStateChanged, setAgent);
        messenger.onNotification<AgentsAvailableParams>(AgentsAvailable, setAgents);
        messenger.onNotification<ToolsTransport>(ToolsServed, setTools);
        messenger.onNotification<AgentUpdateParams>(AgentUpdate, ({ update }) => {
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
            setStopNote(STOP_NOTES[stopReason]);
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

    const submit = useCallback(
        (value: PromptValue) => {
            if (isPromptEmpty(value) || agent.state === 'working' || agent.state === 'starting')
                return;
            sendUserMessage(value);
            setStopNote(undefined);
            setDraft([]);
            messenger.sendNotification<SendPromptParams>(SendPrompt, EXTENSION, {
                text: promptToText(value),
            });
        },
        [agent.state, sendUserMessage],
    );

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

    const busy = agent.state === 'working' || agent.state === 'starting';
    const badge = STATE_BADGES[agent.state];

    // Another agent is another session: the conversation starts over.
    const choose = (id: string) => {
        if (id === agents.current) return;
        reset();
        setStopNote(undefined);
        setTools(undefined);
        messenger.sendNotification<ChooseAgentParams>(ChooseAgent, EXTENSION, { id });
    };

    return (
        <div className="chat">
            <header className="chat-header">
                <Icon name="sparkle" />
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
                            <Icon name="tools" size="sm" /> Tools:{' '}
                            {tools.transport === 'acp' ? 'ACP' : 'HTTP'}
                        </Tag>
                    </Tooltip>
                )}
                <span className="chat-spacer" />
                <Button
                    size="sm"
                    variant="secondary"
                    disabled={agent.state === 'starting'}
                    onClick={() => messenger.sendNotification(StartAgent, EXTENSION)}
                >
                    {agent.state === 'stopped' ? 'Start' : 'Restart'}
                </Button>
            </header>

            {agent.state === 'failed' && (
                <Alert variant="error" title={agent.message} className="chat-alert">
                    {agent.help && <Paragraph>{agent.help}</Paragraph>}
                    {agent.detail && <Code block>{agent.detail}</Code>}
                </Alert>
            )}

            <main className="chat-transcript">
                <Transcript
                    entries={entries}
                    renderers={renderers}
                    label="Conversation with the agent"
                    empty={
                        <Text className="chat-empty">
                            Ask the agent about this workspace. It runs as a separate process, and
                            asks before it changes anything.
                        </Text>
                    }
                />
            </main>

            {stopNote && <Text className="chat-stop-note">{stopNote}</Text>}

            <footer className="chat-composer">
                <PromptEditor
                    value={draft}
                    onChange={setDraft}
                    onSubmit={submit}
                    placeholder="Ask the agent… (Enter to send)"
                    disabled={agent.state === 'starting'}
                />
                {busy ? (
                    <Button
                        variant="secondary"
                        onClick={cancel}
                        disabled={agent.state === 'starting'}
                    >
                        <Icon name="debug-stop" size="sm" /> Stop
                    </Button>
                ) : (
                    <Button onClick={() => submit(draft)} disabled={isPromptEmpty(draft)}>
                        <Icon name="send" size="sm" /> Send
                    </Button>
                )}
            </footer>
        </div>
    );
}

/** Why a turn ended, when it wasn't simply finished. */
const STOP_NOTES: Partial<Record<TurnEndedParams['stopReason'], string>> = {
    cancelled: 'Stopped.',
    max_tokens: 'The agent stopped: it reached its output limit.',
    max_turn_requests: 'The agent stopped: it reached its limit of requests for one turn.',
    refusal: 'The agent declined to continue.',
};
