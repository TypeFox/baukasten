/**
 * The messages between the extension and the chat view.
 *
 * The session itself crosses as `baukasten-ui/agent`'s relay: the agent's
 * status, its updates, prompts, approvals, forms, modes and commands, and
 * Signalium's services beside it (`@` and `/`, attachments, the session's
 * changes, the MCP server). The relay's messages ride on {@link AgentRelay},
 * one notification each way, so they never mix with Signalium's own.
 *
 * What is left here is what the relay has no word for, because it is
 * Signalium's and not an agent session's: which agent to run, how the
 * Signalium tools reached it, and the raw ACP traffic for the developer
 * panel. Shared by both sides, so it imports types only.
 */

/** An agent the user can pick. */
export interface AgentChoice {
    readonly id: string;
    readonly name: string;
    readonly description: string;
}

/** Both ways: one `baukasten-ui/agent` relay message, as the relay made it. */
export const AgentRelay = { method: 'agent/relay' };

// Extension → view

/** One JSON-RPC message between the extension and the agent, for the developer panel. */
export const AcpTraffic = { method: 'agent/traffic' };
export interface AcpTrafficParams {
    /** Outgoing is from the extension (the client) to the agent. */
    readonly direction: 'outgoing' | 'incoming';
    readonly message: unknown;
    /** Milliseconds since the epoch. */
    readonly at: number;
}

/** The agents to pick from, and the one chosen. */
export const AgentsAvailable = { method: 'agent/available' };
export interface AgentsAvailableParams {
    readonly agents: readonly AgentChoice[];
    readonly current: string;
}

/** How the Signalium tools reach the running agent; none while no agent runs. */
export const ToolsServed = { method: 'agent/tools' };
export interface ToolsServedParams {
    readonly tools?: ToolsTransport;
}
export type ToolsTransport =
    /** MCP-over-ACP: on the agent's own connection. */
    | { readonly transport: 'acp'; readonly serverId: string }
    /** Streamable HTTP on loopback, for agents that can't take MCP over ACP. */
    | { readonly transport: 'http'; readonly url: string };

// View → extension

/**
 * The view is listening for these messages; the extension replies with the
 * agents and how the tools are served. The relay has a hello of its own.
 */
export const ChatViewReady = { method: 'agent/viewReady' };

/** Pick another agent: the running one stops, and the next prompt starts a new session. */
export const ChooseAgent = { method: 'agent/choose' };
export interface ChooseAgentParams {
    readonly id: string;
}

/** The chat view's webview panel type. */
export const CHAT_VIEW_TYPE = 'signalium.chat';
