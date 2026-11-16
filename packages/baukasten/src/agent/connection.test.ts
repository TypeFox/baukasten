/**
 * The session types, and the registry adapters keep their replies in.
 *
 * The type-level cases here are checked by `npm run check:protocol`, which
 * typechecks this file: vitest only transpiles, so without that an
 * `@ts-expect-error` that stopped being an error would pass unnoticed.
 */

import { describe, expect, expectTypeOf, it } from 'vitest';
import {
    AGENT_FAILURE_REASONS,
    TURN_STOP_REASONS,
    createPendingRequests,
    isKnownAgentFailureReason,
    isKnownTurnStopReason,
    type AgentConnection,
    type AgentSessionEvent,
    type AgentStatus,
    type AgentTranscriptAction,
    type TurnStopReason,
} from './connection';
import type { TranscriptAction } from './transcript';
import { serverId } from './types';

describe('pending requests', () => {
    it('hands a request back once, so the first answer wins', () => {
        const pending = createPendingRequests<string>();
        pending.add('1', 'reply-1');

        expect(pending.settle('1')).toBe('reply-1');
        expect(pending.settle('1')).toBeUndefined();
        expect(pending.has('1')).toBe(false);
    });

    it('has nothing for a request never asked', () => {
        expect(createPendingRequests<string>().settle('nope')).toBeUndefined();
    });

    it('keeps the first of a request re-sent under the same id', () => {
        const pending = createPendingRequests<string>();

        expect(pending.add('1', 'first')).toBe(true);
        expect(pending.add('1', 'second')).toBe(false);
        expect(pending.size).toBe(1);
        expect(pending.settle('1')).toBe('first');
    });

    it('can park an id again once it has been answered', () => {
        const pending = createPendingRequests<string>();
        pending.add('1', 'first');
        pending.settle('1');

        expect(pending.add('1', 'again')).toBe(true);
        expect(pending.settle('1')).toBe('again');
    });

    it('withdraws everything still waiting, oldest first', () => {
        const pending = createPendingRequests<string>();
        pending.add('b', 'reply-b');
        pending.add('a', 'reply-a');
        pending.add('c', 'reply-c');
        pending.settle('a');

        expect(pending.withdrawAll()).toEqual([
            ['b', 'reply-b'],
            ['c', 'reply-c'],
        ]);
        expect(pending.size).toBe(0);
    });

    it('leaves nothing to answer after a withdrawal', () => {
        // A cancel followed by a late click on the card must not reach the agent.
        const pending = createPendingRequests<string>();
        pending.add('1', 'reply-1');
        pending.withdrawAll();

        expect(pending.settle('1')).toBeUndefined();
        expect(pending.withdrawAll()).toEqual([]);
    });

    it('counts what is waiting', () => {
        const pending = createPendingRequests<number>();
        expect(pending.size).toBe(0);
        pending.add('1', 1);
        pending.add('2', 2);
        expect(pending.size).toBe(2);
        pending.settle('1');
        expect(pending.size).toBe(1);
    });
});

describe('open reasons', () => {
    it('recognises every known failure reason', () => {
        for (const reason of AGENT_FAILURE_REASONS) {
            expect(isKnownAgentFailureReason(reason)).toBe(true);
        }
        expect(isKnownAgentFailureReason('quota')).toBe(false);
    });

    it('recognises every known stop reason', () => {
        for (const reason of TURN_STOP_REASONS) {
            expect(isKnownTurnStopReason(reason)).toBe(true);
        }
        expect(isKnownTurnStopReason('end_turn')).toBe(false);
    });
});

describe('session events', () => {
    // One of each, filled in as far as the types allow.
    const events: readonly AgentSessionEvent[] = [
        {
            type: 'transcript',
            action: {
                type: 'agent/approval',
                request: {
                    id: '7',
                    title: 'Edit main.ts',
                    serverId: serverId('agent'),
                    tool: {
                        correlationId: 'call_1',
                        kind: 'edit',
                        title: 'Edit main.ts',
                        status: 'pending',
                        arguments: { path: 'main.ts' },
                    },
                    options: [
                        {
                            id: 'allow',
                            label: 'Allow',
                            outcome: 'allow',
                            scope: 'once',
                        },
                    ],
                },
                at: 1,
            },
        },
        {
            type: 'transcript',
            action: {
                type: 'agent/input-required',
                requests: [{ key: '8', kind: 'form', message: 'Name?', schema: {} }],
            },
        },
        { type: 'withdrawn', kind: 'approval', id: '7', reason: 'The turn was stopped.' },
        {
            type: 'status',
            status: {
                state: 'failed',
                agent: 'Claude',
                reason: 'not-installed',
                message: 'Claude is not installed.',
                detail: 'command not found',
                help: 'Install it, then try again.',
            },
        },
        {
            type: 'modes',
            modes: { available: [{ id: 'ask', name: 'Ask' }], current: 'ask' },
        },
        {
            type: 'commands',
            commands: [{ name: 'init', label: 'init', data: { name: 'init' } }],
        },
        { type: 'usage', usage: { used: 10, total: 100, cost: 0.01, currency: 'USD' } },
        { type: 'turn-end', reason: 'cancelled' },
    ];

    it('survive being posted to another process unchanged', () => {
        for (const event of events) {
            expect(JSON.parse(JSON.stringify(event))).toEqual(event);
            expect(structuredClone(event)).toEqual(event);
        }
    });
});

describe('types', () => {
    it('lets a connection report what the agent says, and not what the user did', () => {
        expectTypeOf<
            Extract<TranscriptAction, { type: 'agent/tool-call' }>
        >().toMatchTypeOf<AgentTranscriptAction>();
        expectTypeOf<
            Extract<TranscriptAction, { type: 'approval/resolve' }>
        >().toMatchTypeOf<AgentTranscriptAction>();

        expectTypeOf<AgentTranscriptAction['type']>().not.toEqualTypeOf<TranscriptAction['type']>();

        const send: AgentSessionEvent = {
            type: 'transcript',
            // @ts-expect-error the user's own message is the UI's to report
            action: { type: 'user/send', id: '1', value: [], text: '' },
        };
        const withdraw: AgentSessionEvent = {
            type: 'transcript',
            // @ts-expect-error a withdrawal is its own event
            action: { type: 'approval/withdraw', id: '1' },
        };
        const reset: AgentSessionEvent = {
            type: 'transcript',
            // @ts-expect-error resetting the transcript is the application's call
            action: { type: 'reset' },
        };
        expect([send, withdraw, reset]).toHaveLength(3);
    });

    it('requires a failed status to say why', () => {
        // @ts-expect-error a failure without a reason or message
        const bare: AgentStatus = { state: 'failed', agent: 'Claude' };
        const unknown: AgentStatus = {
            state: 'failed',
            agent: 'Claude',
            reason: 'quota-exceeded',
            message: 'Out of credit.',
        };
        expect([bare, unknown]).toHaveLength(2);
    });

    it('accepts a stop reason it has never heard of', () => {
        expectTypeOf<'end-of-world'>().toMatchTypeOf<TurnStopReason>();
        expectTypeOf<'done'>().toMatchTypeOf<TurnStopReason>();
    });

    it('can be implemented without starting the agent', () => {
        const connection: AgentConnection = {
            subscribe: () => () => {},
            sendPrompt: async () => {},
            cancel: () => {},
            setMode: () => {},
            answerApproval: () => {},
            answerInput: () => {},
        };
        expectTypeOf(connection.start).toEqualTypeOf<(() => void) | undefined>();
        expectTypeOf(connection.subscribe).returns.toEqualTypeOf<() => void>();
    });
});
