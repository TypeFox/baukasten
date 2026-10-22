/**
 * Serves {@link SignaliumTools} over MCP's Streamable HTTP, for agents that
 * can't take MCP over their ACP connection. The official SDK's server speaks
 * the handshake those agents' HTTP clients use (MCP up to 2025-11-25).
 *
 * One MCP session per client, so a tool call can ask the user something
 * (elicitation) and get the answer back on the same session. Loopback only,
 * behind a bearer token minted per run; a request with a browser Origin is
 * refused.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
    createServer,
    type IncomingMessage,
    type Server as HttpServer,
    type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
    CallToolRequestSchema,
    GetPromptRequestSchema,
    ListPromptsRequestSchema,
    ListResourcesRequestSchema,
    ListToolsRequestSchema,
    McpError as SdkError,
    ReadResourceRequestSchema,
    isInitializeRequest,
    type ElicitRequestFormParams,
} from '@modelcontextprotocol/sdk/types.js';
import { McpError, type Elicit, type SignaliumTools } from './signalium-tools.js';

/** A client with a session on the endpoint, as its initialize described it. */
export interface ConnectedClient {
    readonly name: string;
    readonly version: string;
    readonly protocolVersion: string;
}

/** What a running endpoint tells `session/new`. */
export interface HttpEndpoint {
    readonly url: string;
    /** The header an agent must send. */
    readonly headers: readonly { name: string; value: string }[];
    /** The clients with an open session. */
    clients(): readonly ConnectedClient[];
    close(): Promise<void>;
}

/** One session's MCP server, wired to the shared tools. */
function serverFor(tools: SignaliumTools): Server {
    const server = new Server(
        { name: tools.info.name, title: tools.info.title, version: tools.info.version },
        {
            capabilities: { tools: {}, resources: {}, prompts: {} },
            instructions: tools.instructions,
        },
    );
    // The SDK reports its own error class; the core's errors keep their code.
    const guard = async (
        work: () => Promise<object> | object,
    ): Promise<Record<string, unknown>> => {
        try {
            // The core's results are MCP results; the SDK types them more loosely.
            return (await work()) as Record<string, unknown>;
        } catch (error) {
            if (error instanceof McpError)
                throw new SdkError(error.code, error.message, error.data);
            throw error;
        }
    };

    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [...tools.listTools()] }));
    server.setRequestHandler(CallToolRequestSchema, (request, extra) =>
        guard(() => {
            const token = request.params._meta?.progressToken;
            // Only for a client that said it can show a form.
            const elicit: Elicit | undefined = server.getClientCapabilities()?.elicitation
                ? async (message, requestedSchema) => {
                      const answer = await server.elicitInput(
                          {
                              mode: 'form',
                              message,
                              // The core's forms are flat objects of primitives, as MCP requires.
                              requestedSchema:
                                  requestedSchema as ElicitRequestFormParams['requestedSchema'],
                          },
                          { relatedRequestId: extra.requestId },
                      );
                      return {
                          action: answer.action,
                          content: answer.content as Record<string, unknown> | undefined,
                      };
                  }
                : undefined;
            return tools.callTool(
                request.params.name,
                request.params.arguments ?? {},
                (progress, total, message) => {
                    if (token === undefined) return;
                    void extra.sendNotification({
                        method: 'notifications/progress',
                        params: { progressToken: token, progress, total, message },
                    });
                },
                elicit,
            );
        }),
    );
    server.setRequestHandler(ListResourcesRequestSchema, () => ({
        resources: [...tools.listResources()],
    }));
    server.setRequestHandler(ReadResourceRequestSchema, (request) =>
        guard(() => tools.readResource(request.params.uri)),
    );
    server.setRequestHandler(ListPromptsRequestSchema, () => ({
        prompts: tools
            .listPrompts()
            .map((prompt) => ({ ...prompt, arguments: [...prompt.arguments] })),
    }));
    server.setRequestHandler(GetPromptRequestSchema, (request) =>
        guard(() => tools.getPrompt(request.params.name, request.params.arguments ?? {})),
    );
    return server;
}

async function readBody(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    return text ? JSON.parse(text) : undefined;
}

/** Starts the endpoint on a free loopback port. */
export async function serveHttp(tools: SignaliumTools): Promise<HttpEndpoint> {
    const token = randomBytes(24).toString('hex');
    const sessions = new Map<string, StreamableHTTPServerTransport>();
    const clients = new Map<string, ConnectedClient>();

    const handle = async (request: IncomingMessage, response: ServerResponse) => {
        const refuse = (status: number, message: string) => {
            response.writeHead(status, { 'content-type': 'application/json' });
            response.end(
                JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message } }),
            );
        };
        if (request.headers.authorization !== `Bearer ${token}`)
            return refuse(401, 'Unauthorized.');
        // Agents are local processes and send no Origin; a page in a browser would.
        if (request.headers.origin) return refuse(403, 'Browser origins are not allowed.');

        let body: unknown;
        if (request.method === 'POST') {
            try {
                body = await readBody(request);
            } catch {
                return refuse(400, 'The body is not JSON.');
            }
        }

        // A known session: its transport handles POST, its GET stream and DELETE.
        const sessionId = request.headers['mcp-session-id'];
        if (typeof sessionId === 'string') {
            const transport = sessions.get(sessionId);
            if (!transport) return refuse(404, 'No such session.');
            return transport.handleRequest(request, response, body);
        }
        if (request.method !== 'POST' || !isInitializeRequest(body)) {
            return refuse(400, 'Start a session with an initialize request.');
        }

        const server = serverFor(tools);
        const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (id) => {
                sessions.set(id, transport);
                const { clientInfo, protocolVersion } = body.params;
                clients.set(id, { ...clientInfo, protocolVersion });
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

    const http: HttpServer = createServer((request, response) => {
        handle(request, response).catch((error: unknown) => {
            if (!response.headersSent) response.writeHead(500);
            response.end(String(error));
        });
    });
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    const { port } = http.address() as AddressInfo;

    return {
        url: `http://127.0.0.1:${port}/mcp`,
        headers: [{ name: 'Authorization', value: `Bearer ${token}` }],
        clients: () => [...clients.values()],
        close: async () => {
            await Promise.all([...sessions.values()].map((transport) => transport.close()));
            // An open GET stream would otherwise keep the server from closing.
            http.closeAllConnections();
            await new Promise<void>((resolve) => http.close(() => resolve()));
        },
    };
}
