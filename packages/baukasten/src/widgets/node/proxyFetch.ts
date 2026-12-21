/**
 * A host action that fetches for a widget, from beside the agent.
 *
 * A widget's own requests carry `Origin: null` and no credentials, so they
 * reach only open APIs. This action runs in the hub, adds the application's
 * headers (a token, say) there, and goes only where `allow` says, redirects
 * included. The widget never sees the credentials.
 *
 * ```ts
 * createWidgetHub({
 *     store,
 *     actions: [
 *         proxyFetchAction({
 *             allow: ['https://api.github.com/repos/acme/'],
 *             headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` },
 *         }),
 *     ],
 * });
 * // In a renderer:
 * const { status, json } = await ctx.actions.fetch({ url: 'https://api.github.com/repos/acme/app/pulls' });
 * ```
 */

import type { HubHostAction } from '../createWidgetHub';

export interface ProxyFetchOptions {
    /**
     * Where it may go: an origin (`https://api.example.com`) allows all of
     * it, a URL ending in `/` (`https://api.example.com/v2/`) that path and
     * below. Checked again on every redirect.
     */
    readonly allow: readonly string[];
    /** Headers the application adds: credentials. A function is asked once per request, redirects included. */
    readonly headers?:
        | Readonly<Record<string, string>>
        | ((
              url: URL,
          ) => Readonly<Record<string, string>> | Promise<Readonly<Record<string, string>>>);
    /** The action's name, `ctx.actions[name]`. @default 'fetch' */
    readonly name?: string;
    /** What the agent is told it is for. */
    readonly description?: string;
    /** `ask` puts every request before the user. @default 'none' */
    readonly approval?: 'none' | 'ask';
    /** @default ['GET'] */
    readonly methods?: readonly string[];
    /** The largest response body it returns. @default 512_000 */
    readonly maxBytes?: number;
    /** @default 15_000 */
    readonly timeoutMs?: number;
    /** For tests. @default globalThis.fetch */
    readonly fetch?: typeof fetch;
}

export interface ProxyFetchArgs {
    readonly url: string;
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
}

export interface ProxyFetchResult {
    readonly status: number;
    readonly statusText: string;
    /** Lower-case names; never `set-cookie`. */
    readonly headers: Readonly<Record<string, string>>;
    /** The body as text, when it is text. */
    readonly text?: string;
    /** The body parsed, when it is JSON. */
    readonly json?: unknown;
    /** The body in base64, when it is neither. */
    readonly base64?: string;
}

/** Headers a widget may not set: the application's credentials, and what only the connection decides. */
const RESERVED =
    /^(authorization|cookie|host|origin|referer|proxy-.*|connection|content-length|transfer-encoding|upgrade|te|trailer|keep-alive)$/i;
const MAX_REDIRECTS = 5;

interface Allowed {
    readonly origin: string;
    readonly path: string;
}

function parseAllow(entry: string): Allowed {
    const url = new URL(entry);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new Error(`proxyFetchAction allows only http and https: ${entry}`);
    }
    if (url.search || url.hash || url.username || url.password) {
        throw new Error(
            `An allowed URL is an origin or a path, without a query or credentials: ${entry}`,
        );
    }
    // An origin allows all of it; a path, itself and below.
    const path =
        url.pathname === '/' ? '/' : url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
    return { origin: url.origin, path };
}

function isText(type: string): boolean {
    return /^text\/|[/+](json|xml|javascript|csv)\b|^application\/x-www-form-urlencoded/.test(type);
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
    const length = Number(response.headers.get('content-length'));
    if (length > maxBytes) {
        void response.body?.cancel();
        throw new Error(`The response is ${length} bytes; at most ${maxBytes} are returned.`);
    }
    if (!response.body) return new Uint8Array();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
            void reader.cancel();
            throw new Error(`The response is over ${maxBytes} bytes, the most that is returned.`);
        }
        chunks.push(value);
    }
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return body;
}

