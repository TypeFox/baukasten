/**
 * A widget hub joined to an agent session: entries, context on the next
 * prompt, follow-ups after the turn, awaits ended with it, approvals.
 */

import { describe, expect, test, vi } from 'vitest';
import { createAgentSession } from '../agent/agentSession';
import type { AppApprovalConnection } from '../agent/appApprovals';
import { createPermissionMemory } from '../agent/permissions';
import { textToPrompt } from '../agent/prompt';
import { createMockConnection } from '../agent/testing/createMockConnection';
import { isMessageEntry, type ApprovalDecision, type ApprovalRequest } from '../agent/types';
import { attachWidgetHub } from './attachWidgetHub';
import type { WidgetHub } from './createWidgetHub';
import { createMockWidgetHub } from './testing';
import type { WidgetId } from './types';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const CHART = { id: 'chart', kind: 'dom' as const, code: 'export default { render() {} };' };
const NETWORKED = { ...CHART, id: 'weather', connectDomains: ['https://api.weather.example'] };

/** A session whose turns stay open until `release`, and a hub joined to it. */
function make(options: Parameters<typeof attachWidgetHub>[2] = {}, hub?: WidgetHub) {
    let release = () => {};
    const agent = createMockConnection({
        agent: 'Echo',
        reply: [{ kind: 'message', text: 'Ok.', typing: false }],
        wait: () => new Promise<void>((resolve) => (release = resolve)),
    });
    const sendPrompt = vi.spyOn(agent, 'sendPrompt');
    const session = createAgentSession(agent);
    const widgets = hub ?? createMockWidgetHub({ renderers: [CHART, NETWORKED] });
    const detach = attachWidgetHub(widgets, session, options);
    /** Ends the open turn: the reply's step, then its end. */
    const endTurn = async () => {
        for (let step = 0; step < 4 && session.state.turnOpen; step++) {
            release();
            await settle();
        }
    };
    return { session, hub: widgets, sendPrompt, endTurn, detach };
}

/** Shows a widget and has a view report it rendered. */
async function shown(hub: WidgetHub, renderer = 'chart', options: { await?: boolean } = {}) {
    const result = hub.show({ renderer, title: 'Sales', await: options.await });
    await settle();
    const id = hub.state.widgets[hub.state.widgets.length - 1].id;
    hub.report(id, { type: 'rendered' });
    return { id, result };
}

describe('attachWidgetHub', () => {
    test('gives every widget shown a transcript entry of its own', async () => {
        const { session, hub } = make();
        const { id } = await shown(hub);
        expect(session.state.transcript.entries).toEqual([
            expect.objectContaining({ id: `c:${id}`, kind: 'widget', data: { widgetId: id } }),
        ]);
    });

    test('carries a widget’s context on the next prompt, once', async () => {
        const { session, hub, sendPrompt, endTurn } = make();
        const { id } = await shown(hub);
        await hub.updateContext(id, { selected: 'Q3' });

        await session.send(textToPrompt('What did I pick?'));
        const [, attachments] = sendPrompt.mock.calls[0];
        expect(attachments).toEqual([
            expect.objectContaining({
                kind: 'text',
                name: '“Sales”',
                contents: expect.objectContaining({ text: expect.stringContaining('"Q3"') }),
            }),
        ]);
        await endTurn();

        await session.send(textToPrompt('And now?'));
        expect(sendPrompt.mock.calls[1][1]).toEqual([]);
    });

    test('sends a follow-up once the turn is over, marked as the widget’s', async () => {
        const { session, hub, sendPrompt, endTurn } = make();
        const { id } = await shown(hub);
        await session.send(textToPrompt('Draw it.'));
        expect(session.state.turnOpen).toBe(true);

        await hub.sendMessage(id, 'Zoom into Q3.');
        await settle();
        expect(sendPrompt).toHaveBeenCalledTimes(1);

        await endTurn();
        expect(sendPrompt).toHaveBeenCalledTimes(2);
        expect(sendPrompt.mock.calls[1][0]).toEqual(textToPrompt('Zoom into Q3.'));
        const followUp = session.state.transcript.entries.find(
            (entry) => isMessageEntry(entry) && entry.text === 'Zoom into Q3.',
        );
        expect(followUp).toMatchObject({ source: { label: 'From “Sales”', icon: 'window' } });
    });

    test('ends a call that waited on a widget with its turn, and its submit follows up', async () => {
        const { session, hub, sendPrompt, endTurn } = make();
        await session.send(textToPrompt('Ask me.'));
        const { id, result } = await shown(hub, 'chart', { await: true });

        session.cancel();
        await endTurn();
        await expect(result).resolves.toMatchObject({ awaited: 'detached' });

        await hub.submit(id, { pick: 'Q3' });
        await settle();
        expect(sendPrompt).toHaveBeenCalledTimes(2);
        const followUp = session.state.transcript.entries.find(
            (entry) => isMessageEntry(entry) && entry.source !== undefined,
        );
        expect(followUp).toMatchObject({ role: 'user', source: { label: 'Submitted in “Sales”' } });
        expect(isMessageEntry(followUp) && followUp.text).toContain('"pick": "Q3"');
    });

    test('asks for approvals in the transcript, and remembers “always”', async () => {
        const asked: ApprovalRequest[] = [];
        const approvals: Pick<AppApprovalConnection, 'requestApproval'> = {
            async requestApproval(request) {
                asked.push(request);
                const decision: ApprovalDecision = {
                    optionId: 'always',
                    outcome: 'allow',
                    scope: {
                        level: 'tool',
                        serverId: request.serverId!,
                        toolName: request.toolName!,
                    },
                };
                return decision;
            },
        };
        const { hub } = make({ approvals, memory: createPermissionMemory() });

        await shown(hub, 'weather');
        await shown(hub, 'weather');
        expect(asked).toHaveLength(1);
        expect(asked[0]).toMatchObject({
            title: 'Let a widget reach https://api.weather.example?',
            toolName: 'network:https://api.weather.example',
            options: [
                expect.objectContaining({ id: 'once' }),
                expect.objectContaining({ id: 'always', scope: 'tool' }),
                expect.objectContaining({ id: 'deny' }),
            ],
        });
        expect(hub.state.widgets.map((widget) => widget.permissions?.connectDomains)).toEqual([
            ['https://api.weather.example'],
            ['https://api.weather.example'],
        ]);
    });

    test('refuses what the user did not answer', async () => {
        const { hub } = make({ approvals: { requestApproval: async () => undefined } });
        await shown(hub, 'weather');
        expect(hub.state.widgets[0].permissions?.connectDomains).toEqual([]);
    });

    test('parts again: no entries, no follow-ups', async () => {
        const { session, hub, sendPrompt, detach } = make();
        detach();
        const { id } = await shown(hub);
        await hub.sendMessage(id as WidgetId, 'Hello?');
        await settle();
        expect(session.state.transcript.entries).toEqual([]);
        expect(sendPrompt).not.toHaveBeenCalled();
    });
});
