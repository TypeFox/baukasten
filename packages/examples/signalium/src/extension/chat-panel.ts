import * as path from 'node:path';
import {
    Disposable,
    type Memento,
    Range,
    Uri,
    ViewColumn,
    WebviewPanel,
    WorkspaceEdit,
    window,
    workspace,
} from 'vscode';
import {
    RequestError,
    type ContentBlock,
    type RequestPermissionRequest,
} from '@agentclientprotocol/sdk';
import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/sdk/types.js';
import type { Messenger } from 'vscode-messenger';
import {
    AcpTraffic,
    AgentStateChanged,
    AgentUpdate,
    AgentsAvailable,
    CHAT_VIEW_TYPE,
    CancelTurn,
    ChatViewReady,
    ChooseAgent,
    ChooseMode,
    CompleteArgument,
    EditApplied,
    EditDecided,
    EditRefused,
    EditReview,
    ElicitationAnswered,
    ElicitationRequested,
    ExpandPrompt,
    ListPrompts,
    PermissionDecided,
    PermissionRequested,
    PickAttachments,
    ReadResource,
    RevertEdit,
    SearchMentions,
    SendPrompt,
    ServerInfo,
    SessionOpened,
    SetEnabledTools,
    StartAgent,
    ToolsServed,
    TurnEnded,
    type AgentState,
    type AgentsAvailableParams,
    type ChooseAgentParams,
    type ChooseModeParams,
    type CompleteArgumentParams,
    type EditAppliedParams,
    type EditDecidedParams,
    type EditRefusedParams,
    type EditReviewParams,
    type ElicitationAnsweredParams,
    type ElicitationRequestedParams,
    type ExpandPromptParams,
    type Mention,
    type PermissionDecidedParams,
    type PickedAttachment,
    type PromptInfo,
    type AcpTrafficParams,
    type ReadResourceParams,
    type ReadResourceResult,
    type RevertEditParams,
    type ServerInfoResult,
    type SetEnabledToolsParams,
    type ToolsTransport,
    type SearchMentionsParams,
    type SendPromptParams,
    type SessionOpenedParams,
} from '../protocol/agent.js';
import { AcpAgent, type AcpHost, type AgentCommand } from './agent/acp-client.js';
import { AGENTS, DEFAULT_AGENT, commandFor, type AgentManifest } from './agent/agents.js';
import { MCP_PROTOCOL_VERSION } from '../tools/acp-binding.js';
import type { SignaliumTools } from '../tools/signalium-tools.js';
import {
    allows,
    applyEdit,
    editsIn,
    invalidEditMessage,
    wasReviewed,
    type ReviewedEdit,
} from './edit-review.js';

/** Where the chosen agent is remembered, per workspace. */
const CHOSEN_AGENT = 'signalium.agent';

/** What to do about a failure, when there is a known way. */
const NOT_INSTALLED_HELP =
    'Signalium runs agents with npx: install Node.js 18 or later, and make sure npx is on the PATH VS Code was started with.';
import { webviewHtml, webviewRoot } from './webview-html.js';

/**
 * The agent chat. It owns the agent's process: opening the panel starts
 * nothing, the first prompt (or Start) does, and closing it stops the agent.
 * Everything ACP lives in {@link AcpAgent}; this only relays between it, the
 * view and the workspace.
 */
export class ChatPanel {
    private static current: ChatPanel | undefined;
    private readonly disposables: Disposable[] = [];
    private agent: AcpAgent | undefined;
    private starting: Promise<AcpAgent> | undefined;
    private state: AgentState = { state: 'stopped' };
    /** Permission requests by id, to see what an allow covered. */
    private readonly asked = new Map<string, RequestPermissionRequest>();
    /** Edits the user saw and allowed in a permission request, this session. */
    private reviewed: ReviewedEdit[] = [];
    /** Writes waiting for the user's review, by review id. */
    private readonly reviews = new Map<string, (accept: boolean) => void>();
    /** Consent questions waiting for an answer, by request id. */
    private readonly consents = new Map<string, (allow: boolean) => void>();
    private playbackAllowed = false;
    /** How the running agent got the tools, for the developer panel. */
    private transport: ToolsTransport | undefined;
    /** The reviewed mode to switch a new session to, once it has started. */
    private startingMode: string | undefined;
    /** Edits allowed in a permission request, by tool call, until the call completes. */
    private readonly allowedEdits = new Map<string, { path: string; original: string }[]>();
    private nextId = 1;

