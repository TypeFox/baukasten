import { Disposable, Range, Uri, ViewColumn, WebviewPanel, window } from 'vscode';
import type { Messenger } from 'vscode-messenger';
import {
    DocumentUpdated,
    PATCH_VIEW_TYPE,
    PatchViewReady,
    RevealDeclaration,
    type DocumentUpdate,
    type Reveal,
} from '../protocol/patch-view.js';
import { webviewHtml, webviewRoot } from './webview-html.js';

/**
 * The panel showing the patch as a graph. There is at most one; it shows the
 * Signalium document most recently validated.
 */
export class PatchPanel {
    private static current: PatchPanel | undefined;
    private readonly disposables: Disposable[] = [];

    private constructor(
        private readonly panel: WebviewPanel,
        extensionUri: Uri,
    ) {
        this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
        void webviewHtml(panel.webview, extensionUri, 'patch-view', { audio: true }).then(
            (html) => {
                panel.webview.html = html;
            },
        );
    }

    /**
     * Shows the panel, opening it if it isn't open. `latest` is asked for the
     * patch to show whenever the view (re)starts listening.
     */
    static show(
        extensionUri: Uri,
        messenger: Messenger,
        latest: () => DocumentUpdate | undefined,
    ): void {
        if (PatchPanel.current) {
            PatchPanel.current.panel.reveal(ViewColumn.Beside);
            return;
        }

        const panel = window.createWebviewPanel(
            PATCH_VIEW_TYPE,
            'Signalium Patch',
            ViewColumn.Beside,
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [webviewRoot(extensionUri)],
            },
        );
        PatchPanel.current = new PatchPanel(panel, extensionUri);

        const view = messenger.registerWebviewPanel(panel);
        PatchPanel.current.disposables.push(
            messenger.onNotification(
                PatchViewReady,
                () => {
                    const update = latest();
                    if (update) messenger.sendNotification(DocumentUpdated, view, update);
                },
                { sender: view },
            ),
            // A clicked node: open its file beside the view, at its declaration.
            messenger.onNotification<Reveal>(
                RevealDeclaration,
                ({ uri, line, character }) => {
                    const at = new Range(line, character, line, character);
                    void window.showTextDocument(Uri.parse(uri), {
                        selection: at,
                        viewColumn: ViewColumn.One,
                    });
                },
                { sender: view },
            ),
        );
    }

    private dispose(): void {
        PatchPanel.current = undefined;
        this.panel.dispose();
        for (const disposable of this.disposables.splice(0)) disposable.dispose();
    }
}
