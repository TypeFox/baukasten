/**
 * The messages between the extension (the ACP client) and the chat view.
 *
 * The extension speaks ACP to the agent; the view only renders. So the view
 * gets ACP's own payloads, untouched, and answers with ACP's own responses:
 * the extension relays them and adds nothing. Shared by both sides, so it
 * imports types only.
 */
import type {
    ContentBlock,
    RequestPermissionRequest,
    RequestPermissionResponse,
    SessionModeState,
    SessionNotification,
    StopReason,
} from '@agentclientprotocol/sdk';
import type { Mention } from '../tools/signalium-tools.js';

/** Where the connection to the agent is. */
export type AgentState =
    | { readonly state: 'stopped' }
    | { readonly state: 'starting'; readonly agent: string }
    | { readonly state: 'ready'; readonly agent: string }
    | { readonly state: 'working'; readonly agent: string }
    | {
          readonly state: 'failed';
          readonly agent: string;
          /** What went wrong, in words the user can act on. */
          readonly message: string;
          /** The tail of the agent's stderr, when it wrote any. */
          readonly detail?: string;
          readonly reason?: FailureReason;
          /** How to fix it, when there is a known way. */
          readonly help?: string;
      };

export type FailureReason = 'not-installed' | 'sign-in' | 'stopped' | 'timeout' | 'other';

/** An agent the user can pick. */
export interface AgentChoice {
    readonly id: string;
    readonly name: string;
    readonly description: string;
}

// Extension → view

/** The agent's state changed. */
export const AgentStateChanged = { method: 'agent/state' };

/** A `session/update` from the agent, as sent. */
export const AgentUpdate = { method: 'agent/update' };
export type AgentUpdateParams = SessionNotification;

/** A `session/request_permission`; answer with {@link PermissionDecided}. */
export const PermissionRequested = { method: 'agent/permission' };
export interface PermissionRequestedParams {
    /** The extension's id for this request; JSON-RPC's own id isn't exposed. */
    readonly requestId: string;
    readonly request: RequestPermissionRequest;
}

/** The turn ended (`session/prompt` returned). */
export const TurnEnded = { method: 'agent/turnEnded' };
export interface TurnEndedParams {
    readonly stopReason: StopReason;
}

/** The agents to pick from, and the one chosen. */
export const AgentsAvailable = { method: 'agent/available' };
export interface AgentsAvailableParams {
    readonly agents: readonly AgentChoice[];
    readonly current: string;
}

/** How the Signalium tools reach the agent; sent once its session is open. */
export const ToolsServed = { method: 'agent/tools' };
export type ToolsTransport =
    /** MCP-over-ACP: on the agent's own connection. */
    | { readonly transport: 'acp'; readonly serverId: string }
    /** Streamable HTTP on loopback, for agents that can't take MCP over ACP. */
    | { readonly transport: 'http'; readonly url: string };

/** A session opened: what it offers the composer. */
export const SessionOpened = { method: 'agent/session' };
export interface SessionOpenedParams {
    /** The agent's modes, when it has any. */
    readonly modes?: SessionModeState | null;
}

// View → extension

/** Pick another agent: the running one stops, and the next prompt starts a new session. */
export const ChooseAgent = { method: 'agent/choose' };
export interface ChooseAgentParams {
    readonly id: string;
}

/** The view is listening; the extension replies with the current state. */
export const ChatViewReady = { method: 'agent/viewReady' };

/** Start (or restart) the agent. */
export const StartAgent = { method: 'agent/start' };

/**
 * Send a prompt: `session/prompt`. The view builds ACP's content blocks
 * itself (text, links and embedded resources); the extension only downgrades
 * embedded resources to text for an agent that can't take them.
 */
export const SendPrompt = { method: 'agent/prompt' };
export interface SendPromptParams {
    readonly prompt: readonly ContentBlock[];
}

/** Switch the session's mode: `session/set_mode`. */
export const ChooseMode = { method: 'agent/mode' };
export interface ChooseModeParams {
    readonly modeId: string;
}

// View → extension, answered

/** What `@` offers for a query. */
export const SearchMentions = { method: 'agent/mentions' };
export interface SearchMentionsParams {
    readonly query: string;
}
export type { Mention };

/** The Signalium server's prompts, offered as `/` commands beside the agent's. */
export const ListPrompts = { method: 'agent/prompts' };
export interface PromptInfo {
    readonly name: string;
    readonly title: string;
    readonly description: string;
    readonly arguments: readonly { name: string; description: string; required?: boolean }[];
}

/** Completions for one argument of a Signalium prompt. */
export const CompleteArgument = { method: 'agent/complete' };
export interface CompleteArgumentParams {
    readonly prompt: string;
    readonly argument: string;
    readonly partial: string;
}

/** A Signalium prompt, filled in, as the text to send. */
export const ExpandPrompt = { method: 'agent/expand' };
export interface ExpandPromptParams {
    readonly name: string;
    readonly arguments: Readonly<Record<string, string>>;
}

/** Ask the user, in VS Code, for a .sig file or a preset to attach. */
export const PickAttachments = { method: 'agent/attach' };
export interface PickedAttachment {
    readonly name: string;
    readonly uri: string;
    readonly mimeType: string;
    readonly text: string;
}

/** Stop the turn: `session/cancel`. */
export const CancelTurn = { method: 'agent/cancel' };

/** The answer to a {@link PermissionRequested}. The first answer wins. */
export const PermissionDecided = { method: 'agent/permissionDecided' };
export interface PermissionDecidedParams {
    readonly requestId: string;
    readonly response: RequestPermissionResponse;
}

/** The chat view's webview panel type. */
export const CHAT_VIEW_TYPE = 'signalium.chat';
