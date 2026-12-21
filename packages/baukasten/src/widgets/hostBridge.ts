/**
 * The view's half of the bridge to one widget's frame.
 *
 * Answers the runtime's MCP Apps requests: the handshake, then the renderer,
 * its libraries, its CSP and its data; then what the renderer asks through
 * `ctx` — a submit, an action, a message, context, view state, a link, a
 * display mode — each checked by the hub before anything happens. Reports
 * what the frame says about itself (rendered, an error, its size) to the hub.
 *
 * React-free: `WidgetFrame` drives it. Accepts a message only when it comes
 * from the frame's own window, and posts to the frame with `'*'` — an opaque
 * frame's origin is `'null'` — so nothing it posts carries a secret.
 */

import type { WidgetHubView } from './createWidgetHub';
import {
    JSON_RPC_INVALID_PARAMS,
    MCP_APPS_PROTOCOL_VERSION,
    SUBMIT_TOOL,
    WIDGET_ERROR_LOGGER,
    actionOfTool,
    type McpAppsCallToolParams,
    type McpAppsCallToolResult,
    type McpAppsDisplayMode,
    type McpAppsHostContext,
    type McpAppsInitializeResult,
    type McpAppsLoggingMessageParams,
    type McpAppsMessageParams,
    type McpAppsSetViewStateParams,
    type McpAppsSizeChangedParams,
    type McpAppsUpdateModelContextParams,
    type WidgetKeyParams,
    type WidgetLibrarySource,
    type WidgetLoadParams,
} from './mcpApps';
import { findWidget } from './hubState';
import { createRpcPeer, RpcError, type RpcPeer } from './rpc';
import { renderersLibraries } from './transpile';
import type { WidgetError, WidgetErrorPhase, WidgetId } from './types';

/**
 * How a library reaches a frame.
 *
 * - `url`: the frame imports it, which needs the URL's origin in the runtime's
 *   base CSP and `Access-Control-Allow-Origin: *` on the response.
 * - `load`: the view calls it once and posts the module into every frame as
 *   a `Blob`. Chrome doesn't HTTP-cache resources for opaque frames, so this
 *   is the faster path for anything large.
 */
export type WidgetLibrary =
    { readonly url: string } | { readonly load: () => Promise<Blob | string> };

/** The view's libraries, by the specifier a renderer imports. */
export type WidgetLibraries = Readonly<Record<string, WidgetLibrary>>;

/** What a view action's handler is told about its caller. */
export interface ViewActionContext {
    readonly widgetId: WidgetId;
    readonly rendererId: string;
}

/** A host action whose handler runs in the view. Its arguments arrive checked and approved. */
export type ViewActionHandler = (args: unknown, context: ViewActionContext) => unknown;

export interface WidgetBridgeOptions {
    readonly iframe: HTMLIFrameElement;
    readonly hub: WidgetHubView;
    readonly widgetId: WidgetId;
    readonly libraries: WidgetLibraries;
    readonly viewActions?: Readonly<Record<string, ViewActionHandler>>;
    /** The environment the frame starts in: theme, display mode, sizes. */
    readonly hostContext: () => McpAppsHostContext;
    /** The content height the frame reported. */
    readonly onSize?: (height: number) => void;
    /** Changes the display mode; resolves with the mode it is in now. @default stays inline */
    readonly requestDisplayMode?: (
        mode: 'inline' | 'fullscreen',
    ) => Promise<'inline' | 'fullscreen'> | 'inline' | 'fullscreen';
    /** Opens a link. @default a new window, for http and https only */
    readonly openLink?: (url: string) => void | Promise<void>;
    /** The renderer's revision, once its code was loaded into the frame. */
    readonly onLoaded?: (revision: string) => void;
    /** Focus entered or left the frame. */
    readonly onFocusChange?: (focused: boolean) => void;
    /**
     * A key the widget left alone that may be a host shortcut. By default it
     * is dispatched again, as a `keydown` from the iframe element, so the
     * host's own key handlers hear it.
     */
    readonly onKey?: (key: WidgetKeyParams) => void;
    /**
     * The frame loaded a page other than the runtime: the widget navigated
     * away. Nothing can stop that from inside the sandbox, so the bridge
     * stops talking to it and says so; the view should remove the frame.
     */
    readonly onLeft?: () => void;
}

