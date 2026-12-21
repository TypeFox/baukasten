/**
 * The host's theme, as a widget's frame is told it.
 *
 * A frame on another origin inherits nothing from the page around it, so the
 * view reads the library's `--bk-*` tokens where the frame sits — resolved,
 * so `var(--vscode-…)` arrives as a colour — and sends them with MCP Apps'
 * own standard names beside them. A renderer styles with the `--bk-*` names;
 * one written for any MCP Apps host finds the standard ones.
 */

import { cssVariables } from '../styles/css-variables';

/** Every token the library defines, by name. */
export const THEME_TOKENS: readonly string[] = [
    ...new Set([...cssVariables.matchAll(/(--bk-[\w-]+)\s*:/g)].map((match) => match[1])),
];

/** MCP Apps' standard variables, from the tokens that mean the same. */
export const STANDARD_VARIABLES: Readonly<Record<string, string>> = {
    '--color-background-primary': '--bk-color-background',
    '--color-background-secondary': '--bk-color-background-secondary',
    '--color-background-tertiary': '--bk-color-background-tertiary',
    '--color-background-info': '--bk-color-info-fill',
    '--color-background-danger': '--bk-color-danger-fill',
    '--color-background-success': '--bk-color-success-fill',
    '--color-background-warning': '--bk-color-warning-fill',
    '--color-text-primary': '--bk-color-foreground',
    '--color-text-secondary': '--bk-color-foreground-muted',
    '--color-text-disabled': '--bk-color-foreground-disabled',
    '--color-text-info': '--bk-color-info-text',
    '--color-text-danger': '--bk-color-danger-text',
    '--color-text-success': '--bk-color-success-text',
    '--color-text-warning': '--bk-color-warning-text',
    '--color-border-primary': '--bk-color-border',
    '--color-border-danger': '--bk-color-danger',
    '--color-ring-primary': '--bk-color-focus',
    '--font-sans': '--bk-font-family-sans',
    '--font-mono': '--bk-font-family-mono',
    '--font-weight-normal': '--bk-font-weight-normal',
    '--font-weight-medium': '--bk-font-weight-medium',
    '--font-weight-semibold': '--bk-font-weight-semibold',
    '--font-weight-bold': '--bk-font-weight-bold',
    '--font-text-xs-size': '--bk-font-size-xs',
    '--font-text-sm-size': '--bk-font-size-sm',
    '--font-text-md-size': '--bk-font-size-md',
    '--font-text-lg-size': '--bk-font-size-lg',
    '--border-radius-sm': '--bk-radius-sm',
    '--border-radius-md': '--bk-radius-md',
    '--border-radius-lg': '--bk-radius-lg',
    '--border-radius-xl': '--bk-radius-xl',
    '--border-radius-full': '--bk-radius-full',
    '--shadow-sm': '--bk-shadow-sm',
    '--shadow-md': '--bk-shadow-md',
    '--shadow-lg': '--bk-shadow-lg',
};

export type WidgetThemeKind = 'light' | 'dark' | 'high-contrast';

export interface WidgetTheme {
    readonly kind: WidgetThemeKind;
    readonly variables: Readonly<Record<string, string>>;
}

/** sRGB channels of a colour as `getComputedStyle` gives it, or `undefined`. */
function channels(color: string): readonly number[] | undefined {
    const match = /rgba?\(([^)]+)\)/.exec(color);
    if (!match) return undefined;
    const parts = match[1]
        .split(/[\s,/]+/)
        .filter(Boolean)
        .map(Number.parseFloat);
    return parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite) ? parts : undefined;
}

function luminance([r, g, b]: readonly number[]): number {
    const linear = (value: number) => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/**
 * Light, dark or high contrast. VS Code says which on the body; elsewhere the
 * background's luminance decides, read through a probe so any colour syntax
 * a token resolves to comes back as `rgb()`.
 */
export function readThemeKind(element: Element): WidgetThemeKind {
    const body = element.ownerDocument.body.classList;
    if (body.contains('vscode-high-contrast') || body.contains('vscode-high-contrast-light'))
        return 'high-contrast';
    if (body.contains('vscode-dark')) return 'dark';
    if (body.contains('vscode-light')) return 'light';

    const probe = element.ownerDocument.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--bk-color-background)';
    element.appendChild(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    const rgb = channels(color);
    if (rgb && (rgb[3] ?? 1) > 0) return luminance(rgb) < 0.4 ? 'dark' : 'light';
    return element.ownerDocument.defaultView?.matchMedia?.('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
}

/** The theme where `element` sits: every token resolved, and the standard names beside them. */
export function readTheme(element: Element): WidgetTheme {
    const style = getComputedStyle(element);
    const variables: Record<string, string> = {};
    for (const name of THEME_TOKENS) {
        const value = style.getPropertyValue(name).trim();
        if (value) variables[name] = value;
    }
    for (const [standard, token] of Object.entries(STANDARD_VARIABLES)) {
        const value = variables[token];
        if (value) variables[standard] = value;
    }
    return { kind: readThemeKind(element), variables };
}

/** Whether two themes differ. */
export function themeChanged(a: WidgetTheme | undefined, b: WidgetTheme): boolean {
    if (!a || a.kind !== b.kind) return true;
    const names = Object.keys(b.variables);
    if (names.length !== Object.keys(a.variables).length) return true;
    return names.some((name) => a.variables[name] !== b.variables[name]);
}

/**
 * Whether a change could have changed the theme. A class or a theme attribute
 * could; an inline style only when it sets custom properties — a theme
 * wrapper's do, and a virtualised row's transform, changing on every scroll,
 * does not.
 */
function themeMutation(record: MutationRecord): boolean {
    if (record.attributeName !== 'style') return true;
    const now = (record.target as Element).getAttribute('style') ?? '';
    return now.includes('--') || (record.oldValue ?? '').includes('--');
}

/**
 * Calls `onChange` when anything in the document may have changed the theme,
 * coalesced to one call a frame. Returns the function that stops watching.
 */
export function watchTheme(document: Document, onChange: () => void): () => void {
    let queued = false;
    const observer = new MutationObserver((records) => {
        if (queued || !records.some(themeMutation)) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            onChange();
        });
    });
    observer.observe(document.documentElement, {
        attributes: true,
        attributeOldValue: true,
        subtree: true,
        attributeFilter: ['class', 'style', 'data-theme', 'data-vscode-theme-kind'],
    });
    const scheme = document.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
    scheme?.addEventListener('change', onChange);
    return () => {
        observer.disconnect();
        scheme?.removeEventListener('change', onChange);
    };
}
