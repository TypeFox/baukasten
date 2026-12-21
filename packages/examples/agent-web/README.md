# Agent on a web server

`baukasten-ui/agent` with a web server as the backend. `server.mjs` runs an ACP agent
(`createAcpAgent`), holds the conversation (`createAgentSession`) and serves it with
`serveAgentSession`; the page connects with `connectToAgent` and draws its copy with
`useAgentSession`. Reload the page or open a second tab: each shows the whole conversation. It is
the same session, relay and UI as Signalium, with a WebSocket where Signalium uses postMessage.

It runs `claude-agent-acp`; change the command in `server.mjs` for another ACP agent.

Prerequisites: run `claude` in a terminal once and sign in; the agent uses the same account.

```bash
npm run example:agent-web                       # the agent works in the directory you run it from
AGENT_CWD=/path/to/project npm run example:agent-web
PORT=4101 npm run example:agent-web             # the server on another port; the page follows
```

Then open http://localhost:3100. The server listens on `ws://127.0.0.1:3101/agent`, and Vite
passes the page's socket on to it.

## Widgets

The agent can also show interactive widgets in the conversation: a diagram of the project, a
chart, a form whose answer comes back to it. It writes each one as a small TSX renderer and shows
it with data. Try:

- "Draw the architecture of this project as a diagram; clicking a node opens the file."
- "Ask me for the release details with a validated form and wait for my answer."

How the example puts them together:

- **The hub** (`createWidgetHub`, in `server.mjs`) holds every widget beside the agent, as the
  session holds the conversation. Its renderers are files in the project,
  `.baukasten/renderers/<id>/`, so they are there next time, and can be reviewed and committed.
  `attachWidgetHub` joins it to the session: each widget becomes a transcript entry, what widgets
  report rides on the next prompt, and their approvals are asked in the transcript.
- **The tools** (`serveTools([widgetTools(hub)])`) are given to the agent as an MCP server named
  `widgets`: over its own ACP connection if it can take MCP that way, otherwise, as
  `claude-agent-acp` needs, on a loopback port behind a token. `sessionMeta` lets Claude use them
  without asking: a widget runs sandboxed, and the page asks before one reaches the network.
- **The relay**: `serveWidgetHub` shares the socket with the conversation's relay, and the page's
  `connectToWidgetHub` keeps a copy, so a reloaded page shows the same widgets.
- **The runtime** (`serveWidgetRuntime`, on `http://127.0.0.1:3102`): every widget runs in a
  sandboxed frame of this page, served from another origin than the page, so it can reach
  neither the page nor the agent.
- **The libraries** a renderer may import are listed in `widget-libraries.mjs`: React,
  `baukasten-ui/core`, React Flow (`@xyflow/react`) and ELK (`elkjs`) for diagrams.
  `build-widget-libraries.mjs` bundles each into one ES module in `.widget-libraries/`, with its
  stylesheet, which `npm run dev` does first; the runtime server serves them, and the page fetches
  each once and hands it to every frame.
- **The page** (`src/App.tsx`) draws widget entries with `widgetEntryRenderer()` inside a
  `WidgetProvider`, and keeps them mounted (`keepMounted={isWidgetEntry}`) when the conversation
  scrolls past them.
- **Host actions**: a widget calls `ctx.actions.readFile({ path })`, which runs in the hub and
  reads only inside the project, and `ctx.actions.openFile({ path, line })`, which the page
  answers by showing the file in a drawer, since there is no editor in a browser.
