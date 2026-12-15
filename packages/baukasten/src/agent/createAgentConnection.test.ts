import { describe, expect, it, vi } from 'vitest';
import type { AgentSessionEvent, TurnStopReason } from './connection';
import {
    createAgentConnection,
    type AgentTurn,
    type CreateAgentConnectionOptions,
} from './createAgentConnection';
import { textToPrompt } from './prompt';
import type { ApprovalDecision, ApprovalRequest, FormInputRequest } from './types';

const HI = textToPrompt('hi');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const APPROVAL: ApprovalRequest = {
    id: 'a',
    title: 'Run it?',
    options: [{ id: 'yes', label: 'Allow', outcome: 'allow', scope: 'once' }],
};
const FORM: FormInputRequest = { key: 'f', kind: 'form', message: 'Name?', schema: {} };
const ALLOW: ApprovalDecision = { optionId: 'yes', outcome: 'allow', scope: { level: 'once' } };

/** A connection whose turns the test runs by hand. */
function setup(options: Partial<CreateAgentConnectionOptions> = {}) {
    const turns: {
        readonly turn: AgentTurn;
        readonly end: (reason?: TurnStopReason) => void;
        readonly fail: (error: unknown) => void;
    }[] = [];
    const connection = createAgentConnection({
        agent: 'Helper',
        prompt: (_, __, turn) =>
            new Promise((end, fail) => {
                turns.push({ turn, end, fail });
            }),
        now: () => 42,
        ...options,
    });
    const events: AgentSessionEvent[] = [];
    connection.subscribe((event) => events.push(event));
    events.length = 0;

    return {
        connection,
        events,
        turns,
        types: () => events.map((event) => event.type),
        statuses: () =>
            events.flatMap((event) => (event.type === 'status' ? [event.status.state] : [])),
        withdrawn: () => events.filter((event) => event.type === 'withdrawn'),
        ends: () => events.flatMap((event) => (event.type === 'turn-end' ? [event.reason] : [])),
        texts: () =>
            events.flatMap((event) =>
                event.type === 'transcript' && event.action.type === 'agent/message-chunk'
                    ? [event.action.text]
                    : [],
            ),
        /** Sends a prompt the agent has at once, and returns its turn. */
        async begin() {
            const sent = connection.sendPrompt(HI, []);
            const started = turns[turns.length - 1];
            started.turn.received();
            await sent;
            return started;
        },
    };
}

describe('a listener', () => {
    it('is told where things stand when it joins late', () => {
        const { connection } = setup();
        connection.reportModes({ available: [{ id: 'ask', name: 'Ask' }], current: 'ask' });
        connection.reportCommands([{ name: 'init', label: 'Init' }]);
        connection.reportUsage({ used: 1, total: 2 });

        const events: AgentSessionEvent[] = [];
        connection.subscribe((event) => events.push(event));

        expect(events).toEqual([
            { type: 'status', status: { state: 'ready', agent: 'Helper' } },
            { type: 'modes', modes: { available: [{ id: 'ask', name: 'Ask' }], current: 'ask' } },
            { type: 'commands', commands: [{ name: 'init', label: 'Init' }] },
            { type: 'usage', usage: { used: 1, total: 2 } },
        ]);
    });

    it('is not told of usage before there is any', () => {
        const { connection } = setup();
        const listener = vi.fn();
        connection.subscribe(listener);
        expect(listener.mock.calls.map(([event]) => event.type)).toEqual([
            'status',
            'modes',
            'commands',
        ]);
    });

    it('hears no more once it stops listening', () => {
        const { connection } = setup();
        const listener = vi.fn();
        connection.subscribe(listener)();
        listener.mockClear();
        connection.report({ type: 'agent/message-chunk', text: 'x' });
        expect(listener).not.toHaveBeenCalled();
    });

    it('gets plain data, stamped with the time', () => {
        const { connection, events } = setup();
        connection.report({ type: 'agent/message-chunk', text: 'x' });
        connection.report({ type: 'agent/message-chunk', text: 'y', at: 7 });
        connection.report({ type: 'agent/message-end' });

        expect(structuredClone(events)).toEqual([
            { type: 'transcript', action: { type: 'agent/message-chunk', text: 'x', at: 42 } },
            { type: 'transcript', action: { type: 'agent/message-chunk', text: 'y', at: 7 } },
            { type: 'transcript', action: { type: 'agent/message-end' } },
        ]);
    });
});

