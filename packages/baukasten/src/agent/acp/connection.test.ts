import { describe, expect, it, vi } from 'vitest';
import type { AgentSessionEvent } from '../connection';
import { createSessionChanges } from '../services';
import type { ApprovalDecision } from '../types';
import { createAcpConnection, toTurnStopReason, type AcpPort } from './connection';
import type {
    AcpCancelNotification,
    AcpPromptRequest,
    AcpPromptResponse,
    AcpRequestPermission,
    AcpSetSessionModeRequest,
} from './protocol';

/** A port whose turns end when the test says so. */
function fakePort() {
    const prompts: AcpPromptRequest[] = [];
    const cancels: AcpCancelNotification[] = [];
    const modeChanges: AcpSetSessionModeRequest[] = [];
    let finish: (response: AcpPromptResponse) => void = () => undefined;
    let fail: (error: unknown) => void = () => undefined;
    let setMode: () => Promise<unknown> = () => Promise.resolve({});

    const port: AcpPort = {
        prompt(params) {
            prompts.push(params);
            return new Promise((resolve, reject) => {
                finish = resolve;
                fail = reject;
            });
        },
        cancel(params) {
            cancels.push(params);
        },
        setSessionMode(params) {
            modeChanges.push(params);
            return setMode();
        },
    };

    return {
        port,
        prompts,
        cancels,
        modeChanges,
        endTurn: (stopReason: string) => finish({ stopReason }),
        failTurn: (error: unknown) => fail(error),
        refuseModes: () => {
            setMode = () => Promise.reject(new Error('no'));
        },
    };
}

const MODES = {
    currentModeId: 'ask',
    availableModes: [
        { id: 'ask', name: 'Ask', description: 'Ask before editing' },
        { id: 'code', name: 'Code', description: null },
    ],
};

/** A connection with an open session, and every event it reports. */
function setup() {
    const fake = fakePort();
    const connection = createAcpConnection({
        port: fake.port,
        agent: 'Claude',
        now: () => 42,
    });
    connection.reportStatus({ state: 'ready', agent: 'Claude' });
    connection.sessionOpened({ sessionId: 's1', modes: MODES });

    const events: AgentSessionEvent[] = [];
    connection.subscribe((event) => events.push(event));
    events.length = 0;

    return { ...fake, connection, events };
}

const last = <T>(items: readonly T[]): T | undefined => items[items.length - 1];

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const PERMISSION: AcpRequestPermission = {
    sessionId: 's1',
    toolCall: { toolCallId: 'call_1', title: 'Edit a.ts', name: 'edit' },
    options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
    ],
};

const ALLOW: ApprovalDecision = { optionId: 'yes', outcome: 'allow', scope: { level: 'once' } };

function approvalId(events: readonly AgentSessionEvent[]): string {
    for (const event of events) {
        if (event.type === 'transcript' && event.action.type === 'agent/approval') {
            return event.action.request.id;
        }
    }
    throw new Error('no approval reported');
}

function inputKey(events: readonly AgentSessionEvent[]): string {
    for (const event of events) {
        if (event.type === 'transcript' && event.action.type === 'agent/input-required') {
            return event.action.requests[0].key;
        }
    }
    throw new Error('no input request reported');
}

