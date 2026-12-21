/**
 * The slice of MCP Apps the view and the frame speak to each other.
 *
 * MCP Apps (SEP-1865) is the MCP extension for UI in sandboxed frames: JSON-RPC
 * over `postMessage` between a host (here, the view) and the UI inside the
 * frame (here, the runtime). Both halves are ours, so the types are written
 * by hand from the specification, as the ACP adapter's are, and checked
 * against `@modelcontextprotocol/ext-apps` by `mcpApps.conformance.test.ts`.
 * Applications get no runtime dependency.
 *
 * What MCP Apps has no message for — delivering the renderer's code, its
 * libraries and its CSP, and the runtime saying it rendered — is a pair of
 * namespaced methods, `baukasten/load` and `baukasten/rendered`.
 *
 * Pinned: the stable specification of 2026-01-26, plus the draft's view
 * state (`ui/set-view-state`, `hostContext.viewState`).
 */

export const MCP_APPS_PROTOCOL_VERSION = '2026-01-26';

// ─── JSON-RPC ───────────────────────────────────────────────────────────────

export type JsonRpcId = string | number;

export interface JsonRpcRequest<M extends string = string, P = unknown> {
    readonly jsonrpc: '2.0';
    readonly id: JsonRpcId;
    readonly method: M;
    readonly params?: P;
}

export interface JsonRpcNotification<M extends string = string, P = unknown> {
    readonly jsonrpc: '2.0';
    readonly method: M;
    readonly params?: P;
}

export interface JsonRpcError {
    readonly code: number;
    readonly message: string;
    readonly data?: unknown;
}

export type JsonRpcResponse =
    | { readonly jsonrpc: '2.0'; readonly id: JsonRpcId; readonly result: unknown }
    | { readonly jsonrpc: '2.0'; readonly id: JsonRpcId; readonly error: JsonRpcError };

export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;

export const JSON_RPC_METHOD_NOT_FOUND = -32601;
export const JSON_RPC_INVALID_PARAMS = -32602;
export const JSON_RPC_INTERNAL_ERROR = -32603;

// ─── Shared pieces ──────────────────────────────────────────────────────────

export interface McpAppsImplementation {
    readonly name: string;
    readonly version: string;
    readonly title?: string;
}

export type McpAppsContentBlock =
    | { readonly type: 'text'; readonly text: string }
    | { readonly type: 'image'; readonly data: string; readonly mimeType: string };

/** MCP's `CallToolResult`. */
export interface McpAppsCallToolResult {
    readonly content: readonly McpAppsContentBlock[];
    readonly structuredContent?: { readonly [key: string]: unknown };
    readonly isError?: boolean;
}

/** The modes MCP Apps names. This host offers inline and fullscreen; never pip. */
export type McpAppsDisplayMode = 'inline' | 'fullscreen' | 'pip';

export type McpAppsTheme = 'light' | 'dark';

export interface McpAppsResourceCsp {
    readonly connectDomains?: readonly string[];
    readonly resourceDomains?: readonly string[];
    readonly frameDomains?: readonly string[];
    readonly baseUriDomains?: readonly string[];
}

/**
 * The host's environment, as the frame is told it.
 *
 * `styles.variables` carries MCP Apps' standard variables mapped from the
 * theme, and the library's own `--bk-*` tokens beside them: a renderer
 * written for this host styles with those.
 */
export interface McpAppsHostContext {
    readonly theme?: McpAppsTheme;
    readonly styles?: {
        readonly variables?: { readonly [name: string]: string | undefined };
    };
    readonly displayMode?: McpAppsDisplayMode;
    readonly availableDisplayModes?: readonly McpAppsDisplayMode[];
    readonly containerDimensions?: { readonly maxHeight?: number; readonly maxWidth?: number };
    readonly locale?: string;
    readonly timeZone?: string;
    readonly platform?: 'web' | 'desktop' | 'mobile';
    /** Draft: what `ui/set-view-state` saved for this view, or `null`. Only in `ui/initialize`'s result. */
    readonly viewState?: { readonly [key: string]: unknown } | null;
    /** This host's addition: the kind of theme, which `theme` can only say as light or dark. */
    readonly 'baukasten/themeKind'?: 'light' | 'dark' | 'high-contrast';
}

export interface McpAppsHostCapabilities {
    readonly openLinks?: { readonly [key: string]: never };
    readonly serverTools?: { readonly listChanged?: boolean };
    readonly logging?: { readonly [key: string]: never };
    readonly sandbox?: { readonly csp?: McpAppsResourceCsp };
    readonly updateModelContext?: {
        readonly text?: { readonly [key: string]: never };
        readonly structuredContent?: { readonly [key: string]: never };
    };
    readonly message?: { readonly text?: { readonly [key: string]: never } };
    /** Draft. */
    readonly viewState?: { readonly maxBytes: number; readonly readOnly?: boolean };
}

// ─── Frame → view ───────────────────────────────────────────────────────────

export interface McpAppsInitializeParams {
    readonly appInfo: McpAppsImplementation;
    readonly appCapabilities: { readonly availableDisplayModes?: readonly McpAppsDisplayMode[] };
    readonly protocolVersion: string;
}

export interface McpAppsInitializeResult {
    readonly protocolVersion: string;
    readonly hostInfo: McpAppsImplementation;
    readonly hostCapabilities: McpAppsHostCapabilities;
    readonly hostContext: McpAppsHostContext;
}

