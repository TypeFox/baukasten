/**
 * baukasten-ui/agent/session
 *
 * The session layer with no UI attached: the protocol-free connection, the
 * session that holds the conversation beside the agent, the relay that
 * carries it across a process boundary, the application's approvals and
 * services, and the plain-data vocabulary they speak.
 *
 * Its own entry because this half runs beside the agent — typically in an
 * editor's extension host, a Node process — while the components run in the
 * webview. Importing it from `baukasten-ui/agent` drags React, react-dom and
 * every component into that bundle; from here, nothing reachable imports
 * React, a component or a stylesheet. `npm run build` checks that, on the
 * built entry and every chunk it loads (`scripts/check-session-entry.ts`), so
 * a component import slipping into one of these modules fails the build.
 *
 * `baukasten-ui/agent` re-exports all of this, so a webview needs only that
 * entry. Types are structural, so a value from one entry is the other's.
 */

export * from './types';

export { createTranscriptState, transcriptReducer } from './transcript';
export type { TranscriptState, TranscriptAction } from './transcript';

export {
    AGENT_FAILURE_REASONS,
    TURN_STOP_REASONS,
    createPendingRequests,
    isKnownAgentFailureReason,
    isKnownTurnStopReason,
} from './connection';
export type {
    AgentConnection,
    AgentFailureReason,
    AgentMode,
    AgentModes,
    AgentSessionEvent,
    AgentSessionListener,
    AgentStatus,
    AgentTranscriptAction,
    KnownAgentFailureReason,
    KnownTurnStopReason,
    PendingRequestKind,
    PendingRequests,
    TurnStopReason,
} from './connection';

export { createAgentConnection } from './createAgentConnection';
export type {
    AdapterConnection,
    AgentInputRequestOptions,
    AgentReporter,
    AgentRequestOptions,
    AgentTurn,
    CreateAgentConnectionOptions,
} from './createAgentConnection';

export { agentSessionReducer, createAgentSession, createAgentSessionState } from './agentSession';
export type {
    AgentSession,
    AgentSessionState,
    AgentSessionStateListener,
    AgentSessionUpdate,
    ChangeDecisionRecord,
    CreateAgentSessionOptions,
    LocalAgentSession,
    PromptContextProvider,
    SendOptions,
} from './agentSession';

export {
    AGENT_RELAY,
    AGENT_RELAY_VERSION,
    connectToAgent,
    isAgentRelayMessage,
    serveAgentSession,
} from './relay';
export type {
    AgentRelayChannel,
    AgentRelayClosed,
    AgentRelayHello,
    AgentRelayMessage,
    AgentRelayMethod,
    AgentRelayRequest,
    AgentRelayRequests,
    AgentRelayResponse,
    AgentRelayServices,
    AgentRelayState,
    AgentRelayStateMessage,
    AgentRelayUpdate,
    ConnectToAgentOptions,
    RelayedAgentSession,
} from './relay';

export { withAppApprovals } from './appApprovals';
export type { AppApprovalConnection, AppApprovalOptions } from './appApprovals';

export { createServerStore, createSessionChanges, mergeCommandSources } from './services';
export type {
    AgentServices,
    AttachmentPicker,
    CreateSessionChangesOptions,
    PickedAttachment,
    ServerActions,
    ServerService,
    ServerSnapshot,
    ServerStore,
    SessionChangeService,
    SessionChangeStore,
} from './services';

export { toPortableAttachment } from './attachments';

export {
    commandToText,
    isPromptEmpty,
    normalizePrompt,
    promptCommand,
    promptEquals,
    promptMentions,
    promptToText,
    textToPrompt,
} from './prompt';
export type { CommandToTextOptions, PromptToTextOptions } from './prompt';

export { contextFill, hasProtocolMismatch } from './servers';
export type {
    ProtocolMessage,
    ResourceContent,
    ResourceDescriptor,
    ServerDescriptor,
    ServerHealth,
    ToolAvailability,
    ToolDescriptor,
    UsageReadout,
} from './servers';

export { createPermissionMemory } from './permissions';
export type {
    CreatePermissionMemoryOptions,
    PermissionMemory,
    PermissionQuery,
    RememberedDecision,
} from './permissions';
