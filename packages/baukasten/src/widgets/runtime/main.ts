/**
 * The widget runtime: the static page inside every widget's frame.
 *
 * Served from a second origin and framed with `sandbox="allow-scripts allow-forms"`, so
 * each widget has an opaque origin of its own and reaches nothing but its
 * parent's messages. It speaks MCP Apps to the view:
 *
 *   1. `ui/initialize`, then `ui/notifications/initialized`;
 *   2. `baukasten/load` brings the renderer's code, its libraries and its CSP:
 *      the runtime inserts the widget's CSP — before any of the widget's code
 *      runs, so the code cannot undo it — then an import map for the
 *      libraries, then imports the renderer;
 *   3. `ui/notifications/tool-input` brings the data: the renderer mounts, and
 *      the runtime says `baukasten/rendered`, or reports the error;
 *   4. from then on: data updates, theme changes, size reports, errors, and
 *      the calls the renderer makes through `ctx`.
 *
 * A classic script, not a module, so no module loading begins before the
 * import map is in place. Built into `index.html` by
 * `scripts/build-widget-runtime.ts`.
 */

import { widgetCsp } from '../csp';
import {
    MCP_APPS_PROTOCOL_VERSION,
    SUBMIT_TOOL,
    WIDGET_ERROR_LOGGER,
    actionTool,
    type McpAppsCallToolResult,
    type McpAppsDisplayMode,
    type McpAppsHostContext,
    type McpAppsInitializeResult,
    type McpAppsToolInputParams,
    type WidgetLoadParams,
} from '../mcpApps';
import { createRpcPeer } from '../rpc';
import type { WidgetError, WidgetErrorPhase } from '../types';

declare const __RUNTIME_VERSION__: string;

type DisplayMode = 'inline' | 'fullscreen';
type ThemeKind = 'light' | 'dark' | 'high-contrast';

interface WidgetContext {
    readonly widgetId: string;
    getState<T>(): T | undefined;
    setState(state: unknown): void;
    submit(result: unknown): Promise<void>;
    sendMessage(text: string): Promise<void>;
    updateContext(context: unknown): void;
    readonly actions: Record<string, (args?: unknown) => Promise<unknown>>;
    openLink(url: string): Promise<void>;
    requestDisplayMode(mode: DisplayMode): Promise<DisplayMode>;
    readonly displayMode: DisplayMode;
    onDisplayModeChange(listener: (mode: DisplayMode) => void): () => void;
    readonly theme: { readonly kind: ThemeKind };
    onThemeChange(listener: () => void): () => void;
    readonly signal: AbortSignal;
}

interface DomRenderer {
    render(element: HTMLElement, data: unknown, ctx: WidgetContext): unknown;
    update?(data: unknown): unknown;
}

// ─── Messaging ──────────────────────────────────────────────────────────────

const peer = createRpcPeer({
    send: (message) => parent.postMessage(message, '*'),
    onMessage(listener) {
        const heard = (event: MessageEvent) => {
            // Only the view that framed us. The widget's own code shares this
            // realm and can post to its parent itself: it gains nothing, since
            // the view checks everything a frame asks.
            if (event.source === parent) listener(event.data);
        };
        window.addEventListener('message', heard);
        return () => window.removeEventListener('message', heard);
    },
});

// ─── State ──────────────────────────────────────────────────────────────────

const root = document.getElementById('root')!;
const teardown = new AbortController();
let hostContext: McpAppsHostContext = {};
let viewState: unknown;
let displayMode: DisplayMode = 'inline';
let themeKind: ThemeKind = 'light';
const themeListeners = new Set<() => void>();
const modeListeners = new Set<(mode: DisplayMode) => void>();

let load: WidgetLoadParams | undefined;
let rendererUrl: string | undefined;
let imported: Promise<unknown> | undefined;
let data: unknown;
let hasData = false;
let mounted = false;
let mounting: Promise<void> | undefined;
let cleanup: (() => void) | undefined;
let update: ((data: unknown) => void) | undefined;
let rerender: ((data: unknown) => void) | undefined;

// ─── Errors ─────────────────────────────────────────────────────────────────

