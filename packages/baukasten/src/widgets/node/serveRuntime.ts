/**
 * Serving the widget runtime: its page, under the base CSP, and the
 * application's library files beside it.
 *
 * The runtime must come from an origin other than the page that frames it,
 * so a widget's CSP can differ from the host's and its frame can't reach the
 * host. Any static host will do; this is the one for a Node server or an
 * extension host: a request handler for a server the application has, or a
 * loopback server of its own.
 */

import { existsSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { baseCsp, type BaseCspOptions } from '../csp';

export interface WidgetRuntimeHandlerOptions extends BaseCspOptions {
    /**
     * Files to serve beside the runtime, by URL path: `{ '/libs/react.mjs':
     * '/abs/react.mjs' }`. Served with `Access-Control-Allow-Origin: *`, which
     * an opaque frame's `import()` needs.
     */
    readonly files?: Readonly<Record<string, string>>;
    /** Directories to serve, by URL prefix: `{ '/libs/': '/abs/libs' }`. */
    readonly directories?: Readonly<Record<string, string>>;
    /**
     * The runtime page. Defaults to the one built into this package
     * (`baukasten-ui/widgets/runtime/index.html`); give it when this module
     * was bundled away from the package's files.
     */
    readonly runtimeHtml?: string;
    /** `Cache-Control` for library files. @default 'public, max-age=3600' */
    readonly libraryCacheControl?: string;
}

const TYPES: Readonly<Record<string, string>> = {
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff2': 'font/woff2',
    '.wasm': 'application/wasm',
    '.map': 'application/json; charset=utf-8',
};

/** The runtime page shipped in `dist/widget-runtime`, found from wherever this module is. */
function shippedRuntime(): string {
    // The CommonJS build has `__dirname` and no `import.meta.url`; the ES module build the other way round.
    const here =
        typeof __dirname === 'string' ? __dirname : path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
        path.join(here, 'widget-runtime', 'index.html'),
        path.join(here, '..', 'widget-runtime', 'index.html'),
        path.join(here, '..', '..', '..', 'dist', 'widget-runtime', 'index.html'),
    ];
    const found = candidates.find((candidate) => existsSync(candidate));
    if (!found) {
        throw new Error(
            "The widget runtime page wasn't found beside this module. Pass runtimeHtml, read from baukasten-ui/widgets/runtime/index.html.",
        );
    }
    return readFileSync(found, 'utf8');
}

/** A file inside `root`, or `undefined` for a path that leaves it. */
function inside(root: string, relative: string): string | undefined {
    const resolved = path.resolve(root, `.${path.posix.normalize(`/${relative}`)}`);
    return resolved === root || resolved.startsWith(root + path.sep) ? resolved : undefined;
}

export type WidgetRuntimeHandler = (
    request: IncomingMessage,
    response: ServerResponse,
) => Promise<boolean>;

/**
 * A request handler for an existing server. Resolves `true` when it answered
 * the request, `false` when the path is not its own, for the server to go on.
 */
export function widgetRuntimeHandler(
    options: WidgetRuntimeHandlerOptions = {},
): WidgetRuntimeHandler {
    const html = options.runtimeHtml ?? shippedRuntime();
    const csp = baseCsp(options);
    const files = options.files ?? {};
    const directories = Object.entries(options.directories ?? {}).map(
        ([prefix, directory]) => [prefix, path.resolve(directory)] as const,
    );
    const cacheControl = options.libraryCacheControl ?? 'public, max-age=3600';

    const library = async (response: ServerResponse, file: string, method: string) => {
        const info = await stat(file).catch(() => undefined);
        if (!info?.isFile()) return false;
        response.writeHead(200, {
            'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
            'content-length': info.size,
            'access-control-allow-origin': '*',
            'cache-control': cacheControl,
            'x-content-type-options': 'nosniff',
        });
        response.end(method === 'HEAD' ? undefined : await readFile(file));
        return true;
    };

    return async (request, response) => {
        const method = request.method ?? 'GET';
        if (method !== 'GET' && method !== 'HEAD') return false;
        const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://runtime').pathname);

        if (pathname === '/' || pathname === '/index.html') {
            response.writeHead(200, {
                'content-type': 'text/html; charset=utf-8',
                'content-security-policy': csp,
                'cache-control': 'no-cache',
                'x-content-type-options': 'nosniff',
                'referrer-policy': 'no-referrer',
            });
            response.end(method === 'HEAD' ? undefined : html);
            return true;
        }
        const file = files[pathname];
        if (file) return library(response, file, method);
        for (const [prefix, directory] of directories) {
            if (!pathname.startsWith(prefix)) continue;
            const resolved = inside(directory, pathname.slice(prefix.length));
            if (resolved && (await library(response, resolved, method))) return true;
        }
        return false;
    };
}

export interface ServeWidgetRuntimeOptions extends WidgetRuntimeHandlerOptions {
    /** @default '127.0.0.1' */
    readonly host?: string;
    /** @default a free port */
    readonly port?: number;
}

export interface WidgetRuntimeServer {
    /** The runtime page: what `WidgetProvider`'s `runtimeUrl` takes. */
    readonly url: string;
    readonly origin: string;
    close(): Promise<void>;
}

/** A loopback server for the runtime alone, on its own port: a second origin. */
export async function serveWidgetRuntime(
    options: ServeWidgetRuntimeOptions = {},
): Promise<WidgetRuntimeServer> {
    const handle = widgetRuntimeHandler(options);
    const server = createServer((request, response) => {
        handle(request, response)
            .then((handled) => {
                if (handled) return;
                response.writeHead(404, { 'content-type': 'text/plain' });
                response.end('Not found');
            })
            .catch((error: unknown) => {
                if (!response.headersSent)
                    response.writeHead(500, { 'content-type': 'text/plain' });
                response.end(String(error));
            });
    });
    const host = options.host ?? '127.0.0.1';
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(options.port ?? 0, host, () => resolve());
    });
    const { port } = server.address() as AddressInfo;
    const origin = `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
    return {
        url: `${origin}/index.html`,
        origin,
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
}
