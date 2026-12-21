import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { VSCodeThemeWrapper } from './VSCodeThemeWrapper';
import { darkModern, lightModern } from './themes';
import type { VSCodeTheme } from './themes';

const rootVar = (name: string) => document.documentElement.style.getPropertyValue(name);

const purple: VSCodeTheme = {
    id: 'purple',
    name: 'Purple',
    extends: 'dark-modern',
    variables: { '--vscode-button-background': '#8a2be2', '--bk-radius-md': '6px' },
};

/** Sets only two variables, so anything else left on the root is stale. */
const minimal: VSCodeTheme = {
    id: 'minimal',
    name: 'Minimal',
    kind: 'high-contrast-light',
    variables: { '--vscode-editor-background': '#ffffff', '--vscode-editor-foreground': '#000000' },
};

const customThemes = [purple, minimal];

beforeEach(() => {
    localStorage.clear();
});

afterEach(() => {
    cleanup();
});

describe('VSCodeThemeWrapper', () => {
    it('applies a custom theme on top of the theme it extends', () => {
        render(
            <VSCodeThemeWrapper themes={customThemes} defaultThemeId="purple">
                content
            </VSCodeThemeWrapper>,
        );

        expect(rootVar('--vscode-button-background')).toBe('#8a2be2');
        expect(rootVar('--bk-radius-md')).toBe('6px');
        expect(rootVar('--vscode-editor-background')).toBe(
            darkModern.variables['--vscode-editor-background'],
        );
        expect(document.body.classList.contains('vscode-dark')).toBe(true);
        expect(document.body.dataset.vscodeThemeId).toBe('purple');
    });

    it('offers built-in and custom themes in the selector', () => {
        render(<VSCodeThemeWrapper themes={customThemes}>content</VSCodeThemeWrapper>);
        const options = screen.getAllByRole('option').map((o) => o.textContent);
        expect(options).toEqual(['Light Modern', 'Dark Modern', 'Purple', 'Minimal']);
    });

    it('removes the previous theme’s variables when switching', () => {
        render(<VSCodeThemeWrapper themes={customThemes}>content</VSCodeThemeWrapper>);
        expect(rootVar('--vscode-button-background')).toBe(
            lightModern.variables['--vscode-button-background'],
        );

        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'minimal' } });

        expect(rootVar('--vscode-editor-background')).toBe('#ffffff');
        expect(rootVar('--vscode-button-background')).toBe('');
        expect(document.body.classList.contains('vscode-light')).toBe(false);
        expect(document.body.classList.contains('vscode-high-contrast-light')).toBe(true);
        expect(document.body.classList.contains('vscode-high-contrast')).toBe(true);
        expect(localStorage.getItem('vscode-theme-wrapper-theme-id')).toBe('minimal');
    });

    it('restores a custom theme from localStorage', () => {
        localStorage.setItem('vscode-theme-wrapper-theme-id', 'purple');
        render(<VSCodeThemeWrapper themes={customThemes}>content</VSCodeThemeWrapper>);
        expect(rootVar('--vscode-button-background')).toBe('#8a2be2');
    });

    it('falls back to the default when the stored theme is gone', () => {
        localStorage.setItem('vscode-theme-wrapper-theme-id', 'purple');
        render(<VSCodeThemeWrapper>content</VSCodeThemeWrapper>);
        expect(rootVar('--vscode-button-background')).toBe(
            lightModern.variables['--vscode-button-background'],
        );
    });

    it('takes a custom theme by id in controlled mode', () => {
        const { rerender } = render(
            <VSCodeThemeWrapper themes={customThemes} themeId="purple">
                content
            </VSCodeThemeWrapper>,
        );
        expect(rootVar('--vscode-button-background')).toBe('#8a2be2');
        expect(screen.queryByRole('combobox')).toBeNull();

        rerender(
            <VSCodeThemeWrapper themes={customThemes} themeId="light-modern">
                content
            </VSCodeThemeWrapper>,
        );
        expect(rootVar('--bk-radius-md')).toBe('');
        expect(localStorage.getItem('vscode-theme-wrapper-theme-id')).toBeNull();
    });

    it('takes a theme object that extends a registered theme', () => {
        const runtime: VSCodeTheme = {
            id: 'runtime',
            name: 'Runtime',
            extends: 'purple',
            variables: { '--vscode-focusBorder': '#ff00ff' },
        };
        render(
            <VSCodeThemeWrapper themes={customThemes} theme={runtime} themeId="light-modern">
                content
            </VSCodeThemeWrapper>,
        );
        expect(rootVar('--vscode-focusBorder')).toBe('#ff00ff');
        expect(rootVar('--vscode-button-background')).toBe('#8a2be2');
    });

    it('cleans up the root and body on unmount', () => {
        const { unmount } = render(
            <VSCodeThemeWrapper themes={customThemes} defaultThemeId="purple">
                content
            </VSCodeThemeWrapper>,
        );
        unmount();

        expect(rootVar('--vscode-button-background')).toBe('');
        expect(rootVar('--bk-radius-md')).toBe('');
        expect(document.body.classList.contains('vscode-dark')).toBe(false);
        expect(document.body.dataset.vscodeThemeId).toBeUndefined();
        expect(document.body.style.backgroundColor).toBe('');
    });
});
