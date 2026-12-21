/**
 * A {@link WidgetHub} carried across a process boundary.
 *
 * The hub lives beside the agent; views — a chat webview, a cockpit page —
 * hold a copy of its state and send it what their frames report. The same
 * model as the agent relay (`serveAgentSession`/`connectToAgent`), with its
 * own tag, so one channel can carry both: a chat sends agent and widget
 * traffic over its one socket, and each half ignores what is not its own.
 *
 * **The state once, then every update.** A view says hello and is answered
 * with the hub's whole state; after that the hub broadcasts each update, and
 * every view applies it to its copy with {@link widgetHubReducer}.
 *
 * **Requests and answers, by id.** Every call from a view is a `request` and
 * gets a `response`, success or an error's message, addressed to that view.
 * A new method or message kind is ignored by a half that does not know it;
 * the version moves only for a change that breaks that.
 *
 * Messages are plain JSON. The application's transport — postMessage, a
 * WebSocket — must keep their order.
 */

import type {
    LoadedRenderer,
    WidgetHub,
    WidgetHubListener,
    WidgetHubView,
} from './createWidgetHub';
import { widgetHubReducer } from './hubState';
import type { WidgetHubUpdate } from './hubState';
import type { HostActionOutcome, WidgetHubState, WidgetId, WidgetReport } from './types';

// ─── Messages ───────────────────────────────────────────────────────────────

export const WIDGET_RELAY = 'baukasten.widget-relay';
export const WIDGET_RELAY_VERSION = 1;

interface Envelope {
    readonly relay: typeof WIDGET_RELAY;
    readonly version: typeof WIDGET_RELAY_VERSION;
}

/** The calls a view makes, by method: what each sends and is answered with. */
export interface WidgetRelayRequests {
    readonly loadRenderer: {
        readonly params: { readonly id: string };
        readonly result: LoadedRenderer;
    };
    readonly report: {
        readonly params: { readonly id: WidgetId; readonly report: WidgetReport };
        readonly result: null;
    };
    readonly setViewState: {
        readonly params: { readonly id: WidgetId; readonly viewState: unknown };
        readonly result: null;
    };
    readonly updateContext: {
        readonly params: { readonly id: WidgetId; readonly context: unknown };
        readonly result: null;
    };
    readonly submit: {
        readonly params: { readonly id: WidgetId; readonly result: unknown };
        readonly result: null;
    };
    readonly sendMessage: {
        readonly params: { readonly id: WidgetId; readonly text: string };
        readonly result: null;
    };
    readonly invokeAction: {
        readonly params: { readonly id: WidgetId; readonly name: string; readonly args: unknown };
        readonly result: HostActionOutcome;
    };
    readonly close: { readonly params: { readonly id: WidgetId }; readonly result: null };
}

export type WidgetRelayMethod = keyof WidgetRelayRequests;

export type WidgetRelayMessage =
    | (Envelope & { readonly kind: 'hello'; readonly view: string })
    /** Addressed to one view in answer to its hello; broadcast, with no `view`, when a hub starts serving. */
    | (Envelope & {
          readonly kind: 'state';
          readonly view?: string;
          readonly state: WidgetHubState;
      })
    | (Envelope & { readonly kind: 'update'; readonly update: WidgetHubUpdate })
    | {
          readonly [M in WidgetRelayMethod]: Envelope & {
              readonly kind: 'request';
              readonly view: string;
              readonly id: number;
              readonly method: M;
              readonly params: WidgetRelayRequests[M]['params'];
          };
      }[WidgetRelayMethod]
    | (Envelope & {
          readonly kind: 'response';
          readonly view: string;
          readonly id: number;
      } & (
              | { readonly ok: true; readonly result: unknown }
              | { readonly ok: false; readonly error: string }
          ))
    | (Envelope & { readonly kind: 'closed' });

type WidgetRelayRequest = Extract<WidgetRelayMessage, { kind: 'request' }>;

/** Whether a message on a shared channel is the widget relay's, in a version this build speaks. */
export function isWidgetRelayMessage(message: unknown): message is WidgetRelayMessage {
    if (typeof message !== 'object' || message === null) return false;
    const { relay, version, kind } = message as Record<string, unknown>;
    return relay === WIDGET_RELAY && version === WIDGET_RELAY_VERSION && typeof kind === 'string';
}

