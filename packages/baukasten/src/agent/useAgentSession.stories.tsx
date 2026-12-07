import { useEffect, useMemo, useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Alert } from '../components/Alert';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { Select } from '../components/Select';
import { Code, Paragraph, Text } from '../components/Typography';
import { withAppApprovals } from './appApprovals';
import { Approval } from './components/Approval';
import { DiffReview, SessionChanges } from './components/DiffView';
import { InputRequired } from './components/InputRequired';
import { Composer, PromptEditor } from './components/PromptEditor';
import { Transcript } from './components/Transcript';
import { UsageMeter } from './components/UsageMeter';
import { defaultRenderers } from './components/defaultRenderers';
import type { AgentStatus } from './connection';
import { promptCommand } from './prompt';
import type { UsageReadout } from './servers';
import { createSessionChanges, type AgentServices } from './services';
import {
    isMessageEntry,
    serverId,
    type ApprovalRequest,
    type CommandSource,
    type PromptValue,
} from './types';
import {
    createMockConnection,
    DEMO_SCRIPT,
    type MockConnectionOptions,
    type MockStep,
} from './testing';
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

// ─── The application around the agent ───────────────────────────────────────

/** The application's own commands carry its id, which is how a sender tells them apart. */
const APP = serverId('app');

const TEMPLATES = [
    { name: 'greet', label: 'Greet', description: 'Write a greeting module', argument: 'language' },
    {
        name: 'explain-file',
        label: 'Explain file',
        description: 'Explain a file',
        argument: 'path',
    },
];

const VALUES: Record<string, readonly string[]> = {
    language: ['English', 'French', 'German', 'Japanese'],
    path: ['src/greeting.ts', 'src/index.ts', 'package.json'],
};

/**
 * The application's prompt templates, as a `/` source beside the agent's
 * commands — with completion for their arguments, which the agent's lack.
 */
const templates: CommandSource = {
    async search({ query }) {
        return {
            items: TEMPLATES.filter(({ name }) => name.includes(query.toLowerCase())).map(
                ({ argument, ...template }) => ({
                    ...template,
                    serverId: APP,
                    group: 'Templates',
                    arguments: [{ name: argument, required: true }],
                }),
            ),
        };
    },
    async completeArgument(_command, argument, partial) {
        return (VALUES[argument] ?? []).filter((value) =>
            value.toLowerCase().startsWith(partial.toLowerCase()),
        );
    },
};

/**
 * What the agent does with one of the application's templates. A real
 * sender expands the template into text first (an ACP connection's
 * `prompt.expandCommand`); this agent only shows that it arrived whole.
 */
function templateReply(prompt: PromptValue): readonly MockStep[] | undefined {
    const command = promptCommand(prompt);
    if (command?.serverId !== APP) return undefined;
    const [value] = Object.values(command.arguments);
    return [
        { kind: 'thought', text: `Expanding the ${command.label} template.`, duration: 500 },
        {
            kind: 'tool',
            title: 'Write src/greeting.ts',
            toolKind: 'edit',
            target: 'src/greeting.ts',
            duration: 700,
        },
        {
            kind: 'message',
            text: `Wrote src/greeting.ts${value ? ` for ${value}` : ''}. The editor holds the write until you review it.`,
        },
    ];
}

const GREETING_BEFORE = `export function greet(name: string) {\n    return 'Hi ' + name;\n}\n`;
const GREETING_AFTER = `export function greet(name: string): string {\n    return \`Hello, \${name}!\`;\n}\n`;