/** Where in the renderer's source an error happened, from its stack. */
function location(error: unknown): { line?: number; column?: number } {
    const stack = error instanceof Error ? error.stack : undefined;
    if (!stack || !rendererUrl) return {};
    for (const frame of stack.split('\n')) {
        const at = frame.indexOf(rendererUrl);
        if (at === -1) continue;
        const match = /:(\d+):(\d+)/.exec(frame.slice(at + rendererUrl.length));
        if (match) return { line: Number(match[1]), column: Number(match[2]) };
    }
    return {};
}

function report(phase: WidgetErrorPhase, error: unknown, where = location(error)): void {
    const described: WidgetError = {
        phase,
        message:
            error instanceof Error
                ? `${error.name !== 'Error' ? `${error.name}: ` : ''}${error.message}`
                : String(error),
        ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
        ...(where.line !== undefined ? { line: where.line } : {}),
        ...(where.column !== undefined ? { column: where.column } : {}),
    };
    peer.notify('notifications/message', {
        level: 'error',
        logger: WIDGET_ERROR_LOGGER,
        data: described,
    });
}

window.addEventListener('error', (event) => {
    const where =
        rendererUrl && event.filename === rendererUrl
            ? { line: event.lineno, column: event.colno }
            : location(event.error);
    report(mounted ? 'runtime' : 'render', event.error ?? event.message, where);
});

window.addEventListener('unhandledrejection', (event) => {
    report(mounted ? 'runtime' : 'render', event.reason);
});

// ─── Theme ──────────────────────────────────────────────────────────────────

function applyHostContext(next: McpAppsHostContext): void {
    hostContext = { ...hostContext, ...next };
    const variables = next.styles?.variables;
    if (variables) {
        for (const [name, value] of Object.entries(variables)) {
            if (value !== undefined) document.documentElement.style.setProperty(name, value);
        }
    }
    const kind = next['baukasten/themeKind'] ?? next.theme;
    if (kind && kind !== themeKind) {
        themeKind = kind;
        document.documentElement.style.colorScheme = kind === 'light' ? 'light' : 'dark';
        document.documentElement.dataset.theme = kind;
        if (variables || next.theme) for (const listener of [...themeListeners]) listener();
    } else if (variables) {
        for (const listener of [...themeListeners]) listener();
    }
    if (next.displayMode && next.displayMode !== 'pip' && next.displayMode !== displayMode) {
        displayMode = next.displayMode;
        document.documentElement.dataset.displayMode = displayMode;
        for (const listener of [...modeListeners]) listener(displayMode);
    }
}

// ─── Size ───────────────────────────────────────────────────────────────────

let lastHeight = -1;
let sizeQueued = false;

function reportSize(): void {
    if (sizeQueued) return;
    sizeQueued = true;
    requestAnimationFrame(() => {
        sizeQueued = false;
        const height = Math.ceil(root.getBoundingClientRect().height);
        if (height === lastHeight) return;
        lastHeight = height;
        peer.notify('ui/notifications/size-changed', { height });
    });
}

new ResizeObserver(reportSize).observe(root);

// ─── Focus and keys ─────────────────────────────────────────────────────────

// The host hears nothing when focus moves into a frame of another origin, so the frame says.
window.addEventListener('focus', () => peer.notify('baukasten/focus', { focused: true }));
window.addEventListener('blur', () => peer.notify('baukasten/focus', { focused: false }));

const EDITING_CHORD = /^[acvxyz]$/i;

function editable(target: EventTarget | null): boolean {
    return (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
            target instanceof HTMLInputElement ||
            target instanceof HTMLTextAreaElement)
    );
}

/**
 * A key the widget left alone that could be one of the host's shortcuts — a
 * chord, Escape, a function key — goes to the host, so its shortcuts work
 * with focus in a widget. Copy, paste and undo in a field stay the field's.
 */
window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    const command = event.ctrlKey || event.metaKey;
    const chord = command || event.altKey;
    if (!chord && !/^(Escape|F\d{1,2})$/.test(event.key)) return;
    if (command && !event.altKey && EDITING_CHORD.test(event.key) && editable(event.target)) return;
    peer.notify('baukasten/key', {
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        repeat: event.repeat,
    });
});

// ─── ctx ────────────────────────────────────────────────────────────────────

function textOf(result: McpAppsCallToolResult): string {
    return result.content
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('\n')
        .trim();
}

