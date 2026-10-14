import { Uri, workspace, type Webview } from 'vscode';
import { getNonce } from './utilities/getNonce.js';

/** The built webview pages, from `vite build` (see vite.config.ts). */
export type WebviewPage = 'patch-view' | 'chat-view';

/** Where the built pages and their assets are; panels limit resources to it. */
export function webviewRoot(extensionUri: Uri): Uri {
    return Uri.joinPath(extensionUri, 'out', 'webview');
}

/**
 * A built page, ready for a webview.
 *
 * Vite writes asset URLs as `/assets/…`, which mean nothing in a webview, so
 * they are rewritten to webview URIs. Scripts get the page's nonce, and the
 * content security policy allows nothing else: scripts only with the nonce or
 * from the built assets (the bundles import their shared chunks), and styles,
 * fonts and images only from the extension, inline styles included, which
 * Baukasten and React Flow inject at runtime. A page that plays audio also
 * gets the `blob:` allowances Tone.js needs.
 */
export async function webviewHtml(
    webview: Webview,
    extensionUri: Uri,
    page: WebviewPage,
    { audio = false }: { audio?: boolean } = {},
): Promise<string> {
    const root = webviewRoot(extensionUri);
    const built = new TextDecoder().decode(
        await workspace.fs.readFile(Uri.joinPath(root, page, 'index.html')),
    );
    const nonce = getNonce();
    const csp = [
        "default-src 'none'",
        // Tone.js loads its AudioWorklet effects from blob: URLs.
        `script-src 'nonce-${nonce}' ${webview.cspSource}${audio ? ' blob:' : ''}`,
        `style-src ${webview.cspSource} 'unsafe-inline'`,
        `font-src ${webview.cspSource} data:`,
        `img-src ${webview.cspSource} data:`,
        // Without these, Tone's clock (a blob Worker) and its worklets fail
        // silently: the transport runs but nothing plays.
        ...(audio ? ['worker-src blob:', 'connect-src blob:'] : []),
    ].join('; ');

    return built
        .replace(
            /(src|href)="(?:\.\.)?\/assets\/([^"]+)"/g,
            (_, attribute: string, file: string) => {
                const uri = webview.asWebviewUri(Uri.joinPath(root, 'assets', file));
                return `${attribute}="${uri.toString()}"`;
            },
        )
        .replace(/ crossorigin/g, '')
        .replace(/<script /g, `<script nonce="${nonce}" `)
        .replace(
            '<head>',
            `<head>\n        <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
        );
}