    private constructor(
        private readonly panel: WebviewPanel,
        private readonly messenger: Messenger,
        private readonly view: ReturnType<Messenger['registerWebviewPanel']>,
        private chosen: AgentManifest,
        private readonly memory: Memento,
        /** Offered to every agent this panel starts. */
        private readonly tools: Promise<SignaliumTools | undefined>,
    ) {
        panel.onDidDispose(() => this.dispose(), null, this.disposables);
        const on = <P>(type: { method: string }, handler: (params: P) => void) =>
            this.disposables.push(messenger.onNotification<P>(type, handler, { sender: view }));

        on(ChatViewReady, () => {
            this.announceAgents();
            this.setState(this.state);
        });
        on<ChooseAgentParams>(ChooseAgent, ({ id }) => void this.choose(id));
        on(StartAgent, () => void this.restart());
        on<SendPromptParams>(SendPrompt, ({ prompt }) => void this.prompt(prompt));
        on(CancelTurn, () => {
            // A write held for review is answered too: the turn is over.
            for (const decide of this.reviews.values()) decide(false);
            this.reviews.clear();
            void this.agent?.cancel();
        });
        on<PermissionDecidedParams>(PermissionDecided, ({ requestId, response }) => {
            const consent = this.consents.get(requestId);
            if (consent) {
                this.consents.delete(requestId);
                consent(
                    response.outcome.outcome === 'selected' &&
                        response.outcome.optionId === 'allow',
                );
                return;
            }
            // An allowed edit was reviewed in the permission card: its write needs no second look.
            const request = this.asked.get(requestId);
            this.asked.delete(requestId);
            if (
                request &&
                response.outcome.outcome === 'selected' &&
                allows(request, response.outcome.optionId)
            ) {
                this.reviewed.push(...editsIn(request));
                void this.awaitEdits(request);
            }
            this.agent?.answerPermission(requestId, response);
        });
        on<ElicitationAnsweredParams>(ElicitationAnswered, ({ requestId, response }) =>
            this.agent?.answerElicitation(requestId, response),
        );
        on<EditDecidedParams>(EditDecided, ({ reviewId, accept }) => {
            this.reviews.get(reviewId)?.(accept);
            this.reviews.delete(reviewId);
        });
        on<ChooseModeParams>(ChooseMode, ({ modeId }) => void this.agent?.setMode(modeId));

        // The composer's sources: answered from the Signalium core.
        const answer = <P, R>(type: { method: string }, handler: (params: P) => Promise<R>) =>
            this.disposables.push(messenger.onRequest<P, R>(type, handler, { sender: view }));
        answer<SearchMentionsParams, readonly Mention[]>(
            SearchMentions,
            async ({ query }) => (await this.tools)?.mentions(query) ?? [],
        );
        answer<void, readonly PromptInfo[]>(
            ListPrompts,
            async () => (await this.tools)?.listPrompts() ?? [],
        );
        answer<CompleteArgumentParams, readonly string[]>(
            CompleteArgument,
            async ({ prompt, argument, partial }) =>
                (await this.tools)?.completeArgument(prompt, argument, partial) ?? [],
        );
        answer<ExpandPromptParams, string>(ExpandPrompt, async ({ name, arguments: args }) => {
            const tools = await this.tools;
            if (!tools) throw new Error('The Signalium tools are not loaded.');
            return tools
                .getPrompt(name, { ...args })
                .messages.map((message) => message.content.text)
                .join('\n\n');
        });
        answer<void, readonly PickedAttachment[]>(PickAttachments, () => this.pickAttachments());
        // The developer panel.
        answer<void, ServerInfoResult>(ServerInfo, () => this.serverInfo());
        answer<ReadResourceParams, ReadResourceResult>(ReadResource, async ({ uri }) => {
            const tools = await this.tools;
            if (!tools) throw new Error('The Signalium tools are not loaded.');
            return tools.readResource(uri);
        });
        on<SetEnabledToolsParams>(
            SetEnabledTools,
            ({ enabled }) => void this.tools.then((tools) => tools?.setEnabled(enabled)),
        );
        answer<RevertEditParams, boolean>(
            RevertEdit,
            async ({ path: file, original, modified }) => {
                // Only what the agent wrote: a file changed since is left alone.
                if ((await this.readText(file).catch(() => undefined)) !== modified) return false;
                await this.writeText(file, original);
                return true;
            },
        );
    }