async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    const result = await peer.request<McpAppsCallToolResult>('tools/call', {
        name,
        arguments: args,
    });
    if (result.isError) throw new Error(textOf(result) || `${name} failed.`);
    if (result.structuredContent && 'result' in result.structuredContent) {
        return result.structuredContent.result;
    }
    const text = textOf(result);
    try {
        return text ? JSON.parse(text) : undefined;
    } catch {
        return text;
    }
}

function createContext(params: WidgetLoadParams): WidgetContext {
    const actions: Record<string, (args?: unknown) => Promise<unknown>> = {};
    for (const name of params.actions) {
        actions[name] = (args?: unknown) => {
            if (
                args !== undefined &&
                (typeof args !== 'object' || args === null || Array.isArray(args))
            ) {
                return Promise.reject(new Error(`The arguments of ${name} must be an object.`));
            }
            return callTool(actionTool(name), (args ?? {}) as Record<string, unknown>);
        };
    }
    return {
        widgetId: params.widgetId,
        getState: <T>() => viewState as T | undefined,
        setState(state) {
            viewState = state;
            peer.request('ui/set-view-state', {
                state: state === undefined ? null : { value: state },
            }).catch((error: unknown) => report('runtime', error));
        },
        async submit(result) {
            await callTool(SUBMIT_TOOL, { result: result ?? null });
        },
        async sendMessage(text) {
            const answer = await peer.request<{ isError?: boolean }>('ui/message', {
                role: 'user',
                content: [{ type: 'text', text: String(text) }],
            });
            if (answer?.isError) throw new Error('The message was not sent.');
        },
        updateContext(context) {
            peer.request('ui/update-model-context', {
                structuredContent: { value: context ?? null },
            }).catch((error: unknown) => report('runtime', error));
        },
        actions: Object.freeze(actions),
        async openLink(url) {
            const answer = await peer.request<{ isError?: boolean }>('ui/open-link', {
                url: String(url),
            });
            if (answer?.isError) throw new Error(`The link was not opened: ${url}`);
        },
        async requestDisplayMode(mode) {
            const answer = await peer.request<{ mode: McpAppsDisplayMode }>(
                'ui/request-display-mode',
                { mode },
            );
            const next = answer.mode === 'fullscreen' ? 'fullscreen' : 'inline';
            applyHostContext({ displayMode: next });
            return next;
        },
        get displayMode() {
            return displayMode;
        },
        onDisplayModeChange(listener) {
            modeListeners.add(listener);
            return () => modeListeners.delete(listener);
        },
        get theme() {
            return { kind: themeKind };
        },
        onThemeChange(listener) {
            themeListeners.add(listener);
            return () => themeListeners.delete(listener);
        },
        signal: teardown.signal,
    };
}

// ─── Loading and mounting ───────────────────────────────────────────────────

/**
 * A dynamic import the bundler leaves alone: the specifier is resolved at run
 * time, by the import map, to what the application gave the widget.
 */
const importModule = (specifier: string): Promise<unknown> => import(/* @vite-ignore */ specifier);

function insert(element: HTMLElement): void {
    document.head.appendChild(element);
}

/** The widget's CSP, its import map, and its module: in that order, before any of its code runs. */
function prepare(params: WidgetLoadParams): Promise<unknown> {
    const libraryUrls: string[] = [];
    const imports: Record<string, string> = {};
    for (const [specifier, source] of Object.entries(params.libraries)) {
        if ('url' in source) {
            imports[specifier] = source.url;
            libraryUrls.push(source.url);
        } else {
            // Made here: a blob URL the parent made can't be used in an opaque frame.
            imports[specifier] = URL.createObjectURL(
                new Blob([source.blob], { type: 'text/javascript' }),
            );
        }
    }

    const csp = document.createElement('meta');
    csp.httpEquiv = 'Content-Security-Policy';
    csp.content = widgetCsp({
        libraryUrls,
        connectDomains: params.csp.connectDomains,
        resourceDomains: params.csp.resourceDomains,
    });
    insert(csp);

    const map = document.createElement('script');
    map.type = 'importmap';
    map.textContent = JSON.stringify({ imports });
    insert(map);

    rendererUrl = URL.createObjectURL(new Blob([params.code], { type: 'text/javascript' }));
    return importModule(rendererUrl);
}

