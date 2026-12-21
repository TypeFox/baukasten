/**
 * An {@link AgentSession} carried across a process boundary.
 *
 * The agent often runs in one process and its UI in another: an editor's
 * extension host or a web server runs the agent, and a webview or a browser
 * page draws the chat. The session lives beside the agent; a view holds a
 * copy of it. The host half serves the session, and the view half *is* a
 * session, so `useAgentSession` drives it without knowing it is relayed.
 *
 * **The transport is the application's.** postMessage, vscode-messenger, a
 * WebSocket — whatever it has, it adapts to {@link AgentRelayChannel}, which
 * asks only to send a message and to hear them. Messages are plain JSON data,
 * and share the channel with the application's own traffic: each carries
 * `relay: AGENT_RELAY` and a `version`, and each half ignores anything else.
 *
 * **The state once, then every update.** A view that says hello — one that
 * has just loaded, reloaded, or opened in a second tab — is answered with the
 * session's whole state: the transcript so far, a request still waiting for
 * an answer, the agent's status, the changes. After that the host broadcasts
 * each update the session applies, and every view applies it to its copy
 * with the same pure reducer, so each holds what the host holds. A prompt
 * sent from one view is therefore in every view, and an answer given in one
 * closes the card in all of them.
 *
 * **Requests and answers, by id.** Every call from a view is a `request` with
 * a method, and every request gets a `response` — success or an error's
 * message — addressed to the view that sent it. Calls that return nothing get
 * one too, so a view newer than its host hears "unknown request" rather than
 * nothing. Anything added later, in either direction, is a new method or a new
 * message kind: a half that does not know one ignores it, and nothing existing
 * changes shape. The version moves only for a change that breaks that.
 *
 * **The application's services cross too.** Its `@` and `/` sources, its
 * attachment picker and its servers' actions ({@link AgentServices}) usually
 * live where the agent does, beside the files and the editor's pickers. The
 * host says in its state which it has and answers their calls as requests;
 * the view's session carries them as proxies in its `services`. What the
 * changes and server services report is part of the session's state, and
 * crosses with it. Its approvals need nothing at all: composed onto the
 * connection (`withAppApprovals`), they are the connection's.
 */

