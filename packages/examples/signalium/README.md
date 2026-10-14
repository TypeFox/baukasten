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
| `src/extension/`                  | The extension: starts the language client and opens the patch view.                                                                                             |
| `src/patch-view/`                 | The patch view webview: the patch as a graph (React Flow, laid out by ELK), drawn with Baukasten components and tokens, with live knobs, scopes and a playhead. |
| `src/protocol/`                   | The messages between the extension and the patch view.                                                                                                          |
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
npm run build:patch-view
node bin/cli.js generate samples/harmonics.sig
```

## Agent testbed

Signalium is where `baukasten-ui/agent` is exercised in a real extension: a
chat panel driving coding agents over the Agent Client Protocol, with
Signalium's own MCP tools, approvals and reviewed edits. Those parts land as
the agent demo epic progresses.
