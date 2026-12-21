/**
 * The hub: every widget, beside the agent.
 *
 * One source of truth for the widgets of an application, without React and
 * without Node, so it runs in an extension host, a web server or a page. The
 * agent shows and updates widgets through it (`widgetTools`); views mount
 * them and report back through it (the widget relay, or directly); a chat
 * session hears from it what to put in the transcript and the next prompt
 * (`attachWidgetHub`). A reloaded view or a second one draws the same widgets,
 * because none of this lives in a view.
 *
 * Its state is plain data, changed only by {@link widgetHubReducer}.
 */

import { findWidget, widgetHubReducer, createWidgetHubState } from './hubState';
import type { WidgetHubUpdate } from './hubState';
import { assertJson, assertMatchesSchema, jsonBytes, WidgetValidationError } from './schema';
import { RENDERER_ID, type RendererStore } from './store';
import { prepareRenderer, type RendererTranspiler } from './transpile';
import {
    widgetId as toWidgetId,
    type HostActionDeclaration,
    type HostActionInfo,
    type HostActionOutcome,
    type JsonSchema,
    type LibraryDeclaration,
    type RendererManifest,
    type SaveRendererInput,
    type StoredRenderer,
    type WidgetApprovalRequest,
    type WidgetApprover,
    type WidgetContextItem,
    type WidgetError,
    type WidgetFollowUp,
    type WidgetHubState,
    type WidgetId,
    type WidgetInstance,
    type WidgetPermissions,
    type WidgetReport,
} from './types';

// ─── Options ────────────────────────────────────────────────────────────────

export interface WidgetHubLimits {
    /** Bytes of widget context and errors one prompt carries, in all. @default 16000 */
    readonly contextBytes?: number;
    /** How long `show` waits for a view to render a widget. @default 15000 */
    readonly firstRenderTimeoutMs?: number;
    /** How often a waiting `show` reports progress, so the call stays alive. @default 20000 */
    readonly keepaliveMs?: number;
    /** The largest view state a widget may save. @default 65536 */
    readonly viewStateBytes?: number;
    /** The largest data, submit or action result. @default 1000000 */
    readonly dataBytes?: number;
}

/** What a hub action's handler is told about its caller. */
export interface HubActionContext {
    readonly widgetId: WidgetId;
    readonly rendererId: string;
}

/** A host action whose handler runs in the hub, beside the agent. */
export interface HubHostAction extends HostActionDeclaration {
    readonly where: 'hub';
    /** Arguments arrive checked against `inputSchema`. The result must be JSON. */
    run(args: unknown, context: HubActionContext): unknown;
}

/** A host action whose handler is the view's (`WidgetProvider`'s `actions`). */
export interface ViewHostAction extends HostActionDeclaration {
    readonly where: 'view';
}

export type HostAction = HubHostAction | ViewHostAction;

export interface CreateWidgetHubOptions {
    readonly store: RendererStore;
    /** What renderers may import. There are no defaults: the application maps each specifier. */
    readonly libraries?: readonly LibraryDeclaration[];
    readonly actions?: readonly HostAction[];
    /** Decides network domains and actions that ask. Absent, every request is refused. */
    readonly approve?: WidgetApprover;
    /** The application's own guidance, appended to the agent's instructions and the guide. */
    readonly guidance?: string;
    readonly limits?: WidgetHubLimits;
    /** Replaces sucrase, which is otherwise loaded on the first save. */
    readonly transpile?: RendererTranspiler;
    /** @default Date.now */
    readonly now?: () => number;
    /** Mints widget ids. @default crypto.randomUUID */
    readonly newId?: () => string;
}

// ─── API ────────────────────────────────────────────────────────────────────

/** Hears every update, after it is applied, with the state it made. */
export type WidgetHubListener = (update: WidgetHubUpdate, state: WidgetHubState) => void;

/** A renderer as a frame needs it: no source. */
export interface LoadedRenderer {
    readonly manifest: RendererManifest;
    readonly code: string;
}

/**
 * What a view needs of a hub: the state, and what a frame reports and asks.
 * A hub is one; so is the copy a view holds of a hub elsewhere
 * (`connectToWidgetHub`). `WidgetFrame` takes either.
 */
