/**
 * The session hook, driven by a connection the test controls.
 *
 * The fake does nothing on its own: each test plays the agent's side by
 * emitting events, and reads what the UI asked of it from its spies. The
 * assertions are about what a user would see — a card closing, a message
 * marked failed, a stop button — and what the agent would be sent.
 */

import { StrictMode, useMemo } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
    AgentConnection,
    AgentModes,
    AgentSessionEvent,
    AgentSessionListener,
    AgentStatus,
} from './connection';
import { withAppApprovals } from './appApprovals';
import { textToPrompt } from './prompt';
import { createServerStore, createSessionChanges, type AgentServices } from './services';
import { mergeRenderers } from './renderers';
import type { UsageReadout } from './servers';
import { Approval } from './components/Approval';
import { InputRequired } from './components/InputRequired';
import { Transcript } from './components/Transcript';
import { defaultRenderers } from './components/defaultRenderers';
import type {
    ApprovalDecision,
    ApprovalEntry,
    ApprovalRequest,
    CommandItem,
    CommandSource,
    InputRequest,
    InputRequiredEntry,
    MessageEntry,
    ToolEntry,
} from './types';
import {
    useAgentSession,
    type UseAgentSessionOptions,
    type UseAgentSessionReturn,
} from './useAgentSession';

// ─── A connection the test plays the agent for ──────────────────────────────

interface FakeState {
    status: AgentStatus;
    modes: AgentModes;
    commands: readonly CommandItem[];
    usage?: UsageReadout;
}

interface FakeConnection extends AgentConnection {
    readonly listeners: Set<AgentSessionListener>;
    /** Plays one event to every listener, inside `act`. */
    emit(...events: readonly AgentSessionEvent[]): void;
    sendPrompt: ReturnType<typeof vi.fn<AgentConnection['sendPrompt']>>;
    cancel: ReturnType<typeof vi.fn<AgentConnection['cancel']>>;
    setMode: ReturnType<typeof vi.fn<AgentConnection['setMode']>>;
    answerApproval: ReturnType<typeof vi.fn<AgentConnection['answerApproval']>>;
    answerInput: ReturnType<typeof vi.fn<AgentConnection['answerInput']>>;
}

function fakeConnection(initial: Partial<FakeState> = {}): FakeConnection {
    const listeners = new Set<AgentSessionListener>();
    const state: FakeState = {
        status: { state: 'ready', agent: 'Fake' },
        modes: { available: [] },
        commands: [],
        ...initial,
    };

    return {
        listeners,
        subscribe(listener) {
            listeners.add(listener);
            listener({ type: 'status', status: state.status });
            listener({ type: 'modes', modes: state.modes });
            listener({ type: 'commands', commands: state.commands });
            if (state.usage) listener({ type: 'usage', usage: state.usage });
            return () => listeners.delete(listener);
        },
        emit(...events) {
            act(() => {
                for (const event of events) {
                    if (event.type === 'status') state.status = event.status;
                    for (const listener of [...listeners]) listener(event);
                }
            });
        },
        sendPrompt: vi.fn<AgentConnection['sendPrompt']>(() => Promise.resolve()),
        cancel: vi.fn<AgentConnection['cancel']>(),
        setMode: vi.fn<AgentConnection['setMode']>(),
        answerApproval: vi.fn<AgentConnection['answerApproval']>(),
        answerInput: vi.fn<AgentConnection['answerInput']>(),
    };
}

// ─── A chat built on the hook, the way an application builds one ───────────

interface Handle {
    session?: UseAgentSessionReturn;
}

function Chat({
    connection,
    handle,
    options,
}: {
    connection: AgentConnection;
    handle: Handle;
    options?: UseAgentSessionOptions;
}) {
    const session = useAgentSession(connection, options);
    handle.session = session;

    const renderers = useMemo(
        () =>
            mergeRenderers(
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
                            keyboard={false}
                            onDecide={(decision) =>
                                session.answerApproval(entry.request.id, decision)
                            }
                        />
                    ),
                    'input-required': ({ entry }) =>
                        entry.responses ? (
                            <p>Answered: {entry.responses.map((r) => r.action).join(', ')}</p>
                        ) : (
                            <InputRequired
                                requests={entry.requests}
                                onComplete={(responses) => session.answerInput(entry, responses)}
                                onCancel={() => session.cancelInput(entry)}
                            />
                        ),
                },
            ),
        [session],
    );

    return (
        <>
            <Transcript entries={session.entries} renderers={renderers} />
            <output aria-label="turn">{session.working ? 'working' : 'idle'}</output>
        </>
    );
}

