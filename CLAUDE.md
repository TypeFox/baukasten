# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Baukasten is a VSCode webview UI toolkit built with React 19, TypeScript, vanilla-extract, and designed to match VSCode's native look and feel. This is a monorepo managed with npm workspaces.

## Monorepo Structure

```
baukasten/
├── packages/
│   ├── baukasten/           # Main UI component library (baukasten)
│   ├── web-wrapper/         # VSCode theme wrapper for browser demos
│   ├── website/             # Documentation website
│   └── examples/
│       ├── web-example/     # Web application example
│       └── vscode/          # VSCode extension example (Log Viewer)
```

## Common Commands

### Development

```bash
# Install dependencies (run from root)
npm install

# Start developing the component library (with Vite)
npm run dev

# Start Storybook for component documentation
npm run storybook
# Runs at http://localhost:6006

# Run web example
npm run example:web
# Runs at http://localhost:3000

# Run VSCode extension example (then press F5 in VSCode)
npm run example:vscode
```

### Building

```bash
# Build all packages
npm run build

# Build specific packages
npm run build:baukasten
npm run build:web-wrapper

# Build Storybook documentation
npm run build-storybook
```

### Linting

```bash
# Lint the baukasten package (from packages/baukasten directory)
cd packages/baukasten
npm run lint
```

## Design System Architecture

Baukasten uses a **semantic design token system** that provides platform-agnostic theming. This is the most critical architectural pattern to understand.

### Token Files (Source of Truth)

All design tokens are defined in `packages/baukasten/src/styles/`:

- **colors.ts** - Semantic color tokens (primary, secondary, success, warning, danger, info, etc.)
- **spacing.ts** - Spacing scale, gaps, padding, component sizes
- **typography.ts** - Font sizes, weights, line heights, font families
- **effects.ts** - Border radius, shadows, transitions, opacity, z-index

### CSS Variables

Design tokens are exported as CSS custom properties (e.g., `--bk-color-primary`, `--bk-padding-md`, `--bk-font-size-md`) that map to VSCode theme variables by default but can be customized.

### Critical Rule: Use Semantic Tokens

**ALWAYS use semantic design tokens. NEVER hardcode values or use VSCode variables directly.**

```tsx
// ✅ CORRECT
background-color: var(--bk-color-primary);
padding: var(--bk-padding-md);
font-size: var(--bk-font-size-md);

// ❌ WRONG
background-color: #007acc;              // Never hardcode
padding: 8px 16px;                      // Never hardcode
background: var(--vscode-button-background);  // Too specific
```

### Component Structure

Each component follows this structure:

```
ComponentName/
├── ComponentName.tsx         # Implementation
├── ComponentName.css.ts      # vanilla-extract styles
├── ComponentName.stories.tsx # Storybook documentation
└── index.ts                  # Exports
```

**For components** (using vanilla-extract):

1. Use semantic tokens from the design system via CSS variables
2. Export TypeScript types for props
3. Include comprehensive Storybook stories
4. Use `recipe` API for variant-based styling
5. Use `style` API for base styles
6. Use `styleVariants` for simple variant maps

### Theming System

The project supports two environments:

**VSCode Webview** (native environment):

```tsx
import { GlobalStyles } from 'baukasten-ui/core';
// No wrapper needed - uses native VSCode theme
<GlobalStyles />;
```

**Web Application** (browser demos/Storybook):

```tsx
import { GlobalStyles } from 'baukasten-ui/core';
import { VSCodeThemeWrapper } from 'baukasten-ui-web-wrapper';
// Wrapper simulates VSCode theming
<>
    <GlobalStyles />
    <VSCodeThemeWrapper>...</VSCodeThemeWrapper>
</>;
```

## Storybook Guidelines

When creating Storybook stories, follow this exact order:

1. **Interactive** (FIRST - required) - Playground with all props exposed via controls
2. **Property Groups** - Variants, Sizes, States (grouped comparisons)
3. **Usage Examples** - WithIcons, WidthOptions, FormExamples (practical patterns)
4. **Showcase** (LAST - required) - Comprehensive overview with `layout: "fullscreen"`

All stories must:

- Use design tokens for spacing/styling
- Include `tags: ['autodocs']` in meta
- Have clear descriptions in `parameters.docs.description.story`
- Document all argTypes with descriptions and defaults

Reference: `packages/baukasten/src/components/Button/Button.stories.tsx`