    /** A quick pick of the workspace's .sig files and the presets, or a file dialog. */
    private async pickAttachments(): Promise<readonly PickedAttachment[]> {
        const tools = await this.tools;
        const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
        // Browse has no load: it opens a file dialog instead.
        type Item = { label: string; description?: string; load?: () => Promise<PickedAttachment> };
        const files: Item[] = (await workspace.findFiles('**/*.sig', '**/node_modules/**', 50)).map(
            (uri) => ({
                label: path.basename(uri.fsPath),
                description: workspace.asRelativePath(uri),
                load: async () => ({
                    name: path.basename(uri.fsPath),
                    uri: uri.toString(),
                    mimeType: 'text/x-signalium',
                    text: decode(await workspace.fs.readFile(uri)),
                }),
            }),
        );
        const presets: Item[] = (tools?.listResources() ?? [])
            .filter((resource) => resource.uri.startsWith('signalium://presets/'))
            .map((resource) => ({
                label: resource.name.replace(/^preset-/, ''),
                description: 'preset',
                load: async () => ({
                    name: `${resource.name.replace(/^preset-/, '')}.sig`,
                    uri: resource.uri,
                    mimeType: 'text/x-signalium',
                    text: tools!.readResource(resource.uri).contents[0].text,
                }),
            }));
        const browse: Item = {
            label: '$(folder-opened) Browse…',
            description: 'a .sig file anywhere',
        };
        const picked = await window.showQuickPick([...files, ...presets, browse], {
            canPickMany: true,
            title: 'Attach to the prompt',
            placeHolder: 'Signalium files and presets',
        });
        if (!picked) return [];
        const attached = await Promise.all(
            picked.flatMap((item) => (item.load ? [item.load()] : [])),
        );
        if (picked.includes(browse)) {
            const chosen = await window.showOpenDialog({
                canSelectMany: true,
                filters: { Signalium: ['sig'] },
                openLabel: 'Attach',
            });
            for (const uri of chosen ?? []) {
                attached.push({
                    name: path.basename(uri.fsPath),
                    uri: uri.toString(),
                    mimeType: 'text/x-signalium',
                    text: decode(await workspace.fs.readFile(uri)),
                });
            }
        }
        return attached;
    }

