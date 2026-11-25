/**
 * An {@link AgentConnection} carried across a process boundary.
 *
 * The agent often runs in one process and its UI in another: an editor's
 * extension host spawns the agent and speaks its protocol, and a webview draws
 * the chat. Every application in that position wrote the same relay by hand —
 * a message for the agent's state, one for each update, one for each request
 * the user answers and one for each answer, a "the view is ready" handshake —
 * and named its protocol in every one of them. Here it is once, over the
 * protocol-free connection: the host half serves whatever connection the
 * application made, and the view half *is* a connection, so `useAgentSession`
 * drives it without knowing it is relayed.
 *
 * **The transport is the application's.** postMessage, vscode-messenger, a
 * socket — whatever it has, it adapts to {@link AgentRelayChannel}, which asks
 * only to send a message and to hear them. Messages are plain JSON data, and
 * share the channel with the application's own traffic: each carries
 * `relay: AGENT_RELAY` and a `version`, and each half ignores anything else.
 *
 * **Requests and answers, by id.** Every call from the view is a `request`
 * with a method, and every request gets a `response` — success or an error's
 * message — addressed to the view that sent it. Calls that return nothing get
 * one too, so a view newer than its host hears "unknown request" rather than
 * nothing. Anything added later, in either direction, is a new method or a new
 * message kind: a half that does not know one ignores it, and nothing existing
 * changes shape. The version moves only for a change that breaks that.
 *
 * **One subscription, many views.** The host subscribes to its connection once
 * and broadcasts what it hears, keeping the latest status, modes, commands and
 * usage. A view that says hello — a webview that has just loaded, or reloaded
 * — is answered with those, so it draws the truth at once. Subscribing again
 * per view would get the same current state, but would also have the host
 * broadcast every update once per subscription, to every view.
 *
 * The transcript is not replayed: it is the UI's to keep, as it is for any
 * connection. A webview that reloads therefore starts with an empty
 * transcript; keeping one across a reload is the application's (its webview
 * state, or a log on the host).
 *
 * **The application's services cross too.** What it plugs in beside the agent
 * — its `@` and `/` sources, an attachment picker, the session's changes, its
 * servers ({@link AgentServices}) — usually lives where the agent does, beside
 * the files and the editor's pickers. The host is given them, says in its
 * state which it has, answers their calls as requests and broadcasts what
 * they report; the view's connection carries the same pieces as proxies in
 * its `services`. So an application's features need no message of its own
 * either. Its approvals need nothing at all: composed onto the connection
 * (`withAppApprovals`), they are the connection's.
 */

import { toPortableAttachment } from './attachments';
import type {
    AgentConnection,
    AgentModes,
    AgentSessionEvent,
    AgentSessionListener,
    AgentStatus,
} from './connection';
import type { ResourceContent, UsageReadout } from './servers';
import type {
    AgentServices,
    PickedAttachment,
    ServerService,
    ServerSnapshot,
    SessionChangeService,
} from './services';
import type {
    ApprovalDecision,
    CommandItem,
    CommandSource,
    InputResponse,
    MentionItem,
    MentionSource,
    PromptAttachment,
    PromptValue,
    ServerId,
    SessionChange,
    SourceResult,
} from './types';

// ─── Messages ───────────────────────────────────────────────────────────────

/** The `relay` every relay message carries, so it can share a channel. */
export const AGENT_RELAY = 'baukasten.agent-relay';

/**
 * The relay's version. Both halves ignore messages of another one, so a view
 * and a host built against incompatible versions talk past each other rather
 * than misread each other. New methods and message kinds do not move it.
 */
export const AGENT_RELAY_VERSION = 1;

interface RelayEnvelope {
    readonly relay: typeof AGENT_RELAY;
    readonly version: typeof AGENT_RELAY_VERSION;
}

/** What a view needs to draw the session at once: the latest of each. */
export interface AgentRelayState {
    readonly status: AgentStatus;
    readonly modes: AgentModes;
    readonly commands: readonly CommandItem[];
    /** Absent until the connection has reported any. */
    readonly usage?: UsageReadout;
    /** Whether the host's connection has a `start`, and so the view's does. */
    readonly canStart: boolean;
    /**
     * The application's services the host was given, and which of their
     * optional methods each has. Absent from a host that has none, or that
     * predates them.
     */
    readonly services?: AgentRelayServices;
    /** The latest the changes service reported, when there is one. */
    readonly changes?: readonly SessionChange[];
    /** The latest the server service reported, when there is one. */
    readonly servers?: ServerSnapshot;
}

