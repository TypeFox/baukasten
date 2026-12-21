/**
 * `baukasten-ui/widgets/node`: the widgets' parts that run in Node — serving
 * the runtime page and the application's libraries from a second origin,
 * keeping renderers as files, serving tool sets to an agent, and fetching
 * for a widget with the application's credentials.
 *
 * The only widgets entry that may import `node:*` builtins and
 * `@modelcontextprotocol/sdk` (an optional peer, for tools over HTTP);
 * `scripts/check-node-imports.ts` holds every other entry to that.
 */

export {
    serveWidgetRuntime,
    widgetRuntimeHandler,
    type ServeWidgetRuntimeOptions,
    type WidgetRuntimeHandler,
    type WidgetRuntimeHandlerOptions,
    type WidgetRuntimeServer,
} from './serveRuntime';
export { baseCsp, type BaseCspOptions } from '../csp';
export { createFileRendererStore, type FileRendererStoreOptions } from './fileStore';
export {
    serveTools,
    type ServedTools,
    type ServeToolsOptions,
    type ToolServerDeclaration,
    type ToolServerSetup,
    type ToolTransport,
} from './serveTools';
export {
    bindToolsOverAcp,
    McpBindingError,
    MCP_OVER_ACP_VERSION,
    type AcpServerDeclaration,
    type AcpToolBinding,
} from './mcpOverAcp';
export { serveToolsOverHttp, type HttpToolClient, type HttpToolEndpoint } from './mcpHttp';
export {
    proxyFetchAction,
    type ProxyFetchArgs,
    type ProxyFetchOptions,
    type ProxyFetchResult,
} from './proxyFetch';
