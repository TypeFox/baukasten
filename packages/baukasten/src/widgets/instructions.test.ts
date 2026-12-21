// @vitest-environment node
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
    WIDGET_SKILL_PATH,
    widgetGuide,
    widgetInstructions,
    widgetSkill,
    type WidgetTeachingInput,
} from './instructions';
import { THEME_TOKENS } from './theme';

const REACT: WidgetTeachingInput = {
    libraries: [
        { specifier: 'react' },
        { specifier: 'react-dom/client' },
        { specifier: 'react/jsx-runtime' },
    ],
    actions: [],
};
const NOTHING: WidgetTeachingInput = { libraries: [], actions: [] };

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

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
});