function mount(connection: AgentConnection) {
    const handle: Handle = {};
    const view = render(<Chat connection={connection} handle={handle} />);
    return { handle, view, session: () => handle.session as UseAgentSessionReturn };
}

afterEach(cleanup);

const approvalRequest: ApprovalRequest = {
    id: 'perm-1',
    title: 'Run the test suite',
    options: [
        { id: 'allow', label: 'Allow', outcome: 'allow', scope: 'once' },
        { id: 'deny', label: 'Deny', outcome: 'deny', scope: 'once' },
    ],
};

/** A kind no renderer exists for, so `InputRequired` offers a plain Decline. */
function question(key: string, message: string): InputRequest {
    return { key, kind: 'oauth', message };
}

function find<T>(
    session: UseAgentSessionReturn,
    guard: (entry: unknown) => entry is T,
    id?: string,
): T {
    const found = session.entries.find(
        (entry) => guard(entry) && (id === undefined || entry.id === id),
    );
    if (!found) throw new Error(`no entry ${id ?? ''}`);
    return found as T;
}

const isApproval = (entry: unknown): entry is ApprovalEntry =>
    (entry as ApprovalEntry).kind === 'approval';
const isInput = (entry: unknown): entry is InputRequiredEntry =>
    (entry as InputRequiredEntry).kind === 'input-required';
const isTool = (entry: unknown): entry is ToolEntry => (entry as ToolEntry).kind === 'tool';
const isMessage = (entry: unknown): entry is MessageEntry =>
    (entry as MessageEntry).kind === 'message';

async function send(session: UseAgentSessionReturn, text: string): Promise<boolean> {
    let sent = false;
    await act(async () => {
        sent = await session.send(textToPrompt(text));
    });
    return sent;
}

// ─── A turn, start to finish ────────────────────────────────────────────────

describe('a turn', () => {
    it('goes from the prompt through a streamed reply and an approval to its end', async () => {
        const connection = fakeConnection();
        const onTurnEnd = vi.fn();
        const handle: Handle = {};
        render(<Chat connection={connection} handle={handle} options={{ onTurnEnd }} />);
        const session = () => handle.session as UseAgentSessionReturn;

        expect(await send(session(), 'Run the tests')).toBe(true);
        expect(connection.sendPrompt).toHaveBeenCalledWith(textToPrompt('Run the tests'), []);
        const mine = session().entries[0] as MessageEntry;
        expect(mine).toMatchObject({ role: 'user', text: 'Run the tests', delivery: 'sent' });
        // Running from the send, before the agent says so.
        expect(session().working).toBe(true);
        expect(session().canSend).toBe(false);

        connection.emit(
            { type: 'status', status: { state: 'working', agent: 'Fake' } },
            { type: 'transcript', action: { type: 'agent/message-chunk', text: 'Running ' } },
            { type: 'transcript', action: { type: 'agent/message-chunk', text: 'them now.' } },
            { type: 'transcript', action: { type: 'agent/approval', request: approvalRequest } },
        );
        expect(screen.getByText('Running them now.')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /allow/i }));
        expect(connection.answerApproval).toHaveBeenCalledTimes(1);
        expect(connection.answerApproval).toHaveBeenCalledWith(
            'perm-1',
            expect.objectContaining({ optionId: 'allow', outcome: 'allow' }),
        );
        expect(find(session(), isApproval).decision).toMatchObject({
            optionId: 'allow',
            by: 'user',
        });
        expect(screen.queryByRole('button', { name: /allow/i })).not.toBeInTheDocument();

        connection.emit(
            { type: 'transcript', action: { type: 'agent/thought-chunk', text: 'Done?' } },
            { type: 'turn-end', reason: 'done' },
            { type: 'status', status: { state: 'ready', agent: 'Fake' } },
        );
        expect(session().working).toBe(false);
        expect(session().canSend).toBe(true);
        expect(session().stopReason).toBe('done');
        expect(onTurnEnd).toHaveBeenCalledWith('done');
        // Nothing is left blinking once the turn is over.
        expect(session().entries.some((entry) => 'streaming' in entry && entry.streaming)).toBe(
            false,
        );
    });

    it('is working whenever the agent says so, even without a send from here', () => {
        const connection = fakeConnection();
        const { session } = mount(connection);

        connection.emit({ type: 'status', status: { state: 'working', agent: 'Fake' } });
        expect(session().working).toBe(true);
        expect(screen.getByLabelText('turn')).toHaveTextContent('working');
    });

    it('does not send an empty prompt', async () => {
        const connection = fakeConnection();
        const { session } = mount(connection);

        expect(await send(session(), '')).toBe(false);
        expect(connection.sendPrompt).not.toHaveBeenCalled();
        expect(session().entries).toHaveLength(0);
    });

    it('keeps the bytes and the preview off the message, and sends them on', async () => {
        const connection = fakeConnection();
        const { session } = mount(connection);
        const file = new File(['x'], 'a.txt', { type: 'text/plain' });
        const attachment = {
            id: 'a',
            kind: 'file' as const,
            name: 'a.txt',
            file,
            previewUrl: 'blob:a',
        };

        await act(async () => {
            await session().send(textToPrompt('look'), [attachment]);
        });

        expect(connection.sendPrompt).toHaveBeenCalledWith(textToPrompt('look'), [attachment]);
        expect((session().entries[0] as MessageEntry).attachments).toEqual([
            { id: 'a', kind: 'file', name: 'a.txt' },
        ]);
    });
});