## Available Components

Components are split across two entry points:

### Core Components (`baukasten-ui/core`)

**Form Controls:**

- **Button** - Versatile button with variants (primary, secondary, ghost, outline) and sizes
- **IconButton** - Square icon-only button matching Button height, for toolbar and compact actions
- **Input** - Text input with label and error state support
- **TextArea** - Multi-line text input
- **Select** - Dropdown selection component
- **Checkbox** - Checkbox with label support
- **Radio** - Radio button and RadioGroup components
- **Slider** - Range slider input

**Form Helpers:**

- **Label** - Form label component
- **FieldLabel** - Field label with optional required indicator
- **FormGroup** - Group form elements with consistent spacing
- **FormHelper** - Helper text for form fields

**Typography:**

- **Heading** - h1-h6 headings with semantic sizing
- **Text** - Inline text with size and weight variants
- **Paragraph** - Block text element
- **Code** - Inline and block code display
- **Link** - Anchor links with variants
- **Image** - Responsive images with loading states and captions

**Data Display:**

- **Badge** - Status indicator component
- **Tag** - Categorization and labeling component with rounded-rectangle shape
- **Table** - Basic table components with sorting and variants

**Feedback:**

- **Alert** - Alert messages with variants (info, success, warning, danger)
- **Modal** - Modal dialog component
- **Tooltip** - Hover tooltips
- **Spinner** - Loading spinner
- **ProgressBar** - Progress indicator with variants

**Layout:**

- **Divider** - Horizontal/vertical divider
- **Dropdown** - Generic dropdown container

**Specialized:**

- **Icon** - VSCode Codicons integration

**Context Providers:**

- **PortalProvider** - Configures portal root for multi-window support (Theia secondary windows)
- **GlobalStyles** - Global CSS reset and design token injection

### Extra Components (`baukasten-ui/extra`)

**Form Controls:**

- **ButtonGroup** - Group of related buttons
- **FileUpload** - File upload component with drag & drop

**Data Display:**

- **Avatar** - User avatar with image/initials fallback

**Navigation:**

- **Tabs** - Tabbed navigation component
- **Breadcrumbs** - Breadcrumb navigation
- **Menu** - Dropdown menu component
- **ContextMenu** - Right-click context menu
- **Pagination** - Page navigation controls

**Layout:**

- **SplitPane** - Resizable split pane layout
- **Accordion** - Collapsible content panels

**Specialized:**

- **StatusBar** - VSCode-style status bar
- **Hero** - Hero section component

### DataTable (`baukasten-ui/data-table`)

- **DataTable** - Advanced data table with virtualization, sorting, filtering

DataTable has its own entry point because it is the only component that needs
`@tanstack/react-table`. Keeping it out of the `extra` and root barrels is what
makes that peer dependency genuinely optional: Rollup resolves re-exported
modules whether or not their exports are used, so a single re-export from a
barrel would force every consumer of that barrel to install the package.

```tsx
import { DataTable, type ColumnDef } from 'baukasten-ui/data-table';
```

The related helpers and types — `createSelectColumn`, `useDataTable`,
`useDataTableData`, `applyDataTransaction`, `mergeTransactions`, `ColumnDef`,
`SortingState`, `PaginationState`, `RowSelectionState`, `ColumnResizeMode`,
`Row` — are exported from the same entry.

### Agent (`baukasten-ui/agent`)

Components and state logic with no UI attached, for agent-driven UIs (chat
transcripts, tool calls, approvals, diffs, prompt editing, MCP server status).
Lives in `packages/baukasten/src/agent/`. Nothing in it names a wire protocol;
the adapters that map one onto its types live in their own subpaths:

- `baukasten-ui/agent` — components, `transcriptReducer`/`useTranscript`, and the shared types
- `baukasten-ui/agent/session` — the session layer alone, with no React: `AgentConnection`,
  `createAgentConnection` (an adapter for any agent, from the function that runs a prompt),
  `createAgentSession` (the conversation's state, held beside the agent), the relay
  (`serveAgentSession`/`connectToAgent`), `withAppApprovals`, the services
  (`createSessionChanges`, `createServerStore`, …), `toPortableAttachment`, the transcript
  reducer, prompt and server helpers, `createPermissionMemory` and the shared types. For a
  Node host beside the agent (an extension host); `baukasten-ui/agent` re-exports all of it
- `baukasten-ui/agent/mcp` — Model Context Protocol adapter
- `baukasten-ui/agent/acp` — Agent Client Protocol adapter
- `baukasten-ui/agent/acp/node` — Node only: `spawnAcpAgent` runs an ACP agent as a child
  process (spawn, `initialize`, `session/new`, sign-in, start timeout, stderr on a crash,
  files through app callbacks, app-declared MCP servers, extension methods and the agent's own
  settings as `sessionMeta`) behind
  `createAcpConnection`; `createAcpAgent` is that plus the connection, with start/restart.
  For an extension host or a web server
- `baukasten-ui/agent/testing` — `createMockAgent` for stories, tests and demos

The layers, from the agent to the screen: an adapter turns a protocol into an
`AgentConnection` (`createAcpConnection`, `spawnAcpAgent`, or the application's
own); an `AgentSession`
(`createAgentSession`) holds the conversation — transcript, open turn, pending
requests, change decisions — as plain data changed only by the pure
`agentSessionReducer`; the relay serves that session to views in other processes
(the whole state once, then every update); `useAgentSession` projects a session,
local or relayed, into what the components take. The session lives beside the
agent, never in a view, so a reloaded or second view shows the same conversation.

Every adapter is built on `createAgentConnection`, which keeps the contract
`AgentConnection` documents: one turn at a time, when a prompt counts as
delivered, requests answered once, what stopping and losing the agent withdraw.
An adapter only maps. Do not implement `AgentConnection` by hand, and put a new
rule of the contract in the core with a test in `createAgentConnection.test.ts`.

`src/agent/acp/conformance.test.ts` checks the hand-written ACP types against
`@agentclientprotocol/sdk`. The SDK is a devDependency, and an optional peer
dependency for `baukasten-ui/agent/acp/node` alone, the only entry that loads it
at runtime; the build leaves it and `node:*` external. `npm test` typechecks it first
via `npm run check:protocol`, because vitest transpiles without typechecking.
When the SDK adds a session update or content block, that check fails until the
new variant has an entry saying whether it is mapped, routed or ignored.

The website's Agent UI pages show code read from `packages/website/src/examples/agent`,
so what is shown is what runs; edit it there. `tutorials/sdkConnection.ts` is the
exception: it is left out of the website's typecheck, because its SDK is too large to
install for one example. Check it against `@anthropic-ai/claude-agent-sdk` when you
change it, and update the version the tutorial names.

Each agent entry ships its own rolled-up `.d.ts`, so every shared type exists
once per entry. Keep those types structural: brand with a string-keyed
property (`{ readonly __brand: 'ServerId' }`), never a `unique symbol` or a
class with `private` members, which are nominal and make one entry's type
foreign to another's. `npm run build` ends with `check:consumer-types`, which
compiles `scripts/consumer/agent-interop.ts` against `dist` to catch this.

`src/agent/session.ts` must stay React-free: import nothing from a hook, a
component or a `.css.ts` file into it or anything it imports. `npm run build`
runs `check:session-entry` last, which walks the built `agent-session` entry
(ESM and CJS) through every chunk it loads and fails on an import of React,
react-dom, any other component-layer dependency, a stylesheet, a component's
chunk or another entry.

Only `src/agent/acp/node/` and `src/widgets/node/` may import `node:*` builtins,
`@agentclientprotocol/sdk` or `@modelcontextprotocol/sdk`; every other entry runs
in a browser or a webview too. `npm run build` runs `check:node-imports`, which
walks every built entry through its chunks and fails on such an import anywhere
but the Node entries, and on React in a Node entry.

### Widgets (`baukasten-ui/widgets`)

Agent widgets: small UI programs (renderers) an agent writes in TSX and shows the
user, in a `Transcript` or on their own, each in a sandboxed frame served from a
second origin. They speak MCP Apps over postMessage. Lives in
`packages/baukasten/src/widgets/`.

- `baukasten-ui/widgets/hub` — no React, no Node: `createWidgetHub` (every widget,
  beside the agent, as plain data changed only by `widgetHubReducer`), the renderer
  stores, the relay (`serveWidgetHub`/`connectToWidgetHub`), `widgetTools` (the
  agent's MCP tools as an SDK-free `McpToolSet`), `attachWidgetHub` (joins a hub to
  an agent session) and `createMockWidgetHub`
- `baukasten-ui/widgets` — the view: `WidgetProvider`, `WidgetFrame`,
  `widgetEntryRenderer`/`isWidgetEntry` for a `Transcript`, and the host bridge
- `baukasten-ui/widgets/node` — `serveWidgetRuntime`, `createFileRendererStore`,
  `serveTools` (any `McpToolSet` to an ACP agent, over MCP-over-ACP or loopback
  HTTP; the HTTP side loads `@modelcontextprotocol/sdk`, an optional peer) and
  `proxyFetchAction`
- `baukasten-ui/widgets/runtime/index.html` — the runtime page, built from
  `src/widgets/runtime/` by `npm run build:widget-runtime`, which `npm run build`
  runs right after `vite build` (a `vite build` alone empties `dist` of it)

The agent layer knows nothing of widgets; they use its generic hooks, which must
stay generic: `addPromptContext` (a `PromptContextProvider` adds attachments to the
next prompt), `send(prompt, attachments, { source })` (a message sent on someone's
behalf), `agent/custom` entries, and `Transcript`'s `keepMounted`.

`check:session-entry` holds `widgets-hub` to the same rule as `agent-session`.
The runtime is tested in Chromium (`runtime.browser.test.ts`,
`WidgetFrame.browser.test.tsx`), against a runtime and libraries that
`vitest.browser.global.ts` serves from a second origin. Storybook serves them from
`.widget-assets/` (`npm run build:widget-assets`, run by `npm run storybook`), and
its stories load the runtime from `127.0.0.1` while Storybook is on `localhost`.

What agents are taught (the server's instructions, the guide resource) is generated
in `src/widgets/instructions.ts` from what the application registered.
`skills/agent-widgets/SKILL.md` is generated from the same source: edit
`instructions.ts`, then run `npm run generate:widget-skill`;
`instructions.test.ts` fails when the committed skill is stale, or when the
teaching names a CSS variable the frame is not given.

Keep the server's instructions short: Claude Code cuts them at 4,096 characters
(`INSTRUCTIONS_LIMIT`), so they name libraries and actions only, put the pointer to the
guide first, and leave descriptions, a library's `docs` and action arguments to the guide.
`BAUKASTEN_CORE_REFERENCE` (`src/widgets/coreReference.ts`, exported from
`widgets/hub`) is the props of `baukasten-ui/core`'s components, read from their
types by `scripts/coreReference.ts`; an application passes it as that library's
`docs`. Run `npm run generate:core-reference` after changing a core component's
props; `instructions.test.ts` fails when the committed reference is stale.

## Key Technical Details

### Build System

- **Vite** - Build tool and dev server
- **TypeScript** - Strict mode enabled
- **vanilla-extract** - Zero-runtime CSS-in-TypeScript styling
- **Storybook 10** - Component documentation

### Package Exports

Main package (`baukasten-ui`) provides thirteen entry points, and the widget runtime's page:

- `baukasten-ui` (`.`) — All components and types (re-exports core + extra; **not** DataTable)
- `baukasten-ui/core` (`./core`) — Fundamental primitives (Button, Input, Icon, Typography, etc.)
- `baukasten-ui/extra` (`./extra`) — Higher-level compositions (Tabs, Menu, Tree, etc.)
- `baukasten-ui/data-table` (`./data-table`) — DataTable and its helpers/types
- `baukasten-ui/agent`, `/agent/session`, `/agent/mcp`, `/agent/acp`, `/agent/acp/node`, `/agent/testing` — see [Agent](#agent-baukasten-uiagent)
- `baukasten-ui/widgets`, `/widgets/hub`, `/widgets/node`, `/widgets/runtime/index.html` — see [Widgets](#widgets-baukasten-uiwidgets)

Each entry ships ESM (`.mjs`) and CommonJS (`.cjs`) with `.d.ts`/`.d.cts`
declarations. `npm run build` runs `check:package-types`, which fails if any
`exports` target is missing from `dist`. Adding an entry means adding it to both
`vite.config.ts` and `exports`.

Design tokens and style utilities come from `baukasten-ui/core`, which re-exports all of `src/styles`. There is no separate `./styles` subpath — one was declared for a long time but never built, so it never resolved.

**Core components** (23 families): Icon, IconButton, Button, Input, TextArea, Checkbox, Radio/RadioGroup, Select, Slider, Label, FieldLabel, FormGroup, FormHelper, Typography (Heading/Text/Paragraph/Code/Link/Image), Badge, Tag, Table, Alert, Spinner, ProgressBar, Tooltip, Modal, Divider, Dropdown, PortalProvider, Styles, GlobalStyles

**Extra components**: Tabs, Breadcrumbs, Pagination, Menu, ContextMenu, ButtonGroup, FileUpload, Combobox, Drawer, Accordion, SplitPane, StatusBar, Hero, Avatar, Tree

`@tanstack/react-table` is a genuinely **optional peer dependency**, needed only if you import `baukasten-ui/data-table`. Nothing reachable from `.`, `./core` or `./extra` references it, so consumers who do not use DataTable never install it and never bundle it.

**Do not re-export DataTable from `extra.ts` or `index.ts`.** Rollup resolves re-exported modules regardless of whether their exports are used, so one re-export makes the peer dependency mandatory for every consumer of that barrel — which is exactly the bug the separate entry point fixes.

### Core / Extra Split Criteria

| Criterion                | Core                                                  | Extra                                                                                      |
| ------------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **Usage frequency**      | Used in 80%+ of UIs                                   | Used in specific scenarios                                                                 |
| **Complexity**           | Atomic / molecular                                    | Composed from multiple core components                                                     |
| **External deps**        | Only `clsx`, `@floating-ui/react`, `@vscode/codicons` | Same as core — a heavy optional dep earns its own entry point instead (see `./data-table`) |
| **Cross-component deps** | May depend on Icon and styles only                    | May depend on any core component                                                           |
| **Self-contained**       | Can work alone with just styles                       | Needs core components at runtime                                                           |

**Key rule**: Extra can import from Core. Core **never** imports from Extra.

### VSCode Integration

- Uses `@vscode/codicons` for icons
- Maps to VSCode CSS variables for seamless integration
- No runtime dependencies on VSCode API (pure React)

## Development Workflow

1. **Start development**: `npm run storybook` (most common)
2. **Add new component**:
    - Create component directory in `packages/baukasten/src/components/`
    - Implement component with design tokens
    - Create Storybook stories following the guidelines
    - Export from `packages/baukasten/src/core.ts` (if fundamental primitive) or `packages/baukasten/src/extra.ts` (if higher-level / composed)
    - `src/index.ts` re-exports both automatically
3. **Test in examples**:
    - Web example for browser testing
4. **Build**: `npm run build` before committing

## Important Files

- `.cursor/rules/design-system.mdc` - Complete design system documentation
- `.cursor/rules/quick-reference.mdc` - Quick patterns and component template
- `.cursor/rules/storybook.mdc` - Detailed Storybook guidelines
- `packages/baukasten/src/styles/` - Design token definitions (source of truth)
- `packages/baukasten/src/DesignSystem.stories.tsx` - Visual token documentation

## Testing Changes

- Unit tests: `npm test` (from `packages/baukasten`), in jsdom
- Browser tests: `npm run test:browser`, for what jsdom does not have: layout,
  the order text is drawn in, focus timing. They are `*.browser.test.tsx` files
  and need Chromium once: `npx playwright install chromium-headless-shell`
- View in Storybook: `npm run storybook`
- Test in web: `npm run example:web`
- Test in VSCode: `npm run example:vscode` then F5
- Use .vscode launch configurations for debugging

## Notes

- Node >= 22.22.2, npm >= 10.0.0 required
- React 19 with vanilla-extract
- All components are tree-shakeable
- VSCode theme wrapper provides 5 theme presets for demos

## Vanilla-Extract Coding Style Guide

### File Naming Convention

**Always use `.css.ts` extension** for style files:

```
Button.css.ts  ✅
Button.styles.ts  ❌
```

### Import Style

```typescript
// In component file
import * as styles from './Button.css';
// or
import { button, buttonVariants } from './Button.css';
```

### Basic Styling Patterns

#### 1. Simple Static Styles

Use `style` for static styles:

```typescript
// Button.css.ts
import { style } from '@vanilla-extract/css';

export const baseButton = style({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: '1px solid transparent',
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'var(--bk-transition-colors)',
    outline: 'none',

    // Use CSS variables for design tokens
    padding: 'var(--bk-padding-md)',
    fontSize: 'var(--bk-font-size-md)',
    backgroundColor: 'var(--bk-color-primary)',
    color: 'var(--bk-color-primary-foreground)',

    // Pseudo-selectors
    ':hover:not(:disabled)': {
        backgroundColor: 'var(--bk-color-primary-hover)',
    },

    ':disabled': {
        opacity: 'var(--bk-opacity-disabled)',
        cursor: 'not-allowed',
    },
});
```

#### 2. Variants with `styleVariants`

Use `styleVariants` for simple variant maps:

```typescript
// Button.css.ts
import { style, styleVariants } from '@vanilla-extract/css';

const base = style({
    padding: 'var(--bk-padding-md)',
});

// Simple variants
export const buttonSize = styleVariants({
    xs: [
        base,
        {
            fontSize: 'var(--bk-font-size-xs)',
            minHeight: 'var(--bk-size-xs)',
        },
    ],
    sm: [
        base,
        {
            fontSize: 'var(--bk-font-size-sm)',
            minHeight: 'var(--bk-size-sm)',
        },
    ],
    md: [
        base,
        {
            fontSize: 'var(--bk-font-size-md)',
            minHeight: 'var(--bk-size-md)',
        },
    ],
    lg: [
        base,
        {
            fontSize: 'var(--bk-font-size-base)',
            minHeight: 'var(--bk-size-lg)',
        },
    ],
});
```

#### 3. Complex Variants with `recipe`

Use `recipe` for components with multiple variant dimensions:

```typescript
// Button.css.ts
import { recipe } from '@vanilla-extract/recipes';

export const button = recipe({
    base: {
        // Base styles applied to all variants
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: '1px solid transparent',
        cursor: 'pointer',
        fontFamily: 'inherit',
        transition: 'var(--bk-transition-colors)',
        outline: 'none',
        whiteSpace: 'nowrap',
        textDecoration: 'none',
        gap: 'var(--bk-gap-sm)',
    },

    variants: {
        // First variant dimension
        variant: {
            primary: {
                backgroundColor: 'var(--bk-color-primary)',
                color: 'var(--bk-color-primary-foreground)',
                ':hover:not(:disabled)': {
                    backgroundColor: 'var(--bk-color-primary-hover)',
                },
            },
            secondary: {
                backgroundColor: 'var(--bk-color-secondary)',
                color: 'var(--bk-color-secondary-foreground)',
                ':hover:not(:disabled)': {
                    backgroundColor: 'var(--bk-color-secondary-hover)',
                },
            },
            ghost: {
                backgroundColor: 'transparent',
                color: 'var(--bk-color-foreground)',
                ':hover:not(:disabled)': {
                    backgroundColor: 'var(--bk-color-secondary-hover)',
                },
            },
        },

        // Second variant dimension
        size: {
            xs: {
                padding: 'var(--bk-padding-xs)',
                fontSize: 'var(--bk-font-size-xs)',
                minHeight: 'var(--bk-size-xs)',
            },
            sm: {
                padding: 'var(--bk-padding-sm)',
                fontSize: 'var(--bk-font-size-sm)',
                minHeight: 'var(--bk-size-sm)',
            },
            md: {
                padding: 'var(--bk-padding-md)',
                fontSize: 'var(--bk-font-size-md)',
                minHeight: 'var(--bk-size-md)',
            },
        },

        // Boolean variants
        outline: {
            true: {
                backgroundColor: 'transparent',
                borderColor: 'var(--bk-color-primary)',
            },
            false: {},
        },

        circular: {
            true: {
                borderRadius: 'var(--bk-radius-full)',
                aspectRatio: '1',
                padding: '0',
            },
            false: {
                borderRadius: 'var(--bk-radius-sm)',
            },
        },
    },

    // Compound variants - for variant combinations
    compoundVariants: [
        {
            variants: {
                variant: 'primary',
                outline: true,
            },
            style: {
                color: 'var(--bk-color-primary)',
                borderColor: 'var(--bk-color-primary)',
                ':hover:not(:disabled)': {
                    backgroundColor: 'var(--bk-color-primary)',
                    color: 'var(--bk-color-primary-foreground)',
                },
            },
        },
    ],

    // Default variants
    defaultVariants: {
        variant: 'primary',
        size: 'md',
        outline: false,
        circular: false,
    },
});
```

#### 4. Using Recipes in Components

```typescript
// Button.tsx
import React from 'react';
import { button } from './Button.css';
import type { RecipeVariants } from '@vanilla-extract/recipes';

// Extract prop types from recipe
export type ButtonVariants = RecipeVariants<typeof button>;

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, ButtonVariants {
  // Additional props
}

export const Button: React.FC<ButtonProps> = ({
  variant,
  size,
  outline,
  circular,
  className,
  children,
  ...props
}) => {
  return (
    <button
      className={button({ variant, size, outline, circular, className })}
      {...props}
    >
      {children}
    </button>
  );
};
```

### Critical Rules for vanilla-extract

1. **Always Use CSS Variables for Design Tokens**

    ```typescript
    // ✅ CORRECT
    backgroundColor: 'var(--bk-color-primary)',
    padding: 'var(--bk-padding-md)',

    // ❌ WRONG
    backgroundColor: '#007acc',
    padding: '8px 16px',
    ```

2. **No Runtime Logic in Style Files**

    ```typescript
    // ❌ WRONG - .css.ts files run at build time
    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

    // ✅ CORRECT - Use variants or CSS variables
    export const theme = styleVariants({
        light: { backgroundColor: 'var(--bk-color-background)' },
        dark: { backgroundColor: 'var(--bk-color-background-dark)' },
    });
    ```

3. **Use `recipe` for Components with Variants**
    - More than 2 variant dimensions → `recipe`
    - Simple variant map → `styleVariants`
    - Static styles → `style`

4. **Compound Variants for Conditional Styling**

    ```typescript
    compoundVariants: [
      {
        variants: { size: 'lg', variant: 'primary' },
        style: { fontWeight: 'bold' },
      },
    ],
    ```

5. **className Prop Pattern**

    ```typescript
    // Always allow className override
    className={button({ variant, size, className })}
    ```

6. **Type Safety**

    ```typescript
    import type { RecipeVariants } from '@vanilla-extract/recipes';

    export type ButtonVariants = RecipeVariants<typeof button>;
    ```

7. **Pseudo-selectors and Nested Selectors**

    ```typescript
    export const button = style({
        // Pseudo-classes
        ':hover': { opacity: 0.8 },
        ':focus-visible': { outline: '2px solid var(--bk-color-focus)' },
        ':disabled': { opacity: 0.5 },

        // Nested selectors
        selectors: {
            '&:hover:not(:disabled)': { backgroundColor: 'var(--bk-color-hover)' },
            '& svg': { width: '1em', height: '1em' },
        },
    });
    ```

8. **Media Queries**

    ```typescript
    import { style } from '@vanilla-extract/css';

    export const responsive = style({
        padding: 'var(--bk-padding-sm)',

        '@media': {
            'screen and (min-width: 768px)': {
                padding: 'var(--bk-padding-md)',
            },
        },
    });
    ```

````

## Multi-Window Support (Eclipse Theia)

### The Portal Problem

Portal-based components (Select, Dropdown, Tooltip, ContextMenu, ButtonGroup) use `FloatingPortal` from `@floating-ui/react` to render floating content. By default, portals render to `document.body` of the main window. In Eclipse Theia's multi-window scenarios, this causes dropdowns opened in secondary/popup windows to appear in the main window instead.

### Solution: PortalProvider

The `PortalProvider` context allows specifying a custom root element for all portal-based components:

```tsx
import { PortalProvider, Select, Dropdown, Button } from 'baukasten-ui/core';
import { Menu } from 'baukasten-ui/extra';

function SecondaryWindowContent() {
const rootRef = useRef<HTMLDivElement>(null);
const [ready, setReady] = useState(false);

useEffect(() => setReady(true), []);

return (
<div ref={rootRef} className="secondary-window-container">
  {ready && (
    <PortalProvider root={rootRef.current}>
      {/* All dropdowns, tooltips, etc. will render in this window */}
      <Select options={options} />
      <Dropdown trigger={<Button>Menu</Button>}>
        <Menu>...</Menu>
      </Dropdown>
    </PortalProvider>
  )}
</div>
);
}
````

### Components Using PortalProvider

These components respect the `PortalProvider` context:

- **Select** - Dropdown options list
- **Dropdown** - Generic dropdown container
- **Tooltip** - Hover tooltips
- **ContextMenu** - Right-click menus
- **ButtonGroup.Dropdown** - Split button dropdowns

### Implementation Notes

1. **Backward Compatible**: If `PortalProvider` is not used, components fall back to default portal behavior (`document.body`)
2. **Hook**: Use `usePortalRoot()` hook to access the portal root in custom components
3. **Context Location**: Defined in `packages/baukasten/src/context/PortalProvider.tsx`