/** The write the application holds for review, as an approval the transcript can show. */
function reviewRequest(turn: number): ApprovalRequest {
    return {
        id: `review-${turn}`,
        title: 'Review the edit to greeting.ts',
        description: 'Nothing is written until you accept.',
        change: { path: 'src/greeting.ts', original: GREETING_BEFORE, modified: GREETING_AFTER },
        options: [
            { id: 'accept', label: 'Accept', outcome: 'allow', scope: 'once', shortcut: 'accept' },
            { id: 'reject', label: 'Reject', outcome: 'deny', scope: 'once', shortcut: 'reject' },
        ],
    };
}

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
    /**
     * The application plugs in its own `/` templates, holds the agent's
     * writes for review, and lists what the session changed.
     */
    withAppServices: boolean;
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
    withAppServices,
    height = 640,
}: ChatSessionProps) {
    // The agent, with the application's approvals composed onto it.
    const [mock] = useState(() =>
        createMockConnection({
            agent,
            speed,
            reply: (prompt) => (withAppServices && templateReply(prompt)) || DEMO_SCRIPT,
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
    useEffect(() => mock.setSpeed(speed), [mock, speed]);
    const [connection] = useState(() => withAppApprovals(mock));
    useEffect(() => () => connection.dispose(), [connection]);

    // What the application knows the session changed, and how it puts a file back.
    const [changes] = useState(() => createSessionChanges({ revert: () => true }));
    const services = useMemo<AgentServices | undefined>(
        () => (withAppServices ? { commands: templates, changes } : undefined),
        [withAppServices, changes],
    );

    // After a template's turn, the application holds the agent's write for
    // review — in the transcript, beside the agent's own approvals.
    const reviews = useRef(0);
    const lastPrompt = useRef<PromptValue>([]);
    const onTurnEnd = (reason: string) => {
        if (reason !== 'done' || !templateReply(lastPrompt.current)) return;
        const request = reviewRequest(++reviews.current);
        void connection.requestApproval(request).then((decision) => {
            if (decision?.outcome === 'allow' && request.change) changes.add(request.change);
        });
    };

    const session = useAgentSession(connection, { services, onTurnEnd });
    const [draft, setDraft] = useState<PromptValue>([]);

    const triggers = useMemo(
        () => [commandTrigger(session.commandSource, { icon: 'terminal' })],
        [session.commandSource],
    );

    const submit = (value: PromptValue) => {
        if (!session.canSend) return;
        setDraft([]);
        lastPrompt.current = value;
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
                    // An edit, as the change itself: what is allowed is what is seen.
                    approval: ({ entry }) =>
                        entry.request.change ? (
                            <DiffReview
                                entry={entry}
                                clientName="the editor"
                                {...entry.request.change}
                                onDecide={(decision) => answerApproval(entry.request.id, decision)}
                            />
                        ) : (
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
                                : withAppServices
                                  ? 'Ask the agent something. Type / for its commands and the editor’s templates — try /greet.'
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

            {session.changes.length > 0 && (
                <SessionChanges
                    changes={session.changes}
                    acceptLabel="Keep"
                    rejectLabel="Revert"
                    onDecide={(path, decision) => void session.decideChange(path, decision)}
                    style={{
                        borderTop: 'var(--bk-border-width-1) solid var(--bk-color-border)',
                        padding: 'var(--bk-padding-sm)',
                    }}
                />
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
    const { agent, startStopped, failFirstStart, refuseSends, withModes, withAppServices } = props;
    const setup = JSON.stringify([
        agent,
        startStopped,
        failFirstStart,
        refuseSends,
        withModes,
        withAppServices,
    ]);
    return <ChatSession key={setup} {...props} />;
}

// ─── Stories ────────────────────────────────────────────────────────────────

const SOURCE = `// The application's approvals ride the connection; its other features are services.
const connection = withAppApprovals(agentConnection);
const changes = createSessionChanges({ revert: (change) => editor.revert(change) });
const session = useAgentSession(connection, { services: { commands: templates, changes } });

// Where the agent's write arrives, the application holds it for review:
const decision = await connection.requestApproval({
    id: 'review-1',
    title: 'Review the edit to greeting.ts',
    change: { path, original, modified },
    options: [ACCEPT, REJECT],
});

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
        approval: ({ entry }) =>
            entry.request.change ? (
                <DiffReview
                    entry={entry}
                    {...entry.request.change}
                    onDecide={(decision) => session.answerApproval(entry.request.id, decision)}
                />
            ) : (
                <Approval
                    entry={entry}
                    onDecide={(decision) => session.answerApproval(entry.request.id, decision)}
                />
            ),
    },
);

<Transcript entries={session.entries} renderers={renderers} />
<SessionChanges changes={session.changes} onDecide={session.decideChange} />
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
        withAppServices: {
            control: 'boolean',
            description:
                'The application plugs in its own `/` templates (services.commands), holds the agent’s writes for review in the transcript (withAppApprovals), and lists the session’s changes (services.changes)',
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
        withAppServices: true,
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
 * The application's own features, plugged into the session.
 */
export const ApplicationServices: Story = {
    args: { speed: 2, height: 720 },
    parameters: {
        docs: {
            description: {
                story: 'Type `/` and the agent’s commands are followed by the application’s templates, which complete their arguments — pick `/greet`, choose a language, send. The template reaches the agent’s sender whole, with the application’s `serverId`, which is how it knows to expand it. When the turn ends, the application holds the agent’s write for review: an approval it raised with `withAppApprovals`, shown as the diff beside the agent’s own approvals and answered to the application, never to the agent. Accept it and the file joins the session’s changes below, from `services.changes`; Revert puts it back through the application’s `revert`.',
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