export interface WidgetBridge {
    /** Tells the frame about changes to its environment. */
    setHostContext(context: McpAppsHostContext): void;
    /** Sends the frame new data, unless it already has this. */
    sendData(data: unknown): void;
    /** Tells the frame the call that awaited it is gone. */
    cancelAwait(reason?: string): void;
    /** Asks the renderer to clean up, waiting at most `timeoutMs` for it. */
    teardown(timeoutMs?: number): Promise<void>;
    /** Stops listening. */
    dispose(): void;
}

/** How long the hub is told a height at most: frames report every animation frame. */
const HEIGHT_REPORT_MS = 250;

/** Each loader's module, loaded once per view and posted into every frame. */
const loaded = new WeakMap<object, Promise<Blob>>();

function loadLibrary(library: Extract<WidgetLibrary, { load: unknown }>): Promise<Blob> {
    let blob = loaded.get(library);
    if (!blob) {
        blob = library
            .load()
            .then((module) =>
                typeof module === 'string'
                    ? new Blob([module], { type: 'text/javascript' })
                    : module,
            );
        // A failed load is tried again by the next frame.
        blob.catch(() => loaded.delete(library));
        loaded.set(library, blob);
    }
    return blob;
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function toolResult(result: unknown): McpAppsCallToolResult {
    return {
        content: [{ type: 'text', text: JSON.stringify(result ?? null) }],
        structuredContent: { result: result ?? null },
    };
}

function toolError(message: string): McpAppsCallToolResult {
    return { content: [{ type: 'text', text: message }], isError: true };
}

const PHASES: readonly WidgetErrorPhase[] = ['load', 'render', 'update', 'runtime'];

/** An error a frame reported, made safe: the frame is the widget's, and may send anything. */
function frameError(data: unknown): WidgetError | undefined {
    if (typeof data !== 'object' || data === null) return undefined;
    const { phase, message, stack, line, column } = data as Record<string, unknown>;
    return {
        phase: PHASES.includes(phase as WidgetErrorPhase) ? (phase as WidgetErrorPhase) : 'runtime',
        message: typeof message === 'string' ? message : 'Unknown error',
        ...(typeof stack === 'string' ? { stack } : {}),
        ...(typeof line === 'number' && Number.isFinite(line) ? { line } : {}),
        ...(typeof column === 'number' && Number.isFinite(column) ? { column } : {}),
    };
}

/** A forwarded key, made safe: only the fields a `KeyboardEvent` takes, of the right types. */
function keyParams(params: unknown): WidgetKeyParams | undefined {
    if (typeof params !== 'object' || params === null) return undefined;
    const { key, code, ctrlKey, metaKey, altKey, shiftKey, repeat } = params as Record<
        string,
        unknown
    >;
    if (typeof key !== 'string' || key.length > 32) return undefined;
    return {
        key,
        code: typeof code === 'string' && code.length <= 32 ? code : '',
        ctrlKey: ctrlKey === true,
        metaKey: metaKey === true,
        altKey: altKey === true,
        shiftKey: shiftKey === true,
        repeat: repeat === true,
    };
}

/**
 * The sandbox every widget's frame gets. `allow-scripts` without
 * `allow-same-origin` gives the frame an opaque origin of its own.
 * `allow-forms` is there because without it a form never fires its `submit`
 * event, nor checks `required` or `pattern`: the runtime's `form-action
 * 'none'` keeps any form from sending anything anywhere.
 */
export const WIDGET_SANDBOX = 'allow-scripts allow-forms';

/** Opens http and https links in a new window, without an opener or a referrer. */
export function defaultOpenLink(url: string): void {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error(`Only http and https links open: ${url}`);
    }
    window.open(parsed.href, '_blank', 'noopener,noreferrer');
}