/**
 * The application's transport, as the relay uses it: the same shape as the
 * agent relay's channel, so one object can serve both. Write `send` to take
 * any message (`send(message: unknown)`) and it fits both types.
 */
export interface WidgetRelayChannel {
    send(message: WidgetRelayMessage): void;
    /** Listens until the returned function is called. */
    onMessage(listener: (message: unknown) => void): () => void;
}

function envelope(): Envelope {
    return { relay: WIDGET_RELAY, version: WIDGET_RELAY_VERSION };
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

// ─── Hub ────────────────────────────────────────────────────────────────────

/**
 * Serves a hub to views across `channel`, until the returned function is
 * called. Disposing tells the views; it does not end the hub.
 */
export function serveWidgetHub(hub: WidgetHub, channel: WidgetRelayChannel): () => void {
    let disposed = false;
    const send = (message: WidgetRelayMessage) => {
        if (!disposed) channel.send(message);
    };

    const unsubscribe = hub.subscribe((update) => send({ ...envelope(), kind: 'update', update }));

    const run = (request: WidgetRelayRequest): Promise<unknown> | unknown => {
        switch (request.method) {
            case 'loadRenderer':
                return hub.loadRenderer(request.params.id);
            case 'report':
                hub.report(request.params.id, request.params.report);
                return null;
            case 'setViewState':
                return hub.setViewState(request.params.id, request.params.viewState);
            case 'updateContext':
                return hub.updateContext(request.params.id, request.params.context);
            case 'submit':
                return hub.submit(request.params.id, request.params.result);
            case 'sendMessage':
                return hub.sendMessage(request.params.id, request.params.text);
            case 'invokeAction':
                return hub.invokeAction(
                    request.params.id,
                    request.params.name,
                    request.params.args,
                );
            case 'close':
                hub.close(request.params.id);
                return null;
            default: {
                const unknown: { readonly method?: unknown } = request;
                throw new Error(`Unknown request: ${String(unknown.method)}.`);
            }
        }
    };

    const answer = (request: WidgetRelayRequest) => {
        const { view, id } = request;
        new Promise((resolve) => resolve(run(request))).then(
            (result) =>
                send({
                    ...envelope(),
                    kind: 'response',
                    view,
                    id,
                    ok: true,
                    result: result ?? null,
                }),
            (error: unknown) =>
                send({
                    ...envelope(),
                    kind: 'response',
                    view,
                    id,
                    ok: false,
                    error: errorMessage(error),
                }),
        );
    };

    const unlisten = channel.onMessage((message) => {
        if (disposed || !isWidgetRelayMessage(message)) return;
        if (message.kind === 'hello') {
            send({ ...envelope(), kind: 'state', view: message.view, state: hub.state });
        } else if (message.kind === 'request') {
            answer(message);
        }
    });

    // For a view that said hello before the hub was serving.
    send({ ...envelope(), kind: 'state', state: hub.state });

    return () => {
        if (disposed) return;
        send({ ...envelope(), kind: 'closed' });
        disposed = true;
        unlisten();
        unsubscribe();
    };
}

// ─── View ───────────────────────────────────────────────────────────────────

/** A hub served across a channel: a copy of its state, kept up to date. */
export interface RelayedWidgetHub extends WidgetHubView {
    /** Whether the hub is serving. False after it said it stopped, until it serves again. */
    readonly connected: boolean;
    /** Stops listening. Calls still waiting reject. The hub is not told. */
    dispose(): void;
}

export interface ConnectToWidgetHubOptions {
    /** Gives up waiting for the hub: the promise rejects with the signal's reason. */
    readonly signal?: AbortSignal;
    /** This view's id. Defaults to a random one. */
    readonly id?: string;
}

function randomView(): string {
    return `widget-view-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

/**
 * The hub a process serves across `channel`. Resolves once the hub answers
 * with its state; if it is not serving yet, waits for it.
 */
export function connectToWidgetHub(
    channel: WidgetRelayChannel,
    options: ConnectToWidgetHubOptions = {},
): Promise<RelayedWidgetHub> {
    const view = options.id ?? randomView();
    const { signal } = options;

    return new Promise((resolveHub, rejectHub) => {
        if (signal?.aborted) {
            rejectHub(signal.reason);
            return;
        }
        const listeners = new Set<WidgetHubListener>();
        const waiting = new Map<
            number,
            { resolve(value: unknown): void; reject(error: Error): void }
        >();
        let state: WidgetHubState | undefined;
        let relayed: RelayedWidgetHub | undefined;
        let connected = false;
        let disposed = false;
        let nextId = 1;

        const apply = (update: WidgetHubUpdate) => {
            if (!state) return;
            state = widgetHubReducer(state, update);
            for (const listener of [...listeners]) {
                if (disposed) return;
                listener(update, state);
            }
        };

        const rejectWaiting = (reason: string) => {
            const all = [...waiting.values()];
            waiting.clear();
            for (const { reject } of all) reject(new Error(reason));
        };

        const request = <M extends WidgetRelayMethod>(
            method: M,
            params: WidgetRelayRequests[M]['params'],
        ): Promise<WidgetRelayRequests[M]['result']> => {
            if (disposed)
                return Promise.reject(new Error('The connection to the widgets was closed.'));
            const id = nextId++;
            return new Promise((resolve, reject) => {
                waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
                channel.send({
                    ...envelope(),
                    kind: 'request',
                    view,
                    id,
                    method,
                    params,
                } as WidgetRelayRequest);
            });
        };

        const dispose = () => {
            if (disposed) return;
            disposed = true;
            unlisten();
            signal?.removeEventListener('abort', abort);
            listeners.clear();
            rejectWaiting('The connection to the widgets was closed.');
        };

        const abort = () => {
            dispose();
            rejectHub(signal?.reason);
        };

        const create = (): RelayedWidgetHub => ({
            get state() {
                return state!;
            },
            get connected() {
                return connected;
            },
            subscribe(listener) {
                if (disposed) return () => undefined;
                listeners.add(listener);
                return () => {
                    listeners.delete(listener);
                };
            },
            loadRenderer: (id) => request('loadRenderer', { id }),
            report: (id, report) => {
                request('report', { id, report }).catch(() => undefined);
            },
            setViewState: (id, viewState) =>
                request('setViewState', { id, viewState }).then(() => undefined),
            updateContext: (id, context) =>
                request('updateContext', { id, context }).then(() => undefined),
            submit: (id, result) => request('submit', { id, result }).then(() => undefined),
            sendMessage: (id, text) => request('sendMessage', { id, text }).then(() => undefined),
            invokeAction: (id, name, args) => request('invokeAction', { id, name, args }),
            close: (id) => {
                request('close', { id }).catch(() => undefined);
            },
            dispose,
        });

        const receive = (message: WidgetRelayMessage) => {
            switch (message.kind) {
                case 'state':
                    if (message.view !== undefined && message.view !== view) return;
                    connected = true;
                    if (!relayed) {
                        state = message.state;
                        relayed = create();
                        signal?.removeEventListener('abort', abort);
                        resolveHub(relayed);
                        return;
                    }
                    apply({ type: 'replace', state: message.state });
                    return;
                case 'update':
                    apply(message.update);
                    return;
                case 'response': {
                    if (message.view !== view) return;
                    const pending = waiting.get(message.id);
                    if (!pending) return;
                    waiting.delete(message.id);
                    if (message.ok) pending.resolve(message.result);
                    else pending.reject(new Error(message.error));
                    return;
                }
                case 'closed':
                    connected = false;
                    rejectWaiting('The widgets are no longer available.');
                    // Tells listeners something changed, with the same state.
                    if (state) apply({ type: 'replace', state });
                    return;
                default:
                    return;
            }
        };

        const unlisten = channel.onMessage((message) => {
            if (!disposed && isWidgetRelayMessage(message)) receive(message);
        });
        signal?.addEventListener('abort', abort);
        channel.send({ ...envelope(), kind: 'hello', view });
    });
}