import {
    agentSessionReducer,
    type AgentSession,
    type AgentSessionState,
    type AgentSessionStateListener,
    type AgentSessionUpdate,
} from './agentSession';
import { toPortableAttachment } from './attachments';
import type { AgentStatus } from './connection';
import type { ResourceContent } from './servers';
import type {
    AgentServices,
    PickedAttachment,
    ServerService,
    SessionChangeService,
} from './services';
import type { TranscriptAction } from './transcript';
import type {
    ApprovalDecision,
    CommandItem,
    CommandSource,
    InputResponse,
    MentionItem,
    MentionSource,
    MessageSource,
    PromptAttachment,
    PromptValue,
    ServerId,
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
export const AGENT_RELAY_VERSION = 2;

interface RelayEnvelope {
    readonly relay: typeof AGENT_RELAY;
    readonly version: typeof AGENT_RELAY_VERSION;
}

/** What a view needs to draw the session at once, and to make its proxies. */
export interface AgentRelayState {
    readonly session: AgentSessionState;
    /**
     * The application's services the host has, and which of their optional
     * methods each has. Absent from a host that has none.
     */
    readonly services?: AgentRelayServices;
}

/**
 * Which of {@link AgentServices} a host offers, so the view's session has a
 * proxy exactly for those — and each proxy an optional method exactly when
 * the host's service has it.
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
 * with. Each is one of {@link AgentSession}'s methods, or — dotted — one of
 * an application service's ({@link AgentServices}).
 */
export interface AgentRelayRequests {
    readonly send: {
        readonly params: {
            readonly prompt: PromptValue;
            /** Read by {@link toPortableAttachment}: no `File`, no preview URL. */
            readonly attachments: readonly PromptAttachment[];
            readonly source?: MessageSource;
        };
        readonly result: boolean;
    };
    readonly cancel: { readonly params: NoParams; readonly result: null };
    readonly setMode: { readonly params: { readonly modeId: string }; readonly result: null };
    readonly start: { readonly params: NoParams; readonly result: null };
    readonly answerApproval: {
        readonly params: { readonly id: string; readonly decision: ApprovalDecision };
        readonly result: null;
    };
    readonly answerInput: {
        readonly params: { readonly entryId: string; readonly responses: readonly InputResponse[] };
        readonly result: null;
    };
    readonly cancelInput: { readonly params: { readonly entryId: string }; readonly result: null };
    readonly decideChange: {
        readonly params: { readonly path: string; readonly decision: ApprovalDecision };
        readonly result: boolean;
    };
    readonly dispatch: {
        readonly params: { readonly action: TranscriptAction };
        readonly result: null;
    };
    readonly reset: { readonly params: NoParams; readonly result: null };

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
 * The session's whole state. Addressed to one view in answer to its hello;
 * broadcast, with no `view`, when a host starts serving — so a view that was
 * waiting before the host was there hears it too.
 */
export interface AgentRelayStateMessage extends RelayEnvelope {
    readonly kind: 'state';
    readonly view?: string;
    readonly state: AgentRelayState;
}

/** One update the session applied, broadcast to every view to apply to its copy. */
export interface AgentRelayUpdate extends RelayEnvelope {
    readonly kind: 'update';
    readonly update: AgentSessionUpdate;
}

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
    | AgentRelayUpdate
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
 * Messages must arrive in the order they were sent: a view applies updates
 * to the state it was given, so one that overtook its state would be lost.
 * postMessage and a WebSocket both keep the order.
 *
 * A host serving several views — a panel per window, a page per tab — gives
 * one channel that sends to all of them and hears from each. Views tell their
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
 * Serves a session to views across `channel`, until the returned function is
 * called.
 *
 * Runs where the session is — beside the agent. Answers each view's hello
 * with the session's whole state, broadcasts every update the session
 * applies, and runs the views' calls against it, answering each. Disposing
 * stops listening and tells the views the host has gone; it does not end the
 * session, which is the application's.
 */
export function serveAgentSession(session: AgentSession, channel: AgentRelayChannel): () => void {
    let disposed = false;

    const send = (message: AgentRelayMessage) => {
        if (!disposed) channel.send(message);
    };

    const snapshot = (): AgentRelayState => {
        const offered = describeServices(session.services);
        return {
            session: session.state,
            ...(Object.keys(offered).length > 0 ? { services: offered } : {}),
        };
    };

    const unsubscribe = session.subscribe((update) => {
        if (!disposed) send({ ...envelope(), kind: 'update', update });
    });

    // Runs one call against the session. A throw becomes the response's error
    // rather than escaping into the transport's listener.
    const run = (request: AgentRelayRequest): Promise<unknown> => {
        const services = session.services;
        switch (request.method) {
            case 'send':
                return session.send(
                    request.params.prompt,
                    request.params.attachments,
                    request.params.source ? { source: request.params.source } : undefined,
                );
            case 'cancel':
                session.cancel();
                return Promise.resolve(null);
            case 'setMode':
                session.setMode(request.params.modeId);
                return Promise.resolve(null);
            case 'start':
                if (!session.state.canStart) {
                    throw new Error("This agent can't be started from here.");
                }
                session.start();
                return Promise.resolve(null);
            case 'answerApproval':
                session.answerApproval(request.params.id, request.params.decision);
                return Promise.resolve(null);
            case 'answerInput':
                session.answerInput(request.params.entryId, request.params.responses);
                return Promise.resolve(null);
            case 'cancelInput':
                session.cancelInput(request.params.entryId);
                return Promise.resolve(null);
            case 'decideChange':
                return session.decideChange(request.params.path, request.params.decision);
            case 'dispatch':
                session.dispatch(request.params.action);
                return Promise.resolve(null);
            case 'reset':
                session.reset();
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
    };
}

// ─── View ───────────────────────────────────────────────────────────────────

/** A session served across a channel: a copy of the host's, kept up to date. */
export interface RelayedAgentSession extends AgentSession {
    /**
     * Stops listening to the channel. Listeners hear nothing more, and a call
     * still waiting for the host's answer rejects. The host, which keeps no
     * record of views, is not told.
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
 * The session a host serves across `channel`.
 *
 * Says hello and resolves once the host answers with the session's state —
 * not before, so the session has something true to show from the start.
 * Until then a UI shows that it is connecting. If the host is not serving
 * yet, the promise waits for it.
 *
 * Every call goes to the host, and its effect comes back as updates, to this
 * view and every other: a prompt appears once the host has it, which over
 * postMessage or a local socket is at once. Attachments are read into plain
 * data before they cross, by {@link toPortableAttachment}; a file the view
 * cannot read fails the send, as a prompt the agent refused would.
 */
export function connectToAgent(
    channel: AgentRelayChannel,
    options: ConnectToAgentOptions = {},
): Promise<RelayedAgentSession> {
    const view = options.id ?? randomId();
    const { signal } = options;

    return new Promise((resolveSession, rejectSession) => {
        if (signal?.aborted) {
            rejectSession(signal.reason);
            return;
        }

        const listeners = new Set<AgentSessionStateListener>();
        const waiting = new Map<number, Waiting>();
        let state: AgentSessionState | undefined;
        let session: RelayedAgentSession | undefined;
        let nextId = 1;
        let disposed = false;

        const apply = (update: AgentSessionUpdate) => {
            if (!state) return;
            state = agentSessionReducer(state, update);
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

        // Sent and not waited on; what happened comes back as updates.
        const fire = <M extends AgentRelayMethod>(
            method: M,
            params: AgentRelayRequests[M]['params'],
        ) => {
            request(method, params).catch(() => undefined);
        };

        const abort = () => {
            dispose();
            rejectSession(signal?.reason);
        };

        const dispose = () => {
            if (disposed) return;
            disposed = true;
            unlisten();
            signal?.removeEventListener('abort', abort);
            listeners.clear();
            rejectWaiting('The connection to the agent was closed.');
        };

        /**
         * Follows one part of the state, for a proxied service's `subscribe`.
         * Says nothing when the part is the same as last time, which a host's
         * state arriving twice — on serving, and in answer to the hello —
         * would otherwise repeat.
         */
        const follow = <T>(
            pick: (current: AgentSessionState) => T | undefined,
            listener: (value: T) => void,
        ) => {
            if (disposed) return () => undefined;
            const first = state ? pick(state) : undefined;
            let last = first === undefined ? undefined : JSON.stringify(first);
            if (first !== undefined) listener(first);
            const heard: AgentSessionStateListener = (_update, current) => {
                const next = pick(current);
                if (next === undefined) return;
                const seen = JSON.stringify(next);
                if (seen === last) return;
                last = seen;
                listener(next);
            };
            listeners.add(heard);
            return () => {
                listeners.delete(heard);
            };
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
            // Changes are decided through the session, which reverts on the
            // host: the proxy reports them, and reverts nothing itself.
            const changes: SessionChangeService | undefined = offered.changes
                ? {
                      subscribe: (listener) =>
                          follow((current) => current.reportedChanges, listener),
                  }
                : undefined;
            const servers: ServerService | undefined = offered.servers
                ? {
                      subscribe: (listener) => follow((current) => current.servers, listener),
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

        const create = (initial: AgentRelayState): RelayedAgentSession => ({
            get state() {
                return state ?? initial.session;
            },
            subscribe(listener) {
                if (disposed) return () => undefined;
                listeners.add(listener);
                return () => {
                    listeners.delete(listener);
                };
            },
            async send(prompt, attachments = [], options = {}) {
                try {
                    const portable = await Promise.all(attachments.map(toPortableAttachment));
                    return await request('send', {
                        prompt,
                        attachments: portable,
                        ...(options.source && { source: options.source }),
                    });
                } catch {
                    return false;
                }
            },
            cancel: () => fire('cancel', {}),
            setMode: (modeId) => fire('setMode', { modeId }),
            start: () => fire('start', {}),
            answerApproval: (id, decision) => fire('answerApproval', { id, decision }),
            answerInput: (entryId, responses) => fire('answerInput', { entryId, responses }),
            cancelInput: (entryId) => fire('cancelInput', { entryId }),
            decideChange: (path, decision) =>
                request('decideChange', { path, decision }).catch(() => false),
            dispatch: (action) => fire('dispatch', { action }),
            reset: () => fire('reset', {}),
            services: proxies(initial.services),
            dispose,
        });

        const receive = (message: AgentRelayMessage) => {
            switch (message.kind) {
                case 'state': {
                    if (message.view !== undefined && message.view !== view) return;
                    if (!session) {
                        state = message.state.session;
                        session = create(message.state);
                        signal?.removeEventListener('abort', abort);
                        resolveSession(session);
                        return;
                    }
                    // A host serving afresh: everything may have changed.
                    apply({ type: 'replace', state: message.state.session });
                    return;
                }

                case 'update':
                    // Before the host has answered there is nothing to apply it
                    // to, and the state it answers with already includes it.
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
                    rejectWaiting('The agent is no longer available.');
                    apply({ type: 'status', status: STOPPED });
                    return;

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
