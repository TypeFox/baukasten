# Signalium

Signalium is a small language for patching a modular synth and groovebox:
patterns played by voices, wired through effects with cables, and set by
knobs. This package is its VS Code extension, and the testbed for Baukasten's
agent components (`baukasten-ui/agent`). The language is described in
[docs/language.md](docs/language.md).

```sig
tempo 122

seq kick [X . . . x . . . X . . . x . x .]
seq bass [C2 . C2 Eb2 . C2 G1 _] every 1/8

knob cutoff { min 700 max 4000 default 1200 curve log }

voice kickDrum : membrane { pitch 45 decay .4 }
voice acid     : mono     { wave saw env [.005 .2 .1 .3] }

kick >> kickDrum >> mix.1
bass >> acid >> filter lowpass(cutoff) >> mix.2
mix  >> delay(3/16, .35) >> reverb(2.5) >> out

scope main <- out
```

## What's in it

| Path              | What                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/language/`   | The Langium 4 grammar (`signalium.langium`), the language's facts (`model.ts`: settings, ranges, what is modulatable), validation with stable diagnostic codes, completion, and the language server.               |
| `src/extension/`  | The extension: starts the language client, opens the patch view and the agent chat. `agent/acp-client.ts` runs the agent and holds its stdio; `chat-panel.ts` serves the session to the chat.                      |
| `src/audio/`      | The compiler: `describe()` turns a patch into a plain description of its Tone.js graph, `realize()` builds it with Tone, and `AudioEngine` plays it and swaps in an edited patch at the next bar without stopping. |
| `src/patch-view/` | The patch view webview: the patch as a graph (React Flow, laid out by ELK) of patterns, voices, effects, mix and out, with note, audio and modulation cables, drawn with Baukasten components and tokens.          |
| `src/chat-view/`  | The agent chat webview, built on `baukasten-ui/agent`: `useAgentSession` over the session the extension serves.                                                                                                    |
| `src/protocol/`   | The messages between the extension and its webviews. The chat's session crosses as `baukasten-ui/agent`'s relay; `agent.ts` holds only what is Signalium's own.                                                    |
| `src/cli/`        | `signalium-cli check <file>` prints every diagnostic with its code; `ast <file>` prints the parsed patch as JSON.                                                                                                  |
| `samples/`        | Example patches.                                                                                                                                                                                                   |
| `src/tools/`      | Signalium's MCP server: the tools, resources and prompts, served over loopback HTTP or MCP-over-ACP.                                                                                                               |
| `test/`           | Parsing, linking, completion and validation tests (every rule, failing and passing), and the ACP client against a fake agent.                                                                                      |

## Run it

From the repository root:

```bash
npm install
npm run example:signalium   # builds once and watches
```

Then, in VS Code, run **Launch Signalium Extension Example** (F5). In the
window that opens, open a file from `samples/` and run **Signalium: Render
Signalium Diagram** from the command palette. The patch view follows the file
as you edit it.

Other scripts, from this folder:

```bash
npm run build       # parser, language server, extension, CLI and patch view
npm test            # the language tests (vitest)
npm run build:webviews  # the patch view and the chat
node bin/cli.js check samples/techno.sig
```

## Agent testbed

Signalium is where `baukasten-ui/agent` is exercised in a real extension.
**Signalium: Open Agent Chat** opens a chat with Claude, Codex or Gemini, each
run over the Agent Client Protocol through `npx` and signed in with your own
account. The agent gets Signalium's MCP server (validate, describe, render,
start and play patches; the language guide and presets as resources), over
its ACP connection when it can take MCP that way and loopback HTTP otherwise.
Edits that would not validate are refused, the rest are reviewed as diffs
before they reach the disk, and playback asks once per session.

- [docs/demo.md](docs/demo.md): the demo in five moments.

How the chat is put together:

- `src/extension/agent/acp-client.ts` runs the agent with `spawnAcpAgent`
  from `baukasten-ui/agent/acp/node`, which speaks ACP over its stdio:
  `initialize`, `session/new`, sign-in, file reads and writes, crashes and
  timeouts. What is left in the file is the Signalium tools, offered over the
  agent's own connection or over loopback HTTP. Everything between the wire
  and the screen is `createAcpConnection` from `baukasten-ui/agent/acp`, which
  the client sends through and hands what the agent says. Its tests
  (`test/agent/`) run it, wired to the connection, against a scripted fake
  agent that crashes, needs sign-in, or waits to be cancelled.
- `src/extension/chat-panel.ts` composes Signalium's own approvals onto that
  connection with `withAppApprovals` — reviewing every write as a diff,
  refusing edits that would not validate, asking before playback — and plugs
  it into the conversation it holds for the panel's life (`createAgentSession`),
  together with Signalium's services (`chat-services.ts`,
  `attachment-picker.ts`): `@` mentions from the Langium index, Signalium's
  prompts under `/`, VS Code's file picker, the session's changes, and the MCP
  server for the developer panel. `serveAgentSession` serves that conversation
  to the chat, which draws a copy of it, so a reloaded webview shows it whole.
- The extension host takes all of that from `baukasten-ui/agent/session`, the
  session layer without React, and the launcher from
  `baukasten-ui/agent/acp/node`, so its bundle carries no React or components;
  only the chat view imports `baukasten-ui/agent`.
- `src/chat-view/App.tsx` connects with `connectToAgent` and drives the session
  with `useAgentSession`. The relay rides on one vscode-messenger notification;
  Signalium's own messages (the agent picker, how the tools are served, the raw
  ACP traffic) are the few left in `src/protocol/agent.ts`.
