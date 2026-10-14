/**
 * baukasten-ui/agent/mcp
 *
 * Maps MCP `2026-07-28` onto the library's own types.
 *
 * Nested in its own subpath so a protocol revision touches one place and
 * tree-shakes away entirely for anyone not speaking MCP. Nothing in the
 * component layer imports this; the dependency runs one way only.
 */

export {
    MCP_PROTOCOL_VERSION,
    McpProtocolVersionError,
    UNSUPPORTED_PROTOCOL_VERSION,
    assertProtocolVersion,
    declaredClientCapabilities,
} from './protocol';

export type {
    McpCacheable,
    McpCallToolResult,
    McpClientCapabilityOptions,
    McpCompleteResult,
    McpCompletionReference,
    McpCompletionRequest,
    McpCompletionResult,
    McpElicitRequest,
    McpIcon,
    McpInputRequest,
    McpInputRequiredResult,
    McpInputResponse,
    McpOtherInputRequest,
    McpListPromptsResult,
    McpListResourcesResult,
    McpListResourceTemplatesResult,
    McpPort,
    McpPrompt,
    McpPromptArgument,
    McpProtocolError,
    McpResource,
    McpResourceTemplate,
    McpRetryParams,
    McpTool,
} from './protocol';

export {
    isInputRequired,
    needsUserInput,
    toCommandItem,
    toExecutionError,
    toInputRequests,
    toMentionItem,
    toProtocolError,
    toRequestState,
    toRetryParams,
    toTemplateMentionItem,
    toToolInvocation,
    toToolOutput,
    toToolResult,
    toVersionError,
} from './map';

export type { ToolInvocationContext } from './map';

export { createCommandSource, createMentionSource } from './sources';
export type { McpSourceOptions } from './sources';
