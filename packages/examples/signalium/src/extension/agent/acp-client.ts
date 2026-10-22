/**
 * An ACP client: runs a coding agent as a child process and talks the Agent
 * Client Protocol to it over stdio.
 *
 * This is the whole of the ACP wiring, kept in one module on purpose: it is
 * the recipe. It knows nothing about VS Code or the view; the host passes in
 * how to show things and how to read and write files.
 *
 *   start   spawn → initialize → session/new
 *   prompt  session/prompt, streaming session/update to the host
 *   ask     session/request_permission → host → answerPermission
 *   form    elicitation/create → host → answerElicitation
 *   cancel  answer every open request as cancelled, then session/cancel
 *   tools   the Signalium MCP server, declared in session/new: over this
 *           connection (mcp/message) if the agent takes it, else over HTTP
 */
import { spawn, type ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import { Readable, Writable } from 'node:stream';
import {
    ClientSideConnection,
    PROTOCOL_VERSION,
    RequestError,
    ndJsonStream,
    type AuthMethod,
    type Client,
    type ContentBlock,
    type CreateElicitationRequest,
    type CreateElicitationResponse,
    type McpServer,
    type RequestPermissionRequest,
    type RequestPermissionResponse,
    type SessionModeState,
    type SessionNotification,
    type StopReason,
    type Stream,
} from '@agentclientprotocol/sdk';
import type { AgentState, FailureReason, ToolsTransport } from '../../protocol/agent.js';
import { AcpMcpBinding } from '../../tools/acp-binding.js';
import { serveHttp, type ConnectedClient, type HttpEndpoint } from '../../tools/http.js';
import type { SignaliumTools } from '../../tools/signalium-tools.js';

/** How to run an agent. */
export interface AgentCommand {
    /** Shown to the user: "Claude", "Codex", … */
    readonly label: string;
    readonly command: string;
    readonly args: readonly string[];
    readonly env?: Readonly<Record<string, string>>;
}

/** What the client needs from wherever it runs. */
export interface AcpHost {
    onState(state: AgentState): void;
    /** Every `session/update`, as the agent sent it. */
    onUpdate(update: SessionNotification): void;
    /** Ask the user; their answer comes back through {@link AcpAgent.answerPermission}. */
    onPermission(requestId: string, request: RequestPermissionRequest): void;
    /** Ask the user for input; the answer comes back through {@link AcpAgent.answerElicitation}. */
    onElicitation(requestId: string, request: CreateElicitationRequest): void;
    /** The file's current text, unsaved edits included. */
    readTextFile(file: string): Promise<string>;
    /** Called only for absolute paths inside the workspace. */
    writeTextFile(file: string, content: string): Promise<void>;
    /** How the tools were offered to the agent. */
    onTools?(transport: ToolsTransport): void;
    /** Every JSON-RPC message on the connection, as it goes by. */
    onTraffic?(direction: 'outgoing' | 'incoming', message: unknown): void;
    /** The session is open; these are its modes, if the agent has any. */
    onSession?(modes: SessionModeState | undefined): void;
}

/** Long enough for `npx` to download an adapter on first use. */
const START_TIMEOUT_MS = 120_000;
/** How much of the agent's stderr to keep for error messages. */
const STDERR_TAIL = 2_000;

/** How long a failed request waits for the process's exit to explain it. */
const EXIT_GRACE_MS = 500;

/** JSON-RPC error code an agent answers with when the user must sign in. */
const AUTH_REQUIRED = -32000;

export class AcpAgent {
    private readonly permissions = new Map<string, (response: RequestPermissionResponse) => void>();
    private readonly elicitations = new Map<
        string,
        (response: CreateElicitationResponse) => void
    >();
    private nextRequestId = 1;
    private stderr = '';
    private sessionId: string | undefined;
    private connection: ClientSideConnection | undefined;
    private disposed = false;
    private failed = false;
    /** Whichever serves the tools to this agent, if any. */
    private binding: AcpMcpBinding | undefined;
    private endpoint: HttpEndpoint | undefined;
    /** Whether the agent takes embedded resources in a prompt. */
    private embeddedContext = false;
    /** Rejects when the process exits or can't start, so nothing awaits a dead agent. */
    private readonly exited: Promise<never>;

    private constructor(
        private readonly command: AgentCommand,
        private readonly cwd: string,
        private readonly host: AcpHost,
        private readonly child: ChildProcess,
    ) {
        child.stderr?.on('data', (chunk: Buffer) => {
            this.stderr = (this.stderr + chunk.toString()).slice(-STDERR_TAIL);
        });
        this.exited = new Promise<never>((_, reject) => {
            child.once('error', (error: NodeJS.ErrnoException) =>
                reject(
                    error.code === 'ENOENT'
                        ? new AgentError(
                              `Couldn't run '${command.command}': it isn't installed or isn't on the PATH.`,
                              undefined,
                              'not-installed',
                          )
                        : new AgentError(`Couldn't start ${command.label}: ${error.message}`),
                ),
            );
            child.once('exit', (code, signal) =>
                reject(
                    new AgentError(
                        `${command.label} stopped (${signal ?? `exit code ${code}`}).`,
                        this.stderr.trim() || undefined,
                        'stopped',
                    ),
                ),
            );
        });
        // Every await below races this; an exit nobody awaits is reported here.
        this.exited.catch((error: AgentError) => {
            this.answerAllPermissions();
            if (!this.disposed) this.fail(error);
        });
    }

    /**
     * Spawns the agent, introduces the client and opens a session in `cwd`.
     * Resolves once the agent is ready for a prompt; a failure is reported
     * through the host's `onState` as well as thrown.
     */
    static async start(
        command: AgentCommand,
        cwd: string,
        host: AcpHost,
        tools?: SignaliumTools,
    ): Promise<AcpAgent> {
        host.onState({ state: 'starting', agent: command.label });
        const child = spawn(command.command, [...command.args], {
            cwd,
            env: { ...process.env, ...command.env },
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        const agent = new AcpAgent(command, cwd, host, child);
        try {
            await agent.race(agent.open(tools), START_TIMEOUT_MS);
        } catch (error) {
            agent.fail(error);
            agent.dispose();
            throw error;
        }
        host.onState({ state: 'ready', agent: command.label });
        return agent;
    }

    private async open(tools: SignaliumTools | undefined): Promise<void> {
        const stream = tap(
            ndJsonStream(
                Writable.toWeb(this.child.stdin!) as WritableStream<Uint8Array>,
                Readable.toWeb(this.child.stdout!) as ReadableStream<Uint8Array>,
            ),
            (direction, message) => this.host.onTraffic?.(direction, message),
        );
        const connection = new ClientSideConnection(() => this.client(), stream);
        this.connection = connection;

        const init = await connection.initialize({
            protocolVersion: PROTOCOL_VERSION,
            // Only what this client really does: no terminal, and forms but not
            // URL elicitation.
            clientCapabilities: {
                fs: { readTextFile: true, writeTextFile: true },
                elicitation: { form: {} },
            },
            clientInfo: { name: 'signalium', version: '0.0.1' },
        });
        if (init.protocolVersion !== PROTOCOL_VERSION) {
            throw new AgentError(
                `${this.command.label} speaks ACP version ${init.protocolVersion}; this client speaks ${PROTOCOL_VERSION}.`,
            );
        }

        const mcpServers = tools
            ? [await this.serveTools(tools, init.agentCapabilities?.mcpCapabilities?.acp === true)]
            : [];
        this.embeddedContext = init.agentCapabilities?.promptCapabilities?.embeddedContext === true;
        try {
            const session = await connection.newSession({ cwd: this.cwd, mcpServers });
            this.sessionId = session.sessionId;
            this.host.onSession?.(session.modes ?? undefined);
        } catch (error) {
            if (isRequestError(error, AUTH_REQUIRED)) {
                throw new AgentError(
                    signInMessage(this.command.label, init.authMethods ?? []),
                    undefined,
                    'sign-in',
                );
            }
            throw error;
        }
    }

    /**
     * Readies the tools before session/new declares them, since the agent may
     * call them before it answers. Over this connection when the agent says
     * it can take MCP that way; otherwise on a loopback HTTP endpoint.
     */
    private async serveTools(tools: SignaliumTools, overAcp: boolean): Promise<McpServer> {
        if (overAcp) {
            const binding = new AcpMcpBinding(tools, (message) => {
                void this.connection?.extNotification('mcp/message', { ...message });
            });
            this.binding = binding;
            this.host.onTools?.({ transport: 'acp', serverId: binding.serverId });
            return binding.declaration();
        }
        const endpoint = await serveHttp(tools);
        this.endpoint = endpoint;
        // Disposed while the endpoint started: nothing will close it later.
        if (this.disposed) void endpoint.close();
        this.host.onTools?.({ transport: 'http', url: endpoint.url });
        return {
            type: 'http',
            name: tools.info.name,
            url: endpoint.url,
            headers: [...endpoint.headers],
        };
    }

    /** The client side of the protocol: what the agent may ask of us. */
    private client(): Client {
        return {
            sessionUpdate: async (params) => this.host.onUpdate(params),

            requestPermission: (params) =>
                new Promise<RequestPermissionResponse>((resolve) => {
                    const requestId = `p${this.nextRequestId++}`;
                    this.permissions.set(requestId, resolve);
                    this.host.onPermission(requestId, params);
                }),

            createElicitation: (params) =>
                new Promise<CreateElicitationResponse>((resolve) => {
                    const requestId = `e${this.nextRequestId++}`;
                    this.elicitations.set(requestId, resolve);
                    this.host.onElicitation(requestId, params);
                }),

            readTextFile: async ({ path: file, line, limit }) => {
                const content = await this.host.readTextFile(file);
                if (line == null && limit == null) return { content };
                // `line` is 1-based; `limit` counts lines from there.
                const lines = content.split('\n');
                const start = Math.max(0, (line ?? 1) - 1);
                const end = limit == null ? undefined : start + limit;
                return { content: lines.slice(start, end).join('\n') };
            },

            writeTextFile: async ({ path: file, content }) => {
                if (!path.isAbsolute(file)) {
                    throw RequestError.invalidParams(
                        undefined,
                        `'${file}' isn't an absolute path.`,
                    );
                }
                const relative = path.relative(this.cwd, file);
                if (relative.startsWith('..') || path.isAbsolute(relative)) {
                    throw RequestError.invalidParams(
                        undefined,
                        `'${file}' is outside the workspace.`,
                    );
                }
                await this.host.writeTextFile(file, content);
                return {};
            },

            extMethod: async (method, params) => {
                if (method === 'mcp/message' && this.binding) {
                    return (await this.binding.handle(params)) as Record<string, unknown>;
                }
                throw RequestError.methodNotFound(method);
            },
        };
    }

    /**
     * Runs one turn. Resolves with why it ended; rejects if the agent dies.
     * Embedded resources go as text to an agent that can't take them.
     */
    async prompt(prompt: readonly ContentBlock[]): Promise<StopReason> {
        const { connection, sessionId } = this.requireSession();
        this.host.onState({ state: 'working', agent: this.command.label });
        try {
            const { stopReason } = await this.race(
                connection.prompt({
                    sessionId,
                    prompt: this.embeddedContext ? [...prompt] : prompt.map(withoutEmbedding),
                }),
            );
            return stopReason;
        } catch (error) {
            // Some agents only ask for a sign-in when the first prompt arrives.
            if (isRequestError(error, AUTH_REQUIRED)) {
                const signIn = new AgentError(
                    `${this.command.label} needs you to sign in first.`,
                    undefined,
                    'sign-in',
                );
                this.fail(signIn);
                throw signIn;
            }
            throw error;
        } finally {
            if (!this.disposed && !this.failed && this.child.exitCode === null) {
                this.host.onState({ state: 'ready', agent: this.command.label });
            }
        }
    }

    /**
     * Stops the turn. The protocol requires every open permission request to
     * be answered, so they are answered as cancelled first; the pending
     * `prompt` then resolves with `cancelled`.
     */
    async cancel(): Promise<void> {
        this.answerAllPermissions();
        const { connection, sessionId } = this.requireSession();
        await connection.cancel({ sessionId });
    }

    /** How the tools reach this agent, and who is connected to the HTTP endpoint. */
    toolsStatus(): { readonly overAcp: boolean; readonly clients: readonly ConnectedClient[] } {
        return { overAcp: this.binding !== undefined, clients: this.endpoint?.clients() ?? [] };
    }

    /** The user's answer to a form. Only the first answer counts. */
    answerElicitation(requestId: string, response: CreateElicitationResponse): void {
        const resolve = this.elicitations.get(requestId);
        if (!resolve) return;
        this.elicitations.delete(requestId);
        resolve(response);
    }

    /** Switches the session's mode; the agent confirms with a `current_mode_update`. */
    async setMode(modeId: string): Promise<void> {
        const { connection, sessionId } = this.requireSession();
        await this.race(connection.setSessionMode({ sessionId, modeId }));
    }

    /** The user's answer to a permission request. Only the first answer counts. */
    answerPermission(requestId: string, response: RequestPermissionResponse): void {
        const resolve = this.permissions.get(requestId);
        if (!resolve) return;
        this.permissions.delete(requestId);
        resolve(response);
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.answerAllPermissions();
        this.binding?.release();
        void this.endpoint?.close();
        this.child.kill();
    }

    /** Answers every open permission request and form as cancelled. */
    private answerAllPermissions(): void {
        for (const requestId of [...this.permissions.keys()]) {
            this.answerPermission(requestId, { outcome: { outcome: 'cancelled' } });
        }
        for (const requestId of [...this.elicitations.keys()]) {
            this.answerElicitation(requestId, { action: 'cancel' });
        }
    }

    private requireSession() {
        if (!this.connection || !this.sessionId)
            throw new AgentError(`${this.command.label} has no session.`);
        return { connection: this.connection, sessionId: this.sessionId };
    }

    /** Awaits `work`, unless the agent exits or `timeoutMs` passes first. */
    private race<T>(work: Promise<T>, timeoutMs?: number): Promise<T> {
        const racers: Promise<T>[] = [work.catch((error) => this.explain(error)), this.exited];
        let timer: NodeJS.Timeout | undefined;
        if (timeoutMs) {
            racers.push(
                new Promise<never>((_, reject) => {
                    timer = setTimeout(
                        () =>
                            reject(
                                new AgentError(
                                    `${this.command.label} didn't answer within ${timeoutMs / 1000} seconds.`,
                                    this.stderr.trim() || undefined,
                                    'timeout',
                                ),
                            ),
                        timeoutMs,
                    );
                }),
            );
        }
        return Promise.race(racers).finally(() => clearTimeout(timer));
    }

    /**
     * When the agent dies, the connection rejects what was pending ("ACP
     * connection closed") a moment before the process reports its exit. The
     * exit says more (code, signal, stderr), so it is given a moment to arrive.
     */
    private async explain(error: unknown): Promise<never> {
        if (error instanceof AgentError) throw error;
        const exit = await Promise.race([
            this.exited.catch((exitError: unknown) => exitError),
            new Promise<undefined>((resolve) => setTimeout(resolve, EXIT_GRACE_MS)),
        ]);
        throw exit ?? error;
    }

    /** Reports a failure once, however many awaits it reaches. */
    private fail(error: unknown): void {
        if (this.failed) return;
        this.failed = true;
        const { message, detail, reason } =
            error instanceof AgentError
                ? error
                : {
                      message: error instanceof Error ? error.message : String(error),
                      detail: undefined,
                      reason: 'other' as const,
                  };
        this.host.onState({ state: 'failed', agent: this.command.label, message, detail, reason });
    }
}

/** A failure worded for the user, with the agent's own output when useful. */
export class AgentError extends Error {
    constructor(
        message: string,
        readonly detail?: string,
        readonly reason: FailureReason = 'other',
    ) {
        super(message);
    }
}

/** A JSON-RPC message on the connection; the SDK doesn't export its name. */
type Message = Stream['readable'] extends ReadableStream<infer M> ? M : never;

/** The same connection, with every message shown to `see` on its way. */
function tap(
    stream: Stream,
    see: (direction: 'outgoing' | 'incoming', message: unknown) => void,
): Stream {
    const outgoing = new TransformStream<Message>({
        transform(message, controller) {
            see('outgoing', message);
            controller.enqueue(message);
        },
    });
    void outgoing.readable.pipeTo(stream.writable).catch(() => undefined);
    return {
        writable: outgoing.writable,
        readable: stream.readable.pipeThrough(
            new TransformStream({
                transform(message, controller) {
                    see('incoming', message);
                    controller.enqueue(message);
                },
            }),
        ),
    };
}

/** An embedded text resource as plain text, for an agent without embeddedContext. */
function withoutEmbedding(block: ContentBlock): ContentBlock {
    if (block.type !== 'resource' || !('text' in block.resource)) return block;
    return { type: 'text', text: `\n${block.resource.uri}:\n${block.resource.text}\n` };
}

function isRequestError(error: unknown, code: number): boolean {
    return (
        typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code
    );
}

function signInMessage(label: string, methods: readonly AuthMethod[]): string {
    const how = methods.map((method) =>
        method.description ? `${method.name} (${method.description})` : method.name,
    );
    return how.length
        ? `${label} needs you to sign in first: ${how.join('; ')}.`
        : `${label} needs you to sign in first. Run it once in a terminal to sign in.`;
}
