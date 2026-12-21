# baukasten-ui-web-wrapper

A theme wrapper that provides VSCode CSS variables for browser environments (Storybook, demos, etc.).

## Overview

When building VSCode extensions, components use CSS variables like `--vscode-button-background` that are provided by VSCode itself. This package simulates that environment for browser-based demos and development.

## Features

- VSCode's default themes, Light Modern and Dark Modern, with the full set of `--vscode-*` variables
- Custom themes that extend a built-in theme (or each other) and list only what they change
- Theme switcher with dropdown selector
- Sets the `vscode-light`/`vscode-dark`/… body class and `data-vscode-theme-*` attributes, as a VS Code webview does
- Saves the selected theme to localStorage, so it persists across page reloads
- Lightweight with zero dependencies (except React peer deps)

## Usage

### Basic Usage

```tsx
import { VSCodeThemeWrapper } from 'baukasten-ui-web-wrapper';

function App() {
    return (
        <VSCodeThemeWrapper>
            {/* Your components that use VSCode CSS variables */}
            <YourComponent />
        </VSCodeThemeWrapper>
    );
}
```

### With Storybook

```tsx
// .storybook/preview.tsx
import { VSCodeThemeWrapper } from 'baukasten-ui-web-wrapper';

export const decorators = [
    (Story) => (
        <VSCodeThemeWrapper>
            <Story />
        </VSCodeThemeWrapper>
    ),
];
```

### Props

| Prop                | Type            | Default          | Description                                                                                                                         |
| ------------------- | --------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `defaultThemeId`    | `string`        | `'light-modern'` | Theme to start with when localStorage has none.                                                                                     |
| `showThemeSelector` | `boolean`       | `true`           | Show the theme dropdown. Always hidden in controlled mode.                                                                          |
| `themes`            | `VSCodeTheme[]` | —                | Custom themes, offered after the built-in ones. One with a built-in's id replaces it.                                               |
| `themeId`           | `string`        | —                | Controlled mode: show this theme (built-in or custom) and ignore localStorage.                                                      |
| `theme`             | `VSCodeTheme`   | —                | Controlled mode with a theme object, for themes built at runtime. Its `extends` can name any registered theme. Wins over `themeId`. |

### Built-in Themes

- `light-modern` - Light Modern (default)
- `dark-modern` - Dark Modern

Both are exported (`lightModern`, `darkModern`), as is the list (`themes`).

## Custom Themes

A theme is a set of CSS variables with an id and a name:

```typescript
interface VSCodeTheme {
    id: string;
    name: string;
    kind?: 'light' | 'dark' | 'high-contrast' | 'high-contrast-light';
    extends?: string; // id of the theme to build on
    variables: Record<string, string>;
}
```

Write one with `extends` and you only list the variables you change. The base theme's variables are applied first and yours on top; `kind` is inherited unless you set it:

```tsx
import { VSCodeThemeWrapper, type VSCodeTheme } from 'baukasten-ui-web-wrapper';

const purple: VSCodeTheme = {
    id: 'purple',
    name: 'Purple',
    extends: 'dark-modern',
    variables: {
        '--vscode-button-background': '#8a2be2',
        '--vscode-focusBorder': '#8a2be2',
    },
};

// Defined outside the component, so the array stays the same between renders
const customThemes = [purple];

function App() {
    return (
        <VSCodeThemeWrapper themes={customThemes} defaultThemeId="purple">
            <YourComponent />
        </VSCodeThemeWrapper>
    );
}
```

The selector then offers Light Modern, Dark Modern and Purple.

- **Chains.** A theme can extend another custom theme, which extends a built-in: `purple-hc` → `purple` → `dark-modern`. The nearest theme wins for each variable.
- **Baukasten tokens.** `variables` takes any custom property, so `--bk-*` tokens such as `--bk-radius-md` or `--bk-font-size-md` can be overridden in a theme as well. They are set on `<html>` as inline styles, which take precedence over the defaults `GlobalStyles` declares.
- **Replacing a built-in.** A custom theme with the id `light-modern` or `dark-modern` takes its place in the list. It cannot extend the theme it replaces; extend the other one, or spread the exported object: `{ ...lightModern, variables: { ...lightModern.variables, ... } }`.
- **Mistakes.** An `extends` naming an unknown theme, or a chain that loops, is ignored with a console warning; the theme gets the variables gathered up to that point.
- **Stable props.** Pass `themes` and `theme` as values that only change when the themes do (module scope, `useMemo` or state). A new array or object re-applies the theme.

### Themes built at runtime

For a theme editor or user preferences, pass the theme object itself:

```tsx
const [accent, setAccent] = useState('#8a2be2');
const theme = useMemo<VSCodeTheme>(
    () => ({
        id: 'user',
        name: 'User',
        extends: 'dark-modern',
        variables: { '--vscode-button-background': accent },
    }),
    [accent],
);

<VSCodeThemeWrapper theme={theme}>…</VSCodeThemeWrapper>;
```

### Without the wrapper

`resolveTheme(theme, registry)` returns a theme with its `extends` chain merged, for applying the variables yourself. `mergeThemeLists(themes, custom)` builds the registry the wrapper uses:

```typescript
import { mergeThemeLists, resolveTheme, themes } from 'baukasten-ui-web-wrapper';

const { variables } = resolveTheme(purple, mergeThemeLists(themes, [purple]));
for (const [name, value] of Object.entries(variables)) {
    document.documentElement.style.setProperty(name, value);
}
```

## Available CSS Variables

See the theme files in [src/themes/](./src/themes/) for the complete list of variables.

## License

MIT
