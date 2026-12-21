/**
 * The plain-data vocabulary of agent widgets.
 *
 * A **renderer** is a small ES module an agent wrote (or the application
 * shipped) plus a manifest that says what it shows. A **widget** is one
 * instance of a renderer with its own data and state, shown in a sandboxed
 * frame. The hub holds every widget beside the agent; views draw copies.
 *
 * Everything here is JSON: it crosses the widget relay, and the hub's state
 * is rebuilt in every view from the same updates.
 *
 * Brands are string-keyed properties, never `unique symbol`s: each entry ships
 * its own rolled-up declarations, and a structural brand is the same type in
 * all of them (see `src/agent/types.ts`).
 */

/** A widget's id: a UUID minted by the hub. */
export type WidgetId = string & { readonly __brand: 'WidgetId' };

/** Mints a {@link WidgetId} from a string the hub produced. */
export function widgetId(value: string): WidgetId {
    return value as WidgetId;
}

/** A JSON Schema, as plain data. Drafts 4 to 2020-12 are understood. */
export type JsonSchema = { readonly [key: string]: unknown };

/**
 * How a renderer is mounted.
 *
 * - `dom`: `export default { render(element, data, ctx), update?(data) }`
 * - `react`: `export default function Widget({ data, ctx })`, mounted with the
 *   application's `react-dom/client`.
 */
export type RendererKind = 'dom' | 'react';

/** Who wrote a renderer. The application's are read-only to the agent. */
export type RendererOrigin = 'app' | 'agent';

export interface RendererManifest {
    /** Stable and chosen by its author, such as `arch-diagram`. */
    readonly id: string;
    /** What it shows and what data it takes, for the agent choosing one. */
    readonly description: string;
    readonly kind: RendererKind;
    /** When present, data is validated against it on show and on update. */
    readonly dataSchema?: JsonSchema;
    /** Origins it fetches from or opens sockets to: `https://api.example.com`. */
    readonly connectDomains?: readonly string[];
    /** Origins it loads images, fonts or styles from. */
    readonly resourceDomains?: readonly string[];
    /** The bare specifiers its code imports, read from the code when it was saved. */
    readonly imports: readonly string[];
    readonly origin: RendererOrigin;
    /** ISO 8601. Also the renderer's revision: a view compares it to notice an edit. */
    readonly updatedAt: string;
}

/** A renderer as a store keeps it. */
export interface StoredRenderer {
    readonly manifest: RendererManifest;
    /** The TSX its author wrote. */
    readonly source: string;
    /** That source as JavaScript, which the frame runs. Lines match the source's. */
    readonly code: string;
}

/** What an author gives to save a renderer. */
export interface SaveRendererInput {
    readonly id: string;
    readonly description: string;
    readonly kind: RendererKind;
    /** TSX, or plain JavaScript. */
    readonly source: string;
    readonly dataSchema?: JsonSchema;
    readonly connectDomains?: readonly string[];
    readonly resourceDomains?: readonly string[];
}

/**
 * A library a renderer may import by its bare specifier.
 *
 * Only the declaration lives in the hub: what the agent is told, and what
 * else the library imports. How it reaches a frame — a URL or a loader — is
 * the view's (`WidgetProvider`).
 */
export interface LibraryDeclaration {
    /** As a renderer imports it: `react`, `react-dom/client`, `baukasten-ui/core`. */
    readonly specifier: string;
    /** What it offers, for the agent. Libraries without one are listed by name only. */
    readonly description?: string;
    /**
     * The bare specifiers its own code imports, so a renderer that imports
     * this one is given those as well: `baukasten-ui/core` imports `react`.
     */
    readonly imports?: readonly string[];
    /**
     * A reference for the agent, in markdown: the exports a renderer uses and
     * what they take, such as `BAUKASTEN_CORE_REFERENCE` for
     * `baukasten-ui/core`. It goes into the guide, not the instructions, and
     * stays out of the hub's state, so views are never sent it.
     */
    readonly docs?: string;
}

/** Where a host action's handler runs. */
export type HostActionPlacement = 'view' | 'hub';

/**
 * An operation the application offers to widgets: `ctx.actions.openFile(…)`.
 *
 * Widgets call it as a tool the model never sees. The arguments are checked
 * against `inputSchema` and, when `approval` is `ask`, the user is asked
 * before it runs.
 */
export interface HostActionDeclaration {
    /** A JavaScript identifier: it becomes `ctx.actions[name]`. */
    readonly name: string;
    /** What it does, for the agent writing a renderer that calls it. */
    readonly description: string;
    readonly inputSchema?: JsonSchema;
    /**
     * `view`: the handler is the view's, given to `WidgetProvider`; it runs
     * in whichever view the widget is shown in. `hub`: the handler runs
     * beside the agent, where files and credentials are.
     */
    readonly where: HostActionPlacement;
    /** @default 'none' */
    readonly approval?: 'none' | 'ask';
}