describe('a turn', () => {
    it('is working while it runs, then ready, then over', async () => {
        const { begin, events } = setup();
        const { end } = await begin();
        end();
        await tick();

        expect(events).toEqual([
            { type: 'status', status: { state: 'working', agent: 'Helper' } },
            { type: 'status', status: { state: 'ready', agent: 'Helper' } },
            { type: 'turn-end', reason: 'done' },
        ]);
    });

    it('lets the next prompt go from whoever hears it end', async () => {
        const { connection, begin, turns } = setup();
        const next = vi.fn();
        connection.subscribe((event) => {
            if (event.type === 'turn-end') connection.sendPrompt(HI, []).then(next, next);
        });
        const { end } = await begin();
        end();
        await tick();
        turns[1].turn.received();
        await tick();

        expect(next).toHaveBeenCalledWith(undefined);
    });

    it('passes on the reason the agent gives', async () => {
        const { begin, ends } = setup();
        (await begin()).end('max-tokens');
        await tick();
        expect(ends()).toEqual(['max-tokens']);
    });

    it.each<[string, (turn: AgentTurn) => void]>([
        ['speaks', (turn) => turn.report({ type: 'agent/message-chunk', text: 'x' })],
        ['asks', (turn) => void turn.requestApproval(APPROVAL)],
        ['says so', (turn) => turn.received()],
    ])('has delivered its prompt once the agent %s', async (_, act) => {
        const { connection, turns } = setup();
        const sent = vi.fn();
        void connection.sendPrompt(HI, []).then(sent);
        await tick();
        expect(sent).not.toHaveBeenCalled();

        act(turns[0].turn);
        await tick();
        expect(sent).toHaveBeenCalled();
    });

    it('refuses a second prompt while it runs', async () => {
        const { connection, begin, turns } = setup();
        await begin();
        await expect(connection.sendPrompt(HI, [])).rejects.toThrow(
            'Helper is still working. Stop it, or wait for it to finish.',
        );
        expect(turns).toHaveLength(1);
    });

    it('cannot start before the agent is ready', async () => {
        const { connection, turns } = setup({ start: () => undefined });
        await expect(connection.sendPrompt(HI, [])).rejects.toThrow(
            "Helper isn't ready for a prompt yet.",
        );
        connection.reportStatus({ state: 'ready', agent: 'Helper' });
        void connection.sendPrompt(HI, []);
        expect(turns).toHaveLength(1);
    });
});

describe('a turn that fails', () => {
    it('before the agent has the prompt, gives it back and reports no turn', async () => {
        const { connection, turns, ends, statuses } = setup();
        const sent = connection.sendPrompt(HI, []);
        turns[0].fail(new Error('No network.'));

        await expect(sent).rejects.toThrow('No network.');
        expect(ends()).toEqual([]);
        expect(statuses()).toEqual(['working', 'ready']);
    });

    it('does the same when the adapter throws rather than rejects', async () => {
        const { connection } = setup({
            prompt: () => {
                throw new Error('Broken pipe.');
            },
        });
        await expect(connection.sendPrompt(HI, [])).rejects.toThrow('Broken pipe.');
    });

    it('partway, says why in the transcript and ends with an error', async () => {
        const { begin, ends, texts } = setup();
        (await begin()).fail({ message: 'Overloaded.' });
        await tick();
        expect(texts()).toEqual(['Overloaded.']);
        expect(ends()).toEqual(['error']);
    });

    it('for no reason it gives, still says something', async () => {
        const { begin, texts } = setup();
        (await begin()).fail(undefined);
        await tick();
        expect(texts()).toEqual(["Helper couldn't finish."]);
    });
});

