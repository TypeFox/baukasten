/**
 * Bundles each library in `widget-libraries.mjs` into one ES module in
 * `.widget-libraries/`, for a widget's import map.
 *
 * Each library is bundled on its own, with the other libraries it imports
 * left as imports, so a frame loads one React for all of them. Most packages
 * ship CommonJS, so the named exports are listed by loading the package in
 * Node, and a CommonJS `require` of a shared library becomes an import.
 * A library with a stylesheet adds it as a `<style>` when it is imported,
 * its fonts and images inlined.
 *
 *     node build-widget-libraries.mjs
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, esmExternalRequirePlugin } from 'vite';
import { WIDGET_LIBRARIES, libraryFile } from './widget-libraries.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '.widget-libraries');
// Inside the project, so the bundler resolves each package as `require` does.
const entries = path.join(here, 'node_modules', '.widget-library-entries');
const require = createRequire(import.meta.url);
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

rmSync(out, { recursive: true, force: true });
mkdirSync(entries, { recursive: true });

for (const library of WIDGET_LIBRARIES) {
    const source = library.build?.entry ?? library.specifier;
    const loaded = require(source);
    const names = Object.keys(loaded).filter((name) => IDENTIFIER.test(name) && name !== 'default');
    const css = library.build?.css;
    const entry = path.join(entries, libraryFile(library.specifier).replace(/\.mjs$/, '.js'));
    writeFileSync(
        entry,
        [
            ...(css
                ? [
                      `import css from ${JSON.stringify(`${css}?inline`)};`,
                      `const style = document.createElement('style');`,
                      `style.dataset.library = ${JSON.stringify(library.specifier)};`,
                      `style.textContent = css;`,
                      `document.head.append(style);`,
                  ]
                : []),
            `import * as library from ${JSON.stringify(source)};`,
            // A CommonJS package is its default export; an ES module with none, its namespace.
            'default' in loaded
                ? `const all = library.default ?? library;`
                : `const all = library;`,
            `export default all;`,
            ...names.map((name) => `export const ${name} = all[${JSON.stringify(name)}];`),
        ].join('\n'),
    );
    const file = libraryFile(library.specifier);
    await build({
        configFile: false,
        logLevel: 'warn',
        root: here,
        define: { 'process.env.NODE_ENV': JSON.stringify('production') },
        plugins: [esmExternalRequirePlugin({ external: [...(library.imports ?? [])] })],
        build: {
            outDir: out,
            emptyOutDir: false,
            minify: true,
            lib: { entry, formats: ['es'], fileName: () => file },
            rolldownOptions: {
                // "use client" means nothing in a frame.
                onLog: (level, log, handler) =>
                    log.code === 'MODULE_LEVEL_DIRECTIVE' ? undefined : handler(level, log),
            },
        },
    });
    console.log(`✓ ${library.specifier} → .widget-libraries/${file}`);
}
rmSync(entries, { recursive: true, force: true });
