/**
 * What the agent is taught about widgets: short server instructions, and a
 * full guide served as an MCP resource and shipped as a `SKILL.md`.
 *
 * Both are generated from what the application registered — its libraries,
 * its host actions, its limits and its own guidance — so the agent is never
 * told about a library it cannot import or an action it cannot call.
 * `scripts/generate-widget-skill.ts` writes the skill from the same source,
 * with nothing registered, for agents that load skills.
 */

import type { HostActionInfo, LibraryDeclaration } from './types';

/** What the teaching text is generated from. */
export interface WidgetTeachingInput {
    readonly libraries: readonly LibraryDeclaration[];
    readonly actions: readonly HostActionInfo[];
    readonly guidance?: string;
    readonly limits?: { readonly firstRenderTimeoutMs?: number };
    /** The URI the guide is served under, which the instructions point to. */
    readonly guideUri?: string;
}

export const WIDGET_GUIDE_URI = 'baukasten-widgets://guide';

function libraryList(libraries: readonly LibraryDeclaration[]): string {
    if (libraries.length === 0) {
        return 'None. Renderers use the DOM and plain JavaScript only, so only the dom kind works.';
    }
    return libraries
        .map(
            (library) =>
                `- \`${library.specifier}\`${library.description ? `: ${library.description}` : ''}`,
        )
        .join('\n');
}

/** Each library's own reference, where the application gave one. */
function libraryDocs(libraries: readonly LibraryDeclaration[]): string {
    return libraries
        .filter((library) => library.docs)
        .map((library) => `\n### \`${library.specifier}\`\n\n${library.docs?.trim()}\n`)
        .join('');
}

function actionList(actions: readonly HostActionInfo[]): string {
    if (actions.length === 0) return 'None.';
    return actions
        .map((action) => {
            const schema = action.inputSchema
                ? ` Arguments: \`${JSON.stringify(action.inputSchema)}\`.`
                : '';
            const ask = action.approval === 'ask' ? ' The user is asked before it runs.' : '';
            return `- \`ctx.actions.${action.name}(args)\`: ${action.description}${schema}${ask}`;
        })
        .join('\n');
}

/** The react kind needs React, its DOM client, and the runtime JSX compiles to. */
const REACT_SPECIFIERS = ['react', 'react-dom/client', 'react/jsx-runtime'];

const hasReact = (libraries: readonly LibraryDeclaration[]) =>
    REACT_SPECIFIERS.every((specifier) =>
        libraries.some((library) => library.specifier === specifier),
    );

/**
 * How long the server's instructions may be. Claude Code cuts them at 4,096
 * characters, so what matters comes first, and what an application adds
 * (its libraries' descriptions and docs, its actions' arguments) goes into
 * the guide instead. The application's guidance comes last, as the one part
 * that may be cut: it is in the guide as well.
 */
export const INSTRUCTIONS_LIMIT = 4096;

/** Names, for the instructions: what each is and takes is in the guide. */
const names = (list: readonly string[]) => list.map((name) => `\`${name}\``).join(', ');

/** The server's instructions: short, and specific to what this application offers. */
export function widgetInstructions(input: WidgetTeachingInput): string {
    const react = hasReact(input.libraries);
    const guide = input.guideUri ?? WIDGET_GUIDE_URI;
    const documented = input.libraries.filter((library) => library.docs).map((l) => l.specifier);
    const libraries =
        input.libraries.length > 0
            ? `Import only these, by name (no URLs or relative paths): ${names(input.libraries.map((library) => library.specifier))}.`
            : 'Import nothing: renderers use the DOM and plain JavaScript only.';
    const actions =
        input.actions.length > 0
            ? `\n- Host actions, called as \`ctx.actions.<name>(args)\`: ${names(input.actions.map((action) => action.name))}. What each does and takes is in the guide.`
            : '';
    return `# Widgets

You can show the user interactive widgets: small UI programs (renderers) that you write in TSX, or reuse, and that run sandboxed in the user's view. Use one when a diagram, a chart, a table to explore or a form says more than text.

Before your first renderer, read the resource ${guide}. This is a summary; the guide has what it leaves out: the \`ctx\` type, ${documented.length > 0 ? `the props of ${names(documented)}, ` : ''}the libraries${input.actions.length > 0 ? ' and host actions' : ''} of this application, the theme's CSS variables, and examples.

Tools: list_renderers and get_renderer, to reuse one before writing another; save_renderer, whose error names a compile error or an import that is not available; show_widget, which returns once the widget rendered, or its error, and with await: true waits for the user's submit and returns it; update_widget, for new data.

A renderer is one ES module with a default export, of one of two kinds:
- dom: \`export default { render(element, data, ctx) { …; return cleanup }, update?(data) {} }\`, called as methods, so \`this\` is the exported object.${
        react
            ? `
- react: \`export default function Widget({ data, ctx }) { … }\`. JSX works; import hooks from "react".`
            : `
- react: not available here, because this application does not provide react, react-dom/client and react/jsx-runtime.`
    }

