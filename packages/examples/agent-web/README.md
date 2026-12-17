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
```

Then open http://localhost:3100. The server listens on `ws://127.0.0.1:3101/agent`, and Vite
passes the page's socket on to it.