async function mount(): Promise<void> {
    if (!load || !imported || !hasData) return;
    const params = load;
    let module: { default?: unknown };
    try {
        module = (await imported) as { default?: unknown };
    } catch (error) {
        report('load', error);
        return;
    }
    const exported = module.default;
    const ctx = createContext(params);

    try {
        if (params.kind === 'react') {
            if (typeof exported !== 'function') {
                throw new TypeError('The default export of a react renderer must be a component.');
            }
            await mountReact(exported as (props: unknown) => unknown, ctx);
        } else {
            const renderer = exported as DomRenderer | undefined;
            if (!renderer || typeof renderer.render !== 'function') {
                throw new TypeError(
                    'The default export of a dom renderer must have render(element, data, ctx).',
                );
            }
            const returned = await renderer.render(root, data, ctx);
            if (typeof returned === 'function') cleanup = returned as () => void;
            update =
                typeof renderer.update === 'function'
                    ? (next) => renderer.update!(next)
                    : async (next) => {
                          cleanup?.();
                          cleanup = undefined;
                          root.replaceChildren();
                          const again = await renderer.render(root, next, ctx);
                          if (typeof again === 'function') cleanup = again as () => void;
                      };
            mounted = true;
            peer.notify('baukasten/rendered');
        }
    } catch (error) {
        report('render', error);
    }
    reportSize();
}

/** The react kind, mounted with the application's own `react` and `react-dom/client`. */
async function mountReact(
    component: (props: unknown) => unknown,
    ctx: WidgetContext,
): Promise<void> {
    const React = (await importModule('react')) as {
        createElement(type: unknown, props?: unknown): unknown;
        useLayoutEffect(effect: () => void, deps?: unknown[]): void;
    };
    const { createRoot } = (await importModule('react-dom/client')) as {
        createRoot(
            element: Element,
            options?: {
                onUncaughtError?(error: unknown): void;
                onCaughtError?(error: unknown): void;
            },
        ): { render(node: unknown): void; unmount(): void };
    };
    const reactRoot = createRoot(root, {
        onUncaughtError: (error) => report(mounted ? 'update' : 'render', error),
        onCaughtError: (error) => report('runtime', error),
    });
    // Says rendered once React has committed the first render, not before.
    function Mounted(props: { data: unknown }) {
        React.useLayoutEffect(() => {
            if (mounted) return;
            mounted = true;
            peer.notify('baukasten/rendered');
        }, []);
        return React.createElement(component, { data: props.data, ctx });
    }
    rerender = (next) => reactRoot.render(React.createElement(Mounted, { data: next }));
    rerender(data);
    cleanup = () => reactRoot.unmount();
}

function receiveData(next: unknown): void {
    data = next;
    const first = !hasData;
    hasData = true;
    if (first || !mounted) {
        mounting ??= mount();
        return;
    }
    try {
        if (rerender) rerender(next);
        else
            void Promise.resolve(update?.(next)).catch((error: unknown) => report('update', error));
    } catch (error) {
        report('update', error);
    }
}

// ─── Protocol ───────────────────────────────────────────────────────────────

peer.handle('baukasten/load', (params) => {
    if (load) return;
    load = params as WidgetLoadParams;
    imported = prepare(load);
    // Caught here so a failed import is reported once, by mount.
    imported.catch(() => undefined);
    if (hasData) mounting ??= mount();
});

peer.handle('ui/notifications/tool-input', (params) => {
    const args = (params as McpAppsToolInputParams | undefined)?.arguments ?? {};
    receiveData('data' in args ? args.data : null);
});

peer.handle('ui/notifications/host-context-changed', (params) => {
    applyHostContext(params as McpAppsHostContext);
});

// The call that awaited this widget ended; a submit now reaches the agent as a message.
peer.handle('ui/notifications/tool-cancelled', () => undefined);

peer.handle('ui/resource-teardown', async () => {
    try {
        cleanup?.();
    } catch (error) {
        report('runtime', error);
    }
    cleanup = undefined;
    teardown.abort();
    return {};
});

async function start(): Promise<void> {
    const result = await peer.request<McpAppsInitializeResult>('ui/initialize', {
        appInfo: { name: 'baukasten-widget-runtime', version: __RUNTIME_VERSION__ },
        appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
        protocolVersion: MCP_APPS_PROTOCOL_VERSION,
    });
    const saved = result.hostContext.viewState;
    viewState = saved && typeof saved === 'object' && 'value' in saved ? saved.value : undefined;
    applyHostContext(result.hostContext);
    peer.notify('ui/notifications/initialized');
}

start().catch((error: unknown) => report('load', error));