Rules:
- ${libraries}${actions}
- Style with the theme's CSS variables (--bk-color-foreground, --bk-color-primary, --bk-color-border, --bk-padding-md, …), never fixed colours: the theme may be dark, light or high contrast.
- Send an answer with ctx.submit(result). In a form, handle its submit event and call event.preventDefault().
- No network unless the renderer declares the origins in connectDomains or resourceDomains and the user allows them.
- If an awaiting show_widget ends before the user submits, the widget stays, and the submit arrives later as a message.
- Errors after the first render reach you with the user's next message.${
        input.guidance ? `\n\n${input.guidance.trim()}` : ''
    }
`;
}

/** The full guide, as markdown: the MCP resource, and the body of the skill. */
export function widgetGuide(input: WidgetTeachingInput): string {
    return guide(input, hasReact(input.libraries) ? 'available' : 'absent');
}

/** The guide; `react` says whether, and how, to teach the react kind. */
function guide(input: WidgetTeachingInput, react: 'available' | 'absent' | 'maybe'): string {
    const registered = input.libraries.length > 0 || input.actions.length > 0;
    return `# Writing widget renderers

A **renderer** is one TSX module, saved with \`save_renderer\` and shown with \`show_widget\`. Every widget you show is an instance of a renderer with its own data. It runs in a sandboxed frame with its own origin: it cannot reach the host page, other widgets, cookies or storage, and the network only as declared.

## Workflow

1. \`list_renderers\` — reuse a renderer that fits; read it with \`get_renderer\` to change it.
2. \`save_renderer({ id, description, kind, source, dataSchema?, connectDomains?, resourceDomains? })\`
    - \`id\`: lower-case words joined by dashes, such as \`release-form\`. Saving under an existing id replaces that renderer.
    - \`description\`: what it shows and what data it takes, for whoever reuses it.
    - \`dataSchema\`: a JSON Schema for the data. Give one: data is then checked on every show and update, and mistakes come back as errors.
    - Compile errors and imports that are not available come back as the tool's error, with the line.
3. \`show_widget({ renderer, data, title?, await? })\` — returns \`{ widgetId, status }\` once the widget rendered, or its error with the line. \`not-displayed\` means no view showed it in time; it will render when one does.
4. \`update_widget({ widgetId, data })\` to change what a widget shows.

TypeScript types are removed, not checked: \`WidgetContext\` in the examples needs no import. Lines in errors are lines of your source.

## The dom kind

\`render\` gets an empty element to fill. \`render\` and \`update\` are called as methods of the default export, so \`this\` is that object: keep what \`update\` needs on it.

\`\`\`tsx
type Data = { items: { label: string; value: number }[] };

export default {
    render(element: HTMLElement, data: Data, ctx: WidgetContext) {
        const list = document.createElement('ul');
        element.append(list);
        const draw = (next: Data) => {
            list.replaceChildren(
                ...next.items.map((item) => {
                    const li = document.createElement('li');
                    li.textContent = \`\${item.label}: \${item.value}\`;
                    li.onclick = () => ctx.sendMessage(\`Tell me more about \${item.label}.\`);
                    return li;
                }),
            );
        };
        draw(data);
        this.draw = draw;
        return () => list.remove(); // cleanup, when the widget is torn down
    },
    // Optional: new data from update_widget. Without it, render runs again.
    update(data: Data) {
        this.draw(data);
    },
};
\`\`\`
${
    react !== 'absent'
        ? `