/**
 * Which of {@link AgentServices} a host offers, so the view's connection has
 * a proxy exactly for those — and each proxy an optional method exactly when
 * the host's service has it, as `start` follows `canStart`.
 */
export interface AgentRelayServices {
    readonly mentions?: boolean;
    readonly commands?: { readonly completeArgument: boolean };
    readonly attachments?: boolean;
    readonly changes?: { readonly revert: boolean };
    readonly servers?: {
        readonly refresh: boolean;
        readonly setEnabledTools: boolean;
        readonly readResource: boolean;
    };
}

type NoParams = { readonly [key: string]: never };

/**
 * The calls a view makes, by method: what each sends and what it is answered
 * with. Each is one of {@link AgentConnection}'s methods, or — dotted — one of
 * an application service's ({@link AgentServices}).
 */
export interface AgentRelayRequests {
    readonly prompt: {
        readonly params: {
            readonly prompt: PromptValue;
            /** Read by {@link toPortableAttachment}: no `File`, no preview URL. */
            readonly attachments: readonly PromptAttachment[];
        };
        readonly result: null;
    };
    readonly cancel: { readonly params: NoParams; readonly result: null };
    readonly setMode: { readonly params: { readonly modeId: string }; readonly result: null };
    readonly answerApproval: {
        readonly params: { readonly id: string; readonly decision: ApprovalDecision };
        readonly result: null;
    };
    readonly answerInput: {
        readonly params: { readonly response: InputResponse };
        readonly result: null;
    };
    readonly start: { readonly params: NoParams; readonly result: null };

    // The application's services: AgentServices, method by method.
    readonly 'mentions.search': {
        readonly params: { readonly query: string; readonly cursor?: string };
        readonly result: SourceResult<MentionItem>;
    };
    readonly 'commands.search': {
        readonly params: { readonly query: string; readonly cursor?: string };
        readonly result: SourceResult<CommandItem>;
    };
    readonly 'commands.completeArgument': {
        readonly params: {
            readonly command: string;
            readonly argument: string;
            readonly partial: string;
            readonly filled?: Readonly<Record<string, string>>;
        };
        readonly result: readonly string[];
    };
    readonly 'attachments.pick': {
        readonly params: NoParams;
        /** Without a `File` or a preview URL, which mean nothing in the view. */
        readonly result: readonly PickedAttachment[];
    };
    readonly 'changes.revert': {
        readonly params: { readonly change: SessionChange };
        readonly result: boolean;
    };
    readonly 'servers.refresh': {
        readonly params: { readonly serverId: ServerId };
        readonly result: null;
    };
    readonly 'servers.setEnabledTools': {
        readonly params: { readonly enabled: Readonly<Record<string, readonly string[]>> };
        readonly result: null;
    };
    readonly 'servers.readResource': {
        readonly params: { readonly uri: string; readonly serverId?: ServerId };
        readonly result: readonly ResourceContent[];
    };
}

export type AgentRelayMethod = keyof AgentRelayRequests;

/** A view introducing itself; the host answers with a `state` addressed to it. */
export interface AgentRelayHello extends RelayEnvelope {
    readonly kind: 'hello';
    /** The view's id, which the host addresses its answers to. */
    readonly view: string;
}

/**
 * The session's current state. Addressed to one view in answer to its hello;
 * broadcast, with no `view`, when a host starts serving — so a view that was
 * waiting before the host was there hears it too.
 */
export interface AgentRelayStateMessage extends RelayEnvelope {
    readonly kind: 'state';
    readonly view?: string;
    readonly state: AgentRelayState;
}

/** Something the connection reported, broadcast to every view. */
export interface AgentRelayEvent extends RelayEnvelope {
    readonly kind: 'event';
    readonly event: AgentSessionEvent;
}

/**
 * Something one of the application's services reported, broadcast to every
 * view: the whole new value, as a connection reports its state.
 */
