/**
 * What `vitest.browser.global.ts` provides the widgets' browser tests: the
 * runtime and its libraries, served from a second origin.
 */

export interface WidgetTestServer {
    readonly runtimeUrl: string;
    readonly runtimeOrigin: string;
    /** URLs of the libraries served beside the runtime, by specifier. */
    readonly libraries: Readonly<Record<string, string>>;
    /** An API the tests allow a widget to reach, and one they don't. */
    readonly allowedApi: string;
    readonly blockedApi: string;
}

declare module 'vitest' {
    export interface ProvidedContext {
        widgetServer: WidgetTestServer;
    }
}