export function attachWidgetBridge(options: WidgetBridgeOptions): WidgetBridge {
    const { iframe, hub, widgetId, libraries } = options;
    let lastData: string | undefined;
    let ready = false;
    let disposed = false;
    let heightTimer: ReturnType<typeof setTimeout> | undefined;
    let pendingHeight: number | undefined;

    const peer: RpcPeer = createRpcPeer({
        send(message) {
            iframe.contentWindow?.postMessage(message, '*');
        },
        onMessage(listener) {
            const heard = (event: MessageEvent) => {
                if (event.source !== null && event.source === iframe.contentWindow)
                    listener(event.data);
            };
            window.addEventListener('message', heard);
            return () => window.removeEventListener('message', heard);
        },
    });

    const widget = () => findWidget(hub.state, widgetId);

    // The first load is the runtime; any other is the widget navigating away.
    let loads = 0;
    const onFrameLoad = () => {
        if (++loads < 2 || disposed) return;
        reportError({
            phase: 'runtime',
            message: 'The widget navigated away from its page, and was stopped.',
        });
        bridge.dispose();
        options.onLeft?.();
    };
    iframe.addEventListener('load', onFrameLoad);

    const reportError = (error: WidgetError) => hub.report(widgetId, { type: 'error', error });

    const sendData = (data: unknown) => {
        const serialized = JSON.stringify(data ?? null);
        if (!ready || serialized === lastData) return;
        lastData = serialized;
        const current = widget();
        peer.notify('ui/notifications/tool-input', {
            arguments: {
                renderer: current?.rendererId,
                data: data ?? null,
                ...(current?.title ? { title: current.title } : {}),
            },
        });
    };

    /** Loads the renderer and its libraries into the frame, then its data. */
    const load = async () => {
        const current = widget();
        if (!current) return;
        try {
            const renderer = await hub.loadRenderer(current.rendererId);
            const specifiers = renderersLibraries(
                renderer.manifest.kind,
                renderer.manifest.imports,
                hub.state.libraries,
            );
            const sources: Record<string, WidgetLibrarySource> = {};
            await Promise.all(
                specifiers.map(async (specifier) => {
                    const library = libraries[specifier];
                    if (!library) {
                        throw new Error(
                            `This view has no source for the library "${specifier}". Give WidgetProvider one.`,
                        );
                    }
                    sources[specifier] =
                        'url' in library
                            ? { url: library.url }
                            : { blob: await loadLibrary(library) };
                }),
            );
            if (disposed) return;
            const permissions = widget()?.permissions ?? {
                connectDomains: [],
                resourceDomains: [],
            };
            const params: WidgetLoadParams = {
                widgetId,
                kind: renderer.manifest.kind,
                code: renderer.code,
                libraries: sources,
                csp: {
                    connectDomains: [...permissions.connectDomains],
                    resourceDomains: [...permissions.resourceDomains],
                },
                actions: hub.state.actions.map((action) => action.name),
            };
            peer.notify('baukasten/load', params);
            options.onLoaded?.(renderer.manifest.updatedAt);
            ready = true;
            sendData(widget()?.data ?? current.data);
        } catch (error) {
            if (!disposed) reportError({ phase: 'load', message: errorText(error) });
        }
    };

    // ── The handshake ──

    peer.handle('ui/initialize', (): McpAppsInitializeResult => {
        const current = widget();
        const context = options.hostContext();
        return {
            protocolVersion: MCP_APPS_PROTOCOL_VERSION,
            hostInfo: { name: 'baukasten-ui', version: '1' },
            hostCapabilities: {
                openLinks: {},
                serverTools: {},
                logging: {},
                updateModelContext: { structuredContent: {}, text: {} },
                message: { text: {} },
                viewState: { maxBytes: 65_536 },
                sandbox: {
                    csp: {
                        connectDomains: [...(current?.permissions?.connectDomains ?? [])],
                        resourceDomains: [...(current?.permissions?.resourceDomains ?? [])],
                    },
                },
            },
            hostContext: {
                ...context,
                viewState: current?.viewState === undefined ? null : { value: current.viewState },
            },
        };
    });

    peer.handle('ui/notifications/initialized', () => {
        void load();
    });

    // ── What the frame reports ──

    peer.handle('baukasten/rendered', () => hub.report(widgetId, { type: 'rendered' }));

    peer.handle('baukasten/focus', (params) => {
        options.onFocusChange?.((params as { focused?: unknown } | undefined)?.focused === true);
    });

    peer.handle('baukasten/key', (params) => {
        const key = keyParams(params);
        if (!key) return;
        if (options.onKey) options.onKey(key);
        else
            iframe.dispatchEvent(
                new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }),
            );
    });

    peer.handle('ui/notifications/size-changed', (params) => {
        const height = (params as McpAppsSizeChangedParams | undefined)?.height;
        if (typeof height !== 'number' || !Number.isFinite(height) || height < 0) return;
        options.onSize?.(height);
        pendingHeight = height;
        heightTimer ??= setTimeout(() => {
            heightTimer = undefined;
            if (pendingHeight !== undefined && !disposed)
                hub.report(widgetId, { type: 'height', height: pendingHeight });
        }, HEIGHT_REPORT_MS);
    });

    peer.handle('notifications/message', (params) => {
        const { level, logger, data } = (params ?? {}) as McpAppsLoggingMessageParams;
        if (logger === WIDGET_ERROR_LOGGER && level === 'error') {
            const error = frameError(data);
            if (error) reportError(error);
        }
    });

    // ── What the renderer asks ──

    peer.handle('tools/call', async (params): Promise<McpAppsCallToolResult> => {
        const { name, arguments: args = {} } = (params ?? {}) as McpAppsCallToolParams;
        if (typeof name !== 'string')
            throw new RpcError(JSON_RPC_INVALID_PARAMS, 'tools/call needs a name.');
        try {
            if (name === SUBMIT_TOOL) {
                await hub.submit(widgetId, args.result ?? null);
                return toolResult(null);
            }
            const action = actionOfTool(name);
            if (action === undefined) return toolError(`There is no tool "${name}" for widgets.`);
            const outcome = await hub.invokeAction(widgetId, action, args);
            if (outcome.where === 'hub') return toolResult(outcome.result);
            const handler = options.viewActions?.[action];
            if (!handler) return toolError(`This view can't run ${action}.`);
            const result = await handler(args, {
                widgetId,
                rendererId: widget()?.rendererId ?? '',
            });
            return toolResult(result);
        } catch (error) {
            return toolError(errorText(error));
        }
    });

    peer.handle('ui/message', async (params) => {
        const content = (params as McpAppsMessageParams | undefined)?.content ?? [];
        const text = content
            .map((block) => (block.type === 'text' ? block.text : ''))
            .join('\n')
            .trim();
        try {
            await hub.sendMessage(widgetId, text);
            return {};
        } catch {
            return { isError: true };
        }
    });

    peer.handle('ui/update-model-context', async (params) => {
        const { structuredContent, content } = (params ?? {}) as McpAppsUpdateModelContextParams;
        const value =
            structuredContent && 'value' in structuredContent
                ? structuredContent.value
                : (structuredContent ??
                  content?.map((block) => (block.type === 'text' ? block.text : '')).join('\n'));
        await hub.updateContext(widgetId, value ?? null);
        return {};
    });

    peer.handle('ui/set-view-state', async (params) => {
        const { state } = (params ?? {}) as McpAppsSetViewStateParams;
        const value =
            state && typeof state === 'object' && 'value' in state
                ? state.value
                : (state ?? undefined);
        await hub.setViewState(widgetId, value);
        return {};
    });

    peer.handle('ui/open-link', async (params) => {
        const url = (params as { url?: unknown } | undefined)?.url;
        try {
            if (typeof url !== 'string') throw new Error('A link needs a URL.');
            await (options.openLink ?? defaultOpenLink)(url);
            return {};
        } catch {
            return { isError: true };
        }
    });

    peer.handle('ui/request-display-mode', async (params) => {
        const asked = (params as { mode?: McpAppsDisplayMode } | undefined)?.mode;
        const wanted = asked === 'fullscreen' ? 'fullscreen' : 'inline';
        const mode = options.requestDisplayMode
            ? await options.requestDisplayMode(wanted)
            : 'inline';
        return { mode };
    });

    const bridge: WidgetBridge = {
        setHostContext(context) {
            peer.notify('ui/notifications/host-context-changed', context);
        },
        sendData,
        cancelAwait(reason) {
            peer.notify('ui/notifications/tool-cancelled', reason ? { reason } : {});
        },
        async teardown(timeoutMs = 500) {
            await Promise.race([
                peer.request('ui/resource-teardown', {}).catch(() => undefined),
                new Promise((resolve) => setTimeout(resolve, timeoutMs)),
            ]);
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            if (heightTimer) clearTimeout(heightTimer);
            iframe.removeEventListener('load', onFrameLoad);
            peer.dispose();
        },
    };
    return bridge;
}