export type AgentRelayServiceUpdate = RelayEnvelope & { readonly kind: 'service' } & (
        | { readonly service: 'changes'; readonly changes: readonly SessionChange[] }
        | { readonly service: 'servers'; readonly servers: ServerSnapshot }
    );

/** One call from a view. Its `id` is the view's own, unique among its requests. */
export type AgentRelayRequest = {
    readonly [M in AgentRelayMethod]: RelayEnvelope & {
        readonly kind: 'request';
        readonly view: string;
        readonly id: number;
        readonly method: M;
        readonly params: AgentRelayRequests[M]['params'];
    };
}[AgentRelayMethod];

/** The answer to one request, addressed to the view that made it. */
export type AgentRelayResponse = RelayEnvelope & {
    readonly kind: 'response';
    readonly view: string;
    readonly id: number;
} & (
        | { readonly ok: true; readonly result: unknown }
        | {
              readonly ok: false;
              /** A message the user can read: what the call's `Error` said. */
              readonly error: string;
          }
    );

/**
 * The host stopped serving. A view rejects what it is still waiting on and
 * shows the agent as stopped, until a host serves again.
 */
export interface AgentRelayClosed extends RelayEnvelope {
    readonly kind: 'closed';
}

export type AgentRelayMessage =
    | AgentRelayHello
    | AgentRelayStateMessage
    | AgentRelayEvent
    | AgentRelayServiceUpdate
    | AgentRelayRequest
    | AgentRelayResponse
    | AgentRelayClosed;

/**
 * Whether a message on a shared channel is the relay's, in a version this
 * build speaks. Checks the envelope only: a kind this build does not know
 * passes, and is ignored by the half that receives it.
 */
export function isAgentRelayMessage(message: unknown): message is AgentRelayMessage {
    if (typeof message !== 'object' || message === null) return false;
    const { relay, version, kind } = message as Record<string, unknown>;
    return relay === AGENT_RELAY && version === AGENT_RELAY_VERSION && typeof kind === 'string';
}

// ─── Channel ────────────────────────────────────────────────────────────────

/**
 * The application's transport, as the relay uses it.
 *
 * `send` posts one message to the other side; whatever arrives from it goes
 * to the `onMessage` listeners. The relay's messages are plain data and
 * survive `JSON.stringify` and `structuredClone`, so any transport that
 * carries JSON will do. They may share the channel with anything else: a
 * listener is handed every message, and the relay keeps only its own.
 *
 * A host serving several views — one panel per window, say — gives one
 * channel that sends to all of them and hears from each. Views tell their
 * answers apart by id, and ignore the others'.
 */
export interface AgentRelayChannel {
    send(message: AgentRelayMessage): void;
    /** Listens until the returned function is called. */
    onMessage(listener: (message: unknown) => void): () => void;
}

