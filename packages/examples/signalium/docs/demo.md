# The Signalium agent demo

A walkthrough in five moments, about ten minutes. Each moment says what to do,
what to look for, and which parts of `baukasten-ui/agent` are on screen. Run it
with any agent in the picker. It was run start to finish with Claude
(`@agentclientprotocol/claude-agent-acp` 0.90.0) and Codex
(`@agentclientprotocol/codex-acp` 2.2.2); the notes say where they differ.

## Before you start

- Build and launch the extension (see the README), then open a folder holding
  `samples/techno.sig`, and open that file.
- Sign the agents in once in a terminal: `claude`, and `codex login`.
- Open the chat: **Signalium: Open Agent Chat**. Drag it into a side bar if you
  like; it is laid out for 300px.

## 1. Pick an agent

Choose **Claude** in the header's picker and press **Start** (▶).

- The badge goes from _Starting…_ to _Ready_. Next to it, **HTTP** (or **ACP**)
  says how the Signalium tools reached the agent: over its own ACP connection
  when it can take MCP that way, or a loopback HTTP endpoint with a token
  otherwise. None of today's agents takes MCP over ACP, so expect HTTP.
- The composer's footer shows the agent's **modes** and, once it reports one,
  a **usage meter**.
- Switching to **Codex** later starts a new session; the choice is remembered
  per workspace. Codex starts in **Read-only**, its mode that asks before every
  edit: its default, _Auto review_, writes workspace files without asking.

_On screen:_ `Select`, `Badge`, `Tag`, `Composer`, `UsageMeter`.

## 2. It knows the language

Type `@kick`, pick **kickDrum** with Enter, and ask _what plays it, in one sentence?_

- The `@` menu comes from the Langium index: the open patch's declarations
  with their lines, then modules and presets. A declaration goes to the agent
  as a link to the file; a module or preset as its embedded documentation.

Then type `/`, pick **Explain the patch** (Signalium's own prompt, beside the
agent's commands), and send it.

- The agent calls `describe_patch` and `list_modules`, and reads
  `signalium://language`. The tool calls stream into the transcript.
- `/add-module` takes a `kind`: picking it puts the caret in that field, so
  type `re` and the completion offers `reverb`. Enter or Tab returns to the
  prompt.

_On screen:_ `PromptEditor` with `mentionTrigger` and `commandTrigger`,
`createCommandSource` (MCP adapter) over the Signalium server, `CommandArgs`,
`Transcript`, `ToolCall`, `Message`.

## 3. It errs, and fixes the error

Ask: _Put the hats in techno.sig through a shimmer: change `hats >> hat >> mix.2` to `hats >> hat >> shimmer >> mix.2`. If that does not validate, make it valid while keeping a shimmer on the hats._

There is no `shimmer` in the patch, so the edit would not validate.

- **Claude** asks permission to edit. Signalium validates the edited file with
  Langium first, refuses the edit without bothering you, and shows the request
  as answered "Reject, by Signalium", with the diagnostic:
  `21:16 [unknown-name] There is no 'shimmer'`.
  Claude's adapter can only tell the model "refused", so when the turn ends
  Signalium sends the diagnostics as the next prompt, shown as your message. Claude looks up the
  effects with `list_modules`, picks one (`chorus`), and edits again; that
  edit validates, and comes to you for review.
- **Codex** checks the edit with the `validate` tool before making it, sees
  the same diagnostic, declares `fx shimmer = chorus(…)`, and asks to write
  the corrected file.

_On screen:_ a `DiffReview` the client answered itself (`by: 'client'`, with a `reason`, reported with `withAppApprovals`), marked as refused on the overview ruler; `ToolCall` results.

## 4. You stay in control

- **Reviewed edits.** Nothing is written before you accept. Claude's edit
  permissions show the change as a `DiffReview`. Codex, in Read-only, asks to
  run the command that writes the file, shown with its arguments. Ask _change
  the tempo to 132_ and press **No**: the file keeps `tempo 128`, and the agent
  is told.
- **Forms.** Ask _start a new patch with the signalium start_patch tool and
  write it to new.sig_. The tool asks you for tempo, key and style with a
  form (MCP elicitation → ACP elicitation → `InputRequired`). Submit it, then
  review the write.
- **After the fact.** **Changes** above the composer lists the files the
  agent changed through reviewed edits this session. **Revert** puts a file
  back, if nothing changed it since. A change made by a shell command (Codex)
  carries no diff, so it isn't listed.
- **Approvals.** "Always" answers are remembered per tool for the session.
  **Stop** answers every open approval and form as cancelled, as ACP requires.

_On screen:_ `Approval`, `DiffReview`, `InputRequired`, `SessionChanges`
(over `createSessionChanges`), `createPermissionMemory`.

## 5. You hear the result

Ask: _play techno.sig with the signalium play tool_.

- The first time in a session, the chat asks **Start playback in the patch
  view**; choose _Allow for this session_.
- The patch view opens beside the editor. Browsers start audio only after a
  click in the page that plays it, so the view asks for one: **Start
  playback**. From then on the agent can stop and play again without asking.
- Turn the knobs in the patch view while it plays; scopes show the signal.

## The developer view

The header's console button switches the chat to the developer panel.

- **ACP traffic:** every JSON-RPC message between the extension and the agent,
  with responses timed against their requests. The `Authorization` header in
  `session/new` shows as `[redacted]`.
- **MCP server:** the Signalium server's health, transport, the client that
  connected and the MCP version it negotiated; a tool picker (turn a tool off,
  restart the agent, and it is gone); and a preview of every resource.

_On screen:_ `ProtocolLog`, `ServerStatus`, `ToolPicker`, `ResourcePreview`,
`Tabs`.
