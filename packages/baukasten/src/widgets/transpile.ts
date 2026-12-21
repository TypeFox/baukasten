/**
 * From the TSX an agent wrote to the module a frame runs.
 *
 * Transpiled with sucrase when the renderer is saved, without a type-check:
 * a syntax error is the save's error, worded with its line, so the agent
 * fixes it before anything is shown. Sucrase keeps every line where it was,
 * so a line in a stack trace from the frame is a line of the source.
 *
 * `sucrase` is an optional peer dependency, loaded on the first save: a hub
 * that only shows renderers saved earlier, or shipped already transpiled,
 * never needs it. An application can pass its own `transpile` instead.
 */

import { WidgetValidationError } from './schema';
import type { LibraryDeclaration, RendererKind } from './types';

/** Turns TSX into an ES module. Throws with a `loc` ({ line, column }) on a syntax error. */
export type RendererTranspiler = (source: string) => string | Promise<string>;

interface SucraseError extends Error {
    readonly loc?: { readonly line: number; readonly column: number };
}

let sucrase: Promise<typeof import('sucrase')> | undefined;

/** The default transpiler: sucrase, with React's automatic JSX runtime. */
export const sucraseTranspiler: RendererTranspiler = async (source) => {
    sucrase ??= import('sucrase').catch((error: unknown) => {
        sucrase = undefined;
        throw new Error(
            `Saving a renderer needs the optional dependency "sucrase", which could not be loaded: ${
                (error as Error).message
            }`,
        );
    });
    const { transform } = await sucrase;
    return transform(source, {
        transforms: ['typescript', 'jsx'],
        jsxRuntime: 'automatic',
        production: true,
        filePath: 'index.tsx',
    }).code;
};

/** Static imports, re-exports, side-effect imports and dynamic imports with a literal. */
const IMPORT =
    /(?:^|[;\s}])(?:import|export)\s*(?:[\w*{}\s,$]+?\s*from\s*)?["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;

/** The specifiers a module's code imports, in order of first appearance. */
export function readImports(code: string): readonly string[] {
    const found = new Set<string>();
    for (const match of code.matchAll(IMPORT)) found.add(match[1] ?? match[2]);
    return [...found];
}

/** A line of the source, for an error message. */
export function sourceLine(source: string, line: number): string | undefined {
    return source.split('\n')[line - 1];
}

/** What the libraries an app registered provide, with what each imports in turn. */
export function libraryClosure(
    specifiers: Iterable<string>,
    libraries: readonly LibraryDeclaration[],
): readonly string[] {
    const bySpecifier = new Map(libraries.map((library) => [library.specifier, library]));
    const needed = new Set<string>();
    const queue = [...specifiers];
    while (queue.length > 0) {
        const specifier = queue.shift()!;
        if (needed.has(specifier) || !bySpecifier.has(specifier)) continue;
        needed.add(specifier);
        queue.push(...(bySpecifier.get(specifier)!.imports ?? []));
    }
    return [...needed];
}

/** What the runtime imports itself to mount a renderer of each kind. */
export const KIND_IMPORTS: Readonly<Record<RendererKind, readonly string[]>> = {
    dom: [],
    react: ['react', 'react-dom/client'],
};

/** The libraries a frame is given for a renderer: what it imports, and what those import. */
export function renderersLibraries(
    kind: RendererKind,
    imports: readonly string[],
    libraries: readonly LibraryDeclaration[],
): readonly string[] {
    return libraryClosure([...KIND_IMPORTS[kind], ...imports], libraries);
}

export interface PreparedRenderer {
    readonly code: string;
    readonly imports: readonly string[];
}

/**
 * Transpiles a renderer and checks what it imports against the libraries
 * the application registered. Throws a {@link WidgetValidationError} that
 * says what to change.
 */
export async function prepareRenderer(
    source: string,
    kind: RendererKind,
    libraries: readonly LibraryDeclaration[],
    transpile: RendererTranspiler = sucraseTranspiler,
): Promise<PreparedRenderer> {
    let code: string;
    try {
        code = await transpile(source);
    } catch (error) {
        const { loc, message } = error as SucraseError;
        if (loc) {
            const text = sourceLine(source, loc.line);
            throw new WidgetValidationError(
                `The renderer's source does not compile: ${message
                    .replace(/^Error transforming [^:]*:\s*/, '')
                    .replace(
                        /\s*\(\d+:\d+\)$/,
                        '',
                    )} at line ${loc.line}, column ${loc.column + 1}.${
                    text !== undefined ? `\n${loc.line} | ${text}` : ''
                }`,
            );
        }
        throw error;
    }

    const provided = new Set(libraries.map((library) => library.specifier));
    const imports = readImports(code);
    const problems: string[] = [];
    for (const specifier of imports) {
        if (/^(\.|\/|[a-z][a-z0-9+.-]*:)/i.test(specifier)) {
            problems.push(
                `"${specifier}" is a path or a URL. A renderer is one module: put the code in it, or import a library by its name.`,
            );
        } else if (!provided.has(specifier)) {
            problems.push(`"${specifier}" is not a library this application provides.`);
        }
    }
    for (const specifier of KIND_IMPORTS[kind]) {
        if (!provided.has(specifier)) {
            problems.push(
                `The ${kind} kind needs "${specifier}", which this application does not provide. Use the dom kind.`,
            );
        }
    }
    if (problems.length > 0) {
        const available = [...provided].map((specifier) => `"${specifier}"`).join(', ') || 'none';
        throw new WidgetValidationError(
            `The renderer imports what it cannot have (libraries available: ${available}):`,
            problems,
        );
    }
    if (!/\bexport\s+default\b|\bas\s+default\b/.test(code)) {
        throw new WidgetValidationError(
            kind === 'react'
                ? 'The renderer must `export default` a React component taking { data, ctx }.'
                : 'The renderer must `export default` an object with render(element, data, ctx).',
        );
    }
    return { code, imports };
}