export interface McpAppsCallToolParams {
    readonly name: string;
    readonly arguments?: { readonly [key: string]: unknown };
}

export interface McpAppsMessageParams {
    readonly role: 'user';
    readonly content: readonly McpAppsContentBlock[];
}

export interface McpAppsUpdateModelContextParams {
    readonly content?: readonly McpAppsContentBlock[];
    readonly structuredContent?: { readonly [key: string]: unknown };
}

/** Draft. `null` clears what was saved. */
export interface McpAppsSetViewStateParams {
    readonly state: { readonly [key: string]: unknown } | null;
}

export interface McpAppsSizeChangedParams {
    readonly width?: number;
    readonly height?: number;
}

export interface McpAppsLoggingMessageParams {
    readonly level:
        'debug' | 'info' | 'notice' | 'warning' | 'error' | 'critical' | 'alert' | 'emergency';
    readonly logger?: string;
    readonly data: unknown;
}

/** Requests the frame sends, with the result each is answered with. */
export interface McpAppsFrameRequests {
    readonly 'ui/initialize': {
        readonly params: McpAppsInitializeParams;
        readonly result: McpAppsInitializeResult;
    };
    readonly 'tools/call': {
        readonly params: McpAppsCallToolParams;
        readonly result: McpAppsCallToolResult;
    };
    readonly 'ui/message': {
        readonly params: McpAppsMessageParams;
        readonly result: { readonly isError?: boolean };
    };
    readonly 'ui/update-model-context': {
        readonly params: McpAppsUpdateModelContextParams;
        readonly result: { readonly [key: string]: never };
    };
    readonly 'ui/set-view-state': {
        readonly params: McpAppsSetViewStateParams;
        readonly result: { readonly [key: string]: never };
    };
    readonly 'ui/open-link': {
        readonly params: { readonly url: string };
        readonly result: { readonly isError?: boolean };
    };
    readonly 'ui/request-display-mode': {
        readonly params: { readonly mode: McpAppsDisplayMode };
        readonly result: { readonly mode: McpAppsDisplayMode };
    };
}

/** Notifications the frame sends. */
export interface McpAppsFrameNotifications {
    readonly 'ui/notifications/initialized': { readonly [key: string]: never } | undefined;
    readonly 'ui/notifications/size-changed': McpAppsSizeChangedParams;
    readonly 'notifications/message': McpAppsLoggingMessageParams;
    /** Ours: the renderer mounted with its first data. */
    readonly 'baukasten/rendered': { readonly [key: string]: never } | undefined;
    /** Ours: focus entered or left the frame, which the host cannot see across origins. */
    readonly 'baukasten/focus': { readonly focused: boolean };
    /** Ours: a key the widget left alone that may be a host shortcut. */
    readonly 'baukasten/key': WidgetKeyParams;
}

export interface WidgetKeyParams {
    readonly key: string;
    readonly code: string;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly altKey: boolean;
    readonly shiftKey: boolean;
    readonly repeat: boolean;
}

// ─── View → frame ───────────────────────────────────────────────────────────

/** How one library reaches the frame: a URL it imports, or a module posted as a `Blob`. */
export type WidgetLibrarySource = { readonly url: string } | { readonly blob: Blob };

/**
 * Ours, modelled on `ui/notifications/sandbox-resource-ready`: what the
 * runtime needs to run the renderer. Sent after `initialized`, before the
 * first `tool-input`. Not JSON: a library may be a `Blob`.
 */
export interface WidgetLoadParams {
    readonly widgetId: string;
    readonly kind: 'dom' | 'react';
    readonly code: string;
    /** By specifier, exactly the libraries the renderer may import. */
    readonly libraries: { readonly [specifier: string]: WidgetLibrarySource };
    /** What the per-widget CSP allows, beyond the frame's own. */
    readonly csp: {
        readonly connectDomains: readonly string[];
        readonly resourceDomains: readonly string[];
    };
    /** The host actions it may call, by name. */
    readonly actions: readonly string[];
}

/**
 * The tool call's arguments, sent once the frame is initialized and again
 * on every `update_widget`: the runtime reads `data`.
 */
export interface McpAppsToolInputParams {
    readonly arguments?: { readonly [key: string]: unknown };
}

/** Notifications the view sends. */
export interface McpAppsViewNotifications {
    readonly 'ui/notifications/tool-input': McpAppsToolInputParams;
    readonly 'ui/notifications/tool-cancelled': { readonly reason?: string };
    readonly 'ui/notifications/host-context-changed': McpAppsHostContext;
    readonly 'baukasten/load': WidgetLoadParams;
}

/** Requests the view sends. */
export interface McpAppsViewRequests {
    readonly 'ui/resource-teardown': {
        readonly params: { readonly [key: string]: never };
        readonly result: { readonly [key: string]: never };
    };
}

// ─── Tool names ─────────────────────────────────────────────────────────────

/** The tool a widget's `ctx.submit` calls. Never shown to the model. */
export const SUBMIT_TOOL = 'widget.submit';

/** The tool a widget's `ctx.actions[name]` calls. Never shown to the model. */
export function actionTool(name: string): string {
    return `action.${name}`;
}

/** The action a tool name calls, or `undefined` for one that is not an action. */
export function actionOfTool(tool: string): string | undefined {
    return tool.startsWith('action.') ? tool.slice('action.'.length) : undefined;
}

/** The logger a runtime's error reports carry, so a view tells them from logs. */
export const WIDGET_ERROR_LOGGER = 'baukasten/widget-error';
