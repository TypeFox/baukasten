/**
 * An ACP client: runs a coding agent as a child process and talks the Agent
 * Client Protocol to it over stdio.
 *
 * This is the transport half of the ACP wiring, kept in one module on purpose:
 * it is the recipe. What happens between the wire and the screen — mapping
 * updates, parking permission requests and forms until the user answers,
 * cancelling, wording why a turn stopped — is `createAcpConnection`'s, from
 * `baukasten-ui/agent/acp`; this gives it a port to send through and hands it
 * what the agent sends. It knows nothing about VS Code or the view; the host
 * passes in where the session goes and how to read and write files.
 *
 *   start   spawn → initialize → session/new, reported to the host as status
 *   port    session/prompt, session/cancel and session/set_mode, for the
 *           connection to call
 *   inbound session/update, session/request_permission and elicitation/create
 *           go to the host's `session` handlers: the connection's own
 *   files   fs/read_text_file and fs/write_text_file, through the host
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
    type McpServer,
    type NewSessionResponse,
    type PromptCapabilities,
    type Stream,
} from '@agentclientprotocol/sdk';
import type { AgentFailureReason, AgentStatus } from 'baukasten-ui/agent/session';
import type { AcpConnection, AcpPort } from 'baukasten-ui/agent/acp';
import type { ToolsTransport } from '../../protocol/agent.js';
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
    /**
     * Where the agent is: starting, ready once its session is open, failed
     * with a reason. A turn's `working` is the connection's to report, not
     * this client's.
     */
    onStatus(status: AgentStatus): void;
    /**
     * Where what the agent says about the session goes: usually the
     * connection's own inbound methods, which answer a permission request or
     * a form once the user has.
     */
    readonly session: Pick<
        AcpConnection,
        'sessionUpdate' | 'requestPermission' | 'createElicitation'
    >;
    /**
     * session/new answered, with what the agent said in initialize it takes
     * in a prompt: the connection's `sessionOpened`.
     */
    onSession(session: NewSessionResponse, capabilities: PromptCapabilities): void;
    /** The file's current text, unsaved edits included. */
    readTextFile(file: string): Promise<string>;
    /** Called only for absolute paths inside the workspace. */
    writeTextFile(file: string, content: string): Promise<void>;
    /** How the tools were offered to the agent. */
    onTools?(transport: ToolsTransport): void;
    /** Every JSON-RPC message on the connection, as it goes by. */
    onTraffic?(direction: 'outgoing' | 'incoming', message: unknown): void;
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
    private stderr = '';
    private connection: ClientSideConnection | undefined;
    private disposed = false;
    private failed = false;
    /** Whichever serves the tools to this agent, if any. */
    private binding: AcpMcpBinding | undefined;
    private endpoint: HttpEndpoint | undefined;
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
        // Every await below races this; an exit nobody awaits is reported
        // here. Reporting it failed is what answers the agent's open requests
        // as cancelled and ends a turn it was in the middle of.
        this.exited.catch((error: AgentError) => {
            if (!this.disposed) this.fail(error);
        });
    }

    /**
     * Spawns the agent, introduces the client and opens a session in `cwd`.
     * Resolves once the agent is ready for a prompt; a failure is reported
     * through the host's `onStatus` as well as thrown.
     */
    static async start(
        command: AgentCommand,
        cwd: string,
        host: AcpHost,
        tools?: SignaliumTools,
    ): Promise<AcpAgent> {
        host.onStatus({ state: 'starting', agent: command.label });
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
        host.onStatus({ state: 'ready', agent: command.label });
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
        try {
            const session = await connection.newSession({ cwd: this.cwd, mcpServers });
            // What the prompt may hold — embedded resources, images — is the
            // connection's to keep to, so it is told what initialize said. An
            // agent that said nothing takes only what every agent must: text
            // and links. Passing nothing would tell it not to check at all.
            this.host.onSession(session, init.agentCapabilities?.promptCapabilities ?? {});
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
                void this.connection?.notify('mcp/message', message);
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
        const { session } = this.host;
        return {
            sessionUpdate: (params) => session.sessionUpdate(params),
            requestPermission: (params) => session.requestPermission(params),
            createElicitation: (params) => session.createElicitation(params),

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
     * The agent, as `createAcpConnection` sends to it. Each call races the
     * process, so a dead agent rejects with why it died rather than with
     * "connection closed".
     */
    readonly port: AcpPort = {
        prompt: async (params) => {
            const { connection } = this.requireSession();
            try {
                return await this.race(connection.prompt(params));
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
            }
        },
        cancel: (params) => this.requireSession().connection.cancel(params),
        setSessionMode: (params) =>
            this.race(this.requireSession().connection.setSessionMode(params)),
    };

    /** How the tools reach this agent, and who is connected to the HTTP endpoint. */
    toolsStatus(): { readonly overAcp: boolean; readonly clients: readonly ConnectedClient[] } {
        return { overAcp: this.binding !== undefined, clients: this.endpoint?.clients() ?? [] };
    }

    /**
     * Stops the agent. Nothing is reported: whoever disposes it says what
     * happens next — stopped, or another agent starting.
     */
    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.binding?.release();
        void this.endpoint?.close();
        this.child.kill();
    }

    private requireSession() {
        if (!this.connection) throw new AgentError(`${this.command.label} has no session.`);
        return { connection: this.connection };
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
        this.host.onStatus({
            state: 'failed',
            agent: this.command.label,
            message,
            reason,
            ...(detail ? { detail } : {}),
        });
    }
}

/** A failure worded for the user, with the agent's own output when useful. */
export class AgentError extends Error {
    constructor(
        message: string,
        readonly detail?: string,
        readonly reason: AgentFailureReason = 'other',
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
