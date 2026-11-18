import { useEffect, useMemo, useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { Alert } from '../components/Alert';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { Select } from '../components/Select';
import { Code, Paragraph, Text } from '../components/Typography';
import { Approval } from './components/Approval';
import { InputRequired } from './components/InputRequired';
import { Composer, PromptEditor } from './components/PromptEditor';
import { Transcript } from './components/Transcript';
import { UsageMeter } from './components/UsageMeter';
import { defaultRenderers } from './components/defaultRenderers';
import type { AgentStatus } from './connection';
import type { UsageReadout } from './servers';
import { isMessageEntry, type PromptValue } from './types';
import { createMockConnection, DEMO_SCRIPT, type MockConnectionOptions } from './testing';
import { commandTrigger } from './triggers';
import { mergeRenderers } from './renderers';
import { useAgentSession } from './useAgentSession';

// ─── The demo chat ──────────────────────────────────────────────────────────

const BADGES = {
    stopped: { label: 'Not started', variant: 'default' },
    starting: { label: 'Starting…', variant: 'info' },
    ready: { label: 'Ready', variant: 'success' },
    working: { label: 'Working…', variant: 'info' },
    failed: { label: 'Failed', variant: 'error' },
} as const satisfies Record<AgentStatus['state'], unknown>;

const STOP_NOTES: Record<string, string> = {
    cancelled: 'Stopped.',
    'max-tokens': 'The agent stopped: it reached its output limit.',
    refusal: 'The agent declined to continue.',
};

const MODES = {
    available: [
        { id: 'ask', name: 'Ask before edits', description: 'Every change waits for you' },
        { id: 'auto', name: 'Edit automatically', description: 'Changes apply as they come' },
        { id: 'plan', name: 'Plan only', description: 'Reads, never writes' },
    ],
    current: 'ask',
};

const COMMANDS = [
    { name: 'review', label: 'Review', description: 'Review the working tree' },
    { name: 'test', label: 'Test', description: 'Run the test suite' },
    { name: 'explain', label: 'Explain', description: 'Explain the selection' },
];

/** Each turn fills a little more of the window. */
const usageAfter = (turns: number): UsageReadout => ({
    used: 18_000 + turns * 31_000,
    total: 200_000,
    toolTokens: 9_400,
    toolCount: 23,
});

interface ChatSessionProps {
    /** The agent's display name. */
    agent: string;
    /** Divides every delay in the scripted reply. */
    speed: number;
    /** The agent starts stopped, with a start button. */
    startStopped: boolean;
    /** The first start fails, so the banner and its retry can be seen. */
    failFirstStart: boolean;
    /** Every prompt is refused, so a failed message can be seen. */
    refuseSends: boolean;
    /** The agent offers modes. */
    withModes: boolean;
    /** Height of the frame, in pixels. */
    height?: number;
}

/**
 * A whole chat on `useAgentSession`, driven by the scripted connection.
 *
 * Written the way an application writes one: every piece of agent state
 * comes from the hook, and every component is the library's own.
 */
function ChatSession({
    agent,
    speed,
    startStopped,
    failFirstStart,
    refuseSends,
    withModes,
    height = 640,
}: ChatSessionProps) {
    const [connection] = useState(() =>
        createMockConnection({
            agent,
            speed,
            reply: DEMO_SCRIPT,
            status: startStopped || failFirstStart ? 'stopped' : 'ready',
            modes: withModes ? MODES : undefined,
            commands: COMMANDS,
            usage: usageAfter,
            startFailure: failFirstStart
                ? {
                      reason: 'not-installed',
                      message: `${agent} is not installed.`,
                      help: 'Install it, then retry.',
                      detail: `spawn ${agent.toLowerCase().replace(/\s+/g, '-')} ENOENT`,
                  }
                : undefined,
            refuse: refuseSends ? () => 'The agent is offline. Try again shortly.' : undefined,
        } satisfies MockConnectionOptions),
    );
    useEffect(() => connection.setSpeed(speed), [connection, speed]);

    const session = useAgentSession(connection);
    const [draft, setDraft] = useState<PromptValue>([]);

    const triggers = useMemo(
        () => [commandTrigger(session.commandSource, { icon: 'terminal' })],
        [session.commandSource],
    );

    const submit = (value: PromptValue) => {
        if (!session.canSend) return;
        setDraft([]);
        void session.send(value);
    };

    const { answerApproval, answerInput, cancelInput, entries } = session;
    // Read when a retry is clicked, so the renderers need not change with every entry.
    const latest = useRef(entries);
    latest.current = entries;
    const renderers = useMemo(
        () =>
            mergeRenderers(
                defaultRenderers({
                    // A failed message comes back into the composer to try again.
                    onRetryMessage: (id) => {
                        const entry = latest.current.find((candidate) => candidate.id === id);
                        if (entry && isMessageEntry(entry) && entry.value) setDraft(entry.value);
                    },
                    toolInput: (entry) => (
                        <InputRequired
                            requests={entry.inputRequests ?? []}
                            orientation="vertical"
                            onComplete={(responses) => answerInput(entry, responses)}
                            onCancel={() => cancelInput(entry)}
                        />
                    ),
                }),
                {
                    approval: ({ entry }) => (
                        <Approval
                            entry={entry}
                            onDecide={(decision) => answerApproval(entry.request.id, decision)}
                        />
                    ),
                    'input-required': ({ entry }) =>
                        entry.responses ? (
                            <Text size="sm" color="muted">
                                <Icon name="check" size="sm" /> {entry.requests[0]?.message}:{' '}
                                {entry.responses[0]?.action}
                            </Text>
                        ) : (
                            <InputRequired
                                requests={entry.requests}
                                orientation="vertical"
                                onComplete={(responses) => answerInput(entry, responses)}
                                onCancel={() => cancelInput(entry)}
                            />
                        ),
                },
            ),
        [answerApproval, answerInput, cancelInput],
    );

    const { status, modes, usage, stopReason, start } = session;
    const badge = BADGES[status.state];
    const note = stopReason && STOP_NOTES[stopReason];

    return (
        <div
            style={{
                height,
                display: 'flex',
                flexDirection: 'column',
                border: 'var(--bk-border-width-1) solid var(--bk-color-border)',
                borderRadius: 'var(--bk-radius-md)',
                overflow: 'hidden',
            }}
        >
            <header
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--bk-gap-sm)',
                    padding: 'var(--bk-padding-sm)',
                    borderBottom: 'var(--bk-border-width-1) solid var(--bk-color-border)',
                }}
            >
                <Text weight="semibold">{agent}</Text>
                <Badge variant={badge.variant} size="sm">
                    {badge.label}
                </Badge>
                <span style={{ flex: 1 }} />
                {start && (
                    <IconButton
                        icon={status.state === 'stopped' ? 'play' : 'debug-restart'}
                        aria-label={status.state === 'stopped' ? 'Start' : 'Restart'}
                        size="sm"
                        variant="ghost"
                        disabled={status.state === 'starting'}
                        onClick={start}
                    />
                )}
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
                    label={`Conversation with ${agent}`}
                    empty={
                        <Text color="muted">
                            {status.state === 'stopped'
                                ? `Start ${agent} to begin.`
                                : 'Ask the agent something. Type / for its commands.'}
                        </Text>
                    }
                />
            </div>

            {note && (
                <Text
                    size="sm"
                    color="muted"
                    style={{ padding: 'var(--bk-spacing-1) var(--bk-spacing-4)' }}
                >
                    {note}
                </Text>
            )}

            <Composer
                value={draft}
                running={session.working}
                onSend={() => submit(draft)}
                onStop={session.cancel}
                footer={
                    <>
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
                                onChange={session.setMode}
                            />
                        )}
                        {usage && <UsageMeter usage={usage} />}
                    </>
                }
            >
                <PromptEditor
                    value={draft}
                    onChange={setDraft}
                    onSubmit={submit}
                    triggers={triggers}
                    disabled={status.state === 'starting'}
                    placeholder="Ask the agent… / for commands"
                />
            </Composer>
        </div>
    );
}

