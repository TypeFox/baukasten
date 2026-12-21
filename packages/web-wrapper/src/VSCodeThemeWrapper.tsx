import React, { useState, useEffect, useMemo, ReactNode } from 'react';
import {
    themes as builtInThemes,
    defaultTheme,
    getThemeById,
    mergeThemeLists,
    resolveTheme,
    VSCodeTheme,
} from './themes/index';

interface VSCodeThemeWrapperProps {
    children: ReactNode;
    defaultThemeId?: string;
    showThemeSelector?: boolean;
    /** Controlled mode: when provided, the wrapper syncs to this theme ID and ignores its own localStorage. */
    themeId?: string;
    /**
     * Themes to offer besides the built-in ones. One with the id of a built-in
     * replaces it. A theme can `extends` a built-in or another theme in this
     * list. Keep the array stable (module scope or `useMemo`): a new array
     * re-applies the theme.
     */
    themes?: VSCodeTheme[];
    /**
     * Controlled mode with a theme object rather than an id, for themes built at
     * runtime. Its `extends` is looked up among the built-in themes and `themes`.
     * Takes precedence over `themeId`. Keep the object stable, as with `themes`.
     */
    theme?: VSCodeTheme;
}

const THEME_STORAGE_KEY = 'vscode-theme-wrapper-theme-id';

const FALLBACK_FONT_FAMILY =
    "'Segoe UI Variable', -apple-system, BlinkMacSystemFont, system-ui, sans-serif";

/** The classes VS Code puts on a webview's body for each theme kind. */
const THEME_KIND_CLASSES = [
    'vscode-light',
    'vscode-dark',
    'vscode-high-contrast',
    'vscode-high-contrast-light',
];

/**
 * Gets the initial theme ID from localStorage, falling back to defaultThemeId or defaultTheme
 */
const getInitialThemeId = (registry: readonly VSCodeTheme[], defaultThemeId?: string): string => {
    // Try to get theme from localStorage first
    try {
        const storedThemeId = localStorage.getItem(THEME_STORAGE_KEY);
        if (storedThemeId && getThemeById(storedThemeId, registry)) {
            return storedThemeId;
        }
    } catch (error) {
        // localStorage might not be available (e.g., in SSR or some browsers)
        console.warn('Failed to access localStorage:', error);
    }

    // Fall back to defaultThemeId prop or defaultTheme
    return defaultThemeId && getThemeById(defaultThemeId, registry)
        ? defaultThemeId
        : defaultTheme.id;
};

export const VSCodeThemeWrapper: React.FC<VSCodeThemeWrapperProps> = ({
    children,
    defaultThemeId,
    showThemeSelector = true,
    themeId,
    themes: customThemes,
    theme: themeObject,
}) => {
    const isControlled = themeObject !== undefined || themeId !== undefined;
    const showSelector = showThemeSelector && !isControlled;

    const registry = useMemo(() => mergeThemeLists(builtInThemes, customThemes), [customThemes]);

    const [selectedThemeId, setSelectedThemeId] = useState<string>(() =>
        getInitialThemeId(registry, defaultThemeId),
    );

    const currentTheme: VSCodeTheme =
        themeObject ??
        getThemeById(themeId ?? selectedThemeId, registry) ??
        getThemeById(defaultTheme.id, registry) ??
        defaultTheme;

    const resolved = useMemo(() => resolveTheme(currentTheme, registry), [currentTheme, registry]);
    const variables = resolved.variables;

    useEffect(() => {
        const root = document.documentElement;
        const body = document.body;

        // Apply CSS variables to the root element
        Object.entries(variables).forEach(([key, value]) => {
            root.style.setProperty(key, value);
        });

        // Apply background, foreground, and font-family to body
        body.style.backgroundColor = variables['--vscode-editor-background'] ?? '';
        body.style.color = variables['--vscode-editor-foreground'] ?? '';
        body.style.fontFamily = variables['--vscode-editor-font-family'] || FALLBACK_FONT_FAMILY;

        // Mark the theme kind on the body, the way VS Code does in a webview
        const kind = resolved.kind;
        if (kind) {
            body.classList.add(`vscode-${kind}`);
            if (kind === 'high-contrast-light') body.classList.add('vscode-high-contrast');
            body.dataset.vscodeThemeKind = `vscode-${kind}`;
        }
        body.dataset.vscodeThemeId = resolved.id;
        body.dataset.vscodeThemeName = resolved.name;

        // Undo all of it before the next theme is applied, so a theme never
        // keeps a variable only the previous theme set, and on unmount
        return () => {
            Object.keys(variables).forEach((key) => root.style.removeProperty(key));
            body.style.backgroundColor = '';
            body.style.color = '';
            body.style.fontFamily = '';
            body.classList.remove(...THEME_KIND_CLASSES);
            delete body.dataset.vscodeThemeKind;
            delete body.dataset.vscodeThemeId;
            delete body.dataset.vscodeThemeName;
        };
    }, [resolved, variables]);

    // Only persist to localStorage in uncontrolled mode
    useEffect(() => {
        if (isControlled) return;
        try {
            localStorage.setItem(THEME_STORAGE_KEY, currentTheme.id);
        } catch (error) {
            console.warn('Failed to save theme to localStorage:', error);
        }
    }, [currentTheme.id, isControlled]);

    const handleThemeChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
        if (getThemeById(event.target.value, registry)) {
            setSelectedThemeId(event.target.value);
        }
    };

    return (
        <div
            style={{
                ...(showSelector
                    ? {
                          display: 'flex',
                          flexDirection: 'column',
                          padding: '10px',
                          gap: '16px',
                      }
                    : {}),
                backgroundColor: variables['--vscode-editor-background'],
            }}
        >
            {showSelector && (
                <div
                    style={{
                        display: 'flex',
                        justifyContent: 'flex-end',
                        padding: '16px',
                        backgroundColor: variables['--vscode-editor-background'],
                    }}
                >
                    <div
                        style={{
                            backgroundColor: variables['--vscode-editorWidget-background'],
                            padding: '8px 12px',
                            borderRadius: '4px',
                            border: `1px solid ${variables['--vscode-widget-border']}`,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            fontSize: '13px',
                            fontFamily:
                                '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
                        }}
                    >
                        <label
                            htmlFor="theme-selector"
                            style={{
                                color: variables['--vscode-editor-foreground'],
                                fontWeight: 500,
                            }}
                        >
                            Theme:
                        </label>
                        <select
                            id="theme-selector"
                            value={currentTheme.id}
                            onChange={handleThemeChange}
                            style={{
                                backgroundColor: variables['--vscode-input-background'],
                                color: variables['--vscode-input-foreground'],
                                border: `1px solid ${variables['--vscode-input-border']}`,
                                borderRadius: '2px',
                                padding: '4px 8px',
                                fontSize: '13px',
                                fontFamily: 'inherit',
                                cursor: 'pointer',
                                outline: 'none',
                            }}
                        >
                            {registry.map((theme) => (
                                <option key={theme.id} value={theme.id}>
                                    {theme.name}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>
            )}
            <div>{children}</div>
        </div>
    );
};