// ─── Cancelling ─────────────────────────────────────────────────────────────

describe('cancelling a turn', () => {
    it('closes the cards the connection withdraws, and answers none of them', async () => {
        const connection = fakeConnection();
        const { session } = mount(connection);
        await send(session(), 'Go');

        connection.emit(
            { type: 'transcript', action: { type: 'agent/approval', request: approvalRequest } },
            {
                type: 'transcript',
                action: { type: 'agent/input-required', requests: [question('q-1', 'Sign in')] },
            },
            {
                type: 'transcript',
                action: {
                    type: 'agent/tool-call',
                    tool: {
                        correlationId: 'call-1',
                        kind: 'fetch',
                        title: 'Fetch',
                        status: 'running',
                    },
                },
            },
            {
                type: 'transcript',
                action: {
                    type: 'agent/input-required',
                    correlationId: 'call-1',
                    requests: [question('q-2', 'Which account?')],
                },
            },
        );
        expect(screen.getAllByRole('button', { name: 'Decline' })).toHaveLength(2);

        act(() => session().cancel());
        expect(connection.cancel).toHaveBeenCalledTimes(1);
        // Still running: the turn is over when the agent says it is.
        expect(session().working).toBe(true);

        connection.emit(
            { type: 'withdrawn', kind: 'approval', id: 'perm-1', reason: 'Stopped.' },
            { type: 'withdrawn', kind: 'input', id: 'q-1' },
            { type: 'withdrawn', kind: 'input', id: 'q-2' },
            { type: 'turn-end', reason: 'cancelled' },
        );

        expect(find(session(), isApproval).withdrawn).toEqual({ reason: 'Stopped.' });
        expect(find(session(), isInput).responses).toEqual([{ key: 'q-1', action: 'cancel' }]);
        expect(find(session(), isTool).inputRequests).toBeUndefined();
        expect(screen.queryByRole('button', { name: 'Decline' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /allow/i })).not.toBeInTheDocument();
        expect(session().working).toBe(false);
        expect(session().stopReason).toBe('cancelled');

        // A late answer, from a card that had not re-rendered yet.
        act(() => {
            session().answerApproval('perm-1', {
                optionId: 'allow',
                outcome: 'allow',
                scope: { level: 'once' },
            });
            session().answerInput(find(session(), isInput), [{ key: 'q-1', action: 'accept' }]);
        });
        expect(connection.answerApproval).not.toHaveBeenCalled();
        expect(connection.answerInput).not.toHaveBeenCalled();
        expect(find(session(), isApproval).decision).toBeUndefined();
    });

    it('closes a request withdrawn in the same tick it was asked', () => {
        const connection = fakeConnection();
        const { session } = mount(connection);

        connection.emit(
            {
                type: 'transcript',
                action: { type: 'agent/input-required', requests: [question('q-1', 'Sign in')] },
            },
            { type: 'withdrawn', kind: 'input', id: 'q-1' },
        );

        expect(find(session(), isInput).responses).toEqual([{ key: 'q-1', action: 'cancel' }]);
    });

    it('abandons the rest of a form one of whose requests was withdrawn', () => {
        const connection = fakeConnection();
        const { session } = mount(connection);

        connection.emit(
            {
                type: 'transcript',
                action: {
                    type: 'agent/input-required',
                    requests: [question('q-1', 'Sign in'), question('q-2', 'Pick a repo')],
                },
            },
            { type: 'withdrawn', kind: 'input', id: 'q-1' },
        );

        // The set can no longer complete, so the agent is not left waiting on q-2.
        expect(connection.answerInput).toHaveBeenCalledTimes(1);
        expect(connection.answerInput).toHaveBeenCalledWith({ key: 'q-2', action: 'cancel' });
        expect(find(session(), isInput).responses).toEqual([
            { key: 'q-1', action: 'cancel' },
            { key: 'q-2', action: 'cancel' },
        ]);
    });

    it('ends a turn whose agent failed, with no turn-end to say so', async () => {
        const connection = fakeConnection();
        const { session } = mount(connection);
        await send(session(), 'Go');

        connection.emit({
            type: 'status',
            status: { state: 'stopped' },
        });
        expect(session().working).toBe(false);
    });
});