/** Where a widget is in its life. */
export type WidgetStatus = 'pending' | 'rendered' | 'error' | 'closed';

/**
 * A widget the agent is waiting on (`show_widget` with `await`).
 *
 * - `waiting`: the tool call is open, and a submit becomes its result.
 * - `detached`: the call ended first; a submit becomes a follow-up prompt.
 * - `resolved`: a submit answered the call.
 */
export type WidgetAwait = 'waiting' | 'detached' | 'resolved';

/** Where in a widget's life an error happened. */
export type WidgetErrorPhase = 'load' | 'render' | 'update' | 'runtime';

export interface WidgetError {
    readonly phase: WidgetErrorPhase;
    readonly message: string;
    readonly stack?: string;
    /** The line in the renderer's source, when the error happened in its code. */
    readonly line?: number;
    readonly column?: number;
}

/** The network a widget was allowed, after approval. */
export interface WidgetPermissions {
    readonly connectDomains: readonly string[];
    readonly resourceDomains: readonly string[];
}

/** One widget, as every view draws it. */
export interface WidgetInstance {
    readonly id: WidgetId;
    readonly rendererId: string;
    readonly title?: string;
    readonly data: unknown;
    /** What the renderer saved with `ctx.setState`. Possibly written by an older version of it. */
    readonly viewState?: unknown;
    /** What the renderer last gave `ctx.updateContext`; cleared when a prompt carries it. */
    readonly context?: unknown;
    readonly status: WidgetStatus;
    readonly error?: WidgetError;
    readonly await?: WidgetAwait;
    /** Absent until its network requests have been approved or refused. */
    readonly permissions?: WidgetPermissions;
    /** Its last reported content height, reserved when a view mounts it again. */
    readonly height?: number;
    /** When it was shown, by the hub's clock. */
    readonly createdAt?: number;
}

/** What a renderer is asked when it reports something about itself. */
export type WidgetReport =
    | { readonly type: 'rendered' }
    | { readonly type: 'error'; readonly error: WidgetError }
    | { readonly type: 'height'; readonly height: number };

/** A host action, as views and frames know it: everything but the handler. */
export type HostActionInfo = HostActionDeclaration;

/** Everything a view draws, as plain data. */
export interface WidgetHubState {
    /** In the order they were shown. */
    readonly widgets: readonly WidgetInstance[];
    /** Each renderer's revision (`updatedAt`), by id, so a view notices an edit. */
    readonly renderers: Readonly<Record<string, string>>;
    readonly libraries: readonly LibraryDeclaration[];
    readonly actions: readonly HostActionInfo[];
}

/** What a widget asks the user to allow. */
export type WidgetApprovalRequest =
    | {
          readonly kind: 'network';
          readonly widgetId: WidgetId;
          readonly rendererId: string;
          readonly rendererOrigin: RendererOrigin;
          /** One origin, from the renderer's `connectDomains` or `resourceDomains`. */
          readonly domain: string;
      }
    | {
          readonly kind: 'action';
          readonly widgetId: WidgetId;
          readonly rendererId: string;
          readonly rendererOrigin: RendererOrigin;
          readonly action: string;
          readonly description: string;
          readonly args: unknown;
      };

export type WidgetApprovalOutcome = 'allow' | 'deny';

/** Decides one request. The hub's only gate: absent, everything is refused. */
export type WidgetApprover = (request: WidgetApprovalRequest) => Promise<WidgetApprovalOutcome>;

/** What the agent is told about the result of an action a widget called. */
export type HostActionOutcome =
    | { readonly where: 'hub'; readonly result: unknown }
    /** Allowed: the view runs its own handler. */
    | { readonly where: 'view' };

/**
 * Something a widget sent the agent between its tool calls: a message
 * (`ctx.sendMessage`), or a submit that no tool call was waiting for.
 */
export interface WidgetFollowUp {
    readonly widgetId: WidgetId;
    readonly rendererId: string;
    readonly title?: string;
    readonly kind: 'message' | 'submit';
    /** What to tell the agent, already worded. */
    readonly text: string;
    /** For a submit: what the widget submitted. */
    readonly result?: unknown;
}

/** Context waiting for the next prompt: what widgets reported since the last one. */
export interface WidgetContextItem {
    readonly widgetId: WidgetId;
    readonly rendererId: string;
    readonly title?: string;
    /** `context` from `ctx.updateContext`; `errors` the widget hit after it first rendered. */
    readonly kind: 'context' | 'errors';
    /** Already worded for the agent, and within the size limit. */
    readonly text: string;
}
