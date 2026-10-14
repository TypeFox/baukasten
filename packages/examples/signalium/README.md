# Signalium

Signalium is a small language for signal patches: generators, knobs,
processors and screens, wired together with cables. This package is its VS
Code extension, and the testbed for Baukasten's agent components
(`baukasten-ui/agent`).

```
generator osc { type: sine freq: 2 amp: 1 }
control depth { min: 0 max: 1 default: 0.5 }
processor vca {
    inputs { signal }
    outputs { out = signal * depth }
}
screen scope

osc -> vca.signal
vca.out -> scope
```

## What's in it

| Path                              | What                                                                                                                                                            |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/language/`                   | The Langium 4 grammar (`signalium.langium`), scoping and validation, and the language server.                                                                   |
| `src/extension/`                  | The extension: starts the language client, opens the patch view and the agent chat. `agent/acp-client.ts` is the whole ACP client.                              |
| `src/patch-view/`                 | The patch view webview: the patch as a graph (React Flow, laid out by ELK), drawn with Baukasten components and tokens, with live knobs, scopes and a playhead. |
| `src/chat-view/`                  | The agent chat webview, built on `baukasten-ui/agent`.                                                                                                          |
| `src/protocol/`                   | The messages between the extension and its webviews.                                                                                                            |
| `src/cli/`                        | `signalium-cli generate <file>` writes a patch's harmonic spectra; `watch <file>` serves them live.                                                             |
| `packages/signalium-interpreter/` | Samples the patch's signals for the scopes.                                                                                                                     |
| `samples/`                        | Example patches.                                                                                                                                                |
| `test/`                           | Parsing, linking and validation tests.                                                                                                                          |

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
node bin/cli.js generate samples/harmonics.sig
```

## Agent testbed

Signalium is where `baukasten-ui/agent` is exercised in a real extension.
**Signalium: Open Agent Chat** opens a chat with Claude, run over the Agent
Client Protocol through `npx @agentclientprotocol/claude-agent-acp`; it signs
in with the same account as the `claude` CLI. The agent works in the open
folder, reads files through the editor (unsaved edits included), and asks
before it writes. Stop answers any open approval as cancelled, as ACP requires.

`src/extension/agent/acp-client.ts` is the whole ACP client in one module,
independent of VS Code: copy it to add an agent to another extension. Its tests
(`test/agent/`) run it against a scripted fake agent that crashes, needs
sign-in, or waits to be cancelled.