describe('a request', () => {
    it('resolves with the first answer, and ignores the rest', async () => {
        const { connection, begin } = setup();
        const { turn } = await begin();
        const answer = turn.requestApproval(APPROVAL);
        connection.answerApproval('a', ALLOW);
        connection.answerApproval('a', { ...ALLOW, outcome: 'deny' });
        await expect(answer).resolves.toEqual(ALLOW);
    });

    it('for input resolves under its key, on the call it blocks', async () => {
        const { connection, begin, events } = setup();
        const { turn } = await begin();
        const answer = turn.requestInput(FORM, { correlationId: 'call' });
        expect(events[events.length - 1]).toMatchObject({
            action: { type: 'agent/input-required', requests: [FORM], correlationId: 'call' },
        });
        // Not an approval, so this answers nothing.
        connection.answerApproval('f', ALLOW);
        connection.answerInput({ key: 'f', action: 'accept', content: { name: 'Ada' } });
        await expect(answer).resolves.toMatchObject({ content: { name: 'Ada' } });
    });

    it('made twice under one id is shown once and answered for both', async () => {
        const { connection, begin, types } = setup();
        const { turn } = await begin();
        const both = Promise.all([turn.requestApproval(APPROVAL), turn.requestApproval(APPROVAL)]);
        await tick();
        connection.answerApproval('a', ALLOW);
        await expect(both).resolves.toEqual([ALLOW, ALLOW]);
        expect(types().filter((type) => type === 'transcript')).toHaveLength(1);
    });

    it('for several things at once is one card, answered one by one', async () => {
        const { connection, begin, events } = setup();
        const { turn } = await begin();
        const second = { ...FORM, key: 'g' };
        const answers = turn.requestInputs([FORM, second]);
        await tick();
        expect(events.filter((event) => event.type === 'transcript')).toEqual([
            {
                type: 'transcript',
                action: { type: 'agent/input-required', requests: [FORM, second], at: 42 },
            },
        ]);
        connection.answerInput({ key: 'g', action: 'decline' });
        connection.answerInput({ key: 'f', action: 'accept', content: {} });
        await expect(answers).resolves.toEqual([
            { key: 'f', action: 'accept', content: {} },
            { key: 'g', action: 'decline' },
        ]);
    });

    it('is taken back by its signal', async () => {
        const { begin, withdrawn } = setup();
        const { turn } = await begin();
        const asking = new AbortController();
        const answer = turn.requestApproval(APPROVAL, { signal: asking.signal });
        asking.abort();
        await expect(answer).resolves.toBeUndefined();
        expect(withdrawn()).toEqual([{ type: 'withdrawn', kind: 'approval', id: 'a' }]);
    });

    it('left open by a turn that ends is withdrawn with it', async () => {
        const { begin, types } = setup();
        const { turn, end } = await begin();
        const answer = turn.requestApproval(APPROVAL);
        end();
        await expect(answer).resolves.toBeUndefined();
        expect(types().slice(-3)).toEqual(['withdrawn', 'status', 'turn-end']);
    });

    it('may come outside a turn, and then outlasts one', async () => {
        const { connection, begin, withdrawn } = setup();
        const answer = connection.requestApproval(APPROVAL);
        const { end } = await begin();
        end();
        await tick();
        expect(withdrawn()).toEqual([]);
        connection.answerApproval('a', ALLOW);
        await expect(answer).resolves.toEqual(ALLOW);
    });
});

describe('stopping', () => {
    it('answers what is waiting, in order, before the agent hears of it', async () => {
        const { connection, begin, withdrawn } = setup();
        const { turn } = await begin();
        const order: string[] = [];
        void turn.requestInput(FORM).then(() => order.push('input'));
        void turn.requestApproval(APPROVAL).then(() => order.push('approval'));
        turn.signal.addEventListener('abort', () => order.push('stop'));

        connection.cancel();
        expect(order).toEqual([]);
        await tick();
        expect(order).toEqual(['input', 'approval', 'stop']);
        expect(withdrawn().map((event) => 'id' in event && event.id)).toEqual(['f', 'a']);
    });

    it('reaches the agent at once when nothing is waiting', async () => {
        const { connection, begin } = setup();
        const { turn } = await begin();
        connection.cancel();
        expect(turn.signal.aborted).toBe(true);
    });

    it('ends the turn as cancelled when the agent does not say', async () => {
        const { connection, begin, ends } = setup();
        const { end } = await begin();
        connection.cancel();
        expect(ends()).toEqual([]);
        end();
        await tick();
        expect(ends()).toEqual(['cancelled']);
    });

    it('is still a stop when the agent breaks on it', async () => {
        const { connection, begin, ends, texts } = setup();
        const { fail } = await begin();
        connection.cancel();
        fail(new Error('aborted'));
        await tick();
        expect(ends()).toEqual(['cancelled']);
        expect(texts()).toEqual([]);
    });

    it('shows no request made after it', async () => {
        const { connection, begin, types } = setup();
        const { turn } = await begin();
        connection.cancel();
        await expect(turn.requestApproval(APPROVAL)).resolves.toBeUndefined();
        expect(types()).not.toContain('transcript');
    });

    it('does nothing without a turn', () => {
        const { connection, events } = setup();
        connection.cancel();
        expect(events).toEqual([]);
    });
});

