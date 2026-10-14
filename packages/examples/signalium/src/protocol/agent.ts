/**
 * The messages between the extension (the ACP client) and the chat view.
 *
 * The extension speaks ACP to the agent; the view only renders. So the view
 * gets ACP's own payloads, untouched, and answers with ACP's own responses:
 * the extension relays them and adds nothing. Shared by both sides, so it
 * imports types only.
 */
import type {
    RequestPermissionRequest,
    RequestPermissionResponse,
    SessionNotification,
    StopReason,
} from '@agentclientprotocol/sdk';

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
      };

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

// View → extension

/** The view is listening; the extension replies with the current state. */
export const ChatViewReady = { method: 'agent/viewReady' };

/** Start (or restart) the agent. */
export const StartAgent = { method: 'agent/start' };

/** Send a prompt: `session/prompt`. */
export const SendPrompt = { method: 'agent/prompt' };
export interface SendPromptParams {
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
