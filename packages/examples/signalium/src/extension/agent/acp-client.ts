/**
 * An ACP client: runs a coding agent as a child process and talks the Agent
 * Client Protocol to it over stdio, with the Signalium tools offered to it.
 *
 * Running the agent is the library's: `spawnAcpAgent`, from
 * `baukasten-ui/agent/acp/node`, spawns it, opens the session, reads and
 * writes files through the host and reports why it failed. What happens
 * between the wire and the screen is `createAcpConnection`'s, from
 * `baukasten-ui/agent/acp`. What is left here is Signalium's:
 *
 *   tools   the Signalium MCP server, declared in session/new: over this
 *           connection (mcp/message) if the agent takes it, else over HTTP
 */
import {
    spawnAcpAgent,
    type AcpAgentCommand,
    type AcpAgentProcess,
    type AcpAgentSetup,
    type AcpMcpServer,
    type SpawnAcpAgentOptions,
} from 'baukasten-ui/agent/acp/node';
import type { AcpPort } from 'baukasten-ui/agent/acp';
import type { ToolsTransport } from '../../protocol/agent.js';
import { AcpMcpBinding } from '../../tools/acp-binding.js';
import { serveHttp, type ConnectedClient, type HttpEndpoint } from '../../tools/http.js';
import type { SignaliumTools } from '../../tools/signalium-tools.js';

/**
 * What the client needs from wherever it runs: where the session goes, the
 * workspace's files and the traffic, as the launcher takes them, and where to
 * say how the tools were offered.
 */
export interface AcpHost extends Pick<SpawnAcpAgentOptions, 'session' | 'files' | 'onTraffic'> {
    /** How the tools were offered to the agent. */
    onTools?(transport: ToolsTransport): void;
}

export class AcpAgent {
    /** Whichever serves the tools to this agent, if any. */
    private binding: AcpMcpBinding | undefined;
    private endpoint: HttpEndpoint | undefined;
    private running: AcpAgentProcess | undefined;

    private constructor(private readonly host: AcpHost) {}

    /**
     * Spawns the agent, introduces the client and opens a session in `cwd`.
     * Resolves once the agent is ready for a prompt; a failure is reported
     * through the host's session as well as thrown.
     */
    static async start(
        command: AcpAgentCommand,
        cwd: string,
        host: AcpHost,
        tools?: SignaliumTools,
    ): Promise<AcpAgent> {
        const agent = new AcpAgent(host);
        agent.running = await spawnAcpAgent({
            command,
            cwd,
            session: host.session,
            files: host.files,
            onTraffic: host.onTraffic,
            clientInfo: { name: 'signalium', version: '0.0.1' },
            mcpServers: tools ? (setup) => agent.serveTools(tools, setup) : [],
            extMethod: (method, params) =>
                method === 'mcp/message' && agent.binding
                    ? (agent.binding.handle(params) as Promise<Record<string, unknown>>)
                    : undefined,
        });
        return agent;
    }

    /**
     * Readies the tools before session/new declares them, since the agent may
     * call them before it answers. Over this connection when the agent says
     * it can take MCP that way; otherwise on a loopback HTTP endpoint. Either
     * stops with the agent.
     */
    private async serveTools(
        tools: SignaliumTools,
        { mcpCapabilities, notify, onDispose }: AcpAgentSetup,
    ): Promise<AcpMcpServer[]> {
        if (mcpCapabilities.acp === true) {
            const binding = new AcpMcpBinding(tools, (message) => notify('mcp/message', message));
            this.binding = binding;
            onDispose(() => binding.release());
            this.host.onTools?.({ transport: 'acp', serverId: binding.serverId });
            return [binding.declaration()];
        }
        const endpoint = await serveHttp(tools);
        this.endpoint = endpoint;
        // Closed at once if the agent was disposed while the endpoint started.
        onDispose(() => void endpoint.close());
        this.host.onTools?.({ transport: 'http', url: endpoint.url });
        return [
            {
                type: 'http',
                name: tools.info.name,
                url: endpoint.url,
                headers: [...endpoint.headers],
            },
        ];
    }

    /** The agent, as `createAcpConnection` sends to it. */
    get port(): AcpPort | undefined {
        return this.running?.port;
    }

    /** How the tools reach this agent, and who is connected to the HTTP endpoint. */
    toolsStatus(): { readonly overAcp: boolean; readonly clients: readonly ConnectedClient[] } {
        return { overAcp: this.binding !== undefined, clients: this.endpoint?.clients() ?? [] };
    }

    /**
     * Stops the agent and the tools served to it. Nothing is reported:
     * whoever disposes it says what happens next — stopped, or another agent
     * starting.
     */
    dispose(): void {
        this.running?.dispose();
    }
}
