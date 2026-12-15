import { describe, expect, it } from 'vitest';
import type { AgentSessionEvent } from '../connection';
import { textToPrompt } from '../prompt';
import type { MockStep } from './createMockAgent';
import { createMockConnection, type MockConnectionOptions } from './createMockConnection';

/** Lets every pending microtask and zero-delay step run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const instant = { wait: () => Promise.resolve() } satisfies MockConnectionOptions;

const ask: MockStep = {
    kind: 'approval',
    request: {
        id: 'run',
        title: 'Run it',
        options: [{ id: 'allow', label: 'Allow', outcome: 'allow', scope: 'once' }],
    },
};

function record(options: MockConnectionOptions) {
    const connection = createMockConnection({ ...instant, ...options });
    const events: AgentSessionEvent[] = [];
    connection.subscribe((event) => events.push(event));
    return { connection, events, types: () => events.map((event) => event.type) };
}

describe('createMockConnection', () => {
    it('tells a new listener where the agent is', () => {
        const connection = createMockConnection({
            agent: 'Echo',
            modes: { available: [{ id: 'ask', name: 'Ask' }], current: 'ask' },
            commands: [{ name: 'help', label: 'Help' }],
            usage: () => ({ used: 10, total: 100 }),
        });
        const events: AgentSessionEvent[] = [];
        connection.subscribe((event) => events.push(event));

        expect(events).toEqual([
            { type: 'status', status: { state: 'ready', agent: 'Echo' } },
            { type: 'modes', modes: { available: [{ id: 'ask', name: 'Ask' }], current: 'ask' } },
            { type: 'commands', commands: [{ name: 'help', label: 'Help' }] },
            { type: 'usage', usage: { used: 10, total: 100 } },
        ]);
    });

    it('echoes a prompt by default, and ends the turn', async () => {
        const { connection, events, types } = record({});
        events.length = 0;

        await connection.sendPrompt(textToPrompt('hello'), []);
        await settle();

        const text = events
            .flatMap((event) =>
                event.type === 'transcript' && event.action.type === 'agent/message-chunk'
                    ? [event.action.text]
                    : [],
            )
            .join('');
        expect(text).toBe('You said: hello');
        // Ready first, as with a real agent: whoever hears the turn end can
        // send the next prompt.
        expect(types().slice(-2)).toEqual(['status', 'turn-end']);
        expect(events[events.length - 2]).toEqual({
            type: 'status',
            status: { state: 'ready', agent: 'Mock agent' },
        });
    });

    it('holds the turn on an approval until it is answered', async () => {
        const { connection, types } = record({
            reply: [ask, { kind: 'message', text: 'Ran.', typing: false }],
        });

        await connection.sendPrompt(textToPrompt('go'), []);
        await settle();
        expect(types()).not.toContain('turn-end');

        connection.answerApproval('1:run', {
            optionId: 'allow',
            outcome: 'allow',
            scope: { level: 'once' },
        });
        await settle();
        expect(types()).toContain('turn-end');
    });

    it('withdraws what is waiting when the turn is cancelled', async () => {
        const { connection, events } = record({
            reply: [
                ask,
                {
                    kind: 'input-required',
                    requests: [{ key: 'name', kind: 'form', message: 'Name?', schema: {} }],
                },
            ],
        });

        await connection.sendPrompt(textToPrompt('go'), []);
        await settle();
        connection.cancel();
        await settle();

        expect(events.filter((event) => event.type === 'withdrawn')).toEqual([
            { type: 'withdrawn', kind: 'approval', id: '1:run' },
        ]);
        expect(events[events.length - 1]).toEqual({ type: 'turn-end', reason: 'cancelled' });
        // The form was never asked: the turn stopped at the approval.
        expect(
            events.some(
                (event) =>
                    event.type === 'transcript' && event.action.type === 'agent/input-required',
            ),
        ).toBe(false);
    });

    it('scopes ids to the turn, so a replayed script asks afresh', async () => {
        const { connection, events } = record({ reply: [ask] });
        const allow = { optionId: 'allow', outcome: 'allow', scope: { level: 'once' } } as const;

        await connection.sendPrompt(textToPrompt('one'), []);
        await settle();
        connection.answerApproval('1:run', allow);
        await settle();
        await connection.sendPrompt(textToPrompt('two'), []);
        await settle();

        const asked = events.flatMap((event) =>
            event.type === 'transcript' && event.action.type === 'agent/approval'
                ? [event.action.request.id]
                : [],
        );
        expect(asked).toEqual(['1:run', '2:run']);
    });

    it('refuses a prompt while the agent is not ready, or when told to', async () => {
        const stopped = createMockConnection({ ...instant, status: 'stopped', agent: 'Echo' });
        await expect(stopped.sendPrompt(textToPrompt('hi'), [])).rejects.toThrow(
            'Echo is not running.',
        );

        const refusing = createMockConnection({ ...instant, refuse: () => 'No network.' });
        await expect(refusing.sendPrompt(textToPrompt('hi'), [])).rejects.toThrow('No network.');
    });

    it('fails its first start when asked to, and succeeds on the retry', async () => {
        const { connection, events } = record({
            status: 'stopped',
            startFailure: { reason: 'sign-in', message: 'Sign in first.' },
        });
        const states = () =>
            events.flatMap((event) => (event.type === 'status' ? [event.status.state] : []));

        connection.start();
        await settle();
        connection.start();
        await settle();

        expect(states()).toEqual(['stopped', 'starting', 'failed', 'starting', 'ready']);
    });

    it('confirms a mode it offers, and ignores one it does not', () => {
        const { connection, events } = record({
            modes: {
                available: [
                    { id: 'ask', name: 'Ask' },
                    { id: 'code', name: 'Code' },
                ],
            },
        });
        events.length = 0;

        connection.setMode('code');
        connection.setMode('nope');

        expect(events).toEqual([
            {
                type: 'modes',
                modes: {
                    available: [
                        { id: 'ask', name: 'Ask' },
                        { id: 'code', name: 'Code' },
                    ],
                    current: 'code',
                },
            },
        ]);
    });
});