function envelope(): RelayEnvelope {
    return { relay: AGENT_RELAY, version: AGENT_RELAY_VERSION };
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

const STOPPED: AgentStatus = { state: 'stopped' };

// ─── Host ───────────────────────────────────────────────────────────────────

export interface ServeAgentConnectionOptions {
    /**
     * The application's services, served beside the connection: the view's
     * connection carries them as proxies in its `services`.
     */
    readonly services?: AgentServices;
}

/** Which services there are, for the view to make proxies of. */
function describeServices(services: AgentServices): AgentRelayServices {
    const { mentions, commands, attachments, changes, servers } = services;
    return {
        ...(mentions ? { mentions: true } : {}),
        ...(commands ? { commands: { completeArgument: !!commands.completeArgument } } : {}),
        ...(attachments ? { attachments: true } : {}),
        ...(changes ? { changes: { revert: !!changes.revert } } : {}),
        ...(servers
            ? {
                  servers: {
                      refresh: !!servers.refresh,
                      setEnabledTools: !!servers.setEnabledTools,
                      readResource: !!servers.readResource,
                  },
              }
            : {}),
    };
}

/** What a picker returned, without what cannot cross. */
function portablePick(attachment: PickedAttachment): PickedAttachment {
    const portable = { ...attachment };
    delete portable.file;
    delete portable.previewUrl;
    return portable;
}

function missing(service: string): never {
    throw new Error(`This host offers no ${service}.`);
}

/**
 * Serves a connection to views across `channel`, until the returned function
 * is called.
 *
 * Runs where the connection is — beside the agent, typically. Subscribes to
 * the connection once, broadcasts every event, and answers each view's hello
 * with the current state; runs the views' calls and answers each, a rejected
 * prompt with its error's message. The application's services, when given,
 * are served the same way: subscribed to once, their reports broadcast, their
 * methods run as requests. Disposing unsubscribes, stops listening, and tells
 * the views the host has gone; it does not end the connection, which is the
 * application's.
 */
export function serveAgentConnection(
    connection: AgentConnection,
    channel: AgentRelayChannel,
    options: ServeAgentConnectionOptions = {},
): () => void {
    const services = options.services ?? {};
    let disposed = false;
    // What the connection reports while being subscribed is its current state,
    // which the views get in one `state` once subscribing is done.
    let subscribing = true;
    let status: AgentStatus = STOPPED;
    let modes: AgentModes = { available: [] };
    let commands: readonly CommandItem[] = [];
    let usage: UsageReadout | undefined;
    let changes: readonly SessionChange[] | undefined;
    let servers: ServerSnapshot | undefined;
    const offered = describeServices(services);

    const send = (message: AgentRelayMessage) => {
        if (!disposed) channel.send(message);
    };

    const snapshot = (): AgentRelayState => ({
        status,
        modes,
        commands,
        ...(usage ? { usage } : {}),
        canStart: typeof connection.start === 'function',
        ...(Object.keys(offered).length > 0 ? { services: offered } : {}),
        ...(changes ? { changes } : {}),
        ...(servers ? { servers } : {}),
    });

    const unsubscribe = connection.subscribe((event) => {
        if (disposed) return;
        switch (event.type) {
            case 'status':
                status = event.status;
                break;
            case 'modes':
                modes = event.modes;
                break;
            case 'commands':
                commands = event.commands;
                break;
            case 'usage':
                usage = event.usage;
                break;
        }
        if (!subscribing) send({ ...envelope(), kind: 'event', event });
    });
    // Each told its current value on subscribing, which the state carries.
    const unsubscribeChanges = services.changes?.subscribe((next) => {
        if (disposed) return;
        changes = next;
        if (!subscribing) send({ ...envelope(), kind: 'service', service: 'changes', changes });
    });
    const unsubscribeServers = services.servers?.subscribe((next) => {
        if (disposed) return;
        servers = next;
        if (!subscribing) send({ ...envelope(), kind: 'service', service: 'servers', servers });
    });
    subscribing = false;

    // Runs one call, as the connection's own method. A throw becomes the
    // response's error rather than escaping into the transport's listener.
    const run = (request: AgentRelayRequest): Promise<unknown> => {
        switch (request.method) {
            case 'prompt':
                return connection
                    .sendPrompt(request.params.prompt, request.params.attachments)
                    .then(() => null);
            case 'cancel':
                connection.cancel();
                return Promise.resolve(null);
            case 'setMode':
                connection.setMode(request.params.modeId);
                return Promise.resolve(null);
            case 'answerApproval':
                connection.answerApproval(request.params.id, request.params.decision);
                return Promise.resolve(null);
            case 'answerInput':
                connection.answerInput(request.params.response);
                return Promise.resolve(null);
            case 'start':
                if (!connection.start) {
                    throw new Error("This agent can't be started from here.");
                }
                connection.start();
                return Promise.resolve(null);

            case 'mentions.search': {
                const source = services.mentions ?? missing('mentions');
                return source.search(request.params);
            }
            case 'commands.search': {
                const source = services.commands ?? missing('commands');
                return source.search(request.params);
            }
            case 'commands.completeArgument': {
                const source = services.commands ?? missing('commands');
                const { command, argument, partial, filled } = request.params;
                return source.completeArgument
                    ? source.completeArgument(command, argument, partial, undefined, filled)
                    : Promise.resolve([]);
            }
            case 'attachments.pick': {
                const picker = services.attachments ?? missing('attachment picker');
                return picker.pick().then((picked) => picked.map(portablePick));
            }
            // Called as methods, so a service that is a class keeps its `this`.
            case 'changes.revert': {
                const service = services.changes;
                if (!service?.revert) return missing('way to revert a change');
                return Promise.resolve(service.revert(request.params.change));
            }
            case 'servers.refresh': {
                const service = services.servers;
                if (!service?.refresh) return missing('way to refresh a server');
                return Promise.resolve(service.refresh(request.params.serverId)).then(() => null);
            }
            case 'servers.setEnabledTools': {
                const service = services.servers;
                if (!service?.setEnabledTools) return missing('way to enable tools');
                return Promise.resolve(service.setEnabledTools(request.params.enabled)).then(
                    () => null,
                );
            }
            case 'servers.readResource': {
                const service = services.servers;
                if (!service?.readResource) return missing('way to read a resource');
                const { uri, serverId } = request.params;
                return Promise.resolve(service.readResource(uri, serverId));
            }
            default: {
                const unknown: { readonly method?: unknown } = request;
                throw new Error(`Unknown request: ${String(unknown.method)}.`);
            }
        }
    };

    const answer = (request: AgentRelayRequest) => {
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
        if (disposed || !isAgentRelayMessage(message)) return;
        switch (message.kind) {
            case 'hello':
                send({ ...envelope(), kind: 'state', view: message.view, state: snapshot() });
                return;
            case 'request':
                answer(message);
                return;
            // The views' to hear, or a kind from a later version.
            default:
                return;
        }
    });

    // For a view already waiting: one that loaded before the host was serving
    // said hello to nobody.
    send({ ...envelope(), kind: 'state', state: snapshot() });

    return () => {
        if (disposed) return;
        send({ ...envelope(), kind: 'closed' });
        disposed = true;
        unlisten();
        unsubscribe();
        unsubscribeChanges?.();
        unsubscribeServers?.();
    };
}

