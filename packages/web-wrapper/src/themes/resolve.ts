import type { ResolvedVSCodeTheme, VSCodeTheme } from './types';

/**
 * The built-in themes with `custom` added. A custom theme with the id of a
 * built-in replaces it, in its place; a later custom theme replaces an earlier
 * one with the same id.
 */
export const mergeThemeLists = (
    builtIn: readonly VSCodeTheme[],
    custom: readonly VSCodeTheme[] = [],
): VSCodeTheme[] => {
    const byId = new Map<string, VSCodeTheme>();
    for (const theme of builtIn) byId.set(theme.id, theme);
    for (const theme of custom) byId.set(theme.id, theme);
    return [...byId.values()];
};

/**
 * Merges a theme with the themes it extends, looked up by id in `registry`.
 * The deepest base is applied first, so every theme in the chain overrides the
 * ones it builds on. A base that is missing, or a chain that comes back to a
 * theme it has already passed, ends the chain with a warning.
 */
export const resolveTheme = (
    theme: VSCodeTheme,
    registry: readonly VSCodeTheme[],
): ResolvedVSCodeTheme => {
    const chain: VSCodeTheme[] = [theme];
    const visited = new Set([theme.id]);
    let current = theme;

    while (current.extends !== undefined) {
        const baseId = current.extends;
        if (visited.has(baseId)) {
            console.warn(
                `VSCodeThemeWrapper: theme "${current.id}" extends "${baseId}", which is already in its chain (${chain.map((t) => t.id).join(' → ')}). Ignoring it.`,
            );
            break;
        }
        const base = registry.find((t) => t.id === baseId);
        if (!base) {
            console.warn(
                `VSCodeThemeWrapper: theme "${current.id}" extends "${baseId}", which is not a known theme. Ignoring it.`,
            );
            break;
        }
        chain.push(base);
        visited.add(baseId);
        current = base;
    }

    const variables: Record<string, string> = {};
    for (let i = chain.length - 1; i >= 0; i--) {
        Object.assign(variables, chain[i].variables);
    }

    return {
        id: theme.id,
        name: theme.name,
        kind: chain.find((t) => t.kind !== undefined)?.kind,
        variables,
    };
};
