/**
 * React-free Entry Check Script
 *
 * `baukasten-ui/agent/session` exists so a Node host beside the agent — an
 * editor's extension host — can drive a session without bundling React,
 * react-dom and every component; `baukasten-ui/widgets/hub` does the same for
 * the widgets' hub. Nothing about the source keeps them that way: one import
 * of a hook or a component into the connection, the relay or the services,
 * and Rollup quietly puts React back into the entry or into a chunk it shares
 * with `baukasten-ui/agent`. The library's tests import from source and would
 * never notice; the host's bundle would just grow by megabytes again.
 *
 * So this walks each built entry, ESM and CommonJS, through every chunk it
 * loads, and fails if any of them
 *   - imports a dependency of the component layer (React, react-dom, the
 *     package's own `dependencies` and `peerDependencies`, but for those the
 *     entry is allowed) or a stylesheet,
 *   - is a component's chunk (named after a component, as Rollup names them),
 *   - or is another entry, which would bring that entry's whole graph along.
 *
 * Run with: npx tsx scripts/check-session-entry.ts (after vite build)
 */

import { existsSync, readdirSync, readFileSync } from 'fs';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { moduleImports } from './module-imports';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');
const distDir = join(rootDir, 'dist');

/** Each React-free entry, with the packages it may import all the same. */
const ENTRIES: Readonly<Record<string, readonly string[]>> = {
    'agent-session': [],
    // Its schema validator, and the transpiler it loads on the first save.
    'widgets-hub': ['@cfworker/json-schema', 'sucrase'],
};

const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')) as {
    exports: Record<string, unknown>;
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
};

/**
 * Everything the component layer depends on. The session layer depends on
 * none of it, so any of these in its graph means a component came along.
 */
const forbiddenPackages = [
    'react',
    'react-dom',
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
];

/** Rollup names a chunk after its main module, so a component's chunk carries its name. */
const componentNames = new Set([
    ...readdirSync(join(rootDir, 'src/components')),
    ...readdirSync(join(rootDir, 'src/agent/components')),
]);

/** Every entry's built files, as `exports` names them: reaching another pulls in its whole graph. */
const entryFiles = new Set(
    JSON.stringify(pkg.exports)
        .match(/"\.\/dist\/[^"]+\.(?:mjs|cjs)"/g)!
        .map((target) => target.slice('"./dist/'.length, -1)),
);

function isPackage(specifier: string, name: string): boolean {
    return specifier === name || specifier.startsWith(`${name}/`);
}

function isForbiddenPackage(specifier: string, allowed: readonly string[]): boolean {
    return (
        forbiddenPackages.some((name) => isPackage(specifier, name)) &&
        !allowed.some((name) => isPackage(specifier, name))
    );
}

/** `Select-5fhp1_au.js` → `Select`. */
function chunkName(file: string): string {
    return basename(file).replace(/-[A-Za-z0-9_-]{8}\.(js|cjs|mjs)$/, '');
}

function check(entryFile: string, allowed: readonly string[]): string[] {
    const problems: string[] = [];
    const seen = new Set<string>();
    const queue: [file: string, via: string][] = [[entryFile, entryFile]];

    while (queue.length > 0) {
        const [file, via] = queue.shift()!;
        if (seen.has(file)) continue;
        seen.add(file);

        const path = join(distDir, file);
        if (!existsSync(path)) {
            problems.push(`${via} imports ${file}, which is not in dist`);
            continue;
        }
        if (file !== entryFile && entryFiles.has(file)) {
            problems.push(`${via} imports the entry ${file}`);
            continue;
        }
        if (componentNames.has(chunkName(file))) {
            problems.push(`${via} imports ${file}, a component's chunk`);
        }

        for (const specifier of moduleImports(readFileSync(path, 'utf8'), file)) {
            if (specifier.endsWith('.css')) {
                problems.push(`${file} imports a stylesheet: ${specifier}`);
            } else if (specifier.startsWith('./')) {
                queue.push([specifier.slice(2), file]);
            } else if (isForbiddenPackage(specifier, allowed)) {
                problems.push(`${file} imports ${specifier}`);
            }
        }
    }

    console.log(`  ${entryFile}: ${seen.size} file(s) checked`);
    return problems;
}

const problems = Object.entries(ENTRIES).flatMap(([entry, allowed]) =>
    [`${entry}.mjs`, `${entry}.cjs`].flatMap((file) => check(file, allowed)),
);

const names = Object.keys(ENTRIES).join(', ');
if (problems.length > 0) {
    console.error(`${names} must not reach React, a component or CSS:`);
    for (const line of problems) console.error(`  ✗ ${line}`);
    process.exit(1);
}

console.log(`✓ ${names} reach no React, component or stylesheet`);
