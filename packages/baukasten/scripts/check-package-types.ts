/**
 * Package Exports Check Script
 *
 * Walks the `exports` map in package.json and fails if any target it names is
 * missing from disk. An export whose file the build never produces still
 * installs without complaint and only breaks in the consumer's bundler, so this
 * is the one place it can be caught before publishing.
 *
 * Run with: npx tsx scripts/check-package-types.ts (after npm run build)
 */

import { existsSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = join(__dirname, '..');

type ExportTarget = string | { [condition: string]: ExportTarget };

const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')) as {
    exports: Record<string, ExportTarget>;
};

/** Every file path in a (possibly nested) conditional export, with the conditions leading to it. */
function targets(target: ExportTarget, conditions: string[] = []): [string, string][] {
    if (typeof target === 'string') {
        return [[conditions.join('.') || 'default', target]];
    }
    return Object.entries(target).flatMap(([condition, nested]) =>
        targets(nested, [...conditions, condition]),
    );
}

const missing: string[] = [];

for (const [subpath, target] of Object.entries(pkg.exports)) {
    for (const [conditions, file] of targets(target)) {
        if (!existsSync(join(rootDir, file))) {
            missing.push(`${subpath} [${conditions}] → ${file}`);
        }
    }
}

if (missing.length > 0) {
    console.error('Exports pointing at files that do not exist:');
    for (const line of missing) console.error(`  ✗ ${line}`);
    process.exit(1);
}

console.log(`✓ All ${Object.keys(pkg.exports).length} exports resolve to files in dist`);
