/**
 * Serves tool sets to an ACP agent: over the agent's own connection when it
 * says it can take MCP that way, otherwise on loopback HTTP.
 *
 * ```ts
 * const tools = serveTools([widgetTools(hub)]);
 * const agent = createAcpAgent({
 *     command, cwd, session,
 *     mcpServers: tools.mcpServers,
 *     extMethod: tools.extMethod,
 *     extNotification: tools.extNotification,
 * });
 * ```
 *
 * The types here are structural, so the functions fit `spawnAcpAgent`'s and
 * `createAcpAgent`'s options from `baukasten-ui/agent/acp/node` without this
 * entry loading that one.
 */

import type { McpToolSet } from '../toolSet';
import { bindToolsOverAcp, McpBindingError, type AcpToolBinding } from './mcpOverAcp';
import { serveToolsOverHttp, type HttpToolEndpoint } from './mcpHttp';

/** What the agent's start offers the servers: `AcpAgentSetup`. */
export interface ToolServerSetup {
    readonly mcpCapabilities: { readonly acp?: boolean; readonly http?: boolean };
    notify(method: string, params?: unknown): void;
    onDispose(cleanup: () => void): void;
}

/** One server as `session/new` declares it: `AcpMcpServer`. */
export type ToolServerDeclaration =
    | { readonly type: 'acp'; readonly name: string; readonly serverId: string }
    | {
          readonly type: 'http';
          readonly name: string;
          readonly url: string;
          readonly headers: { name: string; value: string }[];
      };

export type ToolTransport = 'acp' | 'http';

export interface ServeToolsOptions {
    /**
     * `auto` (the default) uses the ACP connection when the agent says it can
     * take MCP that way, and loopback HTTP otherwise. `acp` fails to start an
     * agent that can't.
     */
    readonly transport?: 'auto' | ToolTransport;
    /** Hears which transport each start chose. */
    readonly onServe?: (
        transport: ToolTransport,
        servers: readonly ToolServerDeclaration[],
    ) => void;
}

export interface ServedTools {
    /** For `mcpServers`: readies the servers before `session/new` declares them. */
    readonly mcpServers: (setup: ToolServerSetup) => Promise<ToolServerDeclaration[]>;
    /** For `extMethod`: answers `mcp/message`, and leaves every other method alone. */
    readonly extMethod: (
        method: string,
        params: Record<string, unknown>,
    ) => Promise<Record<string, unknown>> | undefined;
    /** For `extNotification`: takes a cancellation for a running call. */
    readonly extNotification: (method: string, params: Record<string, unknown>) => void;
    /** The HTTP endpoints now open, with the clients connected to each. */
    endpoints(): readonly HttpToolEndpoint[];
    /** Stops serving: every binding and endpoint, whichever agent they were for. */
    close(): Promise<void>;
}

export function serveTools(
    sets: readonly McpToolSet[],
    options: ServeToolsOptions = {},
): ServedTools {
    const transport = options.transport ?? 'auto';
    const bindings = new Map<string, AcpToolBinding>();
    const endpoints = new Set<HttpToolEndpoint>();
    let closed = false;

    const overAcp = (setup: ToolServerSetup): ToolServerDeclaration[] =>
        sets.map((tools) => {
            const binding = bindToolsOverAcp(tools, (method, params) =>
                setup.notify(method, params),
            );
            bindings.set(binding.serverId, binding);
            setup.onDispose(() => {
                binding.release();
                bindings.delete(binding.serverId);
            });
            return binding.declaration;
        });

    const overHttp = async (setup: ToolServerSetup): Promise<ToolServerDeclaration[]> => {
        const started: HttpToolEndpoint[] = [];
        try {
            for (const tools of sets) started.push(await serveToolsOverHttp(tools));
        } catch (error) {
            await Promise.all(started.map((endpoint) => endpoint.close()));
            throw error;
        }
        for (const endpoint of started) {
            endpoints.add(endpoint);
            // At once, if the agent was disposed while the endpoints started.
            setup.onDispose(() => {
                endpoints.delete(endpoint);
                void endpoint.close();
            });
        }
        return started.map((endpoint, index) => ({
            type: 'http',
            name: sets[index].info.name,
            url: endpoint.url,
            headers: endpoint.headers.map((header) => ({ ...header })),
        }));
    };

    return {
        async mcpServers(setup) {
            if (closed) throw new Error('These tools are no longer served.');
            const acp = setup.mcpCapabilities.acp === true;
            if (transport === 'acp' && !acp) {
                throw new Error('The agent cannot take MCP servers over its ACP connection.');
            }
            const chosen: ToolTransport = transport === 'http' || !acp ? 'http' : 'acp';
            const servers = chosen === 'acp' ? overAcp(setup) : await overHttp(setup);
            options.onServe?.(chosen, servers);
            return servers;
        },

        extMethod(method, params) {
            if (method !== 'mcp/message') return undefined;
            const binding = bindings.get(String(params.serverId));
            if (binding) return binding.handle(params);
            return Promise.reject(
                typeof params.serverId === 'string'
                    ? new McpBindingError(
                          -33001,
                          `No MCP server ${params.serverId} on this connection.`,
                      )
                    : new McpBindingError(-32602, 'Malformed mcp/message envelope.'),
            );
        },

        extNotification(method, params) {
            if (method !== 'mcp/message') return;
            bindings.get(String(params.serverId))?.notified(params);
        },

        endpoints: () => [...endpoints],

        async close() {
            closed = true;
            for (const binding of bindings.values()) binding.release();
            bindings.clear();
            const open = [...endpoints];
            endpoints.clear();
            await Promise.all(open.map((endpoint) => endpoint.close()));
        },
    };
}