export interface WidgetHubView {
    /** The state as of the last update. A new object whenever it changes. */
    readonly state: WidgetHubState;
    /** Listens until the returned function is called. */
    subscribe(listener: WidgetHubListener): () => void;
    /** A renderer's code, as the hub's store has it now. */
    loadRenderer(id: string): Promise<LoadedRenderer>;
    /** Rendered, an error, or a new content height. */
    report(id: WidgetId, report: WidgetReport): void;
    setViewState(id: WidgetId, viewState: unknown): Promise<void>;
    updateContext(id: WidgetId, context: unknown): Promise<void>;
    /** The answer to an awaiting `show`, or else a follow-up prompt. */
    submit(id: WidgetId, result: unknown): Promise<void>;
    /** A follow-up prompt. */
    sendMessage(id: WidgetId, text: string): Promise<void>;
    /** Checks, approves and, for a hub action, runs one. Rejects with why it may not. */
    invokeAction(id: WidgetId, name: string, args: unknown): Promise<HostActionOutcome>;
    close(id: WidgetId): void;
}

export interface ShowWidgetInput {
    /** The renderer's id. */
    readonly renderer: string;
    readonly data?: unknown;
    readonly title?: string;
    /** Waits for the widget's submit and returns it as `result`. */
    readonly await?: boolean;
}

export interface ShowWidgetOptions {
    /** The tool call was cancelled: a waiting widget is detached. */
    readonly signal?: AbortSignal;
    /** Called every `keepaliveMs` while the call waits. */
    readonly progress?: (message: string) => void;
}

export interface ShowWidgetResult {
    readonly widgetId: WidgetId;
    /**
     * - `rendered`: a view shows it.
     * - `not-displayed`: no view rendered it in time; one may later.
     * - `error`: it failed to render; see `error`.
     * - `closed`: it was closed while the call waited.
     */
    readonly status: 'rendered' | 'not-displayed' | 'error' | 'closed';
    readonly error?: WidgetError;
    /** For `await`: what the widget submitted. */
    readonly result?: unknown;
    /** For `await`: `detached` when the call was cancelled before a submit. */
    readonly awaited?: 'resolved' | 'detached';
}

export interface WidgetHub extends WidgetHubView {
    /** The libraries as declared, with their `docs`, which the state leaves out. */
    readonly libraries: readonly LibraryDeclaration[];
    readonly guidance?: string;
    readonly limits: Required<WidgetHubLimits>;

    listRenderers(): Promise<readonly RendererManifest[]>;
    getRenderer(id: string): Promise<StoredRenderer | undefined>;
    /** Transpiles, checks and stores one. Throws a {@link WidgetValidationError} that says what to fix. */
    saveRenderer(input: SaveRendererInput): Promise<RendererManifest>;
    /**
     * Shows a widget. Resolves after its first render, or `firstRenderTimeoutMs`
     * without one; with `await`, after it submits or the call is cancelled.
     * Throws a {@link WidgetValidationError} for a renderer that does not
     * exist or data that does not match.
     */
    show(input: ShowWidgetInput, options?: ShowWidgetOptions): Promise<ShowWidgetResult>;
    /** Gives a widget new data. Throws as `show` does. */
    update(id: WidgetId, data: unknown): Promise<WidgetInstance>;

    /** Replaces the approver: `attachWidgetHub` sets one that asks in the transcript. */
    setApprover(approve: WidgetApprover | undefined): void;
    /** Hears follow-ups. Those that came while nobody listened are delivered at once. */
    onFollowUp(listener: (followUp: WidgetFollowUp) => void): () => void;
    /** What the next prompt should carry: widgets' context, and errors since. */
    pendingContext(): readonly WidgetContextItem[];
    /** A prompt carried these: they are cleared, unless they changed since. */
    consumeContext(items: readonly WidgetContextItem[]): void;
    /**
     * The turn that showed waiting widgets is over, so their calls are too:
     * each is detached, and a later submit becomes a follow-up.
     */
    detachAwaits(): void;
    /** Stops following the store. Waiting calls are detached. The state stays readable. */
    dispose(): void;
}

// ─── Implementation ─────────────────────────────────────────────────────────

const DEFAULT_LIMITS: Required<WidgetHubLimits> = {
    contextBytes: 16_000,
    firstRenderTimeoutMs: 15_000,
    keepaliveMs: 20_000,
    viewStateBytes: 65_536,
    dataBytes: 1_000_000,
};