## The react kind
${
    react === 'maybe'
        ? `
Only where the application provides \`react\`, \`react-dom/client\` and \`react/jsx-runtime\`; its instructions say whether it does.
`
        : ''
}
The default export is a component taking \`{ data, ctx }\`. The runtime mounts it with the application's \`react-dom/client\` and re-renders it with new data.

\`\`\`tsx
import { useState } from 'react';

type Data = { question: string; options: string[] };

export default function Choice({ data, ctx }: { data: Data; ctx: WidgetContext }) {
    const [picked, setPicked] = useState<string | undefined>(ctx.getState<string>());
    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                if (picked) ctx.submit({ picked });
            }}
        >
            <p>{data.question}</p>
            {data.options.map((option) => (
                <label key={option} style={{ display: 'block' }}>
                    <input
                        type="radio"
                        name="option"
                        checked={picked === option}
                        onChange={() => {
                            setPicked(option);
                            ctx.setState(option);
                        }}
                    />{' '}
                    {option}
                </label>
            ))}
            <button type="submit" disabled={!picked}>
                Send
            </button>
        </form>
    );
}
\`\`\`
`
        : ''
}
## ctx

\`\`\`ts
interface WidgetContext {
    readonly widgetId: string;
    /** View state saved earlier, after a reload. May have been written by an older version of the renderer. */
    getState<T>(): T | undefined;
    /** Saves view state (JSON). Keep it small: a selection, a zoom level, a draft. */
    setState(state: unknown): void;
    /** Answers an awaiting show_widget; otherwise reaches the agent as a message. */
    submit(result: unknown): Promise<void>;
    /** Sends the agent a message, as the user. */
    sendMessage(text: string): Promise<void>;
    /** Puts a value in front of the agent with the user's next message. The latest wins. */
    updateContext(context: unknown): void;
    /** The host actions, by name. Each returns a promise of its result, and rejects with why it failed. */
    readonly actions: Record<string, (args: unknown) => Promise<unknown>>;
    openLink(url: string): Promise<void>;
    requestDisplayMode(mode: 'inline' | 'fullscreen'): Promise<'inline' | 'fullscreen'>;
    readonly displayMode: 'inline' | 'fullscreen';
    onDisplayModeChange(listener: (mode: 'inline' | 'fullscreen') => void): () => void;
    readonly theme: { readonly kind: 'light' | 'dark' | 'high-contrast' };
    onThemeChange(listener: () => void): () => void;
    /** Aborted when the widget is torn down. */
    readonly signal: AbortSignal;
}
\`\`\`

## Getting answers back

- **Await**: \`show_widget({ …, await: true })\` returns what \`ctx.submit(result)\` sent. Use it for forms: validate in the widget, submit once. If the call ends first (the user stopped the turn, or a timeout), the widget stays and the submit arrives later as a message that says so.
- **Messages**: \`ctx.sendMessage(text)\` starts a new turn, as if the user typed it. If you are busy, it waits until your turn ends.
- **Context**: \`ctx.updateContext(value)\` for what the user is looking at, such as the selected node. You see the latest value with the user's next message, not before.

## Forms and focus

Forms work as in any page: \`required\`, \`pattern\` and the other constraints are checked on submit, and the \`submit\` event fires once they pass. Handle it, call \`event.preventDefault()\`, and pass what was entered to \`ctx.submit\`. A form never navigates anywhere, so its \`action\` is ignored.

A widget cannot take the focus before the user clicks into it: \`autofocus\` and an early \`focus()\` do nothing, and the user may be typing in the chat.

## Styling

The frame is transparent and sized to its content, up to a height the application sets; beyond it, the frame scrolls. The body already has the host's font, font size and text colour. The host's theme is in CSS variables on the root element, and changes with it:

- text: \`--bk-color-foreground\`, \`--bk-color-foreground-muted\`, \`--bk-color-link\`
- surfaces: \`--bk-color-background\`, \`--bk-color-background-secondary\`, \`--bk-color-border\`, \`--bk-color-hover\`, \`--bk-color-focus\` (focus outlines)
- buttons: \`--bk-color-primary\` with \`--bk-color-primary-foreground\` on it, \`--bk-color-primary-hover\`; \`--bk-color-secondary\` with \`--bk-color-secondary-foreground\`
- status: \`--bk-color-danger\`, \`--bk-color-success\`, \`--bk-color-warning\`, \`--bk-color-info\`; as text on the background, their \`-text\` variants (\`--bk-color-danger-text\`); as a tinted area, their \`-fill\` variants
- type: \`--bk-font-family-sans\`, \`--bk-font-family-mono\`, \`--bk-font-size-sm\`, \`--bk-font-size-md\`, \`--bk-font-size-lg\`, \`--bk-font-weight-semibold\`
- space: \`--bk-padding-sm\`, \`--bk-padding-md\`, \`--bk-gap-sm\`, \`--bk-gap-md\`, \`--bk-radius-sm\`

Never hard-code colours: the user may have a dark or a high-contrast theme. \`ctx.theme.kind\` says which.

## Network

A renderer has no network unless it declares the origins it needs:

- \`connectDomains\`: fetch, XHR, WebSocket — \`["https://api.example.com"]\`
- \`resourceDomains\`: images, fonts, stylesheets — \`["https://*.example.com"]\`

The user is asked to allow each. Requests from the frame carry \`Origin: null\`, so a direct call works only with an API that answers \`Access-Control-Allow-Origin: *\`. Anything else, and anything that needs credentials, goes through a host action, if the application offers one. Never put secrets in a renderer or its data.

## Errors

- A compile error or an import that is not available is \`save_renderer\`'s error.
- An error in the first render is \`show_widget\`'s error, with the line in your source.
- Later errors (in \`update\`, in event handlers, unhandled rejections) reach you with the user's next message. The user sees the widget's error state.

Fix the renderer with \`save_renderer\` and show it again. Widgets already shown keep the version they loaded unless the application reloads them.

## State and versions

A renderer is saved under its id, and the latest version is what new widgets load. View state saved with \`ctx.setState\` may come back to a newer version of the renderer: check its shape and fall back to defaults.

## Performance

- Keep data small: the widget's data travels to every view that shows it.
- Import only what you use: each library is loaded into the widget's frame.
- Clean up timers and listeners in the cleanup function, or listen to \`ctx.signal\`.
${
    registered
        ? `
