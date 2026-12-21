/**
 * The widget runtime page and React's libraries, for Storybook.
 *
 * Storybook serves them as static files, `widget-runtime/`: the stories
 * frame the page, and post the libraries into each frame as Blobs, which
 * needs no CORS from the server. On `localhost` the stories load the page
 * from `127.0.0.1`, a second origin, as an application would.
 *
 * Run with: npx tsx scripts/build-widget-assets.ts [outDir]
 */

import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { buildWidgetRuntime } from './build-widget-runtime';
import { buildWidgetLibraries, REACT_LIBRARIES } from './widget-libraries';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] ?? join(rootDir, '.widget-assets');

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'libs'), { recursive: true });
writeFileSync(join(out, 'index.html'), await buildWidgetRuntime());
await buildWidgetLibraries(REACT_LIBRARIES, join(out, 'libs'), rootDir);
console.log(`✓ ${out}: the runtime page and ${REACT_LIBRARIES.length} libraries`);