/** A fresh connection whenever the setup changes, so each story starts clean. */
function Demo(props: ChatSessionProps) {
    const { agent, startStopped, failFirstStart, refuseSends, withModes } = props;
    const setup = JSON.stringify([agent, startStopped, failFirstStart, refuseSends, withModes]);
    return <ChatSession key={setup} {...props} />;
}

// ─── Stories ────────────────────────────────────────────────────────────────

const SOURCE = `const session = useAgentSession(connection);

const renderers = mergeRenderers(
    defaultRenderers({
        toolInput: (entry) => (
            <InputRequired
                requests={entry.inputRequests ?? []}
                onComplete={(responses) => session.answerInput(entry, responses)}
                onCancel={() => session.cancelInput(entry)}
            />
        ),
    }),
    {
        approval: ({ entry }) => (
            <Approval
                entry={entry}
                onDecide={(decision) => session.answerApproval(entry.request.id, decision)}
            />
        ),
    },
);

<Transcript entries={session.entries} renderers={renderers} />
<Composer
    value={draft}
    running={session.working}
    onSend={() => session.send(draft)}
    onStop={session.cancel}
    footer={session.usage && <UsageMeter usage={session.usage} />}
>
    <PromptEditor
        value={draft}
        onChange={setDraft}
        onSubmit={session.send}
        triggers={[commandTrigger(session.commandSource)]}
    />
</Composer>`;

