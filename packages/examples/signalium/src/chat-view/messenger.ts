import { Messenger, type VsCodeApi } from 'vscode-messenger-webview';

// Provided by VS Code in every webview, and only once per page.
declare function acquireVsCodeApi(): VsCodeApi;

/** The chat view's one messenger, shared by the view and its sources. */
export const messenger = new Messenger(acquireVsCodeApi());
messenger.start();

export const EXTENSION = { type: 'extension' } as const;
