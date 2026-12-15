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
    createAgentConnection,
    createPendingRequests,
    createSessionChanges,
    createAgentSession,
    createTranscriptState,
    serveAgentSession,
    serverId,
    textToPrompt,
    transcriptReducer,
    withAppApprovals,
    type AgentConnection,
    type AgentRelayChannel,
    type AgentServices,
    type AgentSession,
    type AgentSessionEvent,
    type ApprovalRequest,
    type FileChange,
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
    type AcpPort,
} from 'baukasten-ui/agent/acp';
import { createAcpAgent, spawnAcpAgent, type AcpMcpServer } from 'baukasten-ui/agent/acp/node';
import { toRequestState, toToolInvocation } from 'baukasten-ui/agent/mcp';
import * as session from 'baukasten-ui/agent/session';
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

// An edit's permission, mapped by the ACP entry, carries the core entry's change.
export const edit: FileChange | undefined = approval.change;

// A changes store made by the core entry is fed by the ACP entry's connection.
const changes = createSessionChanges();

// The ACP entry's connection is the core entry's AgentConnection, so a UI typed
// against the core entry drives it — and a ServerId minted by the core entry
// configures it.
export const connection: AgentConnection = createAcpConnection({
    changes,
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
// The application's approvals are composed onto it by the core entry, and its
// services served beside it.
export const withApprovals: AgentConnection = withAppApprovals(connection);
export const hostSession: AgentSession = createAgentSession(withApprovals, {
    services: { changes },
});
export const stopServing: () => void = serveAgentSession(hostSession, hostEnd);
export const relayed: Promise<AgentSession> = connectToAgent(pair.view);
export const relayedServices: Promise<AgentServices> = connectToAgent(pair.addView()).then(
    (view) => view.services,
);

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

// The session entry, the React-free half a host imports, and the core entry
// are the same layer twice over: each one's values fit the other's types.
const sessionChanges: session.SessionChangeStore = session.createSessionChanges();
export const fromSessionChanges: AgentConnection = createAcpConnection({
    changes: sessionChanges,
    port: {
        prompt: async () => ({ stopReason: 'end_turn' }),
        cancel: () => undefined,
    },
    serverId: session.serverId('agent'),
});
// The host holds, by the session entry, a session over a connection the core
// entry typed, and serves it …
const sessionPair = createChannelPair();
export const sessionHost: session.LocalAgentSession = session.createAgentSession(withApprovals, {
    services: { changes } satisfies AgentServices,
});
export const stopSessionServing: () => void = session.serveAgentSession(
    sessionHost,
    sessionPair.host,
);
// … and the core entry's view is a session the session entry's types take.
export const sessionApprovals: AgentConnection = session.withAppApprovals(connection);
export const sessionRelayed: Promise<session.AgentSession> = connectToAgent(sessionPair.view);
export const sessionReplayed: session.AgentSessionState = session.agentSessionReducer(
    hostSession.state,
    { type: 'turn-start' },
);
export const sessionEvent: session.AgentSessionEvent = events[0];
export const coreAction: TranscriptAction = { type: 'agent/approval', request: approval };
transcriptReducer(session.createTranscriptState(), coreAction);
session.transcriptReducer(state, coreAction);
export const sessionPrompt: session.PromptValue = textToPrompt('Hello');
export const sessionBlocks = toAcpPrompt(session.textToPrompt('Hello'), []);

// The Node entry's launcher takes the ACP entry's connection as its session,
// and hands back a port that entry's connection sends through …
const launched = createAcpConnection({ port: () => undefined, agent: 'Agent' });
const tools: AcpMcpServer = { type: 'http', name: 'tools', url: 'http://127.0.0.1', headers: [] };
export const launchedPort: Promise<AcpPort> = spawnAcpAgent({
    command: { label: 'Agent', command: 'agent' },
    cwd: '/',
    session: launched,
    mcpServers: [tools],
}).then((agent) => agent.port);
// … and its own connection is the core entry's, held and served by the session entry.
const nodeAgent = createAcpAgent({ command: { label: 'Agent', command: 'agent' }, cwd: '/' });
export const nodeConnection: AgentConnection = nodeAgent.connection;
export const stopNodeServing: () => void = session.serveAgentSession(
    session.createAgentSession(session.withAppApprovals(nodeAgent.connection)),
    createChannelPair().host,
);

// An application's own adapter: made in the host from the session entry, with
// another adapter's requests, and used by the core entry's session and UI.
const adapted: AgentConnection = session.createAgentConnection({
    agent: 'Helper',
    async prompt(prompt, attachments, turn) {
        const first: FileChange | undefined = undefined;
        turn.report({ type: 'agent/message-chunk', text: `${prompt.length}${attachments.length}` });
        const decision = await turn.requestApproval(
            { ...approval, change: first },
            { signal: turn.signal },
        );
        return decision?.outcome === 'allow' ? 'done' : 'refusal';
    },
});
export const adaptedSession: AgentSession = createAgentSession(withAppApprovals(adapted));
export const sameFactory: typeof session.createAgentConnection = createAgentConnection;
