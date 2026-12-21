/**
 * A tool set served over MCP's Streamable HTTP on loopback, for an agent that
 * can't take MCP over its ACP connection, or that is no ACP agent at all.
 *
 * The official SDK speaks the handshake agents' HTTP clients use. It is an
 * optional peer, loaded when the first endpoint starts. One MCP session per
 * client. Loopback only, behind a bearer token minted per endpoint; a request
 * with a browser `Origin` is refused, so no page can reach the tools.
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server as McpServer } from '@modelcontextprotocol/sdk/server/index.js';
import type { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { McpToolSet } from '../toolSet';

/** A client with a session on the endpoint, as its `initialize` described it. */
export interface HttpToolClient {
    readonly name: string;
    readonly version: string;
    readonly protocolVersion: string;
}

export interface HttpToolEndpoint {
    /** Where the agent reaches the tools: `http://127.0.0.1:<port>/mcp`. */
    readonly url: string;
    /** What the agent must send with every request: the bearer token. */
    readonly headers: { name: string; value: string }[];
    /** The clients with an open session. */
    clients(): readonly HttpToolClient[];
    /** Stops the endpoint, and every call running on it. */
    close(): Promise<void>;
}

type Sdk = {
    readonly Server: typeof McpServer;
    readonly StreamableHTTPServerTransport: typeof StreamableHTTPServerTransport;
    readonly types: typeof import('@modelcontextprotocol/sdk/types.js');
};

let sdk: Promise<Sdk> | undefined;

/** The MCP SDK, loaded once. Rejects with what to install when it is missing. */
function loadSdk(): Promise<Sdk> {
    sdk ??= Promise.all([
        import('@modelcontextprotocol/sdk/server/index.js'),
        import('@modelcontextprotocol/sdk/server/streamableHttp.js'),
        import('@modelcontextprotocol/sdk/types.js'),
    ]).then(
        ([server, http, types]) => ({
            Server: server.Server,
            StreamableHTTPServerTransport: http.StreamableHTTPServerTransport,
            types,
        }),
        (error: unknown) => {
            sdk = undefined;
            throw new Error(
                'Serving tools over HTTP needs @modelcontextprotocol/sdk: npm install @modelcontextprotocol/sdk',
                { cause: error },
            );
        },
    );
    return sdk;
}

/** One session's MCP server, answering from the shared tool set. */
function serverFor({ Server, types }: Sdk, tools: McpToolSet): McpServer {
    const server = new Server(
        { name: tools.info.name, title: tools.info.title, version: tools.info.version },
        {
            capabilities: { tools: {}, ...(tools.resources ? { resources: {} } : {}) },
            ...(tools.instructions ? { instructions: tools.instructions } : {}),
        },
    );

    server.setRequestHandler(types.ListToolsRequestSchema, () => ({
        tools: tools.tools.map((tool) => ({
            ...tool,
            inputSchema: { ...tool.inputSchema, type: 'object' as const },
        })),
    }));
    server.setRequestHandler(types.CallToolRequestSchema, async (request, extra) => {
        const token = request.params._meta?.progressToken;
        let progress = 0;
        const result = await tools.call(request.params.name, request.params.arguments ?? {}, {
            signal: extra.signal,
            ...(token !== undefined && {
                progress: (message: string) => {
                    if (extra.signal.aborted) return;
                    void extra
                        .sendNotification({
                            method: 'notifications/progress',
                            params: { progressToken: token, progress: ++progress, message },
                        })
                        .catch(() => {});
                },
            }),
        });
        return { ...result, content: [...result.content], isError: result.isError ?? false };
    });
    if (tools.resources) {
        const resources = tools.resources;
        server.setRequestHandler(types.ListResourcesRequestSchema, () => ({
            resources: [...resources],
        }));
        server.setRequestHandler(types.ReadResourceRequestSchema, (request) => {
            const resource = tools.readResource?.(request.params.uri);
            if (!resource) {
                throw new types.McpError(-32002, `Resource not found: ${request.params.uri}`);
            }
            return { contents: [{ uri: request.params.uri, ...resource }] };
        });
    }
    return server;
}

async function readBody(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    return text ? JSON.parse(text) : undefined;
}

/**
 * Serves `tools` on a free loopback port. Pass the endpoint's `url` and
 * `headers` to the agent as an HTTP MCP server.
 */
export async function serveToolsOverHttp(tools: McpToolSet): Promise<HttpToolEndpoint> {
    const loaded = await loadSdk();
    const token = randomBytes(24).toString('hex');
    const sessions = new Map<string, StreamableHTTPServerTransport>();
    const clients = new Map<string, HttpToolClient>();

    const handle = async (request: IncomingMessage, response: ServerResponse) => {
        const refuse = (status: number, message: string) => {
            response.writeHead(status, { 'content-type': 'application/json' });
            response.end(
                JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message } }),
            );
        };
        if (request.headers.authorization !== `Bearer ${token}`)
            return refuse(401, 'Unauthorized.');
        // Agents are local processes and send no Origin; a page in a browser does.
        if (request.headers.origin) return refuse(403, 'Browser origins are not allowed.');

        let body: unknown;
        if (request.method === 'POST') {
            try {
                body = await readBody(request);
            } catch {
                return refuse(400, 'The body is not JSON.');
            }
        }

        // A known session: its transport handles the POST, the GET stream and DELETE.
        const sessionId = request.headers['mcp-session-id'];
        if (typeof sessionId === 'string') {
            const transport = sessions.get(sessionId);
            if (!transport) return refuse(404, 'No such session.');
            return transport.handleRequest(request, response, body);
        }
        if (request.method !== 'POST' || !loaded.types.isInitializeRequest(body)) {
            return refuse(400, 'Start a session with an initialize request.');
        }

        const server = serverFor(loaded, tools);
        const { clientInfo, protocolVersion } = body.params;
        const transport: StreamableHTTPServerTransport = new loaded.StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (id) => {
                sessions.set(id, transport);
                clients.set(id, {
                    name: clientInfo.name,
                    version: clientInfo.version,
                    protocolVersion,
                });
            },
        });
        transport.onclose = () => {
            if (transport.sessionId) {
                sessions.delete(transport.sessionId);
                clients.delete(transport.sessionId);
            }
            void server.close();
        };
        await server.connect(transport);
        await transport.handleRequest(request, response, body);
    };

    const http = createServer((request, response) => {
        handle(request, response).catch((error: unknown) => {
            if (!response.headersSent) response.writeHead(500);
            response.end(String(error));
        });
    });
    await new Promise<void>((resolve, reject) => {
        http.once('error', reject);
        http.listen(0, '127.0.0.1', () => {
            http.off('error', reject);
            resolve();
        });
    });
    const { port } = http.address() as AddressInfo;

    let closed: Promise<void> | undefined;
    return {
        url: `http://127.0.0.1:${port}/mcp`,
        headers: [{ name: 'Authorization', value: `Bearer ${token}` }],
        clients: () => [...clients.values()],
        close: () =>
            (closed ??= (async () => {
                await Promise.all([...sessions.values()].map((transport) => transport.close()));
                // An open GET stream would otherwise keep the server from closing.
                http.closeAllConnections();
                await new Promise<void>((resolve) => http.close(() => resolve()));
            })()),
    };
}
