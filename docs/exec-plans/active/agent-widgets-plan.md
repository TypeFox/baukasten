# Agent widgets: plan

Status: v1 built (M0–M7), on branch `jiden/dynamic-ai-widgets`, 2026-12-21. The results of the
real-agent runs are in [§7 results](#v1-proof-results). The decisions were made in a design
session on 2026-12-18. The research and the browser spike behind them are summarised in
[§11](#11-facts-behind-the-decisions).

## 1. Goal

An agent writes small UI programs, called **renderers**, or reuses ones that were saved earlier,
and shows them as interactive **widgets**:

- inline in the chat `Transcript`;
- standalone anywhere in an application, for example a cockpit made of agent-built panels.

Widgets run sandboxed and can talk back:

- **To the agent.** Example: a validated form. The user clicks Send and the agent carries on
  with the structured data.
- **To the application.** Example: an architecture diagram. Clicking a node opens that file in
  the IDE.

Prior art:

- VS Code notebook renderers: `backLayerWebView.ts`, `webviewPreloads.ts`.
- Theia's `output-webview-internal.ts`.
- **MCP Apps**, the MCP extension for UI in sandboxed iframes. It has been stable since
  2026-01-26 and is supported by Claude, ChatGPT, VS Code Copilot and Goose.

### Glossary

| Term        | Meaning                                                                                                                |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- |
| Renderer    | An ES module written by the agent or shipped by the app, plus a manifest. Stored as TSX source and as transpiled code. |
| Widget      | One instance of a renderer, with its own data and state. It is identified by a UUID.                                   |
| Hub         | The React-free state of all widgets. It lives **beside the agent**, in an extension host or web server.                |
| View        | A page that shows widgets: the chat webview, a cockpit page. In MCP Apps terms, the view is the _Host_.                |
| Frame       | The iframe of one widget.                                                                                              |
| Runtime     | The static page inside every frame. It loads the renderer and its libraries. In MCP Apps terms, it is the _View_.      |
| Host action | An operation the application offers to widgets, such as `openFile`.                                                    |

## 2. Architecture

```
 agent ──MCP tools──▶ tool server ─┐                                 (beside the agent)
 (ACP)  MCP-over-ACP  widgets/node │
        or HTTP                    ▼
                    ┌──────────────────────────────┐
                    │ WidgetHub (widgets/hub)      │◀── attachWidgetHub(session, hub)
                    │  instances · awaits · state  │    transcript entries, prompt
                    │  RendererStore · actions     │    context, follow-up prompts
                    │  approvals · tool defs       │
                    └──────────────┬───────────────┘
                                   │ widget relay (serveWidgetHub / connectToWidgetHub)
                                   │ over an AgentRelayChannel
                    ┌──────────────▼───────────────┐
                    │ View (widgets, React)        │   chat webview / cockpit page
                    │  WidgetFrame · host bridge   │
                    │  libraries · view actions    │
                    └──────────────┬───────────────┘
                                   │ MCP Apps: JSON-RPC over postMessage
                    ┌──────────────▼───────────────┐
                    │ Frame: runtime page          │   second origin, sandbox
                    │  view bridge · import map    │   without allow-same-origin
                    │  renderer (DOM | React)      │   (opaque origin per widget)
                    └──────────────────────────────┘
```

**Layers:**

1. **Hub** (`baukasten-ui/widgets/hub`, no React). Holds widget instances, pending awaits, view
   state, the `RendererStore`, host actions, network approvals, widget context and the tool
   definitions. It is the only source of truth, so a reloaded view or a second view shows the
   same widgets.
2. **Widget relay.** Serves the hub to views: `serveWidgetHub`/`connectToWidgetHub`, with its
   own message tag, over the existing `AgentRelayChannel` abstraction. A chat sends agent and
   widget traffic over one channel. A cockpit needs only the widget relay.
3. **View** (`baukasten-ui/widgets`, React).
    - `WidgetFrame` is one sandboxed iframe plus the host half of the bridge. It works
      standalone or as the Transcript's renderer for `widget` entries.
    - `WidgetProvider` holds the view's libraries, view-side actions and display handlers.
4. **Runtime.** A static page served from a second origin. It speaks MCP Apps, applies the
   widget's CSP, builds the import map and mounts the renderer.
5. **Agent adapter.**
    - Tool definitions that need no MCP SDK.
    - A Node helper that serves any tool set over MCP-over-ACP and over loopback HTTP.
    - Applications can write other adapters, for example over ACP extension methods, against
      the same hub API.
6. **Teaching.** Generated server instructions, an authoring guide as an MCP resource, and the
   same guide as a `SKILL.md`.

### Flows

**Show a widget**

1. The agent calls `show_widget({ renderer, data })`.
2. The hub creates an instance with a new UUID, validates `data` against the renderer's schema
   if it has one, and appends a `widget` transcript entry through `attachWidgetHub`.
3. The view mounts a `WidgetFrame`.
4. The frame loads the runtime and receives the code, libraries and CSP, then the data.
5. The renderer mounts and the frame reports `rendered`, or an error.
6. `show_widget` returns `{ widgetId, status }` after the first render, or after a short timeout
   with `not-displayed`.

**Await a form**

1. `show_widget({ …, await: true })` blocks.
2. While it waits, the tool sends MCP progress notifications so the call stays alive.
3. When the user submits, `ctx.submit(result)` sends a `tools/call` from the frame. The view
   forwards it to the hub, which resolves the await, and the tool returns the result. The agent
   continues in the same turn.
4. **If the call is cancelled or times out first,** the hub marks the await `detached`. The
   widget stays where it is, and a later submit arrives as a follow-up prompt instead.

**Host action**

1. A diagram node is clicked and the renderer calls `ctx.actions.openFile({ path, line })`.
2. This is a `tools/call` to a tool the model never sees.
3. The arguments are validated against the action's schema.
4. Approval is asked if the action's policy requires it.
5. The handler runs in the view or in the hub, depending on where the app registered it.

**Follow-up prompts and context**

- `ctx.sendMessage(text)` (`ui/message`) starts a new turn. If the agent is busy, the prompt
  waits until the turn ends.
- `ctx.updateContext(value)` (`ui/update-model-context`) stores the latest context of the
  widget. It is attached to the **next** prompt as an extra content block, and shown as a chip
  on that user message.

**Renderer edited**

- The store always serves the latest version.
- Each `WidgetFrame` follows the update policy the app chose: `keep`, `notify` (a refresh icon)
  or `reload`. On reload the app decides whether view state is kept or discarded.
- A chat defaults to `keep`.

## 3. Decisions

| #   | Topic                      | Decision                                                                                                                                                                                                           | Why                                                                                                                                                                   |
| --- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Topology                   | One iframe per widget. No shared back-layer webview.                                                                                                                                                               | A chat holds tens of widgets, not hundreds. VS Code chat and MCP Apps both use one webview per output. A back layer would have to track the Transcript's virtualiser. |
| D2  | Wire protocol              | MCP Apps between the view and the frame.                                                                                                                                                                           | It is an open standard and already covers tool calls, chat messages, model context, links, sizing, theming and display modes.                                         |
| D3  | Trust                      | Widget code is untrusted. A renderer declares the domains it needs; the app approves them, per renderer and domain, through the approval flow. Authenticated APIs go through a proxy action that adds credentials. | Agent-written code. Secrets must never enter it.                                                                                                                      |
| D4  | Agent channel              | An adapter layer. The default adapter is MCP tools served by the app.                                                                                                                                              | Any agent calls tools from servers the client provides. Off-the-shelf agents never send ACP extension methods.                                                        |
| D5  | Building block             | Agent-written code. Apps can also ship pregenerated renderers. No built-in renderers in v1.                                                                                                                        |                                                                                                                                                                       |
| D6  | Storage                    | A `RendererStore` interface supplied by the app: memory in the browser, files in Node.                                                                                                                             | Lets renderers be reused across sessions and reviewed in git.                                                                                                         |
| D7  | Instances                  | Each has a UUID. A renderer opts in to keeping state with `setState`/`getState`; losing a diagram's zoom or selection is acceptable.                                                                               | Same model as VS Code's webview state.                                                                                                                                |
| D8  | Results to the agent       | Await (blocking tool), follow-up prompt, and context update.                                                                                                                                                       |                                                                                                                                                                       |
| D9  | Hub placement              | A standalone, React-free `WidgetHub` beside the agent. An `AgentSession` can be attached to it.                                                                                                                    | A cockpit works without an agent session, and widgets survive a view reload.                                                                                          |
| D10 | Transcript                 | Each widget is its own entry of kind `widget`, keyed by its UUID and appended when `show_widget` starts.                                                                                                           | An await has no tool result until submit. An MCP call over loopback HTTP can't be reliably linked to its ACP `toolCallId`.                                            |
| D11 | Host actions               | Registered by the app with a JSON Schema. Called as tools the model doesn't see. The app decides per action whether the handler runs in the view or the hub, and whether it needs approval.                        | Typed and discoverable by the agent, and each action can be gated.                                                                                                    |
| D12 | Libraries                  | Import map with bare specifiers. Libraries load only when a renderer imports them.                                                                                                                                 | Agents write ordinary `import` statements.                                                                                                                            |
| D13 | Language                   | TSX, transpiled with sucrase when saved. No type-check.                                                                                                                                                            | Agents write TSX best. Syntax errors reach the agent at save time.                                                                                                    |
| D14 | Renderer contract          | Two kinds, declared in the manifest: `dom` (`render(element, data, ctx)` with an optional `update`) and `react` (a component taking `{ data, ctx }`).                                                              |                                                                                                                                                                       |
| D15 | Versioning                 | Always the latest version.                                                                                                                                                                                         | Simple. Renderers must cope with view state written by an older version.                                                                                              |
| D16 | Await vs timeouts          | Await with progress keepalives. Fall back to a follow-up prompt when the call ends first.                                                                                                                          | Codex and Goose stop at 5 min, Gemini CLI at 10 min, Cursor CLI at 60 s. See §11.                                                                                     |
| D17 | Renderer updates on screen | The app decides per `WidgetFrame`: `keep`, `notify` or `reload` (keeping or discarding state).                                                                                                                     | A chat shouldn't change underneath the user. A cockpit may want live updates.                                                                                         |
| D18 | Errors                     | Transpile errors are `save_renderer`'s error. A first-render error is `show_widget`'s error. Later errors are queued for the agent's next turn. The user sees an error state in the frame.                         | The agent can fix its own renderers.                                                                                                                                  |
| D19 | Data schema                | Optional. When a renderer has one, data is validated on show and on update.                                                                                                                                        |                                                                                                                                                                       |
| D20 | Hosting                    | The runtime page is served from a **separate origin**.                                                                                                                                                             | Each widget gets its own CSP, which may be looser than the host's. This also follows MCP Apps' framing model.                                                         |
| D21 | Isolation                  | Sandbox `allow-scripts` without `allow-same-origin`, so every widget has its own opaque origin.                                                                                                                    | Same-origin sibling frames could reach each other's DOM through `parent.frames`.                                                                                      |
| D22 | Serving                    | Static runtime files with a strict base CSP header. The runtime inserts a per-widget meta CSP, which can only tighten. A Node helper serves the files.                                                             | Any static second origin works, including a CDN.                                                                                                                      |
| D23 | Default libraries          | None, and no presets. Apps map each specifier themselves.                                                                                                                                                          |                                                                                                                                                                       |
| D24 | Library delivery           | Per library, either a URL the frame imports, or a loader the view calls once and posts into frames as a `Blob`.                                                                                                    | Chrome doesn't cache opaque frames. The loader path doesn't depend on caching.                                                                                        |
| D25 | Context delivery           | The latest context of each widget is attached to the next prompt, up to a size limit the app sets.                                                                                                                 | Neither ACP nor MCP can push context into the agent between turns.                                                                                                    |
| D26 | Agent tools                | `list_renderers`, `get_renderer`, `save_renderer`, `show_widget`, `update_widget`.                                                                                                                                 |                                                                                                                                                                       |
| D27 | Display                    | Inline at content height up to an app-set maximum, scrolling inside beyond it. Fullscreen on request; the app maps it to a modal by default, or to an editor tab. No picture-in-picture.                           |                                                                                                                                                                       |
| D28 | Teaching                   | Generated server instructions, plus the guide as an MCP resource, plus the same guide as a `SKILL.md`. Apps can add their own guidance.                                                                            |                                                                                                                                                                       |
| D29 | Hub to view                | Its own relay over the same channel abstraction.                                                                                                                                                                   |                                                                                                                                                                       |
| D30 | MCP Apps code              | Our own implementation of both sides, plus a conformance test against `@modelcontextprotocol/ext-apps`, which is a devDependency only.                                                                             | Same pattern as the ACP adapter. Apps get no extra runtime dependencies.                                                                                              |
| D31 | Adapter form               | SDK-free tool definitions with a call handler, plus a Node helper that serves any tool set over MCP-over-ACP and loopback HTTP.                                                                                    | Generalises what the signalium example builds by hand.                                                                                                                |
| D32 | Location                   | A new `widgets` family of entries. The agent layer stays unaware of widgets and gains only generic hooks.                                                                                                          | A cockpit doesn't need to import from `agent`.                                                                                                                        |
| D33 | v1 scope                   | The core only, without the extras listed in §10.                                                                                                                                                                   |                                                                                                                                                                       |
| D34 | v1 proof                   | The `agent-web` example, plus Storybook stories.                                                                                                                                                                   | It already runs the real agent components against `claude-agent-acp` over a WebSocket relay.                                                                          |

## 4. Detailed design

The type and API sketches below are illustrative. Names may change during implementation.

### 4.1 Renderers and the store

```ts
interface RendererManifest {
    readonly id: string; // stable, agent-chosen, e.g. 'arch-diagram'
    readonly description: string; // what it shows and what data it takes
    readonly kind: 'dom' | 'react';
    readonly dataSchema?: JsonSchema; // optional (D19)
    readonly connectDomains?: readonly string[]; // network it needs (D3)
    readonly resourceDomains?: readonly string[]; // images, fonts, styles from the web
    readonly imports: readonly string[]; // bare specifiers, read from the code at save
    readonly origin: 'app' | 'agent';
    readonly updatedAt: string;
}

interface RendererStore {
    list(): Promise<readonly RendererManifest[]>;
    get(
        id: string,
    ): Promise<{ manifest: RendererManifest; source: string; code: string } | undefined>;
    put(input: SaveRendererInput): Promise<RendererManifest>; // throws a TranspileError
    onDidChange(listener: (id: string) => void): () => void; // drives D17
}
```

- **Saving:** `put` transpiles the TSX with sucrase, reads the static `import` specifiers into
  `manifest.imports`, rejects specifiers that no registered library provides, and stores
  `source` and `code`.
- **Implementations:**
    - `createMemoryRendererStore()` in `widgets/hub`.
    - `createFileRendererStore(dir)` in `widgets/node`, laid out as
      `<dir>/<id>/manifest.json`, `index.tsx` and `index.js`.
    - `combineRendererStores(appStore, agentStore)`. App renderers are read-only and their
      `origin` is `'app'`.

### 4.2 Hub

```ts
const hub = createWidgetHub({
    store, // RendererStore
    libraries, // LibraryDeclaration[]: specifier, description, imports (D23)
    actions, // HostActionDeclaration[]: name, description, schema, where, approval
    approve, // (request: WidgetApprovalRequest) => Promise<ApprovalDecision>
    guidance, // app text appended to instructions and the guide (D28)
    limits: { contextBytes, firstRenderTimeoutMs, keepaliveMs },
});

attachWidgetHub(session, hub); // transcript entries, prompt context, follow-ups
serveWidgetHub(hub, channel); // to views (D29)
const tools = widgetTools(hub); // { definitions, instructions, call(name, args, { signal, progress }) }
```

**Instance state:**

```ts
interface WidgetInstance {
    readonly id: WidgetId; // UUID; structural brand { readonly __brand: 'WidgetId' }
    readonly rendererId: string;
    readonly title?: string;
    readonly data: unknown;
    readonly viewState?: unknown; // from ctx.setState
    readonly context?: unknown; // from ctx.updateContext; consumed by the next prompt
    readonly status: 'pending' | 'rendered' | 'error' | 'closed';
    readonly error?: WidgetError;
    readonly await?: 'waiting' | 'detached' | 'resolved';
}
```

Like `agentSessionReducer`, the hub changes this state only through a pure reducer. The relay
sends the whole state once, then every update.

**Approvals:**

- `approve` is the hub's only gate. It covers network domains (D3) and host actions whose policy
  asks (D11).
- In a chat, `attachWidgetHub` wires it to `withAppApprovals`, so requests appear in the
  transcript, and to `createPermissionMemory`, so "always allow" is remembered per renderer and
  domain, or per action.
- A cockpit supplies its own `approve`.

**Lifetime:** an instance lives as long as the hub process, the same way transcripts do today.
Renderers persist through the store.

### 4.3 Agent tools (D26)

```
list_renderers()              -> [{ id, description, kind, dataSchema?, domains, origin }]
get_renderer(id)              -> { manifest, source }
save_renderer({ id, description, kind, source, dataSchema?, connectDomains?, resourceDomains? })
                              -> manifest | transpile/import errors
show_widget({ renderer, data, title?, await? })
                              -> { widgetId, status: 'rendered' | 'not-displayed' | 'error',
                                   error?, result? }
update_widget({ widgetId, data }) -> { status }
```

- `widgetTools(hub)` returns the definitions, the generated server instructions and
  `call(name, args, { signal, progress })`.
- **`show_widget` and the first render:** it waits up to `firstRenderTimeoutMs` for a `rendered`
  or `error` report from any view. If no view mounts the widget in time, it returns
  `not-displayed`.
- **With `await: true`:** it then blocks.
    - It calls `progress()` every `keepaliveMs`.
    - It returns `result` on submit.
    - If `signal` aborts (MCP cancellation, `$/cancel_request`, or a closed HTTP stream), the
      await becomes `detached` (D16).
- **Errors** return as tool errors with the message and stack, and the renderer source line
  where available.

### 4.4 Runtime and the renderer contract (D14)

```tsx
// kind: 'dom'
export default {
    render(element: HTMLElement, data: Data, ctx: WidgetContext) {
        element.textContent = data.title;
        return () => {
            /* cleanup */
        };
    },
    update(data: Data) {
        /* optional; otherwise render runs again */
    },
};

// kind: 'react'  (only offered when the app registered react and react-dom/client)
import { Button } from 'baukasten-ui/core';
export default function Widget({ data, ctx }: { data: Data; ctx: WidgetContext }) {
    return <Button onClick={() => ctx.submit({ ok: true })}>{data.title}</Button>;
}
```

```ts
interface WidgetContext {
    readonly widgetId: string;
    getState<T>(): T | undefined; // restored after reload; may be from an older version
    setState(state: unknown): void; // JSON; kept in the hub
    submit(result: unknown): Promise<void>; // resolves an await, otherwise a follow-up prompt
    sendMessage(text: string): Promise<void>; // follow-up prompt
    updateContext(context: unknown): void; // attached to the next prompt
    readonly actions: Record<string, (args: unknown) => Promise<unknown>>; // host actions
    openLink(url: string): Promise<void>;
    requestDisplayMode(mode: 'inline' | 'fullscreen'): Promise<'inline' | 'fullscreen'>;
    readonly theme: { readonly kind: 'light' | 'dark' | 'high-contrast' };
    onThemeChange(listener: () => void): () => void;
    readonly signal: AbortSignal; // aborted on teardown
}
```

**Runtime boot:**

1. The page loads with its static base CSP.
2. It runs the `ui/initialize` handshake.
3. It receives the renderer's code, its library set and its CSP.
4. It inserts the per-widget meta CSP.
5. It inserts the import map. Each specifier maps to a URL or to a `blob:` URL made from a posted
   `Blob`.
6. It imports the renderer and mounts it with the initial data.
7. It reports its size with a `ResizeObserver`, and reports errors from `render`/`update`,
   `window.onerror` and `unhandledrejection`.

The React kind is mounted by the runtime with the app's `react-dom/client`.

### 4.5 Protocol: MCP Apps mapping (D2, D30)

| Need                              | MCP Apps                                                                                            | Direction    |
| --------------------------------- | --------------------------------------------------------------------------------------------------- | ------------ |
| Handshake, host context           | `ui/initialize`, `ui/notifications/initialized`                                                     | frame ⇄ view |
| Renderer code, libraries, CSP     | _open_: a namespaced notification modelled on `ui/notifications/sandbox-resource-ready`             | view → frame |
| Initial data                      | `ui/notifications/tool-input`                                                                       | view → frame |
| Data update (`update_widget`)     | _open_: repeat `tool-input`, or a namespaced notification                                           | view → frame |
| Submit, host actions, proxy fetch | `tools/call` to tools the model doesn't see                                                         | frame → view |
| Follow-up prompt                  | `ui/message`                                                                                        | frame → view |
| Context                           | `ui/update-model-context`                                                                           | frame → view |
| View state                        | `ui/set-view-state` (**draft spec**) and `hostContext.viewState`                                    | both         |
| Size                              | `ui/notifications/size-changed`                                                                     | frame → view |
| Theme                             | `hostContext.styles.variables` (the `--bk-*` variables) and `ui/notifications/host-context-changed` | view → frame |
| Fullscreen                        | `ui/request-display-mode`                                                                           | frame → view |
| Links                             | `ui/open-link`                                                                                      | frame → view |
| Errors and logs                   | `notifications/message`                                                                             | frame → view |
| Await withdrawn                   | `ui/notifications/tool-cancelled`                                                                   | view → frame |
| Teardown                          | `ui/resource-teardown`                                                                              | view → frame |

- **Spec version:** the conformance test pins the stable spec (2026-01-26) plus the draft
  methods we use (view state).
- **Message checks:** the host bridge accepts a message only when
  `event.source === iframe.contentWindow`. An opaque frame's origin is `'null'`, so posts to it
  use `'*'`, and messages to a frame must never carry secrets.

### 4.6 WidgetFrame (view)

```tsx
<WidgetProvider hub={relayedHub} libraries={libraryLoaders} actions={viewActions}
                runtimeUrl="https://widgets.example/index.html"
                onDisplayMode={(widgetId, mode) => …}>
    <WidgetFrame widgetId={id} maxHeight={480} onRendererChange="keep" />
</WidgetProvider>
```

- **Update policy:** `onRendererChange: 'keep' | 'notify' | 'reload'`, plus
  `reloadState: 'keep' | 'discard'` (D17).
- **Sizing:**
    - The frame starts at a reserved height: the last known height of that widget, kept in the
      hub.
    - It then follows `size-changed` up to `maxHeight`, scrolling inside beyond that.
- **Focus and keys:**
    - Focus sinks before and after the frame let Tab leave it.
    - Key presses not handled inside the frame are forwarded so the host's shortcuts still work.
    - Focus and blur of the frame are reported.
- **Wheel:** scrolling that the widget doesn't use is passed to the surrounding scroller.
- **Pointer:** `pointer-events: none` on the frame while the host drags or resizes.
- **Theme:** the `--bk-*` variables are forwarded at initialisation and again on every change.

### 4.7 Transcript and session integration (D10, D32)

- **Entries:** `attachWidgetHub` dispatches `agent/custom { kind: 'widget', id: widgetId, data: { widgetId } }`
  when `show_widget` starts. That action already exists, and an id makes it replace the entry
  in place.
- **Rendering:** apps register `widgetEntryRenderer()` from `baukasten-ui/widgets` in
  `TranscriptRenderers.custom`.
- **Tool-call cards:** a `toolBody` helper shows the cards of the widget tools in compact form.
- **Generic change to `Transcript`:** a `keepMounted?: (entry) => boolean` prop, implemented
  with `@tanstack/react-virtual`'s `rangeExtractor`. Widget rows then keep their iframe while
  scrolled out of the window (the threshold is 80 rows). Rows after a checkpoint stay `inert`,
  widgets included.
- **Generic change to `AgentSession`:** a prompt-context hook that lets a service contribute
  content blocks to the next outgoing prompt and mark them consumed. The agent layer gets no
  widget-specific code.
- **Follow-up prompts:** `attachWidgetHub` sends them through `session.send` and queues them
  while a turn is open. They are shown as user messages marked as coming from the widget.

### 4.8 Security model (D3, D20–D22)

- **Frame:** `<iframe sandbox="allow-scripts" allow="" src="<runtime origin>/index.html">`.
  Every widget gets a fresh opaque origin. It can't reach the host page, the other widgets, or
  storage.
- **Host page CSP:** `frame-src <runtime origin>`.
- **Runtime base CSP**, sent as a header by the serving helper:
    - `default-src 'none'`
    - `script-src 'unsafe-inline' blob: <library origins>`
    - `style-src 'unsafe-inline' blob: <library origins>`
    - `img-src data: blob:`
    - `font-src data: blob: <library origins>`
    - `connect-src <ceiling set by the app>`
- **Why `'unsafe-inline'`:** the runtime inserts its import map at run time, and an import map
  counts as an inline script. Allowing inline scripts gives a widget nothing it doesn't already
  have, since it runs arbitrary JS anyway. **Don't use nonces:** in the spike, `import()`
  inherited the nonce and could load code from any host, bypassing the host lists.
- **Per-widget meta CSP:** inserted before any widget code runs. It narrows `connect-src` and
  the resource directives to the domains approved for this renderer. A meta CSP can only
  tighten, so the code can't loosen it.
- **Network from the frame:**
    - Requests carry `Origin: null`. Direct calls work only against APIs that send
      `Access-Control-Allow-Origin: *` or `null`.
    - Everything else, and every authenticated API, goes through a proxy action.
    - `proxyFetchAction({ allow, headers })` in `widgets/node` runs in the hub, where the
      credentials are.
- **Host actions:** arguments are validated against the action's schema, the action's approval
  policy is applied, and a frame can only call actions the app registered.
- **Agent code** never runs on the host's origin.

### 4.9 Hosting recipes

| Environment         | Runtime origin                                                                                               | Notes                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Browser (agent-web) | `serveWidgetRuntime()` on a second port, or any static host                                                  | Use loaders for the libraries: Chrome doesn't cache opaque frames.               |
| Storybook           | `127.0.0.1:6006` while Storybook runs on `localhost:6006`                                                    | Different host means a different origin, so no second server is needed.          |
| VS Code (deferred)  | A loopback server in the extension, exposed through `vscode.env.asExternalUri` for Remote-SSH and Codespaces | Webview CSP `frame-src` set to that URI. VS Code for the Web needs a hosted URL. |
| Theia (deferred)    | A backend route or virtual host                                                                              | Main window or plugin webview.                                                   |

`serveWidgetRuntime()` provides a request handler for existing servers, and a standalone
loopback server. It serves the runtime files with the base CSP header, and the app's library
files with `Access-Control-Allow-Origin: *`.

### 4.10 Teaching the agent (D28)

- **Server instructions:** short, and generated from what the app registered. They cover:
    - what widgets are, and the five tools;
    - the available libraries, with descriptions;
    - the host actions, with their schemas;
    - the two kinds;
    - that there is no network unless declared, and that requests carry `Origin: null`;
    - how await and the fallback behave;
    - that renderers must cope with old view state.
- **Guide:** an MCP resource with the full `ctx` API, DOM and React examples, state, errors,
  CSP declarations and performance notes.
- **Skill:** `skills/agent-widgets/SKILL.md`, generated from the same source by a build step,
  for agents that support skills. It links to the guide.
- **App guidance:** text an app supplies is appended to both the instructions and the guide.

## 5. Packaging

| Entry                            | Contents                                                                                                                                                                                         | Runs in                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| `baukasten-ui/widgets`           | `WidgetFrame`, `WidgetProvider`, `widgetEntryRenderer`, `useWidgetHub`, and the host side of the bridge                                                                                          | Browser (React)                             |
| `baukasten-ui/widgets/hub`       | `createWidgetHub`, the stores' interface and memory store, the relay, `widgetTools`, `attachWidgetHub`, transpiling, schema validation, the MCP Apps types, and a mock hub for stories and tests | Browser and Node, without React or `node:*` |
| `baukasten-ui/widgets/node`      | `serveWidgetRuntime`, `createFileRendererStore`, `serveTools` (MCP-over-ACP and loopback HTTP), `proxyFetchAction`                                                                               | Node only                                   |
| `baukasten-ui/widgets/runtime/*` | Static files: `index.html` and the runtime bundle                                                                                                                                                | Served by the app                           |

**Dependencies:**

- `sucrase` becomes an optional peer dependency of `widgets/hub`, the way
  `@tanstack/react-table` is for `data-table`.
- `@modelcontextprotocol/sdk` becomes an optional peer of `widgets/node`, for the HTTP transport
  only.
- `@modelcontextprotocol/ext-apps` is a devDependency, used for the conformance test.
- A JSON Schema validator still has to be picked. It should be small and work in browser and
  Node.

**Build and checks:**

- New entries go into `vite.config.ts` and `exports`. The runtime is a separate Vite build that
  writes `dist/widget-runtime/`.
- `check:node-imports` will allow `widgets-node`.
- A new React-free check for `widgets-hub`: generalise `check-session-entry.ts`.
- `check:package-types` covers the new exports.
- Brands shared between entries stay structural, so `check:consumer-types` passes.
- `npm test` runs the MCP Apps conformance check alongside `check:protocol`.

**Docs:** CLAUDE.md gets a "Widgets" section, and the node-import rule extends to
`src/widgets/node/`. Website pages come after v1.

Source lives in `packages/baukasten/src/widgets/` (`hub.ts`, `index.ts`, `node/`, `runtime/`).

## 6. Milestones

| #   | Milestone                                                                                                                                                        | Done when                                                                                                                           |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| M0  | Spikes (§8)                                                                                                                                                      | Every spike has a recorded result. If a spike fails, the affected decision is revisited before M2.                                  |
| M1  | Hub core: types, reducer, memory store, transpiling, schema validation, approvals, actions, prompt context, relay, `widgetTools`, mock hub                       | Unit tests cover show, update, await (resolved, detached, then a follow-up), errors, approvals, relay round-trip and JSON safety.   |
| M2  | Runtime and protocol: MCP Apps types and conformance test, runtime page build, host bridge                                                                       | Browser tests: boot, CSP enforced (a blocked fetch), import map with URL and Blob libraries, size reports, error reports, teardown. |
| M3  | View: `WidgetFrame`, `WidgetProvider`, update policy, display modes, focus, keys, wheel, theme; `Transcript.keepMounted`; the `AgentSession` prompt-context hook | Stories (Interactive first, Showcase last) with a mock hub. Existing Transcript and session tests still pass.                       |
| M4  | Node: `serveWidgetRuntime`, `createFileRendererStore`, `serveTools`, `proxyFetchAction`                                                                          | `spawnAcpAgent` test with the fake agent calling the widget tools over MCP-over-ACP. HTTP transport test.                           |
| M5  | Teaching: instruction generator, guide resource, generated `SKILL.md`                                                                                            | A real agent builds and shows a working widget from the instructions alone.                                                         |
| M6  | agent-web proof (§7)                                                                                                                                             | Both demo flows work end to end with `claude-agent-acp`.                                                                            |
| M7  | Docs: CLAUDE.md, README of the example                                                                                                                           |                                                                                                                                     |

## 7. v1 proof: the agent-web example

The example already runs `Transcript`, `Composer`, `Approval`, `InputRequired` and `DiffReview`.
Its `server.mjs` runs `claude-agent-acp` through `createAcpAgent`, keeps the session there, and
serves it over a WebSocket.

**Additions to `server.mjs`:**

- `createWidgetHub` with `createFileRendererStore(<AGENT_CWD>/.baukasten/renderers)`.
- `attachWidgetHub(session, hub)`.
- The widget relay on the same socket.
- The widget tools through `mcpServers`. `createAcpAgent` takes them, since
  `CreateAcpAgentOptions` extends `SpawnAcpAgentOptions`.
- `serveWidgetRuntime` on a second port (e.g. 3102).
- A hub action `readFile`, limited to `AGENT_CWD`.

**Libraries:** the example builds its own ESM bundles of `react`, `react-dom/client`,
`baukasten-ui/core` and a diagram library (to be chosen). There are no presets (D23). The page
delivers them as loaders.

**Page:**

- The Transcript gets `custom: { widget: widgetEntryRenderer() }` and `keepMounted` for widget
  entries.
- A `WidgetProvider` with a view action `openFile` that shows the file in a `Drawer`. There is
  no IDE in the browser.
- Fullscreen maps to a `Modal`.

**Demo prompts:**

- "Draw the architecture of this project as a diagram; clicking a node opens the file."
- "Ask me for the release details with a validated form and wait for my answer."

**Plus:** Storybook stories for `WidgetFrame` that use the mock hub, with the runtime served on
`127.0.0.1`.

### v1 proof results

Run on 2026-12-21 with `@agentclientprotocol/claude-agent-acp@0.90.0`, against a copy of
`src/widgets` as the project, in Chromium driven by Playwright. Permission requests were
declined, never approved; the agent was asked to use its file tools and not the shell.

1. **Architecture diagram: passed.** The agent read the code and saved a React renderer
   (`architecture-diagram`) with `@xyflow/react` and `elkjs`: five groups, the edges between
   them, and a fullscreen button. Clicking a file node invoked the view action `openFile`, which
   called the hub action `readFile` and opened `src/node/fileStore.ts` in the drawer.
2. **Release form: passed**, after one fix. The first run found that a frame sandboxed without
   `allow-forms` never fires `submit` and never validates. `WIDGET_SANDBOX` now adds it, with
   `form-action 'none'` still in the CSP, and a browser test fails without it. The agent then
   built a form with its own validation (semver that fits the channel, a date not in the past,
   notes long enough, "breaking" mentioned when breaking is ticked) and showed it with
   `await: true`. An empty submit and a contradictory one were refused in the frame. A valid
   one, sent from a second view of the same session, resolved the await, and the agent reported
   the values.

Seen on the way, not fixed:

- A form's values are the renderer's own state, so a second view shows the form empty, and the
  first view still shows its last state after another view's submit resolved the await. A
  widget is not told that its await is over.
- The runtime gives the body no padding, so a renderer that adds none touches the frame's edge.
- `ProtocolLog.css.ts` and `ToolPicker.css.ts` use `var(--bk-font-family)`, which does not
  exist (this predates the widgets work).

## 8. Spikes (M0)

1. **A meta CSP inserted at run time is enforced** in Chromium and in Electron.
    - Pass: after the runtime inserts it, a fetch to a domain that wasn't approved is blocked,
      and widget code can't remove or loosen it.
    - D22 depends on this. If it fails, the serving helper has to send per-widget CSP headers
      instead.
2. **The runtime page from a second origin, in an opaque frame,** with the base CSP and an import
   map built at run time.
    - Pass: a React renderer mounts with libraries delivered by URL and by Blob.
    - Measure the boot time per widget in Chrome for about 1.5 MB of libraries.
3. **Await with `claude-agent-acp`:**
    - Our MCP-over-ACP server is re-exposed to Claude Code as loopback HTTP, with a 60 s limit to
      start responding and a 5-minute idle limit.
    - Check whether calls carry a `progressToken`, and whether progress notifications (and the
      bridge's 15 s keepalive comments) reset the idle limit.
    - Pass: a call blocked for more than 10 minutes resolves, or the fallback to a follow-up
      prompt fires cleanly.

Already settled: `createAcpAgent` accepts `mcpServers`
(`src/agent/acp/node/agent.ts:29`).

### Spike results

1. **Passed** (2026-12-21) in Chrome for Testing 160 (headless shell) and Electron 45.5
   (Chrome 156), with Playwright. The runtime page was served from `127.0.0.1` with a header CSP
   whose `connect-src` allowed both origins, in a `sandbox="allow-scripts"` frame of a page on
   `localhost`. After the page inserted
   `<meta http-equiv="Content-Security-Policy" content="connect-src http://localhost:…">`, a fetch
   to `127.0.0.1` was blocked and one to `localhost` went through. Removing the meta element and
   inserting a looser one (`connect-src *`) both left the block in place. In the same frame, a
   `'self'` script from the runtime's own origin loaded, and an import map inserted at run time
   resolved a bare specifier to a `blob:` module made in the frame.
2. **Passed** (2026-12-21) in Chrome for Testing 160, in `src/widgets/runtime.browser.test.ts`:
   from creating the frame to the hub's `rendered`, with a 1.5 MB library posted as a Blob,
   23 ms for the first widget (it loads the library once) and 13 ms for each later one, with the
   runtime and libraries on a local server. React (`react-dom/client`, 283 kB) loads by URL from
   the runtime's origin. CommonJS packages bundle with Vite's `esmExternalRequirePlugin`, so a
   `require` of a shared library becomes an import the import map resolves.
3. **Passed** (2026-12-21) with `@agentclientprotocol/claude-agent-acp@0.90.0`. It advertises
   `mcpCapabilities: { http: true, sse: true }` and not `acp`, so `serveTools` served it on
   loopback HTTP (MCP-over-ACP is covered by the fake agent alone). Each call carries a
   `progressToken`. Asked only to show a colour picker and report the pick, it read the guide
   resource unprompted, listed renderers, saved a dom renderer that styles with the tokens and
   has a `dataSchema`, and showed it with `await: true`. The view submitted after 100 s; with
   progress every 20 s the call stayed open past the 60 s limit, returned the submit as its
   result, and the agent answered "You picked teal." No follow-up prompt was needed.
   A second run held the await for 11 minutes (660 s) before the view submitted: the call
   stayed open on the keepalives alone and returned the submit as its result, so the follow-up
   fallback is only needed when the turn really ends first.
   Found on the way: the guide taught `--bk-font-family`, which does not exist (the token is
   `--bk-font-family-sans`), and the runtime page used it for the body's font, so frames fell
   back to `system-ui`. Both fixed in M5, with a test that every variable taught reaches the
   frame.

## 9. Open questions (to settle during implementation)

- How data updates travel (§4.5): a repeated `tool-input`, or a namespaced notification. Check
  the spec text for whether `tool-input` may be sent more than once.
- The shape and name of the notification that delivers renderer code, libraries and CSP.
- Library dependency closure: a declaration lists the specifiers it imports, such as
  `baukasten-ui/core → react`, so that only what a renderer needs is delivered.
- Which JSON Schema validator to use.
- How a follow-up prompt from a widget looks in the transcript.
- Which diagram library the example uses.
- MCP Apps device permissions (clipboard, camera…): none in v1. Revisit when needed.
- Found in M2: a sandboxed frame may still navigate itself (`location = …`), and no CSP
  directive stops it (`navigate-to` never shipped), so a widget could carry data out in a URL.
  MCP Apps hosts share this limit. `WidgetFrame` should at least notice: a second `load` of the
  frame that the view did not cause means the widget left the runtime; show an error and stop
  talking to it. Done in M3: the bridge reports it as a runtime error and the frame is removed.
- Found in M3 (Chromium 160, Playwright): Tab moves into a sandboxed frame of another origin and
  out of it again, and Shift+Tab back, with no help, so the focus sinks of §4.6 were not built.
  A wheel over a frame whose content doesn't scroll already scrolls the page around it, so
  there is no wheel forwarding either. The host gets no focus event when focus enters such a
  frame, so the runtime reports focus (`baukasten/focus`) and the card draws the ring.
- Fullscreen in a modal is a second frame of the same widget, started from its saved view
  state: moving an iframe in the DOM reloads it anyway. The inline frame shows where it went.

## 10. Deferred (not in v1)

- Showing third-party MCP Apps from servers the app is a client of, inside their tool-call
  cards. This needs `_meta` and `ui://` support in the MCP adapter.
- Advertising our widgets as MCP Apps `ui://` resources so they appear in other hosts (Claude
  Desktop, VS Code Copilot). Those hosts expect MCP Apps' own framing.
- A cockpit layout component where the agent arranges widgets itself.
- An ACP-extension adapter as a second worked example.
- Built-in renderers, such as a JSON Schema form.
- Persisting widget instances across process restarts. This would come together with session
  persistence.
- A shared back-layer host for very many widgets. Since the renderer contract doesn't depend on
  topology, it can be added later if measurements call for it.
- VS Code and Theia examples.

## 11. Facts behind the decisions

Researched 2026-12-18.

**Existing baukasten agent layer**

- The Transcript is extended through a registry rather than a switch.
    - `TranscriptRenderers.custom` (`src/agent/renderers.tsx:47-68`) and the `agent/custom` action
      (`src/agent/transcript.ts:626-654`), which replaces an entry in place when given an id.
    - The Transcript virtualises above 80 rows with `@tanstack/react-virtual` and an overscan of 8. Rows outside the window unmount (`Transcript.tsx:247,267,284`).
- `AgentConnection` has only two requests that wait for an answer: approval and input. There is
  no generic custom channel.
    - Input supports `form`, with a flat schema, and `url`.
    - The relay's request map is closed but can be extended without a version bump
      (`relay.ts:25-32`).
    - `AgentServices` is closed to five services.
- `spawnAcpAgent` supports MCP servers supplied by the app (`spawn.ts:89-99,381-394`): http,
  sse, stdio, and `{ type: 'acp' }`, which is MCP over the ACP connection.
- The signalium example already hosts MCP tools over ACP and over loopback HTTP. Its patch view
  sends `RevealDeclaration` when a node is clicked; that is the closest prior art in the repo.
- `createAcpConnection` ignores ACP extension methods and drops `_meta`. Our ACP mapping keeps
  only text from message chunks.

**Notebook and chat renderer hosts**

- **VS Code notebooks:** one back-layer webview per editor.
    - It sits at `top: -5000px` behind the virtualised list.
    - Its height protocol is `dimension` → relayout → `ack-dimension`.
    - Renderers are loaded with dynamic `import()` of resource URLs, and shared code is preloaded
      as globals.
- **VS Code chat and MCP Apps:** one webview per output, sized by the intrinsic content size.
    - Wheel events are delegated to the chat list.
    - The MCP App host builds the CSP from `_meta.ui.csp`.
- **Theia:** one iframe per notebook editor, behind the cell list. The local checkout (1.78)'s
  `mcp-app-frame.tsx` is not the MCP Apps standard. It uses a srcDoc iframe and a custom resize
  message, and it has a CSP injection bug with `<head lang=…>`.
- **Renderer messaging in VS Code** is per renderer and fire-and-forget. Per-instance addressing
  and request/response have to be added on top; MCP Apps has both.

**Protocols**

- **MCP Apps** (SEP-1865, [ext-apps](https://github.com/modelcontextprotocol/ext-apps)): stable
  spec 2026-01-26, with a draft that adds view state.
    - The UI is a `text/html;profile=mcp-app` resource at `ui://`, linked from a tool through
      `_meta.ui.resourceUri`.
    - Messages are JSON-RPC over `postMessage`.
    - The stable spec requires web hosts to use a sandbox proxy on a different origin with
      `allow-scripts allow-same-origin`. The draft drops the particular framing mechanism but keeps
      the different origin and a CSP delivered by header.
    - The View SDK doesn't care how deep it is nested. Its `AppBridge` accepts `null` in place of a
      client.
- **ACP:** no UI concept.
    - Extension methods start with `_`, and custom data goes in `_meta`.
    - Elicitation is stable (2026-07-24) and supports form and URL modes.
    - The client supplies MCP servers in `session/new`. MCP-over-ACP is a draft RFD.
- **MCP elicitation** (2026-07-28): flat forms only. Under MRTR it is delivered as
  `input_required` and answered when the client retries.
- **vscode-messenger:** tied to the VS Code webview API, uses its own wire format, and doesn't
  check the source of a message. Not suited to the hop between view and frame.
- **Other prior art:**
    - The OpenAI Apps SDK is built on MCP Apps.
    - Google A2UI is declarative JSON over a component catalog, and can run inside MCP Apps.
    - AG-UI and CopilotKit carry A2UI or MCP Apps.
    - The Vercel AI SDK maps tool results onto a static component catalog.

**Tool-call timeouts**

| Agent                                      | Limit                                                                                                                                                                                   |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code, Agent SDK, `claude-agent-acp` | Effectively unlimited overall. MCP-over-ACP servers are re-exposed as loopback HTTP, so a 60 s start-of-response limit and a 5-minute idle limit apply; progress resets the idle limit. |
| OpenCode                                   | 12 h                                                                                                                                                                                    |
| VS Code Copilot                            | None in the source                                                                                                                                                                      |
| Gemini CLI                                 | 10 min                                                                                                                                                                                  |
| Codex                                      | 300 s in the source (60 s in the docs). The clock pauses while an elicitation is pending.                                                                                               |
| Goose                                      | 300 s                                                                                                                                                                                   |
| Cursor CLI over ACP                        | 60 s, per forum reports                                                                                                                                                                 |

**Browser spike** (Chrome for Testing 160, Playwright)

- A `srcdoc` frame inherits the host's CSP. Its own meta CSP can only tighten.
- Opaque frames can build modules from posted source with `blob:` URLs. An import map inserted
  at run time works, and later maps merge. An import map needs inline-script permission.
- A `blob:` URL created by the parent can't be used in an opaque frame.
- A cross-origin `import()` from an opaque frame needs `Access-Control-Allow-Origin: *` or
  `null`.
- Posting 1.5 MB of modules into a fresh frame costs 20–40 ms. Posting `Blob` objects is fastest,
  and the parent can reuse them for every frame.
- Opaque frames are not controlled by the parent's service worker. That is why
  `asWebviewUri` resources can't reach them in VS Code or Theia.
- Chrome, with its split cache, doesn't HTTP-cache resources for opaque frames. Electron
  probably shares the cache (unverified). V8's code cache skips sandboxed processes.
