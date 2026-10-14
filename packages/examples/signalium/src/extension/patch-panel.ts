import { Disposable, Uri, ViewColumn, Webview, WebviewPanel, window } from 'vscode';
import type { Messenger } from 'vscode-messenger';
import {
    DocumentUpdated,
    PATCH_VIEW_TYPE,
    PatchViewReady,
    type DocumentUpdate,
} from '../protocol/patch-view.js';
import { getNonce } from './utilities/getNonce.js';
import { getUri } from './utilities/getUri.js';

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
        this.panel.webview.html = PatchPanel.html(this.panel.webview, extensionUri);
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
                localResourceRoots: [Uri.joinPath(extensionUri, 'out', 'patch-view')],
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
        );
    }

    private dispose(): void {
        PatchPanel.current = undefined;
        this.panel.dispose();
        for (const disposable of this.disposables.splice(0)) disposable.dispose();
    }

    /**
     * The view's page. Scripts run only with this page's nonce, and everything
     * else loads only from the built view (`out/patch-view`). Styles may be
     * inline: Baukasten's global styles and React Flow inject them at runtime.
     */
    private static html(webview: Webview, extensionUri: Uri): string {
        const asset = (name: string) =>
            getUri(webview, extensionUri, ['out', 'patch-view', 'assets', name]);
        const nonce = getNonce();
        const csp = [
            "default-src 'none'",
            `style-src ${webview.cspSource} 'unsafe-inline'`,
            `script-src 'nonce-${nonce}'`,
            `font-src ${webview.cspSource} data:`,
            `img-src ${webview.cspSource} data:`,
        ].join('; ');

        return /*html*/ `<!DOCTYPE html>
<html lang="en">
    <head>
        <meta charset="UTF-8" />
        <meta http-equiv="Content-Security-Policy" content="${csp}" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <link rel="stylesheet" href="${asset('index.css')}" />
        <title>Signalium Patch</title>
    </head>
    <body>
        <div id="root"></div>
        <script type="module" nonce="${nonce}" src="${asset('index.js')}"></script>
    </body>
</html>`;
    }
}
