import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Approval } from '../components/Approval';
import { Transcript } from '../components/Transcript';
import { defaultRenderers } from '../components/defaultRenderers';
import { mergeRenderers } from '../renderers';
import { createTranscriptState, transcriptReducer, type TranscriptState } from '../transcript';
import { pendingApprovals } from '../transcriptView';
import { isMessageEntry, type ApprovalDecision } from '../types';
import { toApprovalRequest, toPermissionResponse, toTranscriptAction } from './map';
import type {
    AcpRequestPermission,
    AcpRequestPermissionResponse,
    AcpSessionUpdate,
} from './protocol';

/**
 * One whole ACP turn, from the wire to the screen and back.
 *
 * Everything here is the real thing — adapter, reducer, components — except the
 * connection, which is a few lines standing in for the JSON-RPC layer. The
 * messages are the specification's own examples (kb: ACP v1 Tool Calls,
 * Prompt Turn), so this is what a conforming agent actually sends.
 *
 * It exists because each mapping was tested alone and every bug that mattered
 * lived between them: output dropped before it reached the card, a second
 * permission request that could never be answered, an approval with no title.
 */
function createClient() {
    let state: TranscriptState = createTranscriptState();
    const replies = new Map<number, AcpRequestPermissionResponse>();

    // What the JSON-RPC layer would do: send one response per request id, ever.
    const reply = (id: number, response: AcpRequestPermissionResponse) => {
        if (replies.has(id)) throw new Error(`request ${id} answered twice`);
        replies.set(id, response);
    };

    return {
        replies,
        get state() {
            return state;
        },
        notify(update: AcpSessionUpdate) {
            const action = toTranscriptAction(update);
            if (action) state = transcriptReducer(state, action);
        },
        requestPermission(id: number, params: AcpRequestPermission) {
            state = transcriptReducer(state, {
                type: 'agent/approval',
                request: toApprovalRequest(params, id),
            });
        },
        decide(requestId: string, decision: ApprovalDecision) {
            state = transcriptReducer(state, { type: 'approval/resolve', id: requestId, decision });
            reply(Number(requestId), toPermissionResponse(decision));
        },
        /** `session/cancel`: every open request MUST still be answered. */
        cancel() {
            for (const approval of pendingApprovals(state.entries)) {
                reply(Number(approval.request.id), toPermissionResponse('cancelled'));
                state = transcriptReducer(state, {
                    type: 'approval/withdraw',
                    id: approval.request.id,
                });
            }
        },
    };
}

const allowOrReject = [
    { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
    { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
] as const;

describe('a whole ACP turn', () => {
    it('shows what the user needs and answers every request exactly once', () => {
        const client = createClient();
        const view = () => (
            <Transcript
                entries={client.state.entries}
                renderers={mergeRenderers(defaultRenderers(), {
                    approval: ({ entry }) => (
                        <Approval
                            entry={entry}
                            keyboard={false}
                            onDecide={(decision) => client.decide(entry.request.id, decision)}
                        />
                    ),
                })}
            />
        );

        client.notify({
            sessionUpdate: 'user_message_chunk',
            content: { type: 'text', text: 'Turn on debug mode.' },
        });
        // An image opening the agent's reply has no place in a message; it must
        // not become an empty one.
        client.notify({
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'image', data: 'AAAA', mimeType: 'image/png' },
        });
        client.notify({
            sessionUpdate: 'plan',
            entries: [
                { content: 'Read the config', priority: 'high', status: 'in_progress' },
                { content: 'Enable debug', priority: 'medium', status: 'pending' },
            ],
        });
        client.notify({
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: 'Reading the configuration.' },
        });
        client.notify({
            sessionUpdate: 'tool_call',
            toolCallId: 'call_001',
            name: 'read_file',
            title: 'Reading configuration file',
            kind: 'read',
            status: 'pending',
            rawInput: { path: 'config.json' },
        });

        // The spec's own permission request: the tool call is nothing but its id.
        client.requestPermission(5, {
            sessionId: 'sess_abc123def456',
            toolCall: { toolCallId: 'call_001' },
            options: allowOrReject,
        });

        const { rerender } = render(view());

        // The card says what it is about, taken from the call.
        const allow = screen.getByRole('button', { name: /Allow once/ });
        const card = within(allow.closest('[data-severity]') as HTMLElement);
        expect(card.getByText('Reading configuration file')).toBeInTheDocument();
        expect(card.getByText(/config\.json/)).toBeInTheDocument();

        fireEvent.click(allow);
        rerender(view());

        client.notify({
            sessionUpdate: 'tool_call_update',
            toolCallId: 'call_001',
            status: 'completed',
            content: [
                {
                    type: 'content',
                    content: { type: 'text', text: 'Found 3 configuration files...' },
                },
            ],
        });
        client.notify({
            sessionUpdate: 'tool_call',
            toolCallId: 'call_002',
            title: 'Writing configuration file',
            kind: 'edit',
            status: 'in_progress',
        });
        client.notify({
            sessionUpdate: 'tool_call_update',
            toolCallId: 'call_002',
            status: 'failed',
            content: [
                { type: 'content', content: { type: 'text', text: 'EACCES: permission denied' } },
            ],
        });

        // Two more questions: a new call, and a second one about the first call.
        client.notify({
            sessionUpdate: 'tool_call',
            toolCallId: 'call_003',
            title: 'Retry with sudo',
            kind: 'execute',
            status: 'pending',
        });
        client.requestPermission(6, {
            sessionId: 'sess_abc123def456',
            toolCall: { toolCallId: 'call_003' },
            options: allowOrReject,
        });
        client.requestPermission(7, {
            sessionId: 'sess_abc123def456',
            toolCall: { toolCallId: 'call_001' },
            options: allowOrReject,
        });
        rerender(view());

        // Tool output and the failure's own reason reach the screen.
        const reading = screen
            .getAllByText('Reading configuration file')[0]
            .closest('[data-status]');
        fireEvent.click(within(reading as HTMLElement).getByRole('button'));
        expect(screen.getByText('Found 3 configuration files...')).toBeInTheDocument();
        expect(screen.getByText('EACCES: permission denied')).toBeInTheDocument();

        // Both new questions are open, the second about call_001 included.
        expect(pendingApprovals(client.state.entries).map((entry) => entry.request.id)).toEqual([
            '6',
            '7',
        ]);

        // Exactly one message bubble per real message; the image made none.
        expect(client.state.entries.filter(isMessageEntry)).toHaveLength(2);

        client.cancel();
        // Nothing is left open, so a second cancel has nothing to answer —
        // `reply` throws on a second answer to the same request.
        expect(pendingApprovals(client.state.entries)).toEqual([]);
        expect(() => client.cancel()).not.toThrow();

        expect(Object.fromEntries(client.replies)).toEqual({
            5: { outcome: { outcome: 'selected', optionId: 'allow-once' } },
            6: { outcome: { outcome: 'cancelled' } },
            7: { outcome: { outcome: 'cancelled' } },
        });
    });
});
