/**
 * A tool set served over the agent's own ACP connection: the draft
 * MCP-over-ACP binding.
 *
 * The client declares the server in `session/new` as
 * `{ type: 'acp', name, serverId }`. The agent then sends each MCP request as
 * an `mcp/message` request, `{ serverId, requestId, method, params }`, and
 * the answer is the MCP result or error, carried as `{ result }` or
 * `{ error }`. Progress goes back as `mcp/message` notifications for that
 * request, and a cancellation comes as one. MCP 2026-07-28 only: every
 * request carries its own protocol version in `_meta`, with no handshake.
 *
 * Without the ACP SDK: `spawnAcpAgent`'s `extMethod` and `extNotification`
 * hand the envelopes here, and an error with a JSON-RPC `code` is the
 * binding's error reply.
 */

import { randomUUID } from 'node:crypto';
import type { McpToolSet } from '../toolSet';

export const MCP_OVER_ACP_VERSION = '2026-07-28';

/** A binding failure, answered as the outer ACP error. */
export class McpBindingError extends Error {
    constructor(
        readonly code: number,
        message: string,
        readonly data?: unknown,
    ) {
        super(message);
        this.name = 'McpBindingError';
    }
}

const INVALID_PARAMS = -32602;
const METHOD_NOT_FOUND = -32601;
const SERVER_UNAVAILABLE = -33001;
const UNSUPPORTED_PROTOCOL_VERSION = -32022;
const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';

/** An MCP error, carried inside a successful `mcp/message` answer. */
class InnerError extends Error {
    constructor(
        readonly code: number,
        message: string,
        readonly data?: unknown,
    ) {
        super(message);
    }
}

/** What `session/new` declares for a server on the connection. */
export interface AcpServerDeclaration {
    readonly type: 'acp';
    readonly name: string;
    readonly serverId: string;
}

export interface AcpToolBinding {
    readonly serverId: string;
    readonly declaration: AcpServerDeclaration;
    /** Answers one `mcp/message` request. Throws a {@link McpBindingError} for a malformed or misaddressed one. */
    handle(params: Record<string, unknown>): Promise<Record<string, unknown>>;
    /** Takes one `mcp/message` notification: a cancellation. */
    notified(params: Record<string, unknown>): void;
    /** Stops serving: what is running is cancelled, and later requests are refused. */
    release(): void;
}

interface Envelope {
    readonly serverId: string;
    readonly requestId: string | number;
    readonly method: string;
    readonly params: Record<string, unknown>;
}

function envelope(value: Record<string, unknown>): Envelope {
    const { serverId, requestId, method, params } = value;
    if (
        typeof serverId !== 'string' ||
        (typeof requestId !== 'string' && typeof requestId !== 'number') ||
        typeof method !== 'string' ||
        (params !== undefined &&
            params !== null &&
            (typeof params !== 'object' || Array.isArray(params)))
    ) {
        throw new McpBindingError(INVALID_PARAMS, 'Malformed mcp/message envelope.');
    }
    return { serverId, requestId, method, params: (params ?? {}) as Record<string, unknown> };
}

/**
 * Serves `tools` on one ACP connection. `notify` sends a notification to the
 * agent: `AcpAgentSetup.notify`.
 */
export function bindToolsOverAcp(
    tools: McpToolSet,
    notify: (method: string, params: unknown) => void,
): AcpToolBinding {
    const serverId = `${tools.info.name}:${randomUUID()}`;
    const active = new Map<string, AbortController>();
    let released = false;

    const dispatch = async (
        { requestId, method, params }: Envelope,
        signal: AbortSignal,
    ): Promise<unknown> => {
        const meta = (params._meta ?? {}) as Record<string, unknown>;
        const version = meta[VERSION_KEY];
        if (typeof version !== 'string') {
            throw new InnerError(INVALID_PARAMS, `Missing _meta ${VERSION_KEY}.`);
        }
        if (version !== MCP_OVER_ACP_VERSION) {
            throw new InnerError(
                UNSUPPORTED_PROTOCOL_VERSION,
                `Unsupported protocol version ${version}.`,
                {
                    supported: [MCP_OVER_ACP_VERSION],
                    requested: version,
                },
            );
        }
        const complete = (result: object) => ({ resultType: 'complete', ...result });

        switch (method) {
            case 'server/discover':
                return complete({
                    supportedVersions: [MCP_OVER_ACP_VERSION],
                    capabilities: { tools: {}, ...(tools.resources ? { resources: {} } : {}) },
                    _meta: { 'io.modelcontextprotocol/serverInfo': tools.info },
                    ...(tools.instructions ? { instructions: tools.instructions } : {}),
                });
            case 'ping':
                return complete({});
            case 'tools/list':
                return complete({ tools: tools.tools });
            case 'tools/call': {
                if (typeof params.name !== 'string') {
                    throw new InnerError(INVALID_PARAMS, 'tools/call needs a name.');
                }
                const token = meta.progressToken;
                let progress = 0;
                const result = await tools.call(params.name, params.arguments ?? {}, {
                    signal,
                    ...(token !== undefined && {
                        progress: (message: string) => {
                            if (!active.has(String(requestId))) return;
                            notify('mcp/message', {
                                serverId,
                                requestId,
                                method: 'notifications/progress',
                                params: { progressToken: token, progress: ++progress, message },
                            });
                        },
                    }),
                });
                return complete({ ...result, isError: result.isError ?? false });
            }
            case 'resources/list':
                return complete({ resources: tools.resources ?? [] });
            case 'resources/read': {
                if (typeof params.uri !== 'string') {
                    throw new InnerError(INVALID_PARAMS, 'resources/read needs a uri.');
                }
                const resource = tools.readResource?.(params.uri);
                if (!resource) throw new InnerError(-32002, `Resource not found: ${params.uri}`);
                return complete({ contents: [{ uri: params.uri, ...resource }] });
            }
        }
        throw new InnerError(METHOD_NOT_FOUND, `Method not found: ${method}`, { method });
    };

    return {
        serverId,
        declaration: { type: 'acp', name: tools.info.name, serverId },

        async handle(raw) {
            const message = envelope(raw);
            if (released || message.serverId !== serverId) {
                throw new McpBindingError(
                    SERVER_UNAVAILABLE,
                    `No MCP server ${message.serverId} on this connection.`,
                );
            }
            const key = String(message.requestId);
            if (active.has(key)) {
                throw new McpBindingError(INVALID_PARAMS, `Request ${key} is already active.`);
            }
            const controller = new AbortController();
            active.set(key, controller);
            try {
                return { result: await dispatch(message, controller.signal) };
            } catch (error) {
                if (error instanceof InnerError) {
                    return {
                        error: {
                            code: error.code,
                            message: error.message,
                            ...(error.data !== undefined ? { data: error.data } : {}),
                        },
                    };
                }
                throw new McpBindingError(
                    -33002,
                    `${tools.info.name} failed: ${error instanceof Error ? error.message : String(error)}`,
                );
            } finally {
                // No notifications for a request once its answer is sent.
                active.delete(key);
            }
        },

        notified(raw) {
            const { serverId: addressed, requestId, method, params } = raw;
            if (addressed !== serverId || method !== 'notifications/cancelled') return;
            const inner = (params ?? {}) as Record<string, unknown>;
            const target = inner.requestId ?? requestId;
            active.get(String(target))?.abort(new Error(String(inner.reason ?? 'Cancelled')));
        },

        release() {
            released = true;
            for (const controller of active.values())
                controller.abort(new Error('The server was released.'));
            active.clear();
        },
    };
}
