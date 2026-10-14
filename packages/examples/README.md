# Baukasten Examples

This directory contains exmaple folders demonstrating usage and use cases for the Baukasten UI library.

## Examples

### 1. Web Example (`web-example/`)

**Purpose**: Demonstrates very basic setup and usage using Baukasten components in a standalone web application.

**Key Features**:

- Uses `VSCodeThemeWrapper` to simulate VSCode theming
- Manual theme selection (Dark+, Light+, GitHub Dark, Monokai, etc.)
- Perfect for testing components in a browser
- Shows how to integrate Baukasten in React web apps

**Run it**:

```bash
npm run example:web
```

**Use Case**:

- Prototyping VSCode extension UIs in the browser
- Component demos and testing

### 2. Signalium (`signalium/`)

**Purpose**: A VS Code extension for Signalium, a small language for signal patches, and the testbed for `baukasten-ui/agent`.

**Key Features**:

- Langium 4 language server: validation, completion and a CLI
- Patch view webview built with Baukasten, React Flow and ELK: knobs, scopes and a playhead, all following the VS Code theme
- The demo the agent components are exercised against (chat over ACP, MCP tools, approvals, reviewed edits) as they land

**Run it**:

```bash
npm run example:signalium
```

Then launch **Launch Signalium Extension Example** (F5), open a file from `packages/examples/signalium/samples/`, and run **Signalium: Render Signalium Diagram**.

**Use Case**:

- Seeing Baukasten in a real extension with a language server behind it
- Trying the agent components against a real workspace
