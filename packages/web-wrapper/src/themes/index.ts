/**
 * VSCode Themes
 *
 * The built-in themes, each in its own file. Applications add their own
 * through `VSCodeThemeWrapper`'s `themes` prop, usually extending one of these.
 */

export type { VSCodeTheme, VSCodeThemeKind, ResolvedVSCodeTheme } from './types';
export { lightModern } from './light-modern';
export { darkModern } from './dark-modern';
export { resolveTheme, mergeThemeLists } from './resolve';

import { VSCodeTheme } from './types';

import { lightModern } from './light-modern';
import { darkModern } from './dark-modern';

/**
 * The built-in themes
 */
export const themes: VSCodeTheme[] = [lightModern, darkModern];

/**
 * Get a theme by its ID, from the built-in themes or from `registry`
 */
export const getThemeById = (
    id: string,
    registry: readonly VSCodeTheme[] = themes,
): VSCodeTheme | undefined => {
    return registry.find((theme) => theme.id === id);
};

/**
 * Default theme (Light Modern)
 */
export const defaultTheme = lightModern;
