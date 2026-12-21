import { afterEach, describe, expect, it, vi } from 'vitest';
import { mergeThemeLists, resolveTheme } from './resolve';
import { darkModern, lightModern, themes } from './index';
import type { VSCodeTheme } from './types';

const theme = (id: string, rest: Partial<VSCodeTheme> = {}): VSCodeTheme => ({
    id,
    name: id,
    variables: {},
    ...rest,
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('resolveTheme', () => {
    it('returns a theme without a base as it is', () => {
        const t = theme('plain', { kind: 'dark', variables: { '--a': '1' } });
        expect(resolveTheme(t, [t])).toEqual({
            id: 'plain',
            name: 'plain',
            kind: 'dark',
            variables: { '--a': '1' },
        });
    });

    it('applies the base first and the theme on top', () => {
        const custom = theme('custom', {
            extends: 'dark-modern',
            variables: { '--vscode-button-background': '#8a2be2', '--bk-radius-md': '6px' },
        });
        const resolved = resolveTheme(custom, [...themes, custom]);

        expect(resolved.variables['--vscode-button-background']).toBe('#8a2be2');
        expect(resolved.variables['--bk-radius-md']).toBe('6px');
        expect(resolved.variables['--vscode-editor-background']).toBe(
            darkModern.variables['--vscode-editor-background'],
        );
        expect(Object.keys(resolved.variables)).toHaveLength(
            Object.keys(darkModern.variables).length + 1,
        );
        expect(resolved.id).toBe('custom');
        expect(resolved.name).toBe('custom');
    });

    it('follows a chain, the nearest theme winning', () => {
        const a = theme('a', { kind: 'light', variables: { '--x': 'a', '--y': 'a', '--z': 'a' } });
        const b = theme('b', { extends: 'a', variables: { '--y': 'b', '--z': 'b' } });
        const c = theme('c', { extends: 'b', variables: { '--z': 'c' } });

        expect(resolveTheme(c, [a, b, c])).toMatchObject({
            kind: 'light',
            variables: { '--x': 'a', '--y': 'b', '--z': 'c' },
        });
    });

    it('takes the kind from the nearest theme that sets one', () => {
        const hc = theme('hc', { extends: 'dark-modern', kind: 'high-contrast' });
        const child = theme('child', { extends: 'hc' });
        expect(resolveTheme(child, [...themes, hc, child]).kind).toBe('high-contrast');
        expect(resolveTheme(theme('x', { extends: 'light-modern' }), themes).kind).toBe('light');
    });

    it('does not change the themes it merges', () => {
        const before = { ...lightModern.variables };
        resolveTheme(
            theme('x', { extends: 'light-modern', variables: { '--vscode-foo': '1' } }),
            themes,
        );
        expect(lightModern.variables).toEqual(before);
    });

    it('ignores a base it cannot find, with a warning', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const t = theme('orphan', { extends: 'missing', variables: { '--a': '1' } });

        expect(resolveTheme(t, [t]).variables).toEqual({ '--a': '1' });
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('"missing"'));
    });

    it('stops at a cycle, with a warning', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const a = theme('a', { extends: 'b', variables: { '--v': 'a', '--a': '1' } });
        const b = theme('b', { extends: 'a', variables: { '--v': 'b', '--b': '1' } });

        expect(resolveTheme(a, [a, b]).variables).toEqual({ '--v': 'a', '--a': '1', '--b': '1' });
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('a → b'));
    });

    it('stops at a theme that extends itself', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const t = theme('self', { extends: 'self', variables: { '--a': '1' } });
        expect(resolveTheme(t, [t]).variables).toEqual({ '--a': '1' });
    });
});

describe('mergeThemeLists', () => {
    it('adds custom themes after the built-in ones', () => {
        const custom = theme('custom');
        expect(mergeThemeLists(themes, [custom]).map((t) => t.id)).toEqual([
            'light-modern',
            'dark-modern',
            'custom',
        ]);
    });

    it('replaces a built-in theme with a custom one of the same id, in its place', () => {
        const replacement = theme('light-modern', { name: 'My Light' });
        const merged = mergeThemeLists(themes, [replacement]);
        expect(merged.map((t) => t.name)).toEqual(['My Light', 'Dark Modern']);
    });

    it('returns the built-in themes when there are no custom ones', () => {
        expect(mergeThemeLists(themes)).toEqual(themes);
    });
});