// ─── Failures ───────────────────────────────────────────────────────────────

describe('a send that fails', () => {
    it('marks the message failed with the connection’s explanation', async () => {
        const connection = fakeConnection();
        connection.sendPrompt.mockRejectedValueOnce(new Error('The agent is not running.'));
        const { session } = mount(connection);

        expect(await send(session(), 'Hello')).toBe(false);

        expect(find(session(), isMessage)).toMatchObject({
            delivery: 'failed',
            error: 'The agent is not running.',
            value: textToPrompt('Hello'),
        });
        // Never received, so no turn is running.
        expect(session().working).toBe(false);
        expect(screen.getByText('The agent is not running.')).toBeInTheDocument();
    });
});

describe('a failed agent', () => {
    it('reports the failure whole, for a banner', () => {
        const connection = fakeConnection();
        const { session } = mount(connection);
        const failed: AgentStatus = {
            state: 'failed',
            agent: 'Fake',
            reason: 'not-installed',
            message: 'Fake is not installed.',
            help: 'Install it with npm i -g fake.',
        };

        connection.emit({ type: 'status', status: failed });

        expect(session().status).toEqual(failed);
        expect(session().working).toBe(false);
        // A send still goes, and fails on the message where the user is looking.
        expect(session().canSend).toBe(true);
    });

    it('offers a restart only when the connection can start the agent', () => {
        const without = fakeConnection();
        expect(mount(without).session().start).toBeUndefined();
        cleanup();

        const start = vi.fn();
        const withStart = { ...fakeConnection(), start };
        const { session } = mount(withStart);
        act(() => session().start?.());
        expect(start).toHaveBeenCalledTimes(1);
    });
});

// ─── First answer wins ──────────────────────────────────────────────────────

