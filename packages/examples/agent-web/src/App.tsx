import { useCallback, useEffect, useMemo, useState } from 'react';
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
import {
    WidgetProvider,
    isWidgetEntry,
    widgetEntryRenderer,
    type ViewActionHandler,
    type WidgetLibraries,
} from 'baukasten-ui/widgets';
import {
    connectToWidgetHub,
    type RelayedWidgetHub,
    type WidgetRelayChannel,
} from 'baukasten-ui/widgets/hub';
import { FileDrawer, type OpenedFile } from './FileDrawer';

/**
 * Where `server.mjs` serves the widgets' runtime: another origin than this
 * page, so a widget's frame can't reach it.
 */
const RUNTIME_ORIGIN = 'http://127.0.0.1:3102';

/** As `widget-libraries.mjs` names the files: `react-dom/client` → `react-dom-client.mjs`. */
const libraryFile = (specifier: string) => `${specifier.replace(/^@/, '').replace(/\//g, '-')}.mjs`;

/**
 * Every library the hub declares, fetched once by this page and handed to
 * each frame as a Blob: a browser doesn't cache what a sandboxed frame
 * fetches itself, so each widget would load React again.
 */
function libraryLoaders(widgets: RelayedWidgetHub): WidgetLibraries {
    return Object.fromEntries(
        widgets.state.libraries.map(({ specifier }) => [
            specifier,
            {
                load: async () => {
                    const response = await fetch(
                        `${RUNTIME_ORIGIN}/libs/${libraryFile(specifier)}`,
                    );
                    if (!response.ok) throw new Error(`${specifier}: ${response.status}`);
                    return response.blob();
                },
            },
        ]),
    );
}

interface Relayed {
    readonly agent: RelayedAgentSession;
    readonly widgets: RelayedWidgetHub;
}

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

/** The view half of both relays, over one WebSocket where Signalium uses postMessage. */
export function App() {
    const [relayed, setRelayed] = useState<Relayed>();
    const [closed, setClosed] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        const socket = new WebSocket(`ws://${location.host}/agent`);
        // Both relays' messages: each relay ignores the other's.
        const channel: AgentRelayChannel & WidgetRelayChannel = {
            send: (message: unknown) => socket.send(JSON.stringify(message)),
            onMessage: (listener) => {
                const handle = (event: MessageEvent) => listener(JSON.parse(event.data));
                socket.addEventListener('message', handle);
                return () => socket.removeEventListener('message', handle);
            },
        };
        let connected: Relayed | undefined;
        socket.addEventListener('open', () =>
            Promise.all([
                connectToAgent(channel, { signal: controller.signal }),
                connectToWidgetHub(channel, { signal: controller.signal }),
            ]).then(
                ([agent, widgets]) => {
                    connected = { agent, widgets };
                    setRelayed(connected);
                },
                () => undefined,
            ),
        );
        socket.addEventListener('close', () => {
            if (!controller.signal.aborted) setClosed(true);
        });
        return () => {
            controller.abort();
            connected?.agent.dispose();
            connected?.widgets.dispose();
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

function Chat({ relayed }: { readonly relayed: Relayed }) {
    // A copy of the server's conversation: every tab shows the same one.
    const session = useAgentSession(relayed.agent);
    const { widgets } = relayed;
    const libraries = useMemo(() => libraryLoaders(widgets), [widgets]);

    // What a widget's ctx.actions.openFile asks for: the file, read by the hub's readFile.
    const [file, setFile] = useState<OpenedFile>();
    const openFile = useCallback<ViewActionHandler>(
        async (args, { widgetId }) => {
            const { path, line } = args as { path: string; line?: number };
            setFile({ path, line });
            try {
                const read = await widgets.invokeAction(widgetId, 'readFile', { path });
                const { text, truncated } = (
                    read as { result: { text: string; truncated?: boolean } }
                ).result;
                setFile({ path, line, text, truncated });
            } catch (error) {
                setFile({
                    path,
                    line,
                    error: error instanceof Error ? error.message : String(error),
                });
            }
            return { opened: path };
        },
        [widgets],
    );
    const actions = useMemo(() => ({ openFile }), [openFile]);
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
            // Each widget the agent shows is an entry of its own.
            custom: { widget: widgetEntryRenderer() },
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
                <WidgetProvider
                    hub={widgets}
                    runtimeUrl={`${RUNTIME_ORIGIN}/`}
                    libraries={libraries}
                    actions={actions}
                >
                    <Transcript
                        entries={entries}
                        renderers={renderers}
                        // A widget scrolled out of view keeps its state and its place.
                        keepMounted={isWidgetEntry}
                        label="Conversation with the agent"
                        empty={
                            <Text color="muted">
                                Ask the agent something about the project, or to show you something.
                            </Text>
                        }
                    />
                </WidgetProvider>
            </div>
            <FileDrawer file={file} onClose={() => setFile(undefined)} />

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
