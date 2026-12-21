/**
 * An ACP agent as a child process, behind an {@link AcpPort}.
 *
 * `createAcpConnection` is everything between the wire and the screen, and
 * owns no transport. This is the transport for the common case: the agent is
 * a program on this machine that speaks ACP over its stdio, as every agent in
 * the ACP registry does. It runs the program, introduces the client and opens
 * a session, then routes both ways:
 *
 *   start   spawn → initialize → session/new, reported to the session as
 *           its status
 *   port    session/prompt, session/cancel and session/set_mode, for the
 *           connection to call
 *   inbound session/update, session/request_permission and elicitation/create
 *           go to the session: a connection's own methods, or the
 *           application's wrapped around them
 *   files   fs/read_text_file and fs/write_text_file, through the
 *           application, writes held to the working directory
 *   tools   the MCP servers the application declares in session/new, and
 *           the extension methods it answers, for a server carried over the
 *           connection itself
 *
 * A failure is reported in words the UI can act on, with the reason it can
 * key a remedy off: the program isn't installed, it wants a sign-in, it never
 * answered, it exited (with the tail of its stderr).
 */
import { spawn } from 'node:child_process';
import * as path from 'node:path';
import { Readable, Writable } from 'node:stream';
import {
    ClientSideConnection,
    PROTOCOL_VERSION,
    RequestError,
    ndJsonStream,
    type AuthMethod,
    type Client,
    type Stream,
} from '@agentclientprotocol/sdk';
import type { AgentFailureReason } from '../../connection';
import type { AcpConnection, AcpPort } from '../connection';
import type { AcpMcpCapabilities, AcpMcpServer } from '../protocol';

/** How to run an agent. */
export interface AcpAgentCommand {
    /** The agent's name, as shown to the user, and the status's `agent`. */
    readonly label: string;
    readonly command: string;
    readonly args?: readonly string[];
    /** Added to this process's environment. */
    readonly env?: Readonly<Record<string, string>>;
}

/**
 * Where the agent's session goes: usually a connection from
 * `createAcpConnection` as it stands, which answers a permission request or a
 * form once the user has. An application that looks at a request first wraps
 * these methods rather than replacing them.
 */
export type AcpAgentSession = Pick<
    AcpConnection,
    'sessionUpdate' | 'requestPermission' | 'createElicitation' | 'reportStatus' | 'sessionOpened'
>;

/** The workspace, as the agent reads and writes it. */
export interface AcpAgentFiles {
    /** The file's current text, unsaved edits included. Lines are picked out here. */
    readTextFile(file: string): Promise<string>;
    /** Called only for absolute paths inside the agent's working directory. */
    writeTextFile(file: string, content: string): Promise<void>;
}

/**
 * An application's error as the agent hears it: with its JSON-RPC code when
 * it has one. The SDK keeps the code only of its own error class, and the
 * application's handlers should not need the SDK to say "invalid params".
 */
function withCode(error: unknown): unknown {
    if (error instanceof RequestError) return error;
    const { code, message, data } = (error ?? {}) as Record<string, unknown>;
    return typeof code === 'number' && Number.isInteger(code) && typeof message === 'string'
        ? new RequestError(code, message, data)
        : error;
}

/**
 * What declaring an MCP server may need to know, after `initialize` and
 * before `session/new`: the agent may call a server as soon as it is
 * declared, so one carried over this connection is readied here.
 */
export interface AcpAgentSetup {
    /** What the agent said it can reach an MCP server over. */
    readonly mcpCapabilities: AcpMcpCapabilities;
    /** Sends a notification to the agent, such as an `mcp/message` for a server on this connection. */
    notify(method: string, params?: unknown): void;
    /**
     * Runs `cleanup` when the agent is disposed or fails to start — at once,
     * if it already has. Where a server started for this agent is stopped.
     */
    onDispose(cleanup: () => void): void;
}

