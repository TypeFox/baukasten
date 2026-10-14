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
    createTranscriptState,
    serverId,
    transcriptReducer,
    type ApprovalRequest,
    type RequestState,
    type ToolInvocation,
    type TranscriptAction,
} from 'baukasten-ui/agent';
import { toApprovalRequest, toTranscriptAction } from 'baukasten-ui/agent/acp';
import { toRequestState, toToolInvocation } from 'baukasten-ui/agent/mcp';
import { createMockAgent } from 'baukasten-ui/agent/testing';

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
