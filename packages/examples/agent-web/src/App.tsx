import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Code, Paragraph, Spinner, Text } from 'baukasten-ui/core';
import {
    Approval,
    Composer,
    DiffReview,
    InputRequired,
    PromptEditor,
    Transcript,
    connectToAgent,
    defaultRenderers,
    mergeRenderers,
    useAgentSession,
    type AgentRelayChannel,
    type InputEntry,
    type PromptValue,
    type RelayedAgentSession,
} from 'baukasten-ui/agent';

const BADGES = {
    stopped: { label: 'Not started', variant: 'default' },
    starting: { label: 'Starting…', variant: 'info' },
    ready: { label: 'Ready', variant: 'success' },
    working: { label: 'Working…', variant: 'info' },
    failed: { label: 'Failed', variant: 'error' },
} as const;

const centered = {
    height: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 'var(--bk-gap-sm)',
} as const;

/** The view half of the relay, over a WebSocket where Signalium uses postMessage. */
export function App() {
    const [relayed, setRelayed] = useState<RelayedAgentSession>();
    const [closed, setClosed] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        const socket = new WebSocket(`ws://${location.host}/agent`);
        const channel: AgentRelayChannel = {
            send: (message) => socket.send(JSON.stringify(message)),
            onMessage: (listener) => {
                const handle = (event: MessageEvent) => listener(JSON.parse(event.data));
                socket.addEventListener('message', handle);
                return () => socket.removeEventListener('message', handle);
            },
        };
        let connected: RelayedAgentSession | undefined;
        socket.addEventListener('open', () =>
            connectToAgent(channel, { signal: controller.signal }).then(
                (made) => {
                    connected = made;
                    setRelayed(made);
                },
                () => undefined,
            ),
        );
        socket.addEventListener('close', () => {
            if (!controller.signal.aborted) setClosed(true);
        });
        return () => {
            controller.abort();
            connected?.dispose();
            socket.close();
        };
    }, []);

    if (closed) {
        return (
            <div style={centered}>
                <Text>The server is gone. Start it again and reload the page.</Text>
            </div>
        );
    }
    if (!relayed) {
        return (
            <div style={centered}>
                <Spinner size="sm" />
                <Text>Connecting to the server…</Text>
            </div>
        );
    }
    return <Chat relayed={relayed} />;
}

function Chat({ relayed }: { readonly relayed: RelayedAgentSession }) {
    // A copy of the server's conversation: every tab shows the same one.
    const session = useAgentSession(relayed);
    const [draft, setDraft] = useState<PromptValue>([]);
    const { answerApproval, answerInput, cancelInput, entries, status, start } = session;

    // Approvals and forms need the app's answer, so the defaults leave them out.
    const renderers = useMemo(() => {
        const form = (entry: InputEntry) => (
            <InputRequired
                requests={(entry.kind === 'tool' ? entry.inputRequests : entry.requests) ?? []}
                onComplete={(responses) => answerInput(entry, responses)}
                onCancel={() => cancelInput(entry)}
            />
        );
        return mergeRenderers(defaultRenderers({ toolInput: form }), {
            approval: ({ entry }) => {
                const decide = answerApproval.bind(null, entry.request.id);
                return entry.request.change ? (
                    <DiffReview entry={entry} {...entry.request.change} onDecide={decide} />
                ) : (
                    <Approval entry={entry} onDecide={decide} />
                );
            },
            'input-required': ({ entry }) =>
                entry.responses ? <Text color="muted">Answered.</Text> : form(entry),
        });
    }, [answerApproval, answerInput, cancelInput]);

    const submit = (value: PromptValue) => {
        if (!session.canSend) return;
        setDraft([]);
        void session.send(value);
    };

    const badge = BADGES[status.state];
    return (
        <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
            <header
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--bk-gap-sm)',
                    padding: 'var(--bk-padding-sm)',
                    borderBottom: 'var(--bk-border-width-1) solid var(--bk-color-border)',
                }}
            >
                <Text weight="semibold">Agent</Text>
                <Badge variant={badge.variant} size="sm">
                    {badge.label}
                </Badge>
            </header>

            {status.state === 'failed' && (
                <Alert variant="error" title={status.message}>
                    {status.help && <Paragraph>{status.help}</Paragraph>}
                    {status.detail && <Code block>{status.detail}</Code>}
                    {start && (
                        <Button size="sm" variant="secondary" onClick={start}>
                            Retry
                        </Button>
                    )}
                </Alert>
            )}

            <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
                <Transcript
                    entries={entries}
                    renderers={renderers}
                    label="Conversation with the agent"
                    empty={<Text color="muted">Ask the agent something about the project.</Text>}
                />
            </div>

            <Composer
                value={draft}
                running={session.working}
                onSend={() => submit(draft)}
                onStop={session.cancel}
            >
                <PromptEditor
                    value={draft}
                    onChange={setDraft}
                    onSubmit={submit}
                    disabled={status.state === 'starting'}
                    placeholder="Ask the agent…"
                />
            </Composer>
        </div>
    );
}
