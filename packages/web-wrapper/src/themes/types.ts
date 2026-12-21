/**
 * The kind of a theme, as VS Code reports it to a webview: VS Code puts
 * `vscode-<kind>` on the webview's `<body>` as a class and as
 * `data-vscode-theme-kind`.
 */
export type VSCodeThemeKind = 'light' | 'dark' | 'high-contrast' | 'high-contrast-light';

/**
 * VSCode Theme Definition
 */
export interface VSCodeTheme {
    name: string;
    id: string;
    /** Light, dark or high contrast. Inherited from the base theme when left out. */
    kind?: VSCodeThemeKind;
    /**
     * Id of the theme this one builds on. Its variables are applied first and
     * this theme's `variables` on top, so a theme only lists what it changes.
     * The base can be a built-in theme or another custom theme, and may itself
     * extend a theme.
     */
    extends?: string;
    /** CSS custom properties, usually `--vscode-*`; `--bk-*` tokens can be overridden too. */
    variables: Record<string, string>;
}

/** A theme with its `extends` chain merged: every variable it ends up with. */
export interface ResolvedVSCodeTheme {
    name: string;
    id: string;
    kind?: VSCodeThemeKind;
    variables: Record<string, string>;
}