describe('a turn that is over', () => {
    it('cannot talk over the next one', async () => {
        const { begin, texts } = setup();
        const first = await begin();
        first.end();
        await tick();
        await begin();
        first.turn.report({ type: 'agent/message-chunk', text: 'late' });
        await expect(first.turn.requestApproval(APPROVAL)).resolves.toBeUndefined();
        expect(texts()).toEqual([]);
    });
});

describe('an agent that goes away', () => {
    it('withdraws what is waiting, saying why, and ends the turn', async () => {
        const { connection, begin, events } = setup();
        const { turn } = await begin();
        const answer = turn.requestApproval(APPROVAL);
        connection.reportStatus({
            state: 'failed',
            agent: 'Helper',
            reason: 'stopped',
            message: 'Helper crashed.',
        });

        await expect(answer).resolves.toBeUndefined();
        expect(turn.signal.aborted).toBe(true);
        expect(events.slice(-2)).toEqual([
            { type: 'withdrawn', kind: 'approval', id: 'a', reason: 'Helper crashed.' },
            { type: 'turn-end', reason: 'error' },
        ]);
    });

    it('gives back a prompt it never had', async () => {
        const { connection } = setup();
        const sent = connection.sendPrompt(HI, []);
        connection.reportStatus({ state: 'stopped' });
        await expect(sent).rejects.toThrow('Helper stopped.');
    });
});

describe('modes', () => {
    const MODES = {
        available: [
            { id: 'ask', name: 'Ask' },
            { id: 'code', name: 'Code' },
        ],
        current: 'ask',
    };

    it('change once the agent has switched, and an echo adds nothing', async () => {
        const setMode = vi.fn(() => Promise.resolve());
        const { connection, events } = setup({ setMode });
        connection.reportModes(MODES);
        events.length = 0;

        connection.setMode('code');
        expect(events).toEqual([]);
        await tick();
        connection.reportMode('code');
        expect(events).toEqual([{ type: 'modes', modes: { ...MODES, current: 'code' } }]);
    });

    it.each<[string, () => Promise<void>]>([
        ['refuses', () => Promise.reject(new Error('no'))],
        [
            'cannot even be asked',
            () => {
                throw new Error('closed');
            },
        ],
    ])('go back when the agent %s', async (_, setMode) => {
        const { connection, events } = setup({ setMode });
        connection.reportModes(MODES);
        events.length = 0;
        connection.setMode('code');
        await tick();
        expect(events).toEqual([{ type: 'modes', modes: MODES }]);
    });

    it('not offered, or already in force, are not asked for', () => {
        const setMode = vi.fn();
        const { connection } = setup({ setMode });
        connection.reportModes(MODES);
        connection.setMode('yolo');
        connection.setMode('ask');
        expect(setMode).not.toHaveBeenCalled();
    });
});

describe('start', () => {
    it('is offered only when the adapter has one, and the agent is then stopped', () => {
        expect(setup().connection.start).toBeUndefined();

        const start = vi.fn();
        const { connection } = setup({ start });
        connection.start?.();
        expect(start).toHaveBeenCalledOnce();

        const first = vi.fn();
        connection.subscribe(first);
        expect(first).toHaveBeenCalledWith({ type: 'status', status: { state: 'stopped' } });
    });
});