export interface SpawnAcpAgentOptions {
    readonly command: AcpAgentCommand;
    /** The agent's working directory, and the session's. */
    readonly cwd: string;
    readonly session: AcpAgentSession;
    /** Absent, and the agent is told it cannot read or write files through the client. */
    readonly files?: AcpAgentFiles;
    /** The MCP servers to declare in `session/new`. */
    readonly mcpServers?:
        | readonly AcpMcpServer[]
        | ((setup: AcpAgentSetup) => readonly AcpMcpServer[] | Promise<readonly AcpMcpServer[]>);
    /**
     * What this agent takes beyond the protocol, sent as `session/new`'s
     * `_meta`. Each agent defines its own keys, and ignores those it does not
     * know: its documentation says what they are.
     *
     * Usually a system prompt, a model, or the options of an SDK the agent is
     * built on. It is JSON, so functions and live objects, such as hooks,
     * cannot be among them.
     *
     * @example
     * ```ts
     * // For `@agentclientprotocol/claude-agent-acp`.
     * sessionMeta: {
     *     systemPrompt: { append: 'Answer in the voice of the product.' },
     *     claudeCode: { options: { model: 'opus', maxTurns: 20 } },
     * }
     * ```
     */
    readonly sessionMeta?: Readonly<Record<string, unknown>>;
    /**
     * A request the protocol has no method for, such as `mcp/message` for a
     * server on this connection. Returns the result, or `undefined` for a
     * method it doesn't answer, which the agent hears as "method not found".
     * A thrown error is the agent's error reply, with its `code` when it has
     * a numeric one, and its `data`.
     */
    readonly extMethod?: (
        method: string,
        params: Record<string, unknown>,
    ) => Record<string, unknown> | undefined | Promise<Record<string, unknown> | undefined>;
    /**
     * A notification the protocol has no method for, such as an
     * `mcp/message` cancelling a request to a server on this connection.
     */
    readonly extNotification?: (
        method: string,
        params: Record<string, unknown>,
    ) => void | Promise<void>;
    /** Every JSON-RPC message on the connection, as it goes by. */
    readonly onTraffic?: (direction: 'outgoing' | 'incoming', message: unknown) => void;
    /** Who the client is, as `initialize` tells the agent. */
    readonly clientInfo?: {
        readonly name: string;
        readonly version: string;
        readonly title?: string;
    };
    /**
     * How long the agent may take to open a session. Defaults to two
     * minutes: long enough for `npx` to download an agent on first use.
     */
    readonly startTimeoutMs?: number;
}

/** A running agent, with its session open. */
export interface AcpAgentProcess {
    /**
     * The agent, as `createAcpConnection` sends to it. Each call races the
     * process, so a dead agent rejects with why it died rather than with
     * "connection closed".
     */
    readonly port: Required<AcpPort>;
    /**
     * Stops the agent. Nothing is reported: whoever disposes it says what
     * happens next — stopped, or another agent starting.
     */
    dispose(): void;
}

/** A failure worded for the user, with the agent's own output when useful. */
export class AcpAgentError extends Error {
    constructor(
        message: string,
        readonly detail?: string,
        readonly reason: AgentFailureReason = 'other',
    ) {
        super(message);
        this.name = 'AcpAgentError';
    }
}

const START_TIMEOUT_MS = 120_000;
/** How much of the agent's stderr to keep for error messages. */
const STDERR_TAIL = 2_000;
/** How long a failed request waits for the process's exit to explain it. */
const EXIT_GRACE_MS = 500;
/** JSON-RPC error code an agent answers with when the user must sign in. */
const AUTH_REQUIRED = -32000;

/**
 * Spawns the agent, introduces the client and opens a session in `cwd`.
 * Resolves once the agent is ready for a prompt. A failure is reported to the
 * session as well as thrown, and so is the agent exiting at any time after:
 * reporting it failed is what answers the agent's open requests as cancelled
 * and ends a turn it was in the middle of.
 */
