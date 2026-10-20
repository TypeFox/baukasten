import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Diagnostic, LanguageClientOptions, ServerOptions } from 'vscode-languageclient/node';
import { LanguageClient, TransportKind } from 'vscode-languageclient/node';
import { Messenger } from 'vscode-messenger';
import { PatchPanel } from './patch-panel.js';
import { ChatPanel } from './chat-panel.js';
import {
    DocumentSaved,
    DocumentUpdated,
    PATCH_VIEW_TYPE,
    type DocumentSave,
    type DocumentUpdate,
} from '../protocol/patch-view.js';
import { describeDiagnostic } from '../language/validation/error-codes.js';
import { SignaliumTools } from '../tools/signalium-tools.js';
import { editorToolsHost, loadToolsAssets } from './tools-host.js';

let client: LanguageClient;
// Deliver to hidden views too: both panels keep their context while hidden,
// and a dropped update would leave them showing a stale state.
const messenger = new Messenger({ ignoreHiddenViews: false });
/** The document most recently validated, for a patch view that opens later. */
let latestDocument: DocumentUpdate | undefined;

// This function is called when the extension is activated.
export function activate(context: vscode.ExtensionContext) {
    const displayAIPanel = vscode.commands.registerCommand('signalium.renderDiagram', () => {
        PatchPanel.show(context.extensionUri, messenger, () => latestDocument);
    });

    // The tools every agent gets; without their assets, agents start without them.
    const tools = loadToolsAssets(context.extensionUri).then(
        (assets) =>
            new SignaliumTools(
                editorToolsHost({
                    latest: () => latestDocument?.uri,
                    render: (params, progress) =>
                        PatchPanel.render(
                            context.extensionUri,
                            messenger,
                            () => latestDocument,
                            params,
                            progress,
                        ),
                    consent: async () =>
                        (await ChatPanel.askPlayback()) ??
                        // No chat open: an agent from elsewhere asks through VS Code.
                        (await vscode.window.showInformationMessage(
                            'An agent wants to start playback in the Signalium patch view.',
                            { modal: true },
                            'Allow',
                        )) === 'Allow',
                    play: (params) =>
                        PatchPanel.play(
                            context.extensionUri,
                            messenger,
                            () => latestDocument,
                            params,
                        ),
                    stop: () => PatchPanel.stop(messenger),
                }),
                assets,
            ),
        (error: unknown) => {
            console.error('Signalium could not load the tools for agents:', error);
            return undefined;
        },
    );

    const openChat = vscode.commands.registerCommand('signalium.openChat', () =>
        ChatPanel.show(context.extensionUri, messenger, context.workspaceState, tools),
    );

    const diagnosticExplanationCommand = vscode.commands.registerCommand(
        'signalium.diagnosticExplanation',
        ({ code }: { code: string }) => describeDiagnostic(code),
    );

    // Add commands to the extension context
    context.subscriptions.push(displayAIPanel, diagnosticExplanationCommand, openChat);

    client = startLanguageClient(context);

    const patchViews = { type: 'webview', webviewType: PATCH_VIEW_TYPE } as const;
    client.onNotification(
        'browser/DocumentChange',
        ({
            uri,
            content,
            diagnostics,
        }: {
            uri: string;
            content: string;
            diagnostics: Diagnostic[];
        }) => {
            const errors = diagnostics
                .filter((diagnostic) => diagnostic.severity === 1)
                .map((diagnostic) => ({
                    line: diagnostic.range.start.line + 1,
                    message:
                        typeof diagnostic.message === 'string'
                            ? diagnostic.message
                            : diagnostic.message.value,
                    code: (diagnostic.data as { code?: string } | undefined)?.code,
                }));
            latestDocument = { uri, content, errors };
            messenger.sendNotification(DocumentUpdated, patchViews, latestDocument);
        },
    );

    // Saving is the cue to recompile the sound; the graph follows every edit.
    context.subscriptions.push(
        vscode.workspace.onDidSaveTextDocument((document) => {
            if (document.languageId !== 'signalium') return;
            messenger.sendNotification<DocumentSave>(DocumentSaved, patchViews, {
                uri: document.uri.toString(),
            });
        }),
    );

    return messenger.diagnosticApi();
}

// This function is called when the extension is deactivated.
export function deactivate(): Thenable<void> | undefined {
    if (client) {
        return client.stop();
    }
    return undefined;
}

function startLanguageClient(context: vscode.ExtensionContext): LanguageClient {
    const serverModule = context.asAbsolutePath(path.join('out', 'language', 'main.cjs'));
    // The debug options for the server
    // --inspect=6009: runs the server in Node's Inspector mode so VS Code can attach to the server for debugging.
    // By setting `process.env.DEBUG_BREAK` to a truthy value, the language server will wait until a debugger is attached.
    const debugOptions = {
        execArgv: [
            '--nolazy',
            `--inspect${process.env.DEBUG_BREAK ? '-brk' : ''}=${process.env.DEBUG_SOCKET || '6009'}`,
        ],
    };

    // If the extension is launched in debug mode then the debug server options are used
    // Otherwise the run options are used
    const serverOptions: ServerOptions = {
        run: { module: serverModule, transport: TransportKind.ipc },
        debug: { module: serverModule, transport: TransportKind.ipc, options: debugOptions },
    };

    // Options to control the language client
    const clientOptions: LanguageClientOptions = {
        documentSelector: [{ scheme: '*', language: 'signalium' }],
    };

    // Create the language client and start the client.
    const client = new LanguageClient('signalium', 'Signalium', serverOptions, clientOptions);

    // Start the client. This will also launch the server
    client.start();
    return client;
}