## This application

### Libraries

${libraryList(input.libraries)}

### Host actions

${actionList(input.actions)}
${libraryDocs(input.libraries)}`
        : ''
}${input.guidance ? `\n${input.guidance.trim()}\n` : ''}`;
}

/** Where the generated skill lives, from the repository's root. */
export const WIDGET_SKILL_PATH = 'skills/agent-widgets/SKILL.md';

/**
 * The guide as a skill, for agents that load skills: what to do with the
 * widget tools before the server's instructions are in front of them. It
 * knows no application, so it sends the agent to the instructions and the
 * guide resource for what this one registered.
 * `scripts/generate-widget-skill.ts` writes it to {@link WIDGET_SKILL_PATH}.
 */
export function widgetSkill(): string {
    const body = guide({ libraries: [], actions: [] }, 'maybe').replace(/^# .*\n\n/, '');
    return `---
name: agent-widgets
description: Use when the save_renderer and show_widget tools are available (an MCP server, usually named widgets, from a Baukasten application) and a picture, diagram, chart, table to explore or form would say more than text. TRIGGER when the user asks to visualise, diagram, chart, compare, explore or pick something, or when you need structured input from them. DO NOT TRIGGER when those tools are not available.
license: MIT
---

<!-- Generated by packages/baukasten/scripts/generate-widget-skill.ts from src/widgets/instructions.ts. Do not edit. -->

# Agent widgets

Widgets are small interactive UI programs you write in TSX and show the user in their view: a diagram of what you found, a chart of numbers, a table they can sort, a form whose answer comes back to you. They run sandboxed, in a frame of their own, and you reuse them across conversations.

Show a widget when it says more than text would, or when you need an answer with structure. Don't show one for a short answer, or for something the user will only read once.

What each application provides differs: the libraries a renderer may import, and host actions it may call. They are in the widgets server's instructions, and in its guide resource \`${WIDGET_GUIDE_URI}\`, which is this guide with them added. Read that resource before your first renderer, where you can.

${body}`;
}