export async function spawnAcpAgent(options: SpawnAcpAgentOptions): Promise<AcpAgentProcess> {
    const { command, cwd, session, files } = options;
    const label = command.label;
    session.reportStatus({ state: 'starting', agent: label });

    const child = spawn(command.command, [...(command.args ?? [])], {
        cwd,
        env: { ...process.env, ...command.env },
        stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stderr = '';
    let disposed = false;
    let failed = false;
    const cleanups: (() => void)[] = [];

    child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL);
    });
    const tail = () => stderr.trim() || undefined;

    /** Rejects when the process exits or can't start, so nothing awaits a dead agent. */
    const exited = new Promise<never>((_, reject) => {
        child.once('error', (error: NodeJS.ErrnoException) =>
            reject(
                error.code === 'ENOENT'
                    ? new AcpAgentError(
                          `Couldn't run '${command.command}': it isn't installed or isn't on the PATH.`,
                          undefined,
                          'not-installed',
                      )
                    : new AcpAgentError(`Couldn't start ${label}: ${error.message}`),
            ),
        );
        child.once('exit', (code, signal) =>
            reject(
                new AcpAgentError(
                    `${label} stopped (${signal ?? `exit code ${code}`}).`,
                    tail(),
                    'stopped',
                ),
            ),
        );
    });
    // Every await below races this; an exit nobody awaits is reported here.
    exited.catch((error: unknown) => {
        if (!disposed) fail(error);
    });

    /** Reports a failure once, however many awaits it reaches. */
    function fail(error: unknown): void {
        if (failed) return;
        failed = true;
        const { message, detail, reason } =
            error instanceof AcpAgentError
                ? error
                : {
                      message: error instanceof Error ? error.message : String(error),
                      detail: undefined,
                      reason: 'other' as const,
                  };
        session.reportStatus({
            state: 'failed',
            agent: label,
            message,
            reason,
            ...(detail ? { detail } : {}),
        });
    }

    function dispose(): void {
        if (disposed) return;
        disposed = true;
        for (const cleanup of cleanups.splice(0)) cleanup();
        child.kill();
    }

    /**
     * When the agent dies, the connection rejects what was pending ("ACP
     * connection closed") a moment before the process reports its exit. The
     * exit says more (code, signal, stderr), so it is given a moment to arrive.
     */
    async function explain(error: unknown): Promise<never> {
        if (error instanceof AcpAgentError) throw error;
        const exit = await Promise.race([
            exited.catch((exitError: unknown) => exitError),
            new Promise<undefined>((resolve) => setTimeout(resolve, EXIT_GRACE_MS)),
        ]);
        throw exit ?? error;
    }

    /** Awaits `work`, unless the agent exits or `timeoutMs` passes first. */
    function race<T>(work: Promise<T>, timeoutMs?: number): Promise<T> {
        const racers: Promise<T>[] = [work.catch(explain), exited];
        let timer: ReturnType<typeof setTimeout> | undefined;
        if (timeoutMs) {
            racers.push(
                new Promise<never>((_, reject) => {
                    timer = setTimeout(
                        () =>
                            reject(
                                new AcpAgentError(
                                    `${label} didn't answer within ${timeoutMs / 1000} seconds.`,
                                    tail(),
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

    const raw = ndJsonStream(
        Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
        Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    );
    const connection = new ClientSideConnection(
        () => client(),
        options.onTraffic ? tap(raw, options.onTraffic) : raw,
    );

    const notify = (method: string, params?: unknown) => {
        // Nothing to tell anyone if it fails: a dead agent is reported by its exit.
        connection.notify(method, params).catch(() => undefined);
    };
    const onDispose = (cleanup: () => void) => {
        if (disposed) cleanup();
        else cleanups.push(cleanup);
    };

    /** The client side of the protocol: what the agent may ask of us. */
    function client(): Client {
        return {
            sessionUpdate: (params) => session.sessionUpdate(params),
            requestPermission: (params) => session.requestPermission(params),
            createElicitation: (params) => session.createElicitation(params),

            ...(files && {
                readTextFile: async ({ path: file, line, limit }) => {
                    const content = await files.readTextFile(file);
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
                    const relative = path.relative(cwd, file);
                    if (relative.startsWith('..') || path.isAbsolute(relative)) {
                        throw RequestError.invalidParams(
                            undefined,
                            `'${file}' is outside the workspace.`,
                        );
                    }
                    await files.writeTextFile(file, content);
                    return {};
                },
            }),

            extMethod: async (method, params) => {
                let result: Record<string, unknown> | undefined;
                try {
                    result = await options.extMethod?.(method, params);
                } catch (error) {
                    throw withCode(error);
                }
                if (result === undefined) throw RequestError.methodNotFound(method);
                return result;
            },

            extNotification: async (method, params) => {
                await options.extNotification?.(method, params);
            },
        };
    }

    async function open(): Promise<void> {
        const init = await connection.initialize({
            protocolVersion: PROTOCOL_VERSION,
            // Only what this client really does: no terminal, and forms but
            // not URL elicitation.
            clientCapabilities: {
                fs: { readTextFile: files !== undefined, writeTextFile: files !== undefined },
                elicitation: { form: {} },
            },
            ...(options.clientInfo && { clientInfo: options.clientInfo }),
        });
        if (init.protocolVersion !== PROTOCOL_VERSION) {
            throw new AcpAgentError(
                `${label} speaks ACP version ${init.protocolVersion}; this client speaks ${PROTOCOL_VERSION}.`,
            );
        }

        const servers =
            typeof options.mcpServers === 'function'
                ? await options.mcpServers({
                      mcpCapabilities: init.agentCapabilities?.mcpCapabilities ?? {},
                      notify,
                      onDispose,
                  })
                : (options.mcpServers ?? []);
        try {
            const opened = await connection.newSession({
                cwd,
                mcpServers: [...servers],
                ...(options.sessionMeta && { _meta: options.sessionMeta }),
            });
            // What the prompt may hold — embedded resources, images — is the
            // connection's to keep to, so it is told what initialize said. An
            // agent that said nothing takes only what every agent must: text
            // and links. Passing nothing would tell it not to check at all.
            session.sessionOpened(opened, init.agentCapabilities?.promptCapabilities ?? {});
        } catch (error) {
            if (isRequestError(error, AUTH_REQUIRED)) {
                throw new AcpAgentError(
                    signInMessage(label, init.authMethods ?? []),
                    undefined,
                    'sign-in',
                );
            }
            throw error;
        }
    }

    try {
        await race(open(), options.startTimeoutMs ?? START_TIMEOUT_MS);
    } catch (error) {
        fail(error);
        dispose();
        throw error;
    }
    session.reportStatus({ state: 'ready', agent: label });

    return {
        port: {
            prompt: async (params) => {
                try {
                    return await race(connection.prompt(params));
                } catch (error) {
                    // Some agents only ask for a sign-in when the first prompt arrives.
                    if (isRequestError(error, AUTH_REQUIRED)) {
                        const signIn = new AcpAgentError(
                            `${label} needs you to sign in first.`,
                            undefined,
                            'sign-in',
                        );
                        fail(signIn);
                        throw signIn;
                    }
                    throw error;
                }
            },
            cancel: (params) => connection.cancel(params),
            setSessionMode: (params) => race(connection.setSessionMode(params)),
        },
        dispose,
    };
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
