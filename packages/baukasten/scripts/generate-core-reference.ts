/**
 * Writes `src/widgets/coreReference.ts`: the props of `baukasten-ui/core`'s
 * components, read from their types, for an application to give agents as
 * that library's `docs`.
 *
 * `src/widgets/instructions.test.ts` fails when the committed file is not
 * what this writes.
 *
 * Run with: npx tsx scripts/generate-core-reference.ts
 */

import { writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { coreReferenceModule } from './coreReference';

const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'src/widgets/coreReference.ts');
writeFileSync(file, coreReferenceModule());
console.log('✓ src/widgets/coreReference.ts');
