/**
 * Writes the agent-widgets skill from the same source as the guide the
 * widgets server serves, so the two never disagree.
 *
 * `src/widgets/instructions.test.ts` fails when the committed file is not
 * what this writes.
 *
 * Run with: npx tsx scripts/generate-widget-skill.ts
 */

import { mkdirSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { WIDGET_SKILL_PATH, widgetSkill } from '../src/widgets/instructions';

const repository = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const file = join(repository, WIDGET_SKILL_PATH);

mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, widgetSkill());
console.log(`✓ ${WIDGET_SKILL_PATH}`);
