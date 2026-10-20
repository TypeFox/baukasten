import { Disposable, Range, Uri, ViewColumn, WebviewPanel, window } from 'vscode';
import type { Messenger } from 'vscode-messenger';
import {
    DocumentUpdated,
    PATCH_VIEW_TYPE,
    PatchViewReady,
    PlayPatch,
    RenderPatch,
    RenderProgress,
    StopPatch,
    RevealDeclaration,
    type DocumentUpdate,
    type PlayParams,
    type PlayResult,
    type RenderParams,
    type RenderProgressParams,
    type RenderResult,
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
    private view!: ReturnType<Messenger['registerWebviewPanel']>;
    /** Resolves once the view first listens. */
    private ready!: Promise<void>;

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
        PatchPanel.open(extensionUri, messenger, latest, false);
    }

    /**
     * Renders a patch offline in the view and measures the mix, for an
     * agent's render tool. Opens the panel, without taking focus, if it isn't
     * open: the audio runs in the webview, not here.
     */
    static async render(
        extensionUri: Uri,
        messenger: Messenger,
        latest: () => DocumentUpdate | undefined,
        params: RenderParams,
        progress: (done: number, total: number, message: string) => void,
    ): Promise<RenderResult> {
        const patch = PatchPanel.current ?? PatchPanel.open(extensionUri, messenger, latest, true);
        await patch.ready;
        const listening = messenger.onNotification<RenderProgressParams>(
            RenderProgress,
            ({ id, done, total, message }) => {
                if (id === params.id) progress(done, total, message);
            },
            { sender: patch.view },
        );
        try {
            return await messenger.sendRequest<RenderParams, RenderResult>(
                RenderPatch,
                patch.view,
                params,
            );
        } finally {
            listening.dispose();
        }
    }

    /** Plays a patch live in the view, opening it without focus if needed. */
    static async play(
        extensionUri: Uri,
        messenger: Messenger,
        latest: () => DocumentUpdate | undefined,
        params: PlayParams,
    ): Promise<PlayResult> {
        const patch = PatchPanel.current ?? PatchPanel.open(extensionUri, messenger, latest, true);
        await patch.ready;
        return messenger.sendRequest<PlayParams, PlayResult>(PlayPatch, patch.view, params);
    }

    /** Stops playback, if the view is open. */
    static async stop(messenger: Messenger): Promise<void> {
        const patch = PatchPanel.current;
        if (patch) await messenger.sendRequest(StopPatch, patch.view);
    }

    private static open(
        extensionUri: Uri,
        messenger: Messenger,
        latest: () => DocumentUpdate | undefined,
        preserveFocus: boolean,
    ): PatchPanel {
        const panel = window.createWebviewPanel(
            PATCH_VIEW_TYPE,
            'Signalium Patch',
            { viewColumn: ViewColumn.Beside, preserveFocus },
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [webviewRoot(extensionUri)],
            },
        );
        const patch = new PatchPanel(panel, extensionUri);
        PatchPanel.current = patch;

        const view = messenger.registerWebviewPanel(panel);
        patch.view = view;
        let ready!: () => void;
        patch.ready = new Promise<void>((resolve) => (ready = resolve));
        patch.disposables.push(
            messenger.onNotification(
                PatchViewReady,
                () => {
                    ready();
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
        return patch;
    }

    private dispose(): void {
        PatchPanel.current = undefined;
        this.panel.dispose();
        for (const disposable of this.disposables.splice(0)) disposable.dispose();
    }
}