describe('answers', () => {
    const allow = { optionId: 'allow', outcome: 'allow', scope: { level: 'once' } } as const;
    const deny = { optionId: 'deny', outcome: 'deny', scope: { level: 'once' } } as const;

    it('send only the first answer to an approval', () => {
        const connection = fakeConnection();
        const { session } = mount(connection);
        connection.emit({
            type: 'transcript',
            action: { type: 'agent/approval', request: approvalRequest },
        });

        // Two answers before either has rendered: a double click, or a key
        // and a click in one frame.
        act(() => {
            session().answerApproval('perm-1', allow);
            session().answerApproval('perm-1', deny);
        });

        expect(connection.answerApproval).toHaveBeenCalledTimes(1);
        expect(connection.answerApproval).toHaveBeenCalledWith('perm-1', allow);
        expect(find(session(), isApproval).decision?.optionId).toBe('allow');
    });

    it('do not reach the agent for an approval the client already answered', () => {
        const connection = fakeConnection();
        const { session } = mount(connection);
        connection.emit(
            { type: 'transcript', action: { type: 'agent/approval', request: approvalRequest } },
            {
                type: 'transcript',
                action: {
                    type: 'approval/resolve',
                    id: 'perm-1',
                    decision: { ...deny, by: 'client', reason: 'Policy.' },
                },
            },
        );

        act(() => session().answerApproval('perm-1', allow));

        expect(connection.answerApproval).not.toHaveBeenCalled();
        expect(find(session(), isApproval).decision).toMatchObject({ by: 'client' });
    });

    it('send each input request’s answer once', () => {
        const connection = fakeConnection();
        const { session } = mount(connection);
        connection.emit({
            type: 'transcript',
            action: { type: 'agent/input-required', requests: [question('q-1', 'Sign in')] },
        });

        fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
        act(() => {
            session().answerInput(find(session(), isInput), [{ key: 'q-1', action: 'accept' }]);
        });

        expect(connection.answerInput).toHaveBeenCalledTimes(1);
        expect(connection.answerInput).toHaveBeenCalledWith({ key: 'q-1', action: 'decline' });
        expect(screen.getByText('Answered: decline')).toBeInTheDocument();
    });

    it('answer a call blocked on input, and clear the call', () => {
        const connection = fakeConnection();
        const { session } = mount(connection);
        connection.emit(
            {
                type: 'transcript',
                action: {
                    type: 'agent/tool-call',
                    tool: {
                        correlationId: 'call-1',
                        kind: 'fetch',
                        title: 'Fetch',
                        status: 'running',
                    },
                },
            },
            {
                type: 'transcript',
                action: {
                    type: 'agent/input-required',
                    correlationId: 'call-1',
                    requests: [question('q-1', 'Which account?')],
                },
            },
        );

        fireEvent.click(screen.getByRole('button', { name: 'Decline' }));

        expect(connection.answerInput).toHaveBeenCalledWith({ key: 'q-1', action: 'decline' });
        expect(find(session(), isTool).inputRequests).toBeUndefined();
    });

    it('treat a key asked again as a new request', () => {
        const connection = fakeConnection();
        const { session } = mount(connection);
        const ask = {
            type: 'transcript',
            action: { type: 'agent/input-required', requests: [question('q-1', 'Sign in')] },
        } as const;

        connection.emit(ask);
        act(() => session().cancelInput(find(session(), isInput)));
        connection.emit(ask);
        const second = session().entries.filter(isInput)[1];
        act(() => session().answerInput(second, [{ key: 'q-1', action: 'decline' }]));

        expect(connection.answerInput).toHaveBeenNthCalledWith(1, { key: 'q-1', action: 'cancel' });
        expect(connection.answerInput).toHaveBeenNthCalledWith(2, {
            key: 'q-1',
            action: 'decline',
        });
    });
});

// ─── Subscription ───────────────────────────────────────────────────────────

describe('the subscription', () => {
    const modes: AgentModes = {
        available: [
            { id: 'ask', name: 'Ask' },
            { id: 'code', name: 'Code' },
        ],
        current: 'ask',
    };
    const commands: CommandItem[] = [
        { name: 'review', label: 'Review', description: 'Review the diff' },
        { name: 'test', label: 'Test' },
    ];
    const usage: UsageReadout = { used: 1200, total: 200_000 };

    it('starts from the state the connection already holds', async () => {
        const connection = fakeConnection({
            status: { state: 'ready', agent: 'Fake' },
            modes,
            commands,
            usage,
        });
        const { session } = mount(connection);

        expect(session().status).toEqual({ state: 'ready', agent: 'Fake' });
        expect(session().modes).toEqual(modes);
        expect(session().commands).toEqual(commands);
        expect(session().usage).toEqual(usage);

        const found = await session().commandSource.search({ query: 'rev' });
        expect(found.items.map((item) => item.name)).toEqual(['review']);
    });

    it('keeps one command source that searches the latest commands', async () => {
        const connection = fakeConnection({ commands });
        const { session } = mount(connection);
        const source = session().commandSource;

        connection.emit({ type: 'commands', commands: [{ name: 'deploy', label: 'Deploy' }] });

        expect(session().commandSource).toBe(source);
        const found = await source.search({ query: '' });
        expect(found.items.map((item) => item.name)).toEqual(['deploy']);
    });

    it('passes a mode choice to the connection and follows what it reports', () => {
        const connection = fakeConnection({ modes });
        const { session } = mount(connection);

        act(() => session().setMode('code'));
        expect(connection.setMode).toHaveBeenCalledWith('code');
        // Not moved until the agent confirms.
        expect(session().modes.current).toBe('ask');

        connection.emit({ type: 'modes', modes: { ...modes, current: 'code' } });
        expect(session().modes.current).toBe('code');
    });

    it('unsubscribes on unmount', () => {
        const connection = fakeConnection();
        const { view } = mount(connection);
        expect(connection.listeners.size).toBe(1);

        view.unmount();

        expect(connection.listeners.size).toBe(0);
    });

    it('ignores what a connection says after it was unsubscribed', () => {
        const connection = fakeConnection();
        const { session, view } = mount(connection);
        const [listener] = connection.listeners;
        view.unmount();

        // A connection that kept a reference mid-dispatch.
        act(() => listener({ type: 'status', status: { state: 'stopped' } }));

        expect(session().status).toEqual({ state: 'ready', agent: 'Fake' });
    });

    it('holds one subscription under StrictMode', () => {
        const connection = fakeConnection();
        const handle: Handle = {};
        render(
            <StrictMode>
                <Chat connection={connection} handle={handle} />
            </StrictMode>,
        );

        expect(connection.listeners.size).toBe(1);
        connection.emit({
            type: 'transcript',
            action: { type: 'agent/message-chunk', text: 'once' },
        });
        expect((handle.session?.entries[0] as MessageEntry).text).toBe('once');
    });

    it('moves to a new connection, and keeps the transcript', async () => {
        const first = fakeConnection();
        const second = fakeConnection({ status: { state: 'starting', agent: 'Other' } });
        const handle: Handle = {};
        const view = render(<Chat connection={first} handle={handle} />);
        await send(handle.session as UseAgentSessionReturn, 'Hello');

        view.rerender(<Chat connection={second} handle={handle} />);

        expect(first.listeners.size).toBe(0);
        expect(second.listeners.size).toBe(1);
        expect(handle.session?.status).toEqual({ state: 'starting', agent: 'Other' });
        // The old turn belonged to the old connection.
        expect(handle.session?.working).toBe(false);
        expect(handle.session?.entries).toHaveLength(1);
    });
});

