/**
 * Serves {@link SignaliumTools} over the agent's own ACP connection: the
 * draft MCP-over-ACP binding. The client declares the server in
 * `session/new` as `{ type: "acp", name, serverId }`; the agent then sends
 * each MCP operation as an `mcp/message` request, and progress comes back as
 * `mcp/message` notifications for that request. MCP 2026-07-28 only: every
 * request carries its own version and capabilities, with no handshake.
 *
 * Used only when the agent advertises `mcpCapabilities.acp`; none of the
 * agents offered here does yet, so they get `http.ts` instead.
 */
import { randomUUID } from 'node:crypto';
import { RequestError, type McpServer } from '@agentclientprotocol/sdk';
import { INVALID_PARAMS, McpError, type SignaliumTools } from './signalium-tools.js';

export const MCP_PROTOCOL_VERSION = '2026-07-28';

/** The `mcp/message` envelope, both as a request and as a notification. */
export interface McpMessage {
    readonly serverId: string;
    readonly requestId: string;
    readonly method: string;
    readonly params?: Record<string, unknown> | null;
    readonly _meta?: Record<string, unknown> | null;
}

/** An `mcp/message` response: exactly one inner MCP outcome. */
export type McpCarrier =
    | { readonly result: unknown }
    | {
          readonly error: {
              readonly code: number;
              readonly message: string;
              readonly data?: unknown;
          };
      };

/** Binding failures, reported as outer ACP errors. */
const MALFORMED = -32602;
const SERVER_UNAVAILABLE = -33001;
/** MCP's UnsupportedProtocolVersion, inside the carrier. */
const UNSUPPORTED_PROTOCOL_VERSION = -32022;
const METHOD_NOT_FOUND = -32601;

function isEnvelope(value: unknown): value is McpMessage {
    const message = value as Partial<McpMessage> | null;
    return (
        typeof message === 'object' &&
        message !== null &&
        typeof message.serverId === 'string' &&
        typeof message.requestId === 'string' &&
        typeof message.method === 'string' &&
        (message.params === undefined ||
            message.params === null ||
            (typeof message.params === 'object' && !Array.isArray(message.params)))
    );
}

export class AcpMcpBinding {
    /** Opaque, and never reused for another registration on this connection. */
    readonly serverId = `signalium:${randomUUID()}`;
    private readonly active = new Set<string>();
    private released = false;

    constructor(
        private readonly tools: SignaliumTools,
        /** Sends an `mcp/message` notification to the agent. */
        private readonly notify: (message: McpMessage) => void,
    ) {}

    /** The `session/new` entry for this server. */
    declaration(): McpServer {
        return { type: 'acp', name: this.tools.info.name, serverId: this.serverId };
    }

    /** Stops serving: later requests get server-unavailable. */
    release(): void {
        this.released = true;
    }

    /**
     * Handles one `mcp/message` request. Throws a RequestError for a binding
     * failure; any MCP outcome, error or not, is the returned carrier.
     */
    async handle(params: unknown): Promise<McpCarrier> {
        if (!isEnvelope(params)) {
            throw new RequestError(MALFORMED, 'Malformed mcp/message envelope.');
        }
        if (this.released || params.serverId !== this.serverId) {
            throw new RequestError(
                SERVER_UNAVAILABLE,
                `No MCP server ${params.serverId} on this connection.`,
            );
        }
        if (this.active.has(params.requestId)) {
            throw new RequestError(MALFORMED, `Request ${params.requestId} is already active.`);
        }
        this.active.add(params.requestId);
        try {
            return { result: await this.dispatch(params) };
        } catch (error) {
            if (error instanceof McpError) {
                return {
                    error: {
                        code: error.code,
                        message: error.message,
                        ...(error.data !== undefined ? { data: error.data } : {}),
                    },
                };
            }
            throw new RequestError(
                -33002,
                `The Signalium tools failed: ${error instanceof Error ? error.message : String(error)}`,
            );
        } finally {
            // No notifications for a request once its outcome is sent.
            this.active.delete(params.requestId);
        }
    }

    private async dispatch({ requestId, method, params }: McpMessage): Promise<unknown> {
        const inner = params ?? {};
        const meta = (inner._meta ?? {}) as Record<string, unknown>;
        const version = meta['io.modelcontextprotocol/protocolVersion'];
        if (typeof version !== 'string') {
            throw new McpError(
                INVALID_PARAMS,
                'Missing _meta io.modelcontextprotocol/protocolVersion.',
            );
        }
        if (version !== MCP_PROTOCOL_VERSION) {
            throw new McpError(
                UNSUPPORTED_PROTOCOL_VERSION,
                `Unsupported protocol version ${version}.`,
                {
                    supported: [MCP_PROTOCOL_VERSION],
                    requested: version,
                },
            );
        }
        const complete = (result: object) => ({ resultType: 'complete', ...result });

        switch (method) {
            case 'server/discover':
                return complete({
                    supportedVersions: [MCP_PROTOCOL_VERSION],
                    capabilities: { tools: {}, resources: {}, prompts: {} },
                    _meta: { 'io.modelcontextprotocol/serverInfo': this.tools.info },
                    instructions: this.tools.instructions,
                });
            case 'tools/list':
                return complete({ tools: this.tools.listTools() });
            case 'tools/call': {
                const name = inner.name;
                if (typeof name !== 'string')
                    throw new McpError(INVALID_PARAMS, 'tools/call needs a name.');
                const token = meta.progressToken;
                const result = await this.tools.callTool(
                    name,
                    (inner.arguments as Record<string, unknown> | undefined) ?? {},
                    (progress, total, message) => {
                        if (token === undefined || !this.active.has(requestId)) return;
                        this.notify({
                            serverId: this.serverId,
                            requestId,
                            method: 'notifications/progress',
                            params: { progressToken: token, progress, total, message },
                        });
                    },
                );
                return complete({ ...result, isError: result.isError ?? false });
            }
            case 'resources/list':
                return complete({ resources: this.tools.listResources() });
            case 'resources/read': {
                if (typeof inner.uri !== 'string')
                    throw new McpError(INVALID_PARAMS, 'resources/read needs a uri.');
                return complete(this.tools.readResource(inner.uri));
            }
            case 'prompts/list':
                return complete({ prompts: this.tools.listPrompts() });
            case 'prompts/get': {
                if (typeof inner.name !== 'string')
                    throw new McpError(INVALID_PARAMS, 'prompts/get needs a name.');
                return complete(
                    this.tools.getPrompt(
                        inner.name,
                        (inner.arguments as Record<string, string> | undefined) ?? {},
                    ),
                );
            }
        }
        throw new McpError(METHOD_NOT_FOUND, `Method not found: ${method}`, { method });
    }
}
