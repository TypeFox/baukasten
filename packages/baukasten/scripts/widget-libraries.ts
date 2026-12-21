/**
 * ES module builds of npm packages, for a widget's import map.
 *
 * A renderer imports libraries by bare specifier, and the frame resolves each
 * through an import map to one module. Most packages ship CommonJS, or ESM
 * that imports further packages by name, so each library is bundled on its
 * own, with the other libraries it shares left as imports — one React for
 * `react-dom/client`, `react/jsx-runtime` and the renderer alike.
 *
 * Named exports are listed by loading the package in Node, so a CommonJS
 * package keeps every export a renderer may import by name.
 *
 * Used by the browser tests and Storybook; an application builds its own
 * libraries however it likes.
 */

import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { createRequire } from 'module';
import { join } from 'path';
import { build, esmExternalRequirePlugin } from 'vite';

export interface LibraryBuild {
    readonly specifier: string;
    /** Specifiers it imports and must leave to the import map. */
    readonly external?: readonly string[];
}

export const REACT_LIBRARIES: readonly LibraryBuild[] = [
    { specifier: 'react' },
    { specifier: 'react-dom', external: ['react'] },
    { specifier: 'react-dom/client', external: ['react', 'react-dom'] },
    { specifier: 'react/jsx-runtime', external: ['react'] },
];

/** `react-dom/client` → `react-dom-client.mjs`. */
export function libraryFile(specifier: string): string {
    return `${specifier.replace(/^@/, '').replace(/\//g, '-')}.mjs`;
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** Builds each library into `outDir`; resolves with the file of each, by specifier. */
export async function buildWidgetLibraries(
    libraries: readonly LibraryBuild[],
    outDir: string,
    resolveFrom: string = process.cwd(),
): Promise<Record<string, string>> {
    const require = createRequire(join(resolveFrom, 'noop.js'));
    // Inside the project, so the bundler resolves each package as `require` did.
    const entries = join(resolveFrom, 'node_modules', '.widget-library-entries');
    mkdirSync(entries, { recursive: true });
    const files: Record<string, string> = {};

    for (const library of libraries) {
        const loaded = require(library.specifier) as Record<string, unknown>;
        const names = Object.keys(loaded).filter(
            (name) => IDENTIFIER.test(name) && name !== 'default',
        );
        const entry = join(entries, libraryFile(library.specifier).replace(/\.mjs$/, '.js'));
        writeFileSync(
            entry,
            [
                `import * as library from ${JSON.stringify(library.specifier)};`,
                `const all = library.default ?? library;`,
                `export default all;`,
                ...names.map((name) => `export const ${name} = all[${JSON.stringify(name)}];`),
            ].join('\n'),
        );
        const file = libraryFile(library.specifier);
        await build({
            configFile: false,
            logLevel: 'warn',
            root: resolveFrom,
            define: { 'process.env.NODE_ENV': JSON.stringify('production') },
            // A CommonJS package's `require` of a shared library becomes an
            // import, which the frame's import map resolves.
            plugins: [esmExternalRequirePlugin({ external: [...(library.external ?? [])] })],
            build: {
                outDir,
                emptyOutDir: false,
                minify: true,
                lib: { entry, formats: ['es'], fileName: () => file },
            },
        });
        files[library.specifier] = join(outDir, file);
    }
    rmSync(entries, { recursive: true, force: true });
    return files;
}