describe('session updates', () => {
    it('reports a message chunk as a transcript action', async () => {
        const { connection, events } = setup();

        await connection.sessionUpdate({
            sessionId: 's1',
            update: {
                sessionUpdate: 'agent_message_chunk',
                content: { type: 'text', text: 'Hello' },
                messageId: 'm1',
            },
        });

        expect(events).toEqual([
            {
                type: 'transcript',
                action: {
                    type: 'agent/message-chunk',
                    text: 'Hello',
                    role: 'agent',
                    messageId: 'm1',
                    at: 42,
                },
            },
        ]);
    });

    it('reports a tool call, tagged with the server it came from', async () => {
        const fake = fakePort();
        const connection = createAcpConnection({
            port: fake.port,
            serverId: 'agent' as never,
        });
        connection.sessionOpened({ sessionId: 's1' });
        const events: AgentSessionEvent[] = [];
        connection.subscribe((event) => events.push(event));

        await connection.sessionUpdate({
            sessionId: 's1',
            update: { sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Read', kind: 'read' },
        });

        const event = last(events);
        expect(event).toMatchObject({
            type: 'transcript',
            action: { type: 'agent/tool-call', tool: { correlationId: 'c1', serverId: 'agent' } },
        });
    });

    it('reports the agent’s commands whole', async () => {
        const { connection, events } = setup();

        await connection.sessionUpdate({
            sessionId: 's1',
            update: {
                sessionUpdate: 'available_commands_update',
                availableCommands: [{ name: 'init', description: 'Set up' }],
            },
        });

        expect(events).toEqual([
            {
                type: 'commands',
                commands: [
                    expect.objectContaining({ name: 'init', label: 'init', description: 'Set up' }),
                ],
            },
        ]);
    });

    it('reports a mode change as the modes, whole', async () => {
        const { connection, events } = setup();

        await connection.sessionUpdate({
            sessionId: 's1',
            update: { sessionUpdate: 'current_mode_update', currentModeId: 'code' },
        });

        expect(events).toEqual([
            {
                type: 'modes',
                modes: {
                    available: [
                        { id: 'ask', name: 'Ask', description: 'Ask before editing' },
                        { id: 'code', name: 'Code' },
                    ],
                    current: 'code',
                },
            },
        ]);
    });

    it('reports usage, keeping what an update leaves out', async () => {
        const { connection, events } = setup();

        await connection.sessionUpdate({
            sessionId: 's1',
            update: {
                sessionUpdate: 'usage_update',
                used: 10,
                size: 100,
                cost: { amount: 0.5, currency: 'USD' },
            },
        });

        expect(events).toEqual([
            { type: 'usage', usage: { used: 10, total: 100, cost: 0.5, currency: 'USD' } },
        ]);
    });

    it('ignores another session’s updates', async () => {
        const { connection, events } = setup();

        await connection.sessionUpdate({
            sessionId: 'other',
            update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x' } },
        });

        expect(events).toEqual([]);
    });

    it('takes updates that arrive before session/new is answered', async () => {
        // Agents announce their commands in that gap.
        const connection = createAcpConnection({ port: fakePort().port });
        const events: AgentSessionEvent[] = [];
        connection.subscribe((event) => events.push(event));
        events.length = 0;

        await connection.sessionUpdate({
            sessionId: 's1',
            update: {
                sessionUpdate: 'available_commands_update',
                availableCommands: [{ name: 'init', description: 'Set up' }],
            },
        });

        expect(events.map((event) => event.type)).toEqual(['commands']);
    });
});

describe('permission requests', () => {
    it('are reported as approvals, and resolve with the answer', async () => {
        const { connection, events } = setup();

        const reply = connection.requestPermission(PERMISSION);
        const id = approvalId(events);
        connection.answerApproval(id, ALLOW);

        await expect(reply).resolves.toEqual({
            outcome: { outcome: 'selected', optionId: 'yes' },
        });
    });

    it('carry the tool call and its options', () => {
        const { connection, events } = setup();

        void connection.requestPermission(PERMISSION);

        const [event] = events;
        expect(event.type === 'transcript' && event.action).toMatchObject({
            type: 'agent/approval',
            request: {
                title: 'Edit a.ts',
                toolName: 'edit',
                tool: { correlationId: 'call_1' },
                options: [{ id: 'yes' }, { id: 'no' }],
            },
            at: 42,
        });
    });

    it('take the first answer, and ignore the rest', async () => {
        const { connection, events } = setup();

        const reply = connection.requestPermission(PERMISSION);
        const id = approvalId(events);
        connection.answerApproval(id, ALLOW);
        connection.answerApproval(id, { ...ALLOW, optionId: 'no', outcome: 'deny' });

        await expect(reply).resolves.toEqual({
            outcome: { outcome: 'selected', optionId: 'yes' },
        });
    });

    it('get a distinct id each, even for one tool call', () => {
        const { connection, events } = setup();

        void connection.requestPermission(PERMISSION);
        void connection.requestPermission(PERMISSION);

        const ids = events.flatMap((event) =>
            event.type === 'transcript' && event.action.type === 'agent/approval'
                ? [event.action.request.id]
                : [],
        );
        expect(new Set(ids).size).toBe(2);
    });

    it('from another session are answered cancelled at once', async () => {
        const { connection, events } = setup();

        await expect(
            connection.requestPermission({ ...PERMISSION, sessionId: 'other' }),
        ).resolves.toEqual({ outcome: { outcome: 'cancelled' } });
        expect(events).toEqual([]);
    });
});

describe('elicitations', () => {
    it('are reported as input requests, folded onto their tool call', () => {
        const { connection, events } = setup();

        void connection.createElicitation({
            sessionId: 's1',
            toolCallId: 'call_1',
            mode: 'form',
            message: 'Which branch?',
            requestedSchema: { type: 'object', properties: {} },
        });

        const [event] = events;
        expect(event.type === 'transcript' && event.action).toMatchObject({
            type: 'agent/input-required',
            correlationId: 'call_1',
            requests: [{ kind: 'form', message: 'Which branch?' }],
        });
    });

    it('resolve with the answer, under the request’s key', async () => {
        const { connection, events } = setup();

        const reply = connection.createElicitation({
            sessionId: 's1',
            mode: 'form',
            message: 'Name?',
            requestedSchema: {},
        });
        connection.answerInput({ key: inputKey(events), action: 'accept', content: { name: 'x' } });

        await expect(reply).resolves.toEqual({ action: 'accept', content: { name: 'x' } });
    });

    it('pass a decline through, and take only the first answer', async () => {
        const { connection, events } = setup();

        const reply = connection.createElicitation({
            sessionId: 's1',
            mode: 'url',
            message: 'Sign in',
            elicitationId: 'e1',
            url: 'https://example.com',
        });
        const key = inputKey(events);
        connection.answerInput({ key, action: 'decline' });
        connection.answerInput({ key, action: 'accept', content: {} });

        await expect(reply).resolves.toEqual({ action: 'decline' });
    });

    it('cannot be answered as an approval', async () => {
        const { connection, events } = setup();

        const reply = connection.createElicitation({
            sessionId: 's1',
            mode: 'form',
            message: 'Name?',
            requestedSchema: {},
        });
        connection.answerApproval(inputKey(events), ALLOW);
        connection.answerInput({ key: inputKey(events), action: 'cancel' });

        await expect(reply).resolves.toEqual({ action: 'cancel' });
    });
});

describe('a turn', () => {
    it('sends the prompt as content blocks to the open session', async () => {
        const { connection, prompts, endTurn } = setup();

        const sent = connection.sendPrompt([{ type: 'text', text: 'Hi' }], []);
        await tick();
        endTurn('end_turn');
        await sent;

        expect(prompts).toEqual([{ sessionId: 's1', prompt: [{ type: 'text', text: 'Hi' }] }]);
    });

    it('resolves sendPrompt once the agent speaks, before the turn ends', async () => {
        const { connection } = setup();

        let resolved = false;
        const sent = connection.sendPrompt([{ type: 'text', text: 'Hi' }], []).then(() => {
            resolved = true;
        });
        await tick();
        expect(resolved).toBe(false);

        await connection.sessionUpdate({
            sessionId: 's1',
            update: {
                sessionUpdate: 'agent_message_chunk',
                content: { type: 'text', text: 'Hey' },
            },
        });
        await sent;

        expect(resolved).toBe(true);
    });

    it('is working while it runs, and ready after', async () => {
        const { connection, events, endTurn } = setup();

        const sent = connection.sendPrompt([{ type: 'text', text: 'Hi' }], []);
        await tick();
        endTurn('end_turn');
        await sent;

        expect(events).toEqual([
            { type: 'status', status: { state: 'working', agent: 'Claude' } },
            { type: 'status', status: { state: 'ready', agent: 'Claude' } },
            { type: 'turn-end', reason: 'done' },
        ]);
    });

    it.each([
        ['end_turn', 'done'],
        ['cancelled', 'cancelled'],
        ['max_tokens', 'max-tokens'],
        ['max_turn_requests', 'max-turn-requests'],
        ['refusal', 'refusal'],
        ['tired', 'tired'],
    ])('reports %s as %s', async (stopReason, reason) => {
        const { connection, events, endTurn } = setup();

        const sent = connection.sendPrompt([{ type: 'text', text: 'Hi' }], []);
        await tick();
        endTurn(stopReason);
        await sent;

        expect(last(events)).toEqual({ type: 'turn-end', reason });
        expect(toTurnStopReason(stopReason)).toBe(reason);
    });

    it('rejects with the agent’s words when the prompt is refused', async () => {
        const { connection, events, failTurn } = setup();

        const sent = connection.sendPrompt([{ type: 'text', text: 'Hi' }], []);
        await tick();
        failTurn({ code: -32000, message: 'Authentication required' });

        await expect(sent).rejects.toThrow('Authentication required');
        expect(last(events)).toEqual({
            type: 'status',
            status: { state: 'ready', agent: 'Claude' },
        });
        expect(events.some((event) => event.type === 'turn-end')).toBe(false);
    });

    it('rejects when the port throws as it sends', async () => {
        const connection = createAcpConnection({
            port: {
                prompt: () => {
                    throw new Error('The pipe is closed.');
                },
                cancel: () => undefined,
            },
        });
        connection.sessionOpened({ sessionId: 's1' });

        await expect(connection.sendPrompt([{ type: 'text', text: 'Hi' }], [])).rejects.toThrow(
            'The pipe is closed.',
        );
    });

    it('rejects before a session is open', async () => {
        const connection = createAcpConnection({ port: fakePort().port, agent: 'Claude' });

        await expect(connection.sendPrompt([{ type: 'text', text: 'Hi' }], [])).rejects.toThrow(
            "Claude isn't ready for a prompt yet.",
        );
    });

    it('rejects a second prompt while one is running', async () => {
        const { connection } = setup();

        void connection.sendPrompt([{ type: 'text', text: 'one' }], []);
        await tick();

        await expect(connection.sendPrompt([{ type: 'text', text: 'two' }], [])).rejects.toThrow(
            /still working/,
        );
    });

    it('rejects, naming it, an attachment the agent cannot take', async () => {
        const fake = fakePort();
        const connection = createAcpConnection({ port: fake.port });
        connection.sessionOpened({ sessionId: 's1' }, { image: false });

        await expect(
            connection.sendPrompt(
                [],
                [
                    {
                        id: 'a',
                        kind: 'image',
                        name: 'shot.png',
                        data: { blob: 'AAAA', mimeType: 'image/png' },
                    },
                ],
            ),
        ).rejects.toThrow(/shot\.png/);
        expect(fake.prompts).toEqual([]);
    });

    it('says in the transcript why a turn failed partway', async () => {
        const { connection, events, failTurn } = setup();

        const sent = connection.sendPrompt([{ type: 'text', text: 'Hi' }], []);
        await tick();
        await connection.sessionUpdate({
            sessionId: 's1',
            update: {
                sessionUpdate: 'agent_message_chunk',
                content: { type: 'text', text: 'On it' },
            },
        });
        await sent;
        failTurn(new Error('Internal error'));
        await tick();

        expect(events.slice(-3)).toEqual([
            {
                type: 'transcript',
                action: expect.objectContaining({
                    type: 'agent/message-chunk',
                    role: 'system',
                    text: 'Internal error',
                }),
            },
            { type: 'status', status: { state: 'ready', agent: 'Claude' } },
            { type: 'turn-end', reason: 'error' },
        ]);
    });
});

describe('cancelling', () => {
    it('answers what is pending as cancelled, reports it withdrawn, then sends session/cancel', async () => {
        const { connection, events, cancels } = setup();

        void connection.sendPrompt([{ type: 'text', text: 'Hi' }], []);
        await tick();
        const permission = connection.requestPermission(PERMISSION);
        const elicitation = connection.createElicitation({
            sessionId: 's1',
            mode: 'form',
            message: 'Name?',
            requestedSchema: {},
        });
        const id = approvalId(events);
        const key = inputKey(events);

        const order: string[] = [];
        void permission.then(() => order.push('permission'));
        void elicitation.then(() => order.push('elicitation'));
        connection.cancel();
        expect(cancels).toEqual([]);
        await tick();
        order.push(...cancels.map(() => 'cancel'));

        await expect(permission).resolves.toEqual({ outcome: { outcome: 'cancelled' } });
        await expect(elicitation).resolves.toEqual({ action: 'cancel' });
        expect(order).toEqual(['permission', 'elicitation', 'cancel']);
        expect(cancels).toEqual([{ sessionId: 's1' }]);
        expect(events.filter((event) => event.type === 'withdrawn')).toEqual([
            { type: 'withdrawn', kind: 'approval', id },
            { type: 'withdrawn', kind: 'input', id: key },
        ]);
    });

    it('ignores an answer that arrives after the cancel', async () => {
        const { connection, events } = setup();

        void connection.sendPrompt([{ type: 'text', text: 'Hi' }], []);
        await tick();
        const permission = connection.requestPermission(PERMISSION);
        const id = approvalId(events);
        connection.cancel();
        connection.answerApproval(id, ALLOW);

        await expect(permission).resolves.toEqual({ outcome: { outcome: 'cancelled' } });
    });

    it('sends session/cancel at once when nothing is pending', async () => {
        const { connection, cancels } = setup();

        void connection.sendPrompt([{ type: 'text', text: 'Hi' }], []);
        await tick();
        connection.cancel();
        await Promise.resolve();

        expect(cancels).toEqual([{ sessionId: 's1' }]);
    });

    it('sends nothing when no turn is running', async () => {
        const { connection, cancels } = setup();

        connection.cancel();
        await tick();

        expect(cancels).toEqual([]);
    });

    it('ends a turn that fails while cancelling as cancelled', async () => {
        const { connection, events, failTurn } = setup();

        const sent = connection.sendPrompt([{ type: 'text', text: 'Hi' }], []);
        await tick();
        connection.cancel();
        failTurn(new Error('connection closed'));
        await sent;

        expect(last(events)).toEqual({ type: 'turn-end', reason: 'cancelled' });
    });
});

describe('modes', () => {
    it('come from session/new', () => {
        const fake = fakePort();
        const connection = createAcpConnection({ port: fake.port });
        const events: AgentSessionEvent[] = [];
        connection.subscribe((event) => events.push(event));

        connection.sessionOpened({ sessionId: 's1', modes: MODES });

        expect(last(events)).toEqual({
            type: 'modes',
            modes: {
                available: [
                    { id: 'ask', name: 'Ask', description: 'Ask before editing' },
                    { id: 'code', name: 'Code' },
                ],
                current: 'ask',
            },
        });
    });

    it('are switched through session/set_mode, and reported once it succeeds', async () => {
        const { connection, events, modeChanges } = setup();

        connection.setMode('code');
        await tick();

        expect(modeChanges).toEqual([{ sessionId: 's1', modeId: 'code' }]);
        expect(events).toEqual([
            { type: 'modes', modes: expect.objectContaining({ current: 'code' }) },
        ]);

        // The agent's own echo changes nothing, so it says nothing.
        await connection.sessionUpdate({
            sessionId: 's1',
            update: { sessionUpdate: 'current_mode_update', currentModeId: 'code' },
        });
        expect(events).toHaveLength(1);
    });

    it('are reported unchanged when the agent refuses the switch', async () => {
        const { connection, events, refuseModes } = setup();
        refuseModes();

        connection.setMode('code');
        await tick();

        expect(events).toEqual([
            { type: 'modes', modes: expect.objectContaining({ current: 'ask' }) },
        ]);
    });

    it('ignore a mode the agent never offered', async () => {
        const { connection, modeChanges } = setup();

        connection.setMode('yolo');
        await tick();

        expect(modeChanges).toEqual([]);
    });
});

describe('subscribing', () => {
    it('tells a late subscriber the current status, modes, commands and usage', async () => {
        const { connection } = setup();
        await connection.sessionUpdate({
            sessionId: 's1',
            update: {
                sessionUpdate: 'available_commands_update',
                availableCommands: [{ name: 'init', description: 'Set up' }],
            },
        });
        await connection.sessionUpdate({
            sessionId: 's1',
            update: { sessionUpdate: 'usage_update', used: 1, size: 2 },
        });

        const events: AgentSessionEvent[] = [];
        connection.subscribe((event) => events.push(event));

        expect(events.map((event) => event.type)).toEqual(['status', 'modes', 'commands', 'usage']);
        expect(events[0]).toEqual({ type: 'status', status: { state: 'ready', agent: 'Claude' } });
        expect(events[1]).toEqual({
            type: 'modes',
            modes: expect.objectContaining({ current: 'ask' }),
        });
        expect(events[2]).toEqual({
            type: 'commands',
            commands: [expect.objectContaining({ name: 'init' })],
        });
        expect(events[3]).toEqual({ type: 'usage', usage: expect.objectContaining({ used: 1 }) });
    });

    it('stops when unsubscribed', async () => {
        const { connection } = setup();
        const listener = vi.fn();
        const unsubscribe = connection.subscribe(listener);
        listener.mockClear();

        unsubscribe();
        await connection.sessionUpdate({
            sessionId: 's1',
            update: { sessionUpdate: 'usage_update', used: 1, size: 2 },
        });

        expect(listener).not.toHaveBeenCalled();
    });

    it('reports plain data, which survives being posted elsewhere', async () => {
        const { connection, events } = setup();
        void connection.requestPermission(PERMISSION);

        expect(structuredClone(events)).toEqual(events);
    });
});

describe('status', () => {
    it('is the application’s to report', () => {
        const { connection, events } = setup();

        connection.reportStatus({ state: 'starting', agent: 'Claude' });

        expect(events).toEqual([
            { type: 'status', status: { state: 'starting', agent: 'Claude' } },
        ]);
    });

    it('withdraws what is pending, and ends the turn, when the agent fails', async () => {
        const { connection, events } = setup();

        const sent = connection.sendPrompt([{ type: 'text', text: 'Hi' }], []);
        await tick();
        const permission = connection.requestPermission(PERMISSION);
        await sent;
        connection.reportStatus({
            state: 'failed',
            agent: 'Claude',
            reason: 'stopped',
            message: 'Claude stopped (exit code 1).',
        });

        await expect(permission).resolves.toEqual({ outcome: { outcome: 'cancelled' } });
        expect(events.slice(-2)).toEqual([
            {
                type: 'withdrawn',
                kind: 'approval',
                id: approvalId(events),
                reason: 'Claude stopped (exit code 1).',
            },
            { type: 'turn-end', reason: 'error' },
        ]);
        await expect(connection.sendPrompt([{ type: 'text', text: 'again' }], [])).rejects.toThrow(
            /isn't ready/,
        );
    });

    it('rejects a prompt the agent never acknowledged when it stops', async () => {
        const { connection } = setup();

        const sent = connection.sendPrompt([{ type: 'text', text: 'Hi' }], []);
        await tick();
        connection.reportStatus({ state: 'stopped' });

        await expect(sent).rejects.toThrow('Claude stopped.');
    });
});

describe('start', () => {
    it('is offered only when the application gives one', () => {
        const start = vi.fn();

        expect(createAcpConnection({ port: fakePort().port }).start).toBeUndefined();
        createAcpConnection({ port: fakePort().port, start }).start?.();
        expect(start).toHaveBeenCalledOnce();
    });
});

describe('the session’s changes', () => {
    it('reports a call’s diffs once the call completes, and never a failed call’s', async () => {
        const changes = createSessionChanges();
        const connection = createAcpConnection({ port: fakePort().port, changes });
        connection.sessionOpened({ sessionId: 's1' });
        const diff = (path: string) => ({
            type: 'diff' as const,
            path,
            oldText: 'old',
            newText: 'new',
        });

        await connection.sessionUpdate({
            sessionId: 's1',
            update: {
                sessionUpdate: 'tool_call',
                toolCallId: 'ok',
                title: 'Edit a',
                status: 'pending',
                content: [diff('/w/a.sig')],
            },
        });
        await connection.sessionUpdate({
            sessionId: 's1',
            update: {
                sessionUpdate: 'tool_call',
                toolCallId: 'broken',
                title: 'Edit b',
                status: 'pending',
                content: [diff('/w/b.sig')],
            },
        });
        // Shown, but not yet done: nothing has changed for the user to review.
        expect(changes.changes).toEqual([]);

        await connection.sessionUpdate({
            sessionId: 's1',
            update: { sessionUpdate: 'tool_call_update', toolCallId: 'broken', status: 'failed' },
        });
        await connection.sessionUpdate({
            sessionId: 's1',
            update: { sessionUpdate: 'tool_call_update', toolCallId: 'ok', status: 'completed' },
        });

        expect(changes.changes).toEqual([{ path: '/w/a.sig', original: 'old', modified: 'new' }]);
    });
});