/** How many follow-ups wait for a listener before the oldest are dropped. */
const FOLLOW_UP_BACKLOG = 20;

/** An origin a renderer may name: `https://api.example.com`, `https://*.example.com`, `wss://…:8443`. */
const DOMAIN =
    /^(https?|wss?):\/\/(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/i;

/** An action's name: it becomes `ctx.actions[name]`. */
const ACTION_NAME = /^[A-Za-z_$][\w$]*$/;

function randomId(): string {
    return globalThis.crypto.randomUUID();
}

function describe(widget: Pick<WidgetInstance, 'title' | 'rendererId' | 'id'>): string {
    return `${widget.title ? `"${widget.title}"` : `of renderer "${widget.rendererId}"`} (${widget.id})`;
}

function errorText(error: WidgetError): string {
    const where = error.line !== undefined ? ` at line ${error.line}` : '';
    return `${error.phase} error${where}: ${error.message}`;
}

function sameError(a: WidgetError, b: WidgetError): boolean {
    return a.message === b.message && a.line === b.line && a.phase === b.phase;
}

function checkDomains(domains: readonly string[] | undefined, field: string): readonly string[] {
    if (domains === undefined) return [];
    if (!Array.isArray(domains))
        throw new WidgetValidationError(`${field} must be a list of origins.`);
    const problems = domains
        .filter((domain) => typeof domain !== 'string' || !DOMAIN.test(domain))
        .map(
            (domain) =>
                `${JSON.stringify(domain)} is not an origin such as "https://api.example.com" or "https://*.example.com".`,
        );
    if (problems.length > 0)
        throw new WidgetValidationError(`${field} has entries that are not origins:`, problems);
    return [...new Set(domains)];
}

function checkActions(actions: readonly HostAction[]): void {
    const names = new Set<string>();
    for (const action of actions) {
        if (!ACTION_NAME.test(action.name)) {
            throw new Error(
                `The host action name "${action.name}" is not a JavaScript identifier.`,
            );
        }
        if (names.has(action.name)) throw new Error(`Two host actions are named "${action.name}".`);
        names.add(action.name);
        if (action.where === 'hub' && typeof action.run !== 'function') {
            throw new Error(`The hub action "${action.name}" has no run function.`);
        }
    }
}

/** The declaration alone, as views and frames are told it. */
function info(action: HostAction): HostActionInfo {
    return {
        name: action.name,
        description: action.description,
        where: action.where,
        ...(action.inputSchema ? { inputSchema: action.inputSchema } : {}),
        ...(action.approval ? { approval: action.approval } : {}),
    };
}

interface Waiting {
    readonly resolve: (outcome: { result?: unknown; closed?: boolean }) => void;
    readonly detach: () => void;
}

export function createWidgetHub(options: CreateWidgetHubOptions): WidgetHub {
    const { store } = options;
    const limits: Required<WidgetHubLimits> = { ...DEFAULT_LIMITS, ...options.limits };
    const now = options.now ?? Date.now;
    const newId = options.newId ?? randomId;
    const libraries = [...(options.libraries ?? [])];
    const actions = [...(options.actions ?? [])];
    checkActions(actions);
    const actionsByName = new Map(actions.map((action) => [action.name, action]));

    let approve = options.approve;
    let state = createWidgetHubState();
    let disposed = false;
    const listeners = new Set<WidgetHubListener>();
    const followUpListeners = new Set<(followUp: WidgetFollowUp) => void>();
    const backlog: WidgetFollowUp[] = [];
    const waiting = new Map<WidgetId, Waiting>();
    /** Errors after the first render, for the agent's next turn. */
    const queuedErrors = new Map<WidgetId, WidgetError[]>();
    /** Widgets a `show` call is waiting to see rendered: their first error is that call's. */
    const awaitingFirstRender = new Set<WidgetId>();
    /** What `pendingContext` handed out, so `consumeContext` clears only that. */
    const collected = new WeakMap<WidgetContextItem, unknown>();
    let lastRevision = '';

    const apply = (update: WidgetHubUpdate) => {
        const next = widgetHubReducer(state, update);
        if (next === state) return;
        state = next;
        for (const listener of [...listeners]) listener(update, state);
    };

    // Their docs are for the agent alone: the state goes to every view.
    apply({
        type: 'libraries',
        libraries: libraries.map((library) => {
            const viewed = { ...library };
            delete viewed.docs;
            return viewed;
        }),
    });
    apply({ type: 'actions', actions: actions.map(info) });

    const refreshRenderers = async () => {
        const manifests = await store.list();
        if (disposed) return;
        apply({
            type: 'renderers',
            renderers: Object.fromEntries(
                manifests.map((manifest) => [manifest.id, manifest.updatedAt]),
            ),
        });
    };
    void refreshRenderers().catch(() => undefined);
    const stopStore = store.onDidChange(() => void refreshRenderers().catch(() => undefined));

    const widget = (id: WidgetId): WidgetInstance => {
        const found = findWidget(state, id);
        if (!found) throw new WidgetValidationError(`There is no widget ${id}.`);
        return found;
    };

    const open = (id: WidgetId): WidgetInstance => {
        const found = widget(id);
        if (found.status === 'closed')
            throw new WidgetValidationError(`The widget ${id} was closed.`);
        return found;
    };

    const rendererOf = async (id: string): Promise<StoredRenderer> => {
        const stored = await store.get(id);
        if (!stored) {
            throw new WidgetValidationError(
                `There is no renderer "${id}". list_renderers shows the ones there are; save_renderer makes one.`,
            );
        }
        return stored;
    };

    const followUp = (message: WidgetFollowUp) => {
        if (followUpListeners.size === 0) {
            backlog.push(message);
            if (backlog.length > FOLLOW_UP_BACKLOG) backlog.shift();
            return;
        }
        for (const listener of [...followUpListeners]) listener(message);
    };

    const ask = async (request: WidgetApprovalRequest): Promise<boolean> => {
        if (!approve) return false;
        try {
            return (await approve(request)) === 'allow';
        } catch {
            return false;
        }
    };

    /** Asks for each domain the renderer declares, at once; what was allowed is the widget's. */
    const approveNetwork = async (
        instance: WidgetInstance,
        manifest: RendererManifest,
    ): Promise<WidgetPermissions> => {
        const connect = manifest.connectDomains ?? [];
        const resource = manifest.resourceDomains ?? [];
        const domains = [...new Set([...connect, ...resource])];
        const allowed = new Set<string>();
        await Promise.all(
            domains.map(async (domain) => {
                const ok = await ask({
                    kind: 'network',
                    widgetId: instance.id,
                    rendererId: manifest.id,
                    rendererOrigin: manifest.origin,
                    domain,
                });
                if (ok) allowed.add(domain);
            }),
        );
        return {
            connectDomains: connect.filter((domain) => allowed.has(domain)),
            resourceDomains: resource.filter((domain) => allowed.has(domain)),
        };
    };

    /** Resolves once the widget leaves `pending`, or with `undefined` at the timeout or an abort. */
    const firstRender = (id: WidgetId, signal?: AbortSignal) =>
        new Promise<WidgetInstance | undefined>((resolve) => {
            const settled = () => {
                const current = findWidget(state, id);
                return current && current.status !== 'pending' ? current : undefined;
            };
            const already = settled();
            if (already) return resolve(already);
            const done = (result: WidgetInstance | undefined) => {
                clearTimeout(timer);
                unsubscribe();
                signal?.removeEventListener('abort', aborted);
                resolve(result);
            };
            const aborted = () => done(undefined);
            const timer = setTimeout(() => done(undefined), limits.firstRenderTimeoutMs);
            listeners.add(listener);
            const unsubscribe = () => listeners.delete(listener);
            function listener() {
                const current = settled();
                if (current) done(current);
            }
            signal?.addEventListener('abort', aborted, { once: true });
        });

    const detach = (id: WidgetId) => {
        const entry = waiting.get(id);
        if (!entry) return;
        waiting.delete(id);
        entry.detach();
    };

    const hub: WidgetHub = {
        get state() {
            return state;
        },
        libraries,
        guidance: options.guidance,
        limits,

        subscribe(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },

        // ── Renderers ──

        listRenderers: () => store.list(),
        getRenderer: (id) => store.get(id),

        async loadRenderer(id) {
            const { manifest, code } = await rendererOf(id);
            return { manifest, code };
        },

        async saveRenderer(input) {
            if (typeof input !== 'object' || input === null) {
                throw new WidgetValidationError('save_renderer needs an object.');
            }
            const { id, description, kind, source, dataSchema } = input;
            if (typeof id !== 'string' || !RENDERER_ID.test(id)) {
                throw new WidgetValidationError(
                    `The id ${JSON.stringify(id)} is not lower-case words joined by dashes, such as "release-form".`,
                );
            }
            if (typeof description !== 'string' || description.trim() === '') {
                throw new WidgetValidationError(
                    'A renderer needs a description: what it shows and what data it takes.',
                );
            }
            if (kind !== 'dom' && kind !== 'react') {
                throw new WidgetValidationError(
                    `The kind must be "dom" or "react", not ${JSON.stringify(kind)}.`,
                );
            }
            if (typeof source !== 'string' || source.trim() === '') {
                throw new WidgetValidationError('A renderer needs its source.');
            }
            if (
                dataSchema !== undefined &&
                (typeof dataSchema !== 'object' || dataSchema === null || Array.isArray(dataSchema))
            ) {
                throw new WidgetValidationError('dataSchema must be a JSON Schema object.');
            }
            const connectDomains = checkDomains(input.connectDomains, 'connectDomains');
            const resourceDomains = checkDomains(input.resourceDomains, 'resourceDomains');
            const prepared = await prepareRenderer(source, kind, libraries, options.transpile);

            // A revision that changes with every save, even two in one millisecond.
            let updatedAt = new Date(now()).toISOString();
            if (updatedAt <= lastRevision) {
                updatedAt = new Date(Date.parse(lastRevision) + 1).toISOString();
            }
            lastRevision = updatedAt;

            const manifest: RendererManifest = {
                id,
                description: description.trim(),
                kind,
                ...(dataSchema ? { dataSchema: dataSchema as JsonSchema } : {}),
                ...(connectDomains.length > 0 ? { connectDomains } : {}),
                ...(resourceDomains.length > 0 ? { resourceDomains } : {}),
                imports: prepared.imports,
                origin: 'agent',
                updatedAt,
            };
            await store.put({ manifest, source, code: prepared.code });
            await refreshRenderers();
            return manifest;
        },

        // ── Widgets: the agent's side ──

        async show(input, { signal, progress } = {}) {
            if (typeof input !== 'object' || input === null || typeof input.renderer !== 'string') {
                throw new WidgetValidationError('show_widget needs the renderer to show, by id.');
            }
            if (input.title !== undefined && typeof input.title !== 'string') {
                throw new WidgetValidationError('The title must be a string.');
            }
            const { manifest } = await rendererOf(input.renderer);
            const data = input.data ?? null;
            assertJson(data, 'data', limits.dataBytes);
            assertMatchesSchema(manifest.dataSchema, data, `The data for "${manifest.id}"`);

            const id = toWidgetId(newId());
            const instance: WidgetInstance = {
                id,
                rendererId: manifest.id,
                ...(input.title ? { title: input.title } : {}),
                data,
                status: 'pending',
                ...(input.await ? { await: 'waiting' as const } : {}),
                createdAt: now(),
            };
            apply({ type: 'shown', widget: instance });

            const keepalive =
                progress && limits.keepaliveMs > 0
                    ? setInterval(() => progress(`Waiting on widget ${id}`), limits.keepaliveMs)
                    : undefined;
            try {
                // Waiting, from the start: a submit before the first render report still counts.
                const submitted = input.await
                    ? new Promise<{ result?: unknown; closed?: boolean } | undefined>((resolve) => {
                          waiting.set(id, {
                              resolve,
                              detach: () => {
                                  apply({ type: 'await', id, await: 'detached' });
                                  resolve(undefined);
                              },
                          });
                          if (signal?.aborted) detach(id);
                          else signal?.addEventListener('abort', () => detach(id), { once: true });
                      })
                    : undefined;

                const permissions = await approveNetwork(instance, manifest);
                apply({ type: 'permissions', id, permissions });

                awaitingFirstRender.add(id);
                const rendered = await firstRender(id, signal).finally(() =>
                    awaitingFirstRender.delete(id),
                );
                if (rendered?.status === 'error') {
                    detach(id);
                    return { widgetId: id, status: 'error', error: rendered.error };
                }
                const status =
                    rendered?.status === 'closed'
                        ? 'closed'
                        : rendered
                          ? 'rendered'
                          : 'not-displayed';
                if (!submitted) return { widgetId: id, status };

                const outcome = await submitted;
                const current = findWidget(state, id);
                const shown =
                    current?.status === 'rendered' || current?.status === 'error'
                        ? 'rendered'
                        : status;
                if (!outcome) return { widgetId: id, status: shown, awaited: 'detached' };
                if (outcome.closed) return { widgetId: id, status: 'closed' };
                return { widgetId: id, status: shown, awaited: 'resolved', result: outcome.result };
            } finally {
                if (keepalive) clearInterval(keepalive);
            }
        },

        async update(id, data) {
            const current = open(id);
            const { manifest } = await rendererOf(current.rendererId);
            assertJson(data, 'data', limits.dataBytes);
            assertMatchesSchema(manifest.dataSchema, data, `The data for "${manifest.id}"`);
            apply({ type: 'data', id, data });
            return widget(id);
        },

        // ── Widgets: the views' side ──

        report(id, report) {
            const current = findWidget(state, id);
            if (!current || current.status === 'closed') return;
            switch (report.type) {
                case 'rendered':
                    if (current.status === 'pending' || current.status === 'error') {
                        apply({ type: 'status', id, status: 'rendered' });
                    }
                    return;
                case 'height': {
                    const height = Math.max(0, Math.round(report.height));
                    if (!Number.isFinite(height) || Math.abs((current.height ?? -2) - height) < 1)
                        return;
                    apply({ type: 'height', id, height });
                    return;
                }
                case 'error': {
                    const error: WidgetError = {
                        phase: report.error.phase,
                        message: String(report.error.message).slice(0, 4000),
                        ...(report.error.stack
                            ? { stack: String(report.error.stack).slice(0, 8000) }
                            : {}),
                        ...(typeof report.error.line === 'number'
                            ? { line: report.error.line }
                            : {}),
                        ...(typeof report.error.column === 'number'
                            ? { column: report.error.column }
                            : {}),
                    };
                    if (
                        current.status === 'pending' ||
                        error.phase === 'load' ||
                        error.phase === 'render'
                    ) {
                        // It never showed, or no longer does: the widget is broken. The
                        // call that showed it says so if it is still waiting; if not,
                        // the agent hears on its next turn.
                        if (current.status !== 'pending' || !awaitingFirstRender.has(id)) {
                            const queued = queuedErrors.get(id) ?? [];
                            if (!queued.some((seen) => sameError(seen, error)))
                                queuedErrors.set(id, [...queued, error]);
                        }
                        apply({ type: 'status', id, status: 'error', error });
                        return;
                    }
                    // It still shows; the agent hears of it on its next turn.
                    const queued = queuedErrors.get(id) ?? [];
                    if (!queued.some((seen) => sameError(seen, error)))
                        queuedErrors.set(id, [...queued, error]);
                    apply({ type: 'status', id, status: current.status, error });
                    return;
                }
            }
        },

        async setViewState(id, viewState) {
            open(id);
            assertJson(viewState ?? null, 'The view state', limits.viewStateBytes);
            apply({ type: 'view-state', id, viewState: viewState ?? undefined });
        },

        async updateContext(id, context) {
            open(id);
            assertJson(context ?? null, 'The context', limits.contextBytes);
            apply({ type: 'context', id, context: context ?? undefined });
        },

        async submit(id, result) {
            const current = open(id);
            assertJson(result ?? null, 'The submitted result', limits.dataBytes);
            const entry = waiting.get(id);
            if (entry) {
                waiting.delete(id);
                apply({ type: 'await', id, await: 'resolved' });
                entry.resolve({ result: result ?? null });
                return;
            }
            const late =
                current.await === 'detached'
                    ? ' The show_widget call that asked for it had already ended.'
                    : '';
            followUp({
                widgetId: id,
                rendererId: current.rendererId,
                ...(current.title ? { title: current.title } : {}),
                kind: 'submit',
                text: `The widget ${describe(current)} submitted:${late}\n\n${JSON.stringify(result ?? null, null, 2)}`,
                result: result ?? null,
            });
        },

        async sendMessage(id, text) {
            const current = open(id);
            if (typeof text !== 'string' || text.trim() === '') {
                throw new WidgetValidationError('A message needs text.');
            }
            if (text.length > 20_000)
                throw new WidgetValidationError('A message may have 20000 characters at most.');
            followUp({
                widgetId: id,
                rendererId: current.rendererId,
                ...(current.title ? { title: current.title } : {}),
                kind: 'message',
                text,
            });
        },

        async invokeAction(id, name, args) {
            const current = open(id);
            const action = actionsByName.get(name);
            if (!action) {
                const known = actions.map((candidate) => candidate.name).join(', ') || 'none';
                throw new WidgetValidationError(
                    `There is no host action "${name}" (there are: ${known}).`,
                );
            }
            const input = args ?? {};
            assertJson(input, 'The arguments', limits.dataBytes);
            assertMatchesSchema(action.inputSchema, input, `The arguments of ${name}`, 'args');
            if (action.approval === 'ask') {
                const manifest = (await store.get(current.rendererId))?.manifest;
                const allowed = await ask({
                    kind: 'action',
                    widgetId: id,
                    rendererId: current.rendererId,
                    rendererOrigin: manifest?.origin ?? 'agent',
                    action: name,
                    description: action.description,
                    args: input,
                });
                if (!allowed) throw new WidgetValidationError(`The user did not allow ${name}.`);
            }
            if (action.where === 'view') return { where: 'view' };
            const result = await action.run(input, {
                widgetId: id,
                rendererId: current.rendererId,
            });
            assertJson(result ?? null, `The result of ${name}`, limits.dataBytes);
            return { where: 'hub', result: result ?? null };
        },

        close(id) {
            const current = findWidget(state, id);
            if (!current || current.status === 'closed') return;
            apply({ type: 'status', id, status: 'closed' });
            const entry = waiting.get(id);
            if (entry) {
                waiting.delete(id);
                apply({ type: 'await', id, await: 'detached' });
                entry.resolve({ closed: true });
            }
            queuedErrors.delete(id);
            if (current.context !== undefined) apply({ type: 'context', id });
        },

        // ── Integration ──

        setApprover(next) {
            approve = next;
        },

        onFollowUp(listener) {
            followUpListeners.add(listener);
            for (const message of backlog.splice(0)) listener(message);
            return () => {
                followUpListeners.delete(listener);
            };
        },

        pendingContext() {
            const items: WidgetContextItem[] = [];
            let budget = limits.contextBytes;
            for (const current of state.widgets) {
                const errors = queuedErrors.get(current.id);
                const candidates: { kind: 'context' | 'errors'; text: string; raw: unknown }[] = [];
                if (current.context !== undefined && current.status !== 'closed') {
                    candidates.push({
                        kind: 'context',
                        text: JSON.stringify(current.context, null, 2),
                        raw: current.context,
                    });
                }
                if (errors?.length) {
                    candidates.push({
                        kind: 'errors',
                        text: errors.map(errorText).join('\n'),
                        raw: errors,
                    });
                }
                for (const candidate of candidates) {
                    const size = jsonBytes(candidate.text);
                    const text =
                        size <= budget
                            ? candidate.text
                            : `(${size} bytes, over what this prompt can carry; ask the user or show the widget's data instead.)`;
                    budget = Math.max(0, budget - jsonBytes(text));
                    const item: WidgetContextItem = {
                        widgetId: current.id,
                        rendererId: current.rendererId,
                        ...(current.title ? { title: current.title } : {}),
                        kind: candidate.kind,
                        text,
                    };
                    collected.set(item, candidate.raw);
                    items.push(item);
                }
            }
            return items;
        },

        consumeContext(items) {
            for (const item of items) {
                if (!collected.has(item)) continue;
                const raw = collected.get(item);
                if (item.kind === 'context') {
                    if (findWidget(state, item.widgetId)?.context === raw) {
                        apply({ type: 'context', id: item.widgetId });
                    }
                } else if (queuedErrors.get(item.widgetId) === raw) {
                    queuedErrors.delete(item.widgetId);
                }
            }
        },

        detachAwaits() {
            for (const id of [...waiting.keys()]) detach(id);
        },

        dispose() {
            if (disposed) return;
            disposed = true;
            stopStore();
            hub.detachAwaits();
            listeners.clear();
            followUpListeners.clear();
        },
    };

    return hub;
}
