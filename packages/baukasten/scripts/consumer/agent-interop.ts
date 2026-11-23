/**
 * Compiled against `dist`, the way a consumer sees the package.
 *
 * Every agent entry point ships its own rolled-up declarations, so a type
 * that one entry produces and another consumes exists twice. Structural
 * types survive that; nominal ones (unique-symbol brands, classes with
 * private members) don't, and the library's own tests, which import from
 * source, can't notice. This file passes each adapter's output into the
 * core entry's reducer and back, so a nominal type crossing entries fails
 * the build instead of every consumer's.
 *
 * Run by `npm run check:consumer-types` (part of `npm run build`).
 */
import {
    connectToAgent,
    createPendingRequests,
    createTranscriptState,
    serveAgentConnection,
    serverId,
    textToPrompt,
    transcriptReducer,
    type AgentConnection,
    type AgentRelayChannel,
    type AgentSessionEvent,
    type ApprovalRequest,
    type RequestState,
    type ToolInvocation,
    type TranscriptAction,
} from 'baukasten-ui/agent';
import {
    createAcpConnection,
    toAcpPrompt,
    toApprovalRequest,
    toCommandItems,
    toTranscriptAction,
} from 'baukasten-ui/agent/acp';
import { toRequestState, toToolInvocation } from 'baukasten-ui/agent/mcp';
import { createChannelPair, createMockAgent } from 'baukasten-ui/agent/testing';

const state = createTranscriptState();

// ACP adapter → reducer.
const action: TranscriptAction | null = toTranscriptAction({
    sessionUpdate: 'tool_call',
    toolCallId: 'call_1',
    title: 'Reading a file',
    kind: 'read',
    status: 'pending',
});
if (action) transcriptReducer(state, action);

const approval: ApprovalRequest = toApprovalRequest(
    {
        sessionId: 's',
        toolCall: { toolCallId: 'call_1' },
        options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
    },
    1,
    { serverId: serverId('agent') },
);
transcriptReducer(state, { type: 'agent/approval', request: approval });

// ACP adapter → the core entry's session events, as a connection reports them.
export const events: readonly AgentSessionEvent[] = [
    { type: 'transcript', action: { type: 'agent/approval', request: approval } },
    {
        type: 'commands',
        commands: toCommandItems({
            sessionUpdate: 'available_commands_update',
            availableCommands: [{ name: 'init', description: 'Set up' }],
        }),
    },
];
createPendingRequests<ApprovalRequest>().add(approval.id, approval);

// The ACP entry's connection is the core entry's AgentConnection, so a UI typed
// against the core entry drives it — and a ServerId minted by the core entry
// configures it.
export const connection: AgentConnection = createAcpConnection({
    port: {
        prompt: async () => ({ stopReason: 'end_turn' }),
        cancel: () => undefined,
    },
    serverId: serverId('agent'),
});
connection.subscribe((event: AgentSessionEvent) => {
    if (event.type === 'transcript') transcriptReducer(state, event.action);
});
void connection.sendPrompt(textToPrompt('Hello'), []);

// The ACP entry's connection, served across a channel the testing entry made
// by the core entry's host half, and driven by its view half.
const pair = createChannelPair();
const hostEnd: AgentRelayChannel = pair.host;
export const stopServing: () => void = serveAgentConnection(connection, hostEnd);
export const relayed: Promise<AgentConnection> = connectToAgent(pair.view);

// A prompt the core entry built, as the ACP entry sends it.
export const blocks = toAcpPrompt(textToPrompt('Hello'), []);

// MCP adapter → reducer, with a ServerId minted by the core entry.
const tool: ToolInvocation = toToolInvocation(
    { name: 'read', inputSchema: { type: 'object' } },
    { correlationId: 'c1', serverId: serverId('files') },
);
transcriptReducer(state, { type: 'agent/tool-call', tool });

// A RequestState made by the MCP entry, typed by the core entry.
export const sealed: RequestState | undefined = toRequestState({
    resultType: 'input_required',
    requestState: 'opaque',
});

// The testing entry dispatches into the core entry's reducer.
createMockAgent([], { dispatch: (next: TranscriptAction) => transcriptReducer(state, next) });
