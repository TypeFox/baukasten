/**
 * baukasten-ui/agent/acp
 *
 * Maps ACP onto the library's own types — the same types the MCP adapter
 * targets, which is the point of it existing.
 *
 * In its own subpath so it tree-shakes away for anyone not speaking ACP.
 * Nothing in the component layer imports this; the dependency runs one way.
 */

export {
    acpPermissionOutcome,
    toApprovalRequest,
    toPermissionResponse,
    toText,
    toToolKind,
    toToolStatus,
} from './map';
export {
    elicitationToolCall,
    toCommandItems,
    toInputRequest,
    toSessionChanges,
    toToolOutput,
    toTranscriptAction,
    toUsageReadout,
} from './map';
export type { AcpMapOptions } from './map';

export { toAcpPrompt } from './prompt';
export type { AcpAttachmentContents, AcpMentionContents, AcpPromptOptions } from './prompt';

export { createAcpConnection, toAgentModes, toTurnStopReason } from './connection';
export type { AcpConnection, AcpConnectionOptions, AcpPort } from './connection';

export {
    isAcpAvailableCommands,
    isAcpCurrentMode,
    isAcpDiff,
    isAcpEmbeddedResource,
    isAcpFormElicitation,
    isAcpImage,
    isAcpMessageChunk,
    isAcpPlan,
    isAcpResourceLink,
    isAcpTextContent,
    isAcpToolCall,
    isAcpToolCallProgress,
    isAcpToolContent,
    isAcpUrlElicitation,
    isAcpUsage,
} from './protocol';

export type {
    AcpAudioContent,
    AcpAvailableCommand,
    AcpAvailableCommandsUpdate,
    AcpBlobResourceContents,
    AcpCancelNotification,
    AcpContentBlock,
    AcpContentToolCallContent,
    AcpCost,
    AcpCurrentModeUpdate,
    AcpDiffContent,
    AcpElicitation,
    AcpElicitationResponse,
    AcpElicitationScope,
    AcpEmbeddedResourceContent,
    AcpFormElicitation,
    AcpImageContent,
    AcpMessageChunkUpdate,
    AcpNewSessionResponse,
    AcpOtherContent,
    AcpOtherToolCallContent,
    AcpUnknownElicitation,
    AcpUnknownUpdate,
    AcpPermissionOption,
    AcpPermissionOptionKind,
    AcpPlanEntry,
    AcpPlanEntryPriority,
    AcpPlanEntryStatus,
    AcpPlanUpdate,
    AcpPromptCapabilities,
    AcpPromptContentBlock,
    AcpPromptRequest,
    AcpPromptResource,
    AcpPromptResourceLink,
    AcpPromptResponse,
    AcpRequestPermission,
    AcpRequestPermissionResponse,
    AcpResourceLinkContent,
    AcpSessionMode,
    AcpSessionModeState,
    AcpSessionNotification,
    AcpSessionUpdate,
    AcpSetSessionModeRequest,
    AcpStopReason,
    AcpTextContent,
    AcpTextResourceContents,
    AcpToolCallContent,
    AcpToolCallKind,
    AcpToolCallLocation,
    AcpToolCallProgressUpdate,
    AcpToolCallStatus,
    AcpToolCallUpdate,
    AcpUrlElicitation,
    AcpUsageUpdate,
} from './protocol';
