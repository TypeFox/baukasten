/**
 * CJS Type Declarations Script
 *
 * Copies every rolled-up `dist/<entry>.d.ts` to `dist/<entry>.d.cts`, so the
 * `require` condition of each export in package.json has declarations of its
 * own. Without them, TypeScript under `node16`/`nodenext` resolution sees ESM
 * types behind a CJS entry and reports them as masquerading as ESM.
 *
 * A straight copy is enough: `vite-plugin-dts` runs with `rollupTypes`, so each
 * entry's declarations are a single self-contained file with no relative
 * imports that would need rewriting.
 *
 * Run with: npx tsx scripts/emit-cjs-types.ts (after vite build)
 */

import { copyFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const distDir = join(__dirname, '..', 'dist');

const declarations = readdirSync(distDir).filter((file) => file.endsWith('.d.ts'));

if (declarations.length === 0) {
    console.error(`No .d.ts files in ${distDir} — run the build first.`);
    process.exit(1);
}

for (const file of declarations) {
    const target = file.replace(/\.d\.ts$/, '.d.cts');
    copyFileSync(join(distDir, file), join(distDir, target));
    console.log(`✓ ${target}`);
}
