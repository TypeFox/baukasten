/**
 * Widget Runtime Build Script
 *
 * Builds the page every widget's frame loads: `src/widgets/runtime/main.ts`,
 * bundled as one classic script and inlined into `index.html`, so the
 * runtime is a single static file any server — or a CDN — can serve. Writes
 * `dist/widget-runtime/index.html`.
 *
 * Run with: npx tsx scripts/build-widget-runtime.ts (after vite build)
 */

import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { build, type Rolldown } from 'vite';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The runtime page, as HTML with its script inlined. */
export async function buildWidgetRuntime(): Promise<string> {
    const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')) as {
        version: string;
    };
    const output = (await build({
        configFile: false,
        logLevel: 'warn',
        root: rootDir,
        define: { __RUNTIME_VERSION__: JSON.stringify(pkg.version) },
        build: {
            write: false,
            minify: true,
            emptyOutDir: false,
            lib: {
                entry: join(rootDir, 'src/widgets/runtime/main.ts'),
                formats: ['iife'],
                name: 'BaukastenWidgetRuntime',
            },
        },
    })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
    const chunks = (Array.isArray(output) ? output : [output]).flatMap((result) => result.output);
    const script = chunks.find((chunk) => chunk.type === 'chunk');
    if (!script || script.type !== 'chunk')
        throw new Error('The runtime build produced no script.');
    // A `</script` inside the code would end the inline script early.
    const code = script.code.replace(/<\/script/gi, '<\\/script');
    const template = readFileSync(join(rootDir, 'src/widgets/runtime/index.html'), 'utf8');
    return template.replace('<!-- runtime -->', () => `<script>\n${code}</script>`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const html = await buildWidgetRuntime();
    const out = join(rootDir, 'dist/widget-runtime');
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'index.html'), html);
    console.log(`✓ dist/widget-runtime/index.html (${(html.length / 1024).toFixed(1)} kB)`);
}
