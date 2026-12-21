/**
 * The two Content Security Policies a widget runs under.
 *
 * **The base policy** is the runtime page's header, sent by whoever serves it
 * (`serveWidgetRuntime`). It is the ceiling: the network any widget could
 * ever be allowed, set by the application.
 *
 * **The widget's policy** is a `<meta>` the runtime inserts before any of the
 * widget's code runs, narrowed to the libraries it was given and the domains
 * approved for it. A second policy can only tighten — a request must pass
 * both — and once inserted it can't be removed or loosened, so the widget's
 * code can't undo it (spike 1 in the plan, in Chromium and Electron).
 *
 * `'unsafe-inline'` is in `script-src` because the runtime inserts its import
 * map at run time, and an import map is an inline script. It gives a widget
 * nothing it doesn't have: it runs arbitrary code anyway. Nonces are not
 * used: a dynamic `import()` inherits the nonce and loads from any host.
 */

/** Removes duplicates and empty entries, keeping the order. */
function sources(...lists: readonly (readonly string[] | undefined)[]): string[] {
    return [
        ...new Set(lists.flatMap((list) => list ?? []).filter((source) => source.trim() !== '')),
    ];
}

function directive(name: string, values: readonly string[]): string {
    return `${name} ${values.length > 0 ? values.join(' ') : "'none'"}`;
}

/** The origin of a URL, as a CSP source. `undefined` for a URL with none, such as `blob:`. */
export function originOf(url: string): string | undefined {
    try {
        const parsed = new URL(url);
        return parsed.origin === 'null' ? undefined : parsed.origin;
    } catch {
        return undefined;
    }
}

export interface BaseCspOptions {
    /** Origins libraries are imported from by URL, besides the runtime's own. */
    readonly libraryOrigins?: readonly string[];
    /**
     * The most `connect-src` a widget can be allowed: sources or schemes.
     * @default ['https:', 'wss:']
     */
    readonly connectSrc?: readonly string[];
    /**
     * The most a widget can load images, fonts, styles, media and scripts
     * from, beyond its libraries.
     * @default ['https:']
     */
    readonly resourceSrc?: readonly string[];
    /** Who may frame the runtime. @default any */
    readonly frameAncestors?: readonly string[];
}

/** The runtime page's header policy: the ceiling for every widget. */
export function baseCsp(options: BaseCspOptions = {}): string {
    const libraries = options.libraryOrigins ?? [];
    const resources = options.resourceSrc ?? ['https:'];
    const connect = options.connectSrc ?? ['https:', 'wss:'];
    return [
        "default-src 'none'",
        directive(
            'script-src',
            sources(["'self'", "'unsafe-inline'", 'blob:'], libraries, resources),
        ),
        directive(
            'style-src',
            sources(["'self'", "'unsafe-inline'", 'blob:'], libraries, resources),
        ),
        directive('img-src', sources(["'self'", 'data:', 'blob:'], resources)),
        directive('font-src', sources(["'self'", 'data:', 'blob:'], libraries, resources)),
        directive('media-src', sources(["'self'", 'data:', 'blob:'], resources)),
        directive('connect-src', sources(['blob:', 'data:'], connect)),
        directive('worker-src', ['blob:']),
        "frame-src 'none'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        ...(options.frameAncestors
            ? [directive('frame-ancestors', [...options.frameAncestors])]
            : []),
    ].join('; ');
}

export interface WidgetCspOptions {
    /** The URLs of the libraries the widget was given by URL. */
    readonly libraryUrls: readonly string[];
    readonly connectDomains: readonly string[];
    readonly resourceDomains: readonly string[];
}

/**
 * The policy the runtime inserts for one widget: its libraries, and the
 * domains approved for it, and nothing else. Its own runtime origin is not
 * in it: what a widget may load is what it was given.
 */
export function widgetCsp(options: WidgetCspOptions): string {
    const libraries = sources(options.libraryUrls.map((url) => originOf(url) ?? ''));
    const resources = sources(options.resourceDomains);
    return [
        "default-src 'none'",
        directive('script-src', sources(["'unsafe-inline'", 'blob:'], libraries, resources)),
        directive('style-src', sources(["'unsafe-inline'", 'blob:'], libraries, resources)),
        directive('img-src', sources(['data:', 'blob:'], resources)),
        directive('font-src', sources(['data:', 'blob:'], libraries, resources)),
        directive('media-src', sources(['data:', 'blob:'], resources)),
        directive('connect-src', sources(['blob:', 'data:'], options.connectDomains)),
        directive('worker-src', ['blob:']),
        "frame-src 'none'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
    ].join('; ');
}
