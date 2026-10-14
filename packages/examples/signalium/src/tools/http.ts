/**
 * Serves {@link SignaliumTools} over MCP's Streamable HTTP, for agents that
 * can't take MCP over their ACP connection. The official SDK's server speaks
 * the handshake those agents' HTTP clients use (MCP up to 2025-11-25).
 *
 * Stateless: every POST gets its own server and transport, so nothing about
 * one request carries over to the next. Loopback only, behind a bearer token
 * minted per run; a request with a browser Origin is refused.
 */
import { randomBytes } from 'node:crypto';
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
} from '@modelcontextprotocol/sdk/types.js';
import { McpError, type SignaliumTools } from './signalium-tools.js';

/** What a running endpoint tells `session/new`. */
export interface HttpEndpoint {
    readonly url: string;
    /** The header an agent must send. */
    readonly headers: readonly { name: string; value: string }[];
    close(): Promise<void>;
}

/** One request's MCP server, wired to the shared tools. */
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
        if (request.method !== 'POST')
            return refuse(405, 'Only POST: this server keeps no sessions.');

        let body: unknown;
        try {
            body = await readBody(request);
        } catch {
            return refuse(400, 'The body is not JSON.');
        }
        const server = serverFor(tools);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        response.on('close', () => {
            void transport.close();
            void server.close();
        });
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
        close: () => new Promise<void>((resolve) => http.close(() => resolve())),
    };
}
