// @vitest-environment node
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { coreReferenceModule } from '../../scripts/coreReference';
import { BAUKASTEN_CORE_REFERENCE } from './coreReference';
import { createWidgetHub } from './createWidgetHub';
import {
    INSTRUCTIONS_LIMIT,
    WIDGET_GUIDE_URI,
    WIDGET_SKILL_PATH,
    widgetGuide,
    widgetInstructions,
    widgetSkill,
    type WidgetTeachingInput,
} from './instructions';
import { createMemoryRendererStore } from './store';
import { THEME_TOKENS } from './theme';
import { widgetTools } from './tools';

const REACT: WidgetTeachingInput = {
    libraries: [
        { specifier: 'react' },
        { specifier: 'react-dom/client' },
        { specifier: 'react/jsx-runtime' },
    ],
    actions: [],
};
const NOTHING: WidgetTeachingInput = { libraries: [], actions: [] };

const here = path.dirname(fileURLToPath(import.meta.url));
const repository = path.resolve(here, '../../../..');

describe('teaching', () => {
    test('the committed skill is what the generator writes', () => {
        const committed = readFileSync(path.join(repository, WIDGET_SKILL_PATH), 'utf8');
        // Run `npm run generate:widget-skill` in packages/baukasten when this fails.
        expect(committed).toBe(widgetSkill());
    });

    test('every CSS variable taught reaches the frame', () => {
        const taught = [widgetInstructions(REACT), widgetGuide(REACT), widgetSkill()].flatMap(
            (text) => text.match(/--bk-[a-z0-9-]+[a-z0-9]/g) ?? [],
        );
        expect(taught.length).toBeGreaterThan(20);
        // `-text` and `-fill` are taught as suffixes: check them on one colour.
        const missing = [...new Set(taught)].filter((name) => !THEME_TOKENS.includes(name));
        expect(missing).toEqual([]);
        expect(THEME_TOKENS).toContain('--bk-color-danger-text');
        expect(THEME_TOKENS).toContain('--bk-color-danger-fill');
    });

    test('the react kind is taught only where React, its client and its JSX runtime are', () => {
        expect(widgetInstructions(REACT)).toContain('- react: `export default function Widget');
        expect(widgetGuide(REACT)).toContain('## The react kind');
        for (const missing of ['react', 'react-dom/client', 'react/jsx-runtime']) {
            const input = {
                ...REACT,
                libraries: REACT.libraries.filter((library) => library.specifier !== missing),
            };
            expect(widgetInstructions(input)).toContain('react: not available here');
            expect(widgetGuide(input)).not.toContain('## The react kind');
        }
    });

    test('the skill teaches both kinds, and sends the agent to the application’s own list', () => {
        const skill = widgetSkill();
        expect(skill).toMatch(/^---\nname: agent-widgets\ndescription: .+\n/);
        expect(skill).toContain('## The dom kind');
        expect(skill).toContain('## The react kind');
        expect(skill).toContain('its instructions say whether it does');
        expect(skill).toContain('baukasten-widgets://guide');
        expect(skill).not.toContain('## This application');
        expect(widgetGuide(NOTHING)).not.toContain('## This application');
    });

    test('the committed core reference is what the generator writes', () => {
        const committed = readFileSync(path.join(here, 'coreReference.ts'), 'utf8');
        // Run `npm run generate:core-reference` in packages/baukasten when this fails.
        expect(committed).toBe(coreReferenceModule());
    }, 30_000);

    test('the core reference names the props agents guess at', () => {
        for (const line of [
            '- **Input** Also takes the attributes of `<input>`.',
            "`weight?: 'bold' | 'light' | 'normal' | 'medium' | 'semibold'`",
            "`variant?: 'error' | 'info' | 'warning' | 'success'` = `'info'`",
            '`onChange?: (value: T[]) => void`',
            '- `SelectOption<T = string>`',
        ]) {
            expect(BAUKASTEN_CORE_REFERENCE).toContain(line);
        }
        // Spelled out or summarised, never left as a name only our source knows.
        expect(BAUKASTEN_CORE_REFERENCE).not.toMatch(
            /: (Size|FontSize|ButtonVariant|CodiconName)\b/,
        );
        expect(BAUKASTEN_CORE_REFERENCE).not.toContain('GlobalStyles');
    });

    test('the instructions stay short, whatever the application registers', () => {
        const long = 'x'.repeat(400);
        const heavy: WidgetTeachingInput = {
            libraries: [
                ...REACT.libraries,
                ...Array.from({ length: 8 }, (_, index) => ({
                    specifier: `library-${index}`,
                    description: long,
                    docs: BAUKASTEN_CORE_REFERENCE,
                })),
            ],
            actions: Array.from({ length: 6 }, (_, index) => ({
                name: `action${index}`,
                description: long,
                inputSchema: { type: 'object', description: long },
                approval: 'ask' as const,
            })),
        };
        const instructions = widgetInstructions(heavy);
        expect(instructions.length).toBeLessThan(INSTRUCTIONS_LIMIT * 0.75);
        // What the agent must not miss comes before anything an application adds.
        expect(instructions.indexOf(WIDGET_GUIDE_URI)).toBeLessThan(600);
        expect(instructions).not.toContain(long);
        expect(instructions).toContain('the props of `library-0`');

        const guide = widgetGuide(heavy);
        expect(guide).toContain(long);
        expect(guide).toContain('### `library-7`\n\n' + BAUKASTEN_CORE_REFERENCE.slice(0, 40));
    });

    test('library docs reach the guide, and never the hub state the views are sent', () => {
        const hub = createWidgetHub({
            store: createMemoryRendererStore(),
            libraries: [{ specifier: 'baukasten-ui/core', docs: BAUKASTEN_CORE_REFERENCE }],
        });
        expect(hub.state.libraries).toEqual([{ specifier: 'baukasten-ui/core' }]);
        const tools = widgetTools(hub);
        expect(tools.readResource?.(WIDGET_GUIDE_URI)?.text).toContain(BAUKASTEN_CORE_REFERENCE);
        expect(tools.instructions).not.toContain('**Input**');
        hub.dispose();
    });
});