const meta = {
    title: 'Agent/useAgentSession',
    component: Demo,
    parameters: {
        layout: 'padded',
        docs: {
            description: {
                component:
                    'Wires an `AgentConnection` to the agent components: the transcript, the optimistic user message settled as sent or failed, approvals and forms answered once each, the cards a cancelled turn takes back, the stop button, modes, the agent’s `/` commands, usage and a status banner. The connection here is `createMockConnection` from `baukasten-ui/agent/testing`, playing the demo script on every prompt — a real one is an adapter over a wire, and the hook cannot tell the difference.',
            },
            source: { code: SOURCE },
        },
    },
    tags: ['autodocs'],
    argTypes: {
        agent: {
            control: 'text',
            description: 'The agent’s display name, as its status reports it',
            table: { defaultValue: { summary: "'Mock agent'" } },
        },
        speed: {
            control: { type: 'range', min: 0.5, max: 8, step: 0.5 },
            description: 'Divides every delay in the scripted reply; takes effect mid-turn',
            table: { defaultValue: { summary: '1' } },
        },
        startStopped: {
            control: 'boolean',
            description: 'The agent starts stopped, and the header offers to start it',
            table: { defaultValue: { summary: 'false' } },
        },
        failFirstStart: {
            control: 'boolean',
            description: 'The first start fails, showing the banner; Retry succeeds',
            table: { defaultValue: { summary: 'false' } },
        },
        refuseSends: {
            control: 'boolean',
            description: 'Every prompt is refused, leaving the message failed with a retry',
            table: { defaultValue: { summary: 'false' } },
        },
        withModes: {
            control: 'boolean',
            description: 'The agent offers modes, shown as a picker in the composer',
            table: { defaultValue: { summary: 'true' } },
        },
        height: {
            control: 'number',
            description: 'Height of the frame, in pixels',
            table: { defaultValue: { summary: '640' } },
        },
    },
    args: {
        agent: 'Mock agent',
        speed: 1,
        startStopped: false,
        failFirstStart: false,
        refuseSends: false,
        withModes: true,
        height: 640,
    },
} satisfies Meta<typeof Demo>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Interactive playground.
 */
export const Interactive: Story = {
    parameters: {
        docs: {
            description: {
                story: 'Send anything: the agent plans, reads, fails a search, asks how many attempts, waits for permission to run the tests, and answers. Press **Stop** while it waits and the open cards close as not answered — the connection answered them as cancelled, so nothing here answers them again. Type `/` for the agent’s commands; switch modes from the footer.',
            },
        },
    },
};

/**
 * Where the agent is, before and after a turn.
 */
export const AgentStates: Story = {
    args: { startStopped: true },
    render: (args) => (
        <div
            style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
                gap: 'var(--bk-gap-lg)',
            }}
        >
            <Demo {...args} agent="Stopped agent" startStopped height={360} />
            <Demo {...args} agent="Missing agent" failFirstStart height={360} />
        </div>
    ),
    parameters: {
        docs: {
            description: {
                story: 'Left: a stopped agent, which the header offers to start; the badge follows it through starting to ready. Right: the first start fails, and the banner carries the failure’s message, its remedy and the developer detail, with a retry because the connection can start the agent. A connection without `start` gets no retry: its application owns the agent’s lifetime.',
            },
        },
    },
};

/**
 * A prompt the agent never received.
 */
export const FailedSend: Story = {
    args: { refuseSends: true, height: 420 },
    parameters: {
        docs: {
            description: {
                story: 'The message appears at once, pending, and is marked failed with the connection’s own explanation when the send is refused. No turn starts, so the composer stays a send button. Retry puts the message — pinned tokens and all — back in the composer.',
            },
        },
    },
};

/**
 * Everything at once, at full size.
 */
export const Showcase: Story = {
    args: { agent: 'Claude', speed: 2, height: 760 },
    parameters: {
        layout: 'fullscreen',
        docs: {
            description: {
                story: 'The whole session at double speed: status badge, transcript with approvals and forms answered through the hook, the stop button, modes, the agent’s commands under `/`, and the usage meter filling turn by turn.',
            },
        },
    },
    render: (args) => (
        <div style={{ padding: 'var(--bk-padding-lg)' }}>
            <Demo {...args} />
        </div>
    ),
};