    static show(
        extensionUri: Uri,
        messenger: Messenger,
        memory: Memento,
        tools: Promise<SignaliumTools | undefined>,
    ): void {
        if (ChatPanel.current) {
            ChatPanel.current.panel.reveal();
            return;
        }
        const panel = window.createWebviewPanel(
            CHAT_VIEW_TYPE,
            'Signalium Agent',
            ViewColumn.Beside,
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [webviewRoot(extensionUri)],
            },
        );
        const view = messenger.registerWebviewPanel(panel);
        const remembered = AGENTS.find((agent) => agent.id === memory.get<string>(CHOSEN_AGENT));
        ChatPanel.current = new ChatPanel(
            panel,
            messenger,
            view,
            remembered ?? DEFAULT_AGENT,
            memory,
            tools,
        );
        void webviewHtml(panel.webview, extensionUri, 'chat-view').then((html) => {
            panel.webview.html = html;
        });
    }

    private get command(): AgentCommand {
        return commandFor(this.chosen);
    }

    private announceAgents(): void {
        this.messenger.sendNotification<AgentsAvailableParams>(AgentsAvailable, this.view, {
            agents: AGENTS.map(({ id, name, description }) => ({ id, name, description })),
            current: this.chosen.id,
        });
    }

    /**
     * Asks the user, in the chat, whether the agent may start playback. Asked
     * once per session: the first yes stands until the agent changes or restarts.
     */
    static async askPlayback(): Promise<boolean | undefined> {
        return ChatPanel.current?.askPlayback();
    }

    private askPlayback(): Promise<boolean> {
        if (this.playbackAllowed) return Promise.resolve(true);
        const requestId = `consent-${this.nextId++}`;
        return new Promise<boolean>((resolve) => {
            this.consents.set(requestId, (allow) => {
                this.playbackAllowed ||= allow;
                resolve(allow);
            });
            this.messenger.sendNotification(PermissionRequested, this.view, {
                requestId,
                request: {
                    sessionId: '',
                    toolCall: {
                        toolCallId: requestId,
                        title: 'Start playback in the patch view',
                        kind: 'other',
                    },
                    options: [
                        { optionId: 'allow', name: 'Allow for this session', kind: 'allow_always' },
                        { optionId: 'deny', name: 'Not now', kind: 'reject_once' },
                    ],
                } satisfies RequestPermissionRequest,
            });
        });
    }

    private async serverInfo(): Promise<ServerInfoResult> {
        const tools = await this.tools;
        const listed = new Set(tools?.listTools().map((tool) => tool.name));
        return {
            name: tools?.info.name ?? 'signalium',
            title: tools?.info.title ?? 'Signalium',
            version: tools?.info.version ?? '',
            loaded: tools !== undefined,
            transport: this.agent ? this.transport : undefined,
            httpVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
            acpVersions: [MCP_PROTOCOL_VERSION],
            clients: this.agent?.toolsStatus().clients ?? [],
            tools: (tools?.allTools() ?? []).map(({ name, title, description }) => ({
                name,
                title,
                description,
            })),
            enabled: [...listed],
            resources: [...(tools?.listResources() ?? [])],
        };
    }

    /** A new session: nothing reviewed or agreed in the last one carries over. */
    private forgetSession(): void {
        this.reviewed = [];
        this.asked.clear();
        this.allowedEdits.clear();
        this.playbackAllowed = false;
        for (const decide of this.reviews.values()) decide(false);
        this.reviews.clear();
        for (const answer of this.consents.values()) answer(false);
        this.consents.clear();
    }

    /** Switches agents: the running one stops, and the next prompt starts a new session. */
    private async choose(id: string): Promise<void> {
        const agent = AGENTS.find((candidate) => candidate.id === id);
        if (!agent || agent.id === this.chosen.id) return;
        this.chosen = agent;
        await this.memory.update(CHOSEN_AGENT, agent.id);
        this.agent?.dispose();
        this.agent = undefined;
        this.forgetSession();
        this.announceAgents();
        this.setState({ state: 'stopped' });
    }

    private async prompt(prompt: readonly ContentBlock[]): Promise<void> {
        try {
            const agent = this.agent ?? (await this.start());
            const stopReason = await agent.prompt(prompt);
            this.messenger.sendNotification(TurnEnded, this.view, { stopReason });
        } catch {
            // AcpAgent has already reported it through onState.
            this.messenger.sendNotification(TurnEnded, this.view, { stopReason: 'cancelled' });
        }
    }

    private start(): Promise<AcpAgent> {
        const root = workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (!root) {
            this.setState({
                state: 'failed',
                agent: this.command.label,
                message: 'Open a folder first: the agent works inside the workspace.',
            });
            return Promise.reject(new Error('no workspace'));
        }
        const chosen = this.chosen;
        this.starting ??= this.tools
            .then((tools) => AcpAgent.start(this.command, root, this.host(), tools))
            .then((agent) => {
                // Switched while it started: this one is no longer wanted.
                if (chosen !== this.chosen) {
                    agent.dispose();
                    throw new Error('replaced by another agent');
                }
                if (this.startingMode) void agent.setMode(this.startingMode);
                this.startingMode = undefined;
                return (this.agent = agent);
            })
            .finally(() => (this.starting = undefined));
        return this.starting;
    }

    private async restart(): Promise<void> {
        this.agent?.dispose();
        this.agent = undefined;
        this.forgetSession();
        await this.start().catch(() => undefined);
    }

    /** How the agent reaches the view and the workspace. */
    private host(): AcpHost {
        return {
            onState: (state) => {
                // A failed agent is gone; the next prompt starts a fresh one.
                if (state.state === 'failed') {
                    this.agent?.dispose();
                    this.agent = undefined;
                }
                this.setState(state);
            },
            onUpdate: (update) => {
                this.messenger.sendNotification(AgentUpdate, this.view, update);
                const call = update.update;
                if (call.sessionUpdate === 'tool_call_update' && call.status === 'completed') {
                    void this.editsCompleted(call.toolCallId);
                }
            },
            onPermission: (requestId, request) => void this.permission(requestId, request),
            onElicitation: (requestId, request) =>
                this.messenger.sendNotification<ElicitationRequestedParams>(
                    ElicitationRequested,
                    this.view,
                    { requestId, request },
                ),
            onTools: (transport) => {
                this.transport = transport;
                this.messenger.sendNotification(ToolsServed, this.view, transport);
            },
            onTraffic: (direction, message) =>
                this.messenger.sendNotification<AcpTrafficParams>(AcpTraffic, this.view, {
                    direction,
                    message,
                    at: Date.now(),
                }),
            onSession: (modes) => {
                // Start where the agent asks before editing, if it has such a mode.
                const reviewed = this.chosen.reviewedMode;
                this.startingMode =
                    reviewed &&
                    modes?.currentModeId !== reviewed &&
                    modes?.availableModes.some((mode) => mode.id === reviewed)
                        ? reviewed
                        : undefined;
                this.messenger.sendNotification<SessionOpenedParams>(SessionOpened, this.view, {
                    modes:
                        modes && this.startingMode
                            ? { ...modes, currentModeId: this.startingMode }
                            : modes,
                });
            },
            readTextFile: (file) => this.readText(file),
            writeTextFile: (file, content) => this.reviewWrite(file, content),
        };
    }

    /**
     * A permission request, on its way to the user. An edit to a patch that
     * wouldn't validate is refused here instead: the user never sees it.
     */
    private async permission(requestId: string, request: RequestPermissionRequest): Promise<void> {
        for (const edit of editsIn(request)) {
            if (!edit.path.endsWith('.sig')) continue;
            const result = applyEdit(await this.readText(edit.path).catch(() => ''), edit);
            if (result === undefined) continue;
            const problems =
                (await (
                    await this.tools
                )?.problems({ uri: Uri.file(edit.path).toString(), text: result })) ?? [];
            if (!problems.length) continue;
            const refuse = request.options.find((option) => option.kind.startsWith('reject'));
            if (!refuse) break;
            this.agent?.answerPermission(requestId, {
                outcome: { outcome: 'selected', optionId: refuse.optionId },
            });
            this.messenger.sendNotification<EditRefusedParams>(EditRefused, this.view, {
                path: edit.path,
                problems,
                // The agent hears only "refused"; the reasons follow when the turn ends.
                followUp: invalidEditMessage(edit.path, problems),
                permission: { requestId, request, optionId: refuse.optionId },
            });
            return;
        }
        this.asked.set(requestId, request);
        this.messenger.sendNotification(PermissionRequested, this.view, { requestId, request });
    }

    /** Remembers what an allowed edit's files held, to report the change when it completes. */
    private async awaitEdits(request: RequestPermissionRequest): Promise<void> {
        const edits = await Promise.all(
            editsIn(request).map(async ({ path: file }) => ({
                path: file,
                original: await this.readDisk(file).catch(() => ''),
            })),
        );
        if (edits.length) this.allowedEdits.set(request.toolCall.toolCallId, edits);
    }

    /** An allowed edit finished: report each file's change, as it is now on disk. */
    private async editsCompleted(toolCallId: string): Promise<void> {
        const edits = this.allowedEdits.get(toolCallId);
        if (!edits) return;
        this.allowedEdits.delete(toolCallId);
        for (const { path: file, original } of edits) {
            // From the disk: the agent wrote there, and an open editor may not have reloaded yet.
            const modified = await this.readDisk(file).catch(() => undefined);
            if (modified === undefined || modified === original) continue;
            this.messenger.sendNotification<EditAppliedParams>(EditApplied, this.view, {
                path: file,
                original,
                modified,
            });
        }
    }

    /**
     * Every write the agent makes comes through here. A patch that wouldn't
     * validate goes back to the agent with Langium's problems; anything else
     * reaches the disk only once the user has seen it.
     */
    private async reviewWrite(file: string, content: string): Promise<void> {
        const original = await this.readText(file).catch(() => '');
        if (file.endsWith('.sig')) {
            const problems =
                (await (
                    await this.tools
                )?.problems({ uri: Uri.file(file).toString(), text: content })) ?? [];
            if (problems.length) {
                this.messenger.sendNotification<EditRefusedParams>(EditRefused, this.view, {
                    path: file,
                    problems,
                });
                throw RequestError.invalidParams(undefined, invalidEditMessage(file, problems));
            }
        }
        if (!wasReviewed(file, original, content, this.reviewed)) {
            const reviewId = `review-${this.nextId++}`;
            const accepted = await new Promise<boolean>((resolve) => {
                this.reviews.set(reviewId, resolve);
                this.messenger.sendNotification<EditReviewParams>(EditReview, this.view, {
                    reviewId,
                    path: file,
                    original,
                    modified: content,
                });
            });
            if (!accepted) {
                throw RequestError.invalidParams(
                    undefined,
                    `Not written: the user rejected this edit to ${file}. Ask them what they want instead.`,
                );
            }
        }
        await this.writeText(file, content);
        this.messenger.sendNotification<EditAppliedParams>(EditApplied, this.view, {
            path: file,
            original,
            modified: content,
        });
    }

    /** An open editor's text, unsaved edits included, wins over the disk. */
    private async readText(file: string): Promise<string> {
        const open = workspace.textDocuments.find((doc) => doc.uri.fsPath === path.normalize(file));
        if (open) return open.getText();
        return new TextDecoder().decode(await workspace.fs.readFile(Uri.file(file)));
    }

    private async readDisk(file: string): Promise<string> {
        return new TextDecoder().decode(await workspace.fs.readFile(Uri.file(file)));
    }

    private async writeText(file: string, content: string): Promise<void> {
        const uri = Uri.file(file);
        const open = workspace.textDocuments.find((doc) => doc.uri.fsPath === uri.fsPath);
        if (!open) {
            await workspace.fs.writeFile(uri, new TextEncoder().encode(content));
            return;
        }
        // Through the editor, so the change is undoable and shows at once.
        const edit = new WorkspaceEdit();
        edit.replace(
            uri,
            new Range(open.positionAt(0), open.positionAt(open.getText().length)),
            content,
        );
        if (!(await workspace.applyEdit(edit)) || !(await open.save())) {
            throw new Error(`Couldn't write ${file}.`);
        }
    }

    private setState(state: AgentState): void {
        if (state.state === 'failed' && !state.help) {
            const help =
                state.reason === 'not-installed'
                    ? NOT_INSTALLED_HELP
                    : state.reason === 'sign-in'
                      ? this.chosen.signIn
                      : undefined;
            state = { ...state, help };
        }
        this.state = state;
        this.messenger.sendNotification(AgentStateChanged, this.view, state);
    }

    private dispose(): void {
        ChatPanel.current = undefined;
        this.agent?.dispose();
        this.forgetSession();
        for (const disposable of this.disposables.splice(0)) disposable.dispose();
    }
}