export function proxyFetchAction(options: ProxyFetchOptions): HubHostAction {
    const allowed = options.allow.map(parseAllow);
    const methods = (options.methods ?? ['GET']).map((method) => method.toUpperCase());
    const maxBytes = options.maxBytes ?? 512_000;
    const timeoutMs = options.timeoutMs ?? 15_000;
    const doFetch = options.fetch ?? globalThis.fetch;
    const name = options.name ?? 'fetch';

    const permits = (url: URL) =>
        (url.protocol === 'https:' || url.protocol === 'http:') &&
        !url.username &&
        !url.password &&
        allowed.some(
            (entry) =>
                entry.origin === url.origin &&
                (entry.path === '/' ||
                    url.pathname === entry.path.slice(0, -1) ||
                    url.pathname.startsWith(entry.path)),
        );

    const appHeaders = async (url: URL): Promise<Readonly<Record<string, string>>> =>
        typeof options.headers === 'function'
            ? await options.headers(url)
            : (options.headers ?? {});

    const where = options.allow.join(', ');
    return {
        name,
        where: 'hub',
        approval: options.approval ?? 'none',
        description:
            options.description ??
            `Fetches a URL from the host, with its credentials, and returns { status, statusText, headers, text?, json?, base64? }. Only ${where}; methods ${methods.join(', ')}; at most ${maxBytes} bytes. Use it for an API that needs credentials or does not allow a widget's origin.`,
        inputSchema: {
            type: 'object',
            properties: {
                url: { type: 'string', description: `Absolute: under ${where}.` },
                method: { type: 'string', enum: methods },
                headers: { type: 'object', additionalProperties: { type: 'string' } },
                body: { type: 'string' },
            },
            required: ['url'],
            additionalProperties: false,
        },

        async run(input): Promise<ProxyFetchResult> {
            const args = input as ProxyFetchArgs;
            const method = (args.method ?? 'GET').toUpperCase();
            if (!methods.includes(method)) throw new Error(`${name} does not send ${method}.`);
            if (args.body !== undefined && (method === 'GET' || method === 'HEAD')) {
                throw new Error(`A ${method} has no body.`);
            }
            const own: Record<string, string> = {};
            for (const [header, value] of Object.entries(args.headers ?? {})) {
                if (RESERVED.test(header))
                    throw new Error(`A widget may not set the ${header} header.`);
                own[header] = value;
            }

            const signal = AbortSignal.timeout(timeoutMs);
            let url: URL;
            try {
                url = new URL(args.url);
            } catch {
                throw new Error(`Not an absolute URL: ${args.url}`);
            }
            let currentMethod = method;
            let body = args.body;
            for (let hop = 0; ; hop++) {
                if (!permits(url))
                    throw new Error(`${name} may not go to ${url.href}. It may go to ${where}.`);
                const response = await doFetch(url, {
                    method: currentMethod,
                    headers: { ...own, ...(await appHeaders(url)) },
                    ...(body !== undefined ? { body } : {}),
                    redirect: 'manual',
                    signal,
                });
                const location = response.headers.get('location');
                if (response.status >= 300 && response.status < 400 && location) {
                    void response.body?.cancel();
                    if (hop >= MAX_REDIRECTS)
                        throw new Error(`More than ${MAX_REDIRECTS} redirects.`);
                    url = new URL(location, url);
                    // As browsers do: a 303, or a 301/302 after a POST, continues as a GET.
                    if (
                        response.status === 303 ||
                        ((response.status === 301 || response.status === 302) &&
                            currentMethod === 'POST')
                    ) {
                        currentMethod = 'GET';
                        body = undefined;
                    }
                    continue;
                }

                const headers: Record<string, string> = {};
                response.headers.forEach((value, header) => {
                    if (header.toLowerCase() !== 'set-cookie')
                        headers[header.toLowerCase()] = value;
                });
                const bytes = await readCapped(response, maxBytes);
                const type = (response.headers.get('content-type') ?? '').toLowerCase();
                const base = { status: response.status, statusText: response.statusText, headers };
                if (bytes.byteLength === 0) return base;
                if (!isText(type))
                    return { ...base, base64: Buffer.from(bytes).toString('base64') };
                const text = new TextDecoder().decode(bytes);
                if (/[/+]json\b/.test(type)) {
                    try {
                        return { ...base, json: JSON.parse(text) };
                    } catch {
                        return { ...base, text };
                    }
                }
                return { ...base, text };
            }
        },
    };
}
