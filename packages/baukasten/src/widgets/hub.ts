/**
 * baukasten-ui/widgets/hub
 *
 * The widgets' state and logic with no UI attached: the hub that holds every
 * widget beside the agent, the renderer stores, the relay that serves the hub
 * to views, the agent's tools, and the session integration. For an extension
 * host or a web server — and for a page that runs its hub itself.
 *
 * Nothing reachable from here imports React, a component, a stylesheet or a
 * Node builtin: `npm run build` checks the built entry and every chunk it
 * loads (`scripts/check-session-entry.ts`).
 */

export * from './types';

export { createWidgetHubState, findWidget, widgetHubReducer } from './hubState';
export type { WidgetHubUpdate } from './hubState';

export { createWidgetHub } from './createWidgetHub';
export type {
    CreateWidgetHubOptions,
    HostAction,
    HubActionContext,
    HubHostAction,
    LoadedRenderer,
    ShowWidgetInput,
    ShowWidgetOptions,
    ShowWidgetResult,
    ViewHostAction,
    WidgetHub,
    WidgetHubLimits,
    WidgetHubListener,
    WidgetHubView,
} from './createWidgetHub';

export { RENDERER_ID, combineRendererStores, createMemoryRendererStore } from './store';
export type { MemoryRendererStoreOptions, RendererStore } from './store';

export {
    KIND_IMPORTS,
    libraryClosure,
    prepareRenderer,
    readImports,
    renderersLibraries,
    sucraseTranspiler,
} from './transpile';
export type { PreparedRenderer, RendererTranspiler } from './transpile';

export {
    WidgetValidationError,
    assertJson,
    assertMatchesSchema,
    jsonBytes,
    validateAgainstSchema,
} from './schema';

export {
    WIDGET_RELAY,
    WIDGET_RELAY_VERSION,
    connectToWidgetHub,
    isWidgetRelayMessage,
    serveWidgetHub,
} from './relay';
export type {
    ConnectToWidgetHubOptions,
    RelayedWidgetHub,
    WidgetRelayChannel,
    WidgetRelayMessage,
    WidgetRelayMethod,
    WidgetRelayRequests,
} from './relay';

export { widgetTools } from './tools';
export type { WidgetToolsOptions } from './tools';
export type {
    McpResourceDefinition,
    McpToolCallContext,
    McpToolContent,
    McpToolDefinition,
    McpToolResult,
    McpToolSet,
} from './toolSet';

export {
    INSTRUCTIONS_LIMIT,
    WIDGET_GUIDE_URI,
    widgetGuide,
    widgetInstructions,
} from './instructions';
export { BAUKASTEN_CORE_REFERENCE } from './coreReference';
export type { WidgetTeachingInput } from './instructions';

export { createMockWidgetHub, mockRenderer } from './testing';
export type { MockRenderer, MockWidgetHubOptions } from './testing';

export { WIDGET_ENTRY_KIND, attachWidgetHub, widgetPermissionQuery } from './attachWidgetHub';
export type { AttachWidgetHubOptions, WidgetEntryData, WidgetHubSession } from './attachWidgetHub';

export {
    JSON_RPC_INTERNAL_ERROR,
    JSON_RPC_INVALID_PARAMS,
    JSON_RPC_METHOD_NOT_FOUND,
    MCP_APPS_PROTOCOL_VERSION,
    SUBMIT_TOOL,
    WIDGET_ERROR_LOGGER,
    actionOfTool,
    actionTool,
} from './mcpApps';
export type * from './mcpApps';
