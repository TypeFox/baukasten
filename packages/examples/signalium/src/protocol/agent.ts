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
    CreateElicitationRequest,
    CreateElicitationResponse,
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

/** An `elicitation/create`: a form to show; answer with {@link ElicitationAnswered}. */
export const ElicitationRequested = { method: 'agent/elicitation' };
export interface ElicitationRequestedParams {
    readonly requestId: string;
    readonly request: CreateElicitationRequest;
}

/**
 * A write the user hasn't seen yet, held until they decide with
 * {@link EditDecided}. Only patches that validate get this far.
 */
export const EditReview = { method: 'agent/editReview' };
export interface EditReviewParams {
    readonly reviewId: string;
    readonly path: string;
    readonly original: string;
    readonly modified: string;
}

/** A write that reached the disk, reviewed one way or the other. */
export const EditApplied = { method: 'agent/editApplied' };
export interface EditAppliedParams {
    readonly path: string;
    readonly original: string;
    readonly modified: string;
}

/**
 * An edit refused because the patch wouldn't validate. A write made through
 * the client was told why; an edit refused at its permission request can only
 * be told no, so `followUp` is for the view to send once the turn ends.
 *
 * The view shows either as an approval the client answered itself. One refused
 * at its permission request carries that request in `permission`, so the card
 * shows the agent's own tool call and the option the extension chose.
 */
export const EditRefused = { method: 'agent/editRefused' };
export interface EditRefusedParams {
    readonly path: string;
    readonly problems: readonly string[];
    readonly followUp?: string;
    readonly permission?: {
        readonly requestId: string;
        readonly request: RequestPermissionRequest;
        /** The reject option the extension answered with. */
        readonly optionId: string;
    };
}

/** One JSON-RPC message between the extension and the agent, for the developer panel. */
export const AcpTraffic = { method: 'agent/traffic' };
export interface AcpTrafficParams {
    /** Outgoing is from the extension (the client) to the agent. */
    readonly direction: 'outgoing' | 'incoming';
    readonly message: unknown;
    /** Milliseconds since the epoch. */
    readonly at: number;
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

/** The answer to an {@link ElicitationRequested}. */
export const ElicitationAnswered = { method: 'agent/elicitationAnswered' };
export interface ElicitationAnsweredParams {
    readonly requestId: string;
    readonly response: CreateElicitationResponse;
}

/** The answer to an {@link EditReview}. */
export const EditDecided = { method: 'agent/editDecided' };
export interface EditDecidedParams {
    readonly reviewId: string;
    readonly accept: boolean;
}

// View → extension, answered

/** The Signalium MCP server, as the developer panel shows it. */
export const ServerInfo = { method: 'agent/serverInfo' };
export interface ServerInfoResult {
    readonly name: string;
    readonly title: string;
    readonly version: string;
    /** Whether the tools are loaded at all. */
    readonly loaded: boolean;
    readonly transport?: ToolsTransport;
    /** MCP versions each transport speaks. */
    readonly httpVersions: readonly string[];
    readonly acpVersions: readonly string[];
    /** Agents connected over HTTP, with the version each negotiated. */
    readonly clients: readonly { name: string; version: string; protocolVersion: string }[];
    readonly tools: readonly { name: string; title: string; description: string }[];
    readonly enabled: readonly string[];
    readonly resources: readonly {
        uri: string;
        name: string;
        title: string;
        description: string;
        mimeType: string;
    }[];
}

/** Turn the server's tools on or off; agents see the change in their next session. */
export const SetEnabledTools = { method: 'agent/setEnabledTools' };
export interface SetEnabledToolsParams {
    readonly enabled: readonly string[];
}

/** A resource's contents, for the developer panel's preview. */
export const ReadResource = { method: 'agent/readResource' };
export interface ReadResourceParams {
    readonly uri: string;
}
export interface ReadResourceResult {
    readonly contents: readonly { uri: string; mimeType: string; text: string }[];
}

/**
 * Put a file back as it was before an applied edit. Answers whether it did:
 * not if the file has changed since.
 */
export const RevertEdit = { method: 'agent/revert' };
export type RevertEditParams = EditAppliedParams;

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
