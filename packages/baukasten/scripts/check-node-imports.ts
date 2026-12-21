/**
 * Node Imports Check Script
 *
 * `baukasten-ui/agent/acp/node` spawns the agent's process, so it imports
 * Node's builtins and `@agentclientprotocol/sdk` — an optional peer
 * dependency only that entry needs. `baukasten-ui/widgets/node` serves the
 * widget runtime and the agent's tools, so it imports the builtins too, and
 * `@modelcontextprotocol/sdk`, another optional peer, for tools over HTTP. Every other entry runs in a
 * browser or a webview, and must load without either: one `node:` import
 * shared into a chunk breaks every browser bundle that reaches it, and one SDK
 * import makes the optional peer dependency mandatory for that entry's
 * consumers. The other way round, the Node entries run where React has no
 * business, so they must not reach React.
 *
 * So this walks every entry in `exports`, ESM and CommonJS, through every
 * chunk it loads, and fails if
 *   - any entry but the Node ones imports a Node builtin or either SDK,
 *   - or a Node entry imports React or react-dom.
 *
 * Run with: npx tsx scripts/check-node-imports.ts (after vite build)
 */

import { existsSync, readFileSync } from 'fs';
import { builtinModules } from 'module';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { moduleImports } from './module-imports';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');
const distDir = join(rootDir, 'dist');

const NODE_ENTRIES = new Set(['agent-acp-node', 'widgets-node']);
/** Optional peers only the Node entries load. */
const SDKS = ['@agentclientprotocol/sdk', '@modelcontextprotocol/sdk'];

const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')) as {
    exports: Record<string, unknown>;
};

/** Every entry's built file, as `exports` names them. */
const entries = JSON.stringify(pkg.exports)
    .match(/"\.\/dist\/[^"]+\.(?:mjs|cjs)"/g)!
    .map((target) => target.slice('"./dist/'.length, -1));

const builtins = new Set(builtinModules);

function isPackage(specifier: string, name: string): boolean {
    return specifier === name || specifier.startsWith(`${name}/`);
}

function isNodeOnly(specifier: string): boolean {
    return (
        specifier.startsWith('node:') ||
        builtins.has(specifier.split('/')[0]) ||
        SDKS.some((sdk) => isPackage(specifier, sdk))
    );
}

function isReact(specifier: string): boolean {
    return isPackage(specifier, 'react') || isPackage(specifier, 'react-dom');
}

/** Every file the entry loads, itself included, with the imports each one makes. */
function graph(entryFile: string): { problems: string[]; files: Map<string, string[]> } {
    const problems: string[] = [];
    const files = new Map<string, string[]>();
    const queue: [file: string, via: string][] = [[entryFile, entryFile]];

    while (queue.length > 0) {
        const [file, via] = queue.shift()!;
        if (files.has(file)) continue;

        const path = join(distDir, file);
        if (!existsSync(path)) {
            problems.push(`${via} imports ${file}, which is not in dist`);
            files.set(file, []);
            continue;
        }
        const specifiers = moduleImports(readFileSync(path, 'utf8'), file);
        files.set(file, specifiers);
        for (const specifier of specifiers) {
            if (specifier.startsWith('./')) queue.push([specifier.slice(2), file]);
        }
    }
    return { problems, files };
}

const problems: string[] = [];

for (const entryFile of entries) {
    const nodeEntry = NODE_ENTRIES.has(entryFile.replace(/\.(mjs|cjs)$/, ''));
    const forbidden = nodeEntry ? isReact : isNodeOnly;
    const walked = graph(entryFile);
    problems.push(...walked.problems);
    for (const [file, specifiers] of walked.files) {
        for (const specifier of specifiers) {
            if (forbidden(specifier)) problems.push(`${entryFile}: ${file} imports ${specifier}`);
        }
    }
}

if (problems.length > 0) {
    console.error(
        `Only baukasten-ui/agent/acp/node and baukasten-ui/widgets/node may import Node builtins or the SDKs (${SDKS.join(', ')}), and they may not import React:`,
    );
    for (const line of problems) console.error(`  ✗ ${line}`);
    process.exit(1);
}

console.log(
    `✓ ${entries.length} entry files checked: Node builtins and the SDKs only in agent/acp/node and widgets/node, React never there`,
);
