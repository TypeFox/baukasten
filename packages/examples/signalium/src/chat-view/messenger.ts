import type { AgentRelayChannel } from 'baukasten-ui/agent';
import { Messenger, type VsCodeApi } from 'vscode-messenger-webview';
import { AgentRelay } from '../protocol/agent.js';

// Provided by VS Code in every webview, and only once per page.
declare function acquireVsCodeApi(): VsCodeApi;

/** The chat view's one messenger, for Signalium's own messages and the relay's. */
export const messenger = new Messenger(acquireVsCodeApi());
messenger.start();

export const EXTENSION = { type: 'extension' } as const;

// The webview messenger keeps one handler per method, with no way to remove
// it, so the relay's notification is handled once, here, for every listener.
const relayListeners = new Set<(message: unknown) => void>();
messenger.onNotification<unknown>(AgentRelay, (message) => {
    for (const listener of [...relayListeners]) listener(message);
});

/** The agent session's relay, on its own notification beside Signalium's messages. */
export const relayChannel: AgentRelayChannel = {
    send: (message) => messenger.sendNotification(AgentRelay, EXTENSION, message),
    onMessage(listener) {
        relayListeners.add(listener);
        return () => {
            relayListeners.delete(listener);
        };
    },
};