// ─── View ───────────────────────────────────────────────────────────────────

/** A connection to an agent served across a channel. */
export interface RelayedAgentConnection extends AgentConnection {
    /**
     * The application's services the host offers, as proxies: pass them to
     * `useAgentSession`'s `services`. Empty when it offers none. Fixed when
     * the connection is made — a host that serves afresh with other services
     * needs a new connection to show them.
     */
    readonly services: AgentServices;
    /**
     * Stops listening to the channel. Listeners hear nothing more, and a
     * prompt still waiting for the host's answer rejects. The host, which
     * keeps no record of views, is not told.
     */
    dispose(): void;
}

export interface ConnectToAgentOptions {
    /**
     * Gives up waiting for the host: the promise rejects with the signal's
     * reason and the channel is let go. For a view that unmounts before the
     * host has answered.
     */
    readonly signal?: AbortSignal;
    /**
     * This view's id, which the host addresses its answers to. Defaults to a
     * random one; give one only when the transport already has a better name.
     */
    readonly id?: string;
}

interface Waiting {
    readonly resolve: (result: unknown) => void;
    readonly reject: (error: unknown) => void;
}

function randomId(): string {
    return `view-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

/**
 * A connection to the agent a host serves across `channel`.
 *
 * Says hello and resolves once the host answers with the session's state —
 * not before, so that `subscribe` can always deliver current state first, and
 * so that `start` exists exactly when the host's connection has one. Until
 * then there is no connection to draw, and a UI shows that it is connecting.
 * If the host is not serving yet, the promise waits for it.
 *
 * Attachments are read into plain data before they cross, by
 * {@link toPortableAttachment}: a file the view cannot read rejects the prompt
 * with an error that names it, as a prompt the agent refused would.
 *
 * The calls that return nothing — cancel, a mode, an answer, start — are sent
 * and not waited on, as the connection's contract has it; their effect comes
 * back as events.
 */
export function connectToAgent(
    channel: AgentRelayChannel,
    options: ConnectToAgentOptions = {},
): Promise<RelayedAgentConnection> {
    const view = options.id ?? randomId();
    const { signal } = options;

    return new Promise((resolveConnection, rejectConnection) => {
        if (signal?.aborted) {
            rejectConnection(signal.reason);
            return;
        }

        const listeners = new Set<AgentSessionListener>();
        const changeListeners = new Set<(changes: readonly SessionChange[]) => void>();
        const serverListeners = new Set<(servers: ServerSnapshot) => void>();
        const waiting = new Map<number, Waiting>();
        let state: AgentRelayState | undefined;
        let connection: RelayedAgentConnection | undefined;
        let nextId = 1;
        let disposed = false;

        const emit = (event: AgentSessionEvent) => {
            for (const listener of [...listeners]) {
                if (disposed) return;
                listener(event);
            }
        };

        const tellChanges = (changes: readonly SessionChange[]) => {
            for (const listener of [...changeListeners]) {
                if (disposed) return;
                listener(changes);
            }
        };
        const tellServers = (servers: ServerSnapshot) => {
            for (const listener of [...serverListeners]) {
                if (disposed) return;
                listener(servers);
            }
        };

        const stateEvents = (current: AgentRelayState): AgentSessionEvent[] => [
            { type: 'status', status: current.status },
            { type: 'modes', modes: current.modes },
            { type: 'commands', commands: current.commands },
            ...(current.usage ? [{ type: 'usage', usage: current.usage } as const] : []),
        ];

        const rejectWaiting = (reason: string) => {
            const all = [...waiting.values()];
            waiting.clear();
            for (const { reject } of all) reject(new Error(reason));
        };

        /**
         * One call, answered by id. A `signal` gives up waiting — a search
         * the user typed past — and drops the answer when it comes; the host
         * is not told, and finishes the call anyway.
         */
        const request = <M extends AgentRelayMethod>(
            method: M,
            params: AgentRelayRequests[M]['params'],
            requestSignal?: AbortSignal,
        ): Promise<AgentRelayRequests[M]['result']> => {
            if (disposed) {
                return Promise.reject(new Error('The connection to the agent was closed.'));
            }
            if (requestSignal?.aborted) return Promise.reject(requestSignal.reason);
            const id = nextId++;
            return new Promise((resolve, reject) => {
                const giveUp = () => {
                    waiting.delete(id);
                    reject(requestSignal?.reason);
                };
                requestSignal?.addEventListener('abort', giveUp, { once: true });
                const done =
                    <T>(settle: (value: T) => void) =>
                    (value: T) => {
                        requestSignal?.removeEventListener('abort', giveUp);
                        settle(value);
                    };
                waiting.set(id, {
                    resolve: done(resolve as (result: unknown) => void),
                    reject: done(reject),
                });
                channel.send({
                    ...envelope(),
                    kind: 'request',
                    view,
                    id,
                    method,
                    params,
                } as AgentRelayRequest);
            });
        };

        // Sent and not waited on; a failure has nowhere to go but the console
        // of whoever cares, and the connection's events say what happened.
        const fire = <M extends AgentRelayMethod>(
            method: M,
            params: AgentRelayRequests[M]['params'],
        ) => {
            request(method, params).catch(() => undefined);
        };

        const abort = () => {
            dispose();
            rejectConnection(signal?.reason);
        };

        const dispose = () => {
            if (disposed) return;
            disposed = true;
            unlisten();
            signal?.removeEventListener('abort', abort);
            listeners.clear();
            changeListeners.clear();
            serverListeners.clear();
            rejectWaiting('The connection to the agent was closed.');
        };

        /** Proxies for the services the host offers, each calling across. */
        const proxies = (offered: AgentRelayServices | undefined): AgentServices => {
            if (!offered) return {};
            const mentions: MentionSource | undefined = offered.mentions
                ? {
                      search: ({ query, cursor, signal: aborted }) =>
                          request('mentions.search', { query, cursor }, aborted),
                  }
                : undefined;
            const commands: CommandSource | undefined = offered.commands
                ? {
                      search: ({ query, cursor, signal: aborted }) =>
                          request('commands.search', { query, cursor }, aborted),
                      ...(offered.commands.completeArgument
                          ? {
                                completeArgument: (command, argument, partial, aborted, filled) =>
                                    request(
                                        'commands.completeArgument',
                                        { command, argument, partial, filled },
                                        aborted,
                                    ),
                            }
                          : {}),
                  }
                : undefined;
            const changes: SessionChangeService | undefined = offered.changes
                ? {
                      subscribe(listener) {
                          if (disposed) return () => undefined;
                          changeListeners.add(listener);
                          if (state?.changes) listener(state.changes);
                          return () => {
                              changeListeners.delete(listener);
                          };
                      },
                      ...(offered.changes.revert
                          ? { revert: (change) => request('changes.revert', { change }) }
                          : {}),
                  }
                : undefined;
            const servers: ServerService | undefined = offered.servers
                ? {
                      subscribe(listener) {
                          if (disposed) return () => undefined;
                          serverListeners.add(listener);
                          if (state?.servers) listener(state.servers);
                          return () => {
                              serverListeners.delete(listener);
                          };
                      },
                      ...(offered.servers.refresh
                          ? {
                                refresh: (serverId: ServerId) =>
                                    request('servers.refresh', { serverId }).then(() => undefined),
                            }
                          : {}),
                      ...(offered.servers.setEnabledTools
                          ? {
                                setEnabledTools: (enabled) =>
                                    request('servers.setEnabledTools', { enabled }).then(
                                        () => undefined,
                                    ),
                            }
                          : {}),
                      ...(offered.servers.readResource
                          ? {
                                readResource: (uri: string, serverId?: ServerId) =>
                                    request('servers.readResource', { uri, serverId }),
                            }
                          : {}),
                  }
                : undefined;
            return {
                ...(mentions ? { mentions } : {}),
                ...(commands ? { commands } : {}),
                ...(offered.attachments
                    ? { attachments: { pick: () => request('attachments.pick', {}) } }
                    : {}),
                ...(changes ? { changes } : {}),
                ...(servers ? { servers } : {}),
            };
        };

        const create = (initial: AgentRelayState): RelayedAgentConnection => ({
            subscribe(listener) {
                if (disposed) return () => undefined;
                listeners.add(listener);
                for (const event of stateEvents(state ?? initial)) listener(event);
                return () => {
                    listeners.delete(listener);
                };
            },
            async sendPrompt(prompt, attachments) {
                const portable = await Promise.all(attachments.map(toPortableAttachment));
                await request('prompt', { prompt, attachments: portable });
            },
            services: proxies(initial.services),
            cancel: () => fire('cancel', {}),
            setMode: (modeId) => fire('setMode', { modeId }),
            answerApproval: (id, decision) => fire('answerApproval', { id, decision }),
            answerInput: (response) => fire('answerInput', { response }),
            ...(initial.canStart ? { start: () => fire('start', {}) } : {}),
            dispose,
        });

        const receive = (message: AgentRelayMessage) => {
            switch (message.kind) {
                case 'state': {
                    if (message.view !== undefined && message.view !== view) return;
                    state = message.state;
                    if (!connection) {
                        connection = create(message.state);
                        signal?.removeEventListener('abort', abort);
                        resolveConnection(connection);
                        return;
                    }
                    // A host serving afresh: everything may have changed.
                    for (const event of stateEvents(message.state)) emit(event);
                    if (message.state.changes) tellChanges(message.state.changes);
                    if (message.state.servers) tellServers(message.state.servers);
                    return;
                }

                case 'service': {
                    if (!state) return;
                    if (message.service === 'changes') {
                        state = { ...state, changes: message.changes };
                        tellChanges(message.changes);
                    } else if (message.service === 'servers') {
                        state = { ...state, servers: message.servers };
                        tellServers(message.servers);
                    }
                    return;
                }

                case 'event': {
                    // Before the host has answered there is no one to tell,
                    // and the state it answers with already includes this.
                    if (!state) return;
                    const { event } = message;
                    if (event.type === 'status') state = { ...state, status: event.status };
                    else if (event.type === 'modes') state = { ...state, modes: event.modes };
                    else if (event.type === 'commands') {
                        state = { ...state, commands: event.commands };
                    } else if (event.type === 'usage') state = { ...state, usage: event.usage };
                    emit(event);
                    return;
                }

                case 'response': {
                    if (message.view !== view) return;
                    const pending = waiting.get(message.id);
                    if (!pending) return;
                    waiting.delete(message.id);
                    if (message.ok) pending.resolve(message.result);
                    else pending.reject(new Error(message.error));
                    return;
                }

                case 'closed': {
                    rejectWaiting('The agent is no longer available.');
                    if (!state) return;
                    state = { ...state, status: STOPPED };
                    emit({ type: 'status', status: STOPPED });
                    return;
                }

                // Another view's, or a kind from a later version.
                default:
                    return;
            }
        };

        const unlisten = channel.onMessage((message) => {
            if (!disposed && isAgentRelayMessage(message)) receive(message);
        });
        signal?.addEventListener('abort', abort);

        channel.send({ ...envelope(), kind: 'hello', view });
    });
}