// ─── The application's services ─────────────────────────────────────────────

describe('the application’s services', () => {
    function mountWith(connection: AgentConnection, options: UseAgentSessionOptions) {
        const handle: Handle = {};
        const view = render(<Chat connection={connection} handle={handle} options={options} />);
        return { view, session: () => handle.session as UseAgentSessionReturn };
    }

    const reviewRequest: ApprovalRequest = {
        id: 'review-1',
        title: 'Review the edit to a.sig',
        change: { path: 'a.sig', original: 'old', modified: 'new' },
        options: [
            { id: 'keep', label: 'Keep', outcome: 'allow', scope: 'once' },
            { id: 'drop', label: 'Drop', outcome: 'deny', scope: 'once' },
        ],
    };

    const appCommands: CommandSource = {
        async search({ query }) {
            return {
                items: [
                    {
                        name: 'preset',
                        label: 'Preset',
                        group: 'App',
                        arguments: [{ name: 'name' }],
                    },
                ].filter(({ name }) => name.includes(query)),
            };
        },
        async completeArgument(command, argument, partial) {
            return [`${command}/${argument}/${partial}`];
        },
    };

    it('shows the application’s approval beside the agent’s, and answers each its own', async () => {
        const connection = fakeConnection();
        const wrapped = withAppApprovals(connection);
        mountWith(wrapped, { services: { commands: appCommands } });

        let decided: Promise<ApprovalDecision | undefined> = Promise.resolve(undefined);
        act(() => {
            decided = wrapped.requestApproval(reviewRequest);
        });
        connection.emit({
            type: 'transcript',
            action: { type: 'agent/approval', request: approvalRequest },
        });
        expect(screen.getByText('Review the edit to a.sig')).toBeTruthy();

        fireEvent.click(screen.getByRole('button', { name: /Keep/ }));
        fireEvent.click(screen.getByRole('button', { name: /Allow/ }));

        await expect(decided).resolves.toMatchObject({ optionId: 'keep', outcome: 'allow' });
        // Only the agent's own reached the agent.
        expect(connection.answerApproval).toHaveBeenCalledTimes(1);
        expect(connection.answerApproval).toHaveBeenCalledWith(
            'perm-1',
            expect.objectContaining({ optionId: 'allow' }),
        );
    });

    it('closes the application’s card when the turn is stopped', async () => {
        const connection = fakeConnection();
        const wrapped = withAppApprovals(connection);
        const { session } = mountWith(wrapped, {});

        let decided: Promise<ApprovalDecision | undefined> = Promise.resolve(undefined);
        act(() => {
            decided = wrapped.requestApproval(reviewRequest);
        });
        act(() => session().cancel());

        await expect(decided).resolves.toBeUndefined();
        expect(find(session(), isApproval).withdrawn).toEqual({
            reason: 'The turn was stopped.',
        });
    });

    it('lists the application’s commands after the agent’s, in one source', async () => {
        const connection = fakeConnection({ commands: [{ name: 'review', label: 'Review' }] });
        const { session } = mountWith(connection, { services: { commands: appCommands } });

        const { items } = await session().commandSource.search({ query: '' });
        expect(items.map(({ name }) => name)).toEqual(['review', 'preset']);
        await expect(
            session().commandSource.completeArgument?.('preset', 'name', 'ki'),
        ).resolves.toEqual(['preset/name/ki']);
    });

    it('keeps the agent’s commands when the application’s source fails', async () => {
        const connection = fakeConnection({ commands: [{ name: 'review', label: 'Review' }] });
        const broken: CommandSource = { search: () => Promise.reject(new Error('down')) };
        const { session } = mountWith(connection, { services: { commands: broken } });

        const { items } = await session().commandSource.search({ query: '' });
        expect(items.map(({ name }) => name)).toEqual(['review']);
    });

    it('keeps one command source when the application’s arrives later', async () => {
        const connection = fakeConnection({ commands: [{ name: 'review', label: 'Review' }] });
        const { view, session } = mountWith(connection, {});
        const source = session().commandSource;

        view.rerender(
            <Chat
                connection={connection}
                handle={{}}
                options={{ services: { commands: appCommands } }}
            />,
        );

        const { items } = await source.search({ query: '' });
        expect(items.map(({ name }) => name)).toEqual(['review', 'preset']);
    });

    it('reverts a rejected change through the application, and records it only if it did', async () => {
        const changes = createSessionChanges({ revert: (change) => change.path === 'a.sig' });
        changes.add({ path: 'a.sig', original: 'old', modified: 'new' });
        changes.add({ path: 'b.sig', original: 'old', modified: 'edited since' });
        const { session } = mountWith(fakeConnection(), { services: { changes } });
        const reject = { optionId: 'reject', outcome: 'deny', scope: { level: 'once' } } as const;

        let results: boolean[] = [];
        await act(async () => {
            results = [
                await session().decideChange('a.sig', reject),
                await session().decideChange('b.sig', reject),
            ];
        });

        expect(results).toEqual([true, false]);
        expect(session().changes.map(({ decision }) => decision?.outcome)).toEqual([
            'deny',
            undefined,
        ]);
    });

    it('opens a decided change again when the file changes again', async () => {
        const changes = createSessionChanges();
        changes.add({ path: 'a.sig', original: 'old', modified: 'new' });
        const { session } = mountWith(fakeConnection(), { services: { changes } });

        await act(async () => {
            await session().decideChange('a.sig', {
                optionId: 'accept',
                outcome: 'allow',
                scope: { level: 'once' },
            });
        });
        expect(session().changes[0].decision?.outcome).toBe('allow');

        act(() => changes.add({ path: 'a.sig', original: 'new', modified: 'newer' }));
        expect(session().changes[0]).toEqual({ path: 'a.sig', original: 'old', modified: 'newer' });
    });

    it('passes the other services through for the components that take them', async () => {
        const mentions = { search: vi.fn(async () => ({ items: [] })) };
        const pick = vi.fn(async () => [{ kind: 'text', name: 'a.sig' }]);
        const servers = createServerStore({ servers: [] });
        const services: AgentServices = { mentions, attachments: { pick }, servers };
        const { session } = mountWith(fakeConnection(), { services });

        expect(session().mentionSource).toBe(mentions);
        await expect(session().pickAttachments?.()).resolves.toEqual([
            { kind: 'text', name: 'a.sig' },
        ]);
        expect(session().servers).toEqual({ servers: [] });

        const next = { servers: [{ id: 'tools', name: 'Tools' }] } as never;
        act(() => servers.set(next));
        expect(session().servers).toBe(next);
    });

    it('has nothing of the application’s when it plugged nothing in', () => {
        const { session } = mount(fakeConnection());

        expect(session().mentionSource).toBeUndefined();
        expect(session().pickAttachments).toBeUndefined();
        expect(session().changes).toEqual([]);
        expect(session().servers).toBeUndefined();
    });
});
