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
import { RequestError } from '@agentclientprotocol/sdk';
import type { Messenger } from 'vscode-messenger';
import {
    createAgentSession,
    createPermissionMemory,
    createServerStore,
    createSessionChanges,
    serveAgentSession,
    serverId,
    withAppApprovals,
    type AgentConnection,
    type AgentRelayChannel,
    type AgentServices,
    type AgentStatus,
    type AppApprovalConnection,
    type LocalAgentSession,
    type ApprovalOption,
    type ServerId,
    type TurnStopReason,
} from 'baukasten-ui/agent/session';
import {
    createAcpConnection,
    isAcpToolCallProgress,
    toApprovalRequest,
    toPermissionResponse,
    type AcpConnection,
    type AcpRequestPermission,
    type AcpRequestPermissionResponse,
    type AcpSessionNotification,
} from 'baukasten-ui/agent/acp';
import {
    AcpTraffic,
    AgentRelay,
    AgentsAvailable,
    CHAT_VIEW_TYPE,
    ChatViewReady,
    ChooseAgent,
    ToolsServed,
    type AcpTrafficParams,
    type AgentsAvailableParams,
    type ChooseAgentParams,
    type ToolsServedParams,
    type ToolsTransport,
} from '../protocol/agent.js';
import type { AcpAgentCommand } from 'baukasten-ui/agent/acp/node';
import { AcpAgent, type AcpHost } from './agent/acp-client.js';
import { AGENTS, DEFAULT_AGENT, commandFor, type AgentManifest } from './agent/agents.js';
import type { SignaliumTools } from '../tools/signalium-tools.js';
import {
    SIGNALIUM,
    expandSignaliumCommand,
    mentionBlock,
    mentionSource,
    serverSnapshot,
    signaliumCommands,
} from './chat-services.js';
import { signaliumFilePicker } from './attachment-picker.js';
import {
    allows,
    applyEdit,
    editsIn,
    invalidEditMessage,
    wasReviewed,
    type ReviewedEdit,
} from './edit-review.js';
import { webviewHtml, webviewRoot } from './webview-html.js';

/** Where the chosen agent is remembered, per workspace. */
const CHOSEN_AGENT = 'signalium.agent';

/** What to do about a failure, when there is a known way. */
const NOT_INSTALLED_HELP =
    'Signalium runs agents with npx: install Node.js 18 or later, and make sure npx is on the PATH VS Code was started with.';

/** The options of a write held for review. */
const REVIEW_OPTIONS: readonly ApprovalOption[] = [
    { id: 'accept', label: 'Accept', outcome: 'allow', scope: 'once', shortcut: 'accept' },
    { id: 'reject', label: 'Reject', outcome: 'deny', scope: 'once', shortcut: 'reject' },
];

/**
 * One agent's session as the view sees it: the ACP connection, Signalium's
 * own approvals composed onto it, served to the view across the relay.
 * Another agent is another session, so choosing one makes a new one.
 */
interface Session {
    readonly acp: AcpConnection;
    readonly app: AppApprovalConnection;
    /** Stamped on the agent's requests and tool calls, and what "always" is kept under. */
    readonly agentId: ServerId;
    dispose(): void;
}

/**
 * What "always" is remembered against. ACP's tool call names its tool only
 * optionally, and without a name a standing grant degrades to a one-off.
 * Claude's adapter puts the name in its metadata, and the title is the
 * deliberate fallback: a grant per kind of edit is what the user expects.
 */
function withToolName(request: AcpRequestPermission): AcpRequestPermission {
    if (request.toolCall.name) return request;
    const { _meta: meta } = request.toolCall as {
        _meta?: { claudeCode?: { toolName?: string } } | null;
    };
    const name =
        meta?.claudeCode?.toolName ?? request.toolCall.title ?? request.toolCall.kind ?? 'tool';
    return { ...request, toolCall: { ...request.toolCall, name } };
}

/**
 * The agent chat. It owns the agent's process: opening the panel starts
 * nothing, the first prompt (or Start) does, and closing it stops the agent.
 *
 * The session is `baukasten-ui/agent/session`'s: {@link AcpAgent} holds the
 * process and its stdio (the library's `spawnAcpAgent`, with Signalium's
 * tools), `createAcpConnection` turns ACP into a session, and the relay
 * serves it to the view. What is left here is Signalium's: which agent runs,
 * the edits it reviews and refuses, playback consent, and the workspace.
 */
export class ChatPanel {
    private static current: ChatPanel | undefined;
    private readonly disposables: Disposable[] = [];
    private session: Session;
    private agent: AcpAgent | undefined;
    private starting: Promise<AcpAgent> | undefined;
    /** Edits the user saw and allowed in a permission request, this session. */
    private reviewed: ReviewedEdit[] = [];
    /** Edits allowed in a permission request, by tool call, until the call completes. */
    private readonly allowedEdits = new Map<string, { path: string; original: string }[]>();
    /** Why edits were refused at their permission request, to send once the turn ends. */
    private followUps: string[] = [];
    /** "Always" answers, per agent and tool, for the session. */
    private readonly memory = createPermissionMemory();
    private playbackAllowed = false;
    /** How the running agent got the tools, for the header and the developer panel. */
    private transport: ToolsTransport | undefined;
    private nextId = 1;
    /** What the session changed, file by file; a rejected change is put back. */
    private readonly changes = createSessionChanges({
        revert: async ({ path: file, original, modified }) => {
            // Only what the agent wrote: a file changed since is left alone.
            if ((await this.readText(file).catch(() => undefined)) !== modified) return false;
            await this.writeText(file, original);
            return true;
        },
    });
    /** The Signalium MCP server, as the developer panel shows it. */
    private readonly servers = createServerStore(serverSnapshot(undefined, undefined), {
        refresh: () => this.refreshServers(),
        setEnabledTools: async (enabled) => {
            (await this.tools)?.setEnabled(enabled[SIGNALIUM] ?? []);
            await this.refreshServers();
        },
        readResource: async (uri) => {
            const tools = await this.tools;
            if (!tools) throw new Error('The Signalium tools are not loaded.');
            return tools.readResource(uri).contents;
        },
    });
    private readonly services: AgentServices;
    /**
     * The conversation, held here for the panel's life: the view draws a copy
     * of it, so a reloaded view shows it all. Each agent's connection is
     * plugged into it in turn.
     */
    private readonly conversation: LocalAgentSession;
    private readonly stopServing: () => void;
    /** The relay's messages, on their own notification beside Signalium's. */
    private readonly channel: AgentRelayChannel;

    private constructor(
        private readonly panel: WebviewPanel,
        private readonly messenger: Messenger,
        private readonly view: ReturnType<Messenger['registerWebviewPanel']>,
        private chosen: AgentManifest,
        private readonly memento: Memento,
        /** Offered to every agent this panel starts. */
        private readonly tools: Promise<SignaliumTools | undefined>,
    ) {
        panel.onDidDispose(() => this.dispose(), null, this.disposables);
        const on = <P>(type: { method: string }, handler: (params: P) => void) =>
            this.disposables.push(messenger.onNotification<P>(type, handler, { sender: view }));

        on(ChatViewReady, () => {
            this.announceAgents();
            this.announceTools();
        });
        on<ChooseAgentParams>(ChooseAgent, ({ id }) => void this.choose(id));

        this.channel = {
            send: (message) => messenger.sendNotification(AgentRelay, view, message),
            onMessage: (listener) => {
                const listening = messenger.onNotification<unknown>(AgentRelay, listener, {
                    sender: view,
                });
                return () => listening.dispose();
            },
        };
        this.services = {
            mentions: mentionSource(tools),
            commands: signaliumCommands(tools),
            attachments: signaliumFilePicker(tools),
            changes: this.changes,
            servers: this.servers,
        };
        this.conversation = createAgentSession(undefined, { services: this.services });
        this.stopServing = serveAgentSession(this.conversation, this.channel);
        this.session = this.openSession();
        void this.refreshServers();
    }

    static show(
        extensionUri: Uri,
        messenger: Messenger,
        memento: Memento,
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
        const remembered = AGENTS.find((agent) => agent.id === memento.get<string>(CHOSEN_AGENT));
        ChatPanel.current = new ChatPanel(
            panel,
            messenger,
            view,
            remembered ?? DEFAULT_AGENT,
            memento,
            tools,
        );
        void webviewHtml(panel.webview, extensionUri, 'chat-view').then((html) => {
            panel.webview.html = html;
        });
    }

    /**
     * Asks the user, in the chat, whether the agent may start playback. Asked
     * once per session: the first yes stands until the agent changes or restarts.
     */
    static async askPlayback(): Promise<boolean | undefined> {
        return ChatPanel.current?.askPlayback();
    }

    private get command(): AcpAgentCommand {
        return commandFor(this.chosen);
    }

    /**
     * A session for the chosen agent, plugged into the conversation the view
     * draws. The agent itself starts later, with the first prompt or Start.
     */
    private openSession(): Session {
        const agentId = serverId(this.chosen.id);
        const acp = createAcpConnection({
            port: () => this.agent?.port,
            agent: this.chosen.name,
            serverId: agentId,
            prompt: {
                expandCommand: expandSignaliumCommand(this.tools),
                mention: mentionBlock,
            },
            start: () => void this.restart(),
            // The diffs on the agent's own tool calls; writes through the
            // editor are added exactly, with `add`.
            changes: this.changes,
        });
        const app = withAppApprovals(acp);
        const served: AgentConnection = {
            ...app,
            // Opening the panel starts nothing: the first prompt does.
            sendPrompt: async (prompt, attachments) => {
                if (!this.agent) await this.start();
                await app.sendPrompt(prompt, attachments);
            },
            answerApproval: (id, decision) => {
                // Only a standing answer is kept: `once` has nothing to remember.
                this.memory.remember(decision);
                app.answerApproval(id, decision);
            },
        };
        const session: Session = {
            acp,
            app,
            agentId,
            dispose: () => {
                // Said before the conversation lets go of it, so the view
                // shows it, and so whatever is still waiting is answered as
                // cancelled.
                acp.reportStatus({ state: 'stopped' });
                app.dispose();
                unwatch();
            },
        };
        const unwatch = acp.subscribe((event) => {
            if (event.type === 'turn-end') this.turnEnded(session, event.reason);
        });
        this.conversation.setConnection(served);
        return session;
    }

    private announceAgents(): void {
        this.messenger.sendNotification<AgentsAvailableParams>(AgentsAvailable, this.view, {
            agents: AGENTS.map(({ id, name, description }) => ({ id, name, description })),
            current: this.chosen.id,
        });
    }

    private announceTools(): void {
        this.messenger.sendNotification<ToolsServedParams>(ToolsServed, this.view, {
            tools: this.transport,
        });
    }

    private async refreshServers(): Promise<void> {
        const tools = await this.tools;
        this.servers.set(
            serverSnapshot(
                tools,
                this.agent
                    ? { transport: this.transport, clients: this.agent.toolsStatus().clients }
                    : undefined,
            ),
        );
    }

    private async askPlayback(): Promise<boolean> {
        if (this.playbackAllowed) return true;
        const session = this.session;
        const decision = await session.app.requestApproval({
            id: `consent-${this.nextId++}`,
            title: 'Start playback in the patch view',
            options: [
                {
                    id: 'allow',
                    label: 'Allow for this session',
                    outcome: 'allow',
                    scope: 'once',
                    shortcut: 'accept',
                },
                {
                    id: 'deny',
                    label: 'Not now',
                    outcome: 'deny',
                    scope: 'once',
                    shortcut: 'reject',
                },
            ],
        });
        const allowed = decision?.outcome === 'allow';
        if (allowed && session === this.session) this.playbackAllowed = true;
        return allowed;
    }

    /**
     * A new session: nothing reviewed or agreed in the last one carries over.
     * What was still waiting has been withdrawn with the agent's stop.
     */
    private forgetSession(): void {
        this.reviewed = [];
        this.allowedEdits.clear();
        this.followUps = [];
        this.memory.clear();
        this.playbackAllowed = false;
        this.changes.clear();
    }

    /** Stops the running agent, if any, and says so. */
    private stopAgent(): void {
        this.agent?.dispose();
        this.agent = undefined;
        this.transport = undefined;
        this.announceTools();
        void this.refreshServers();
    }

    /** Switches agents: the running one stops, and the next prompt starts a new session. */
    private async choose(id: string): Promise<void> {
        const agent = AGENTS.find((candidate) => candidate.id === id);
        if (!agent || agent.id === this.chosen.id) return;
        this.chosen = agent;
        await this.memento.update(CHOSEN_AGENT, agent.id);
        this.stopAgent();
        this.session.dispose();
        this.forgetSession();
        this.session = this.openSession();
        this.announceAgents();
    }

    private start(): Promise<AcpAgent> {
        const session = this.session;
        const root = workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (!root) {
            const message = 'Open a folder first: the agent works inside the workspace.';
            session.acp.reportStatus({
                state: 'failed',
                agent: this.command.label,
                reason: 'other',
                message,
            });
            return Promise.reject(new Error(message));
        }
        const reviewedMode = this.chosen.reviewedMode;
        this.starting ??= this.tools
            .then((tools) => AcpAgent.start(this.command, root, this.host(session), tools))
            .then((agent) => {
                // Switched while it started: this one is no longer wanted.
                if (session !== this.session) {
                    agent.dispose();
                    throw new Error('Replaced by another agent.');
                }
                this.agent = agent;
                void this.refreshServers();
                // Start where the agent asks before editing, if it has such a
                // mode: nothing reaches the disk unreviewed unless the user
                // picks another.
                if (reviewedMode) session.acp.setMode(reviewedMode);
                return agent;
            })
            .finally(() => (this.starting = undefined));
        return this.starting;
    }

    private async restart(): Promise<void> {
        this.stopAgent();
        this.session.acp.reportStatus({ state: 'stopped' });
        this.forgetSession();
        await this.start().catch(() => undefined);
    }

    /** How the agent reaches the session, the view and the workspace. */
    private host(session: Session): AcpHost {
        // A session replaced while its agent started hears nothing more.
        const current = () => session === this.session;
        return {
            session: {
                reportStatus: (status) => {
                    if (!current()) return;
                    // A failed agent is gone; the next prompt starts a fresh one.
                    if (status.state === 'failed') this.stopAgent();
                    session.acp.reportStatus(this.withHelp(status));
                },
                sessionOpened: (opened, capabilities) =>
                    session.acp.sessionOpened(opened, capabilities),
                sessionUpdate: (params) => this.sessionUpdate(session, params),
                requestPermission: (params) => this.requestPermission(session, params),
                createElicitation: (params) => session.acp.createElicitation(params),
            },
            files: {
                readTextFile: (file) => this.readText(file),
                writeTextFile: (file, content) => this.reviewWrite(session, file, content),
            },
            onTools: (transport) => {
                if (!current()) return;
                this.transport = transport;
                this.announceTools();
                void this.refreshServers();
            },
            onTraffic: (direction, message) =>
                this.messenger.sendNotification<AcpTrafficParams>(AcpTraffic, this.view, {
                    direction,
                    message,
                    at: Date.now(),
                }),
        };
    }

    private withHelp(status: AgentStatus): AgentStatus {
        if (status.state !== 'failed' || status.help) return status;
        const help =
            status.reason === 'not-installed'
                ? NOT_INSTALLED_HELP
                : status.reason === 'sign-in'
                  ? this.chosen.signIn
                  : undefined;
        return help ? { ...status, help } : status;
    }

    private async sessionUpdate(session: Session, params: AcpSessionNotification): Promise<void> {
        await session.acp.sessionUpdate(params);
        const { update } = params;
        if (isAcpToolCallProgress(update) && update.status === 'completed') {
            void this.editsCompleted(update.toolCallId);
        }
    }

    /**
     * A permission request, on its way to the user. An edit to a patch that
     * wouldn't validate is refused here instead, and one the user already
     * answered "always" for is answered from that; either way the transcript
     * shows it, answered by Signalium.
     */
    private async requestPermission(
        session: Session,
        params: AcpRequestPermission,
    ): Promise<AcpRequestPermissionResponse> {
        const request = withToolName(params);
        const response =
            (await this.refuseInvalid(session, request)) ??
            this.answerRemembered(session, request) ??
            (await session.acp.requestPermission(request));
        // An allowed edit was reviewed in the permission card: its write
        // needs no second look.
        if (response.outcome.outcome === 'selected' && allows(request, response.outcome.optionId)) {
            this.reviewed.push(...editsIn(request));
            await this.awaitEdits(request);
        }
        return response;
    }

    /** Refuses an edit that would leave a patch invalid, without asking the user. */
    private async refuseInvalid(
        session: Session,
        request: AcpRequestPermission,
    ): Promise<AcpRequestPermissionResponse | undefined> {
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
            if (!refuse) return undefined;
            // The agent hears only "refused"; the reasons follow when the turn ends.
            this.followUps.push(invalidEditMessage(edit.path, problems));
            session.app.reportApproval(
                toApprovalRequest(request, `refused-${this.nextId++}`, {
                    serverId: session.agentId,
                }),
                {
                    optionId: refuse.optionId,
                    outcome: 'deny',
                    scope: { level: 'once' },
                    reason: `${problems.join('\n')}\n\nThe agent gets these reasons when its turn ends.`,
                },
            );
            return toPermissionResponse({ optionId: refuse.optionId });
        }
        return undefined;
    }

    /** Answers from an "always" given earlier in this session for the same tool. */
    private answerRemembered(
        session: Session,
        request: AcpRequestPermission,
    ): AcpRequestPermissionResponse | undefined {
        const approval = toApprovalRequest(request, `remembered-${this.nextId++}`, {
            serverId: session.agentId,
        });
        if (!approval.toolName) return undefined;
        const remembered = this.memory.lookup({
            serverId: session.agentId,
            toolName: approval.toolName,
        });
        const option =
            remembered &&
            approval.options.find(
                (candidate) =>
                    candidate.outcome === remembered.outcome &&
                    candidate.scope === remembered.scope.level,
            );
        if (!remembered || !option) return undefined;
        session.app.reportApproval(approval, {
            optionId: option.id,
            outcome: option.outcome,
            scope: remembered.scope,
            reason: `You chose "${option.label}" for ${approval.toolName} earlier in this session.`,
        });
        return toPermissionResponse({ optionId: option.id });
    }

    /** Remembers what an allowed edit's files held, to report the change when it completes. */
    private async awaitEdits(request: AcpRequestPermission): Promise<void> {
        const edits = await Promise.all(
            editsIn(request).map(async ({ path: file }) => ({
                path: file,
                original: await this.readDisk(file).catch(() => ''),
            })),
        );
        if (edits.length) this.allowedEdits.set(request.toolCall.toolCallId, edits);
    }

    /** An allowed edit finished: record each file's change, as it is now on disk. */
    private async editsCompleted(toolCallId: string): Promise<void> {
        const edits = this.allowedEdits.get(toolCallId);
        if (!edits) return;
        this.allowedEdits.delete(toolCallId);
        for (const { path: file, original } of edits) {
            // From the disk: the agent wrote there, and an open editor may not have reloaded yet.
            const modified = await this.readDisk(file).catch(() => undefined);
            if (modified === undefined || modified === original) continue;
            this.changes.add({ path: file, original, modified });
        }
    }

    /**
     * Every write the agent makes comes through here. A patch that wouldn't
     * validate goes back to the agent with Langium's problems; anything else
     * reaches the disk only once the user has seen it.
     */
    private async reviewWrite(session: Session, file: string, content: string): Promise<void> {
        const original = await this.readText(file).catch(() => '');
        const name = path.basename(file);
        if (file.endsWith('.sig')) {
            const problems =
                (await (
                    await this.tools
                )?.problems({ uri: Uri.file(file).toString(), text: content })) ?? [];
            if (problems.length) {
                // No permission request of its own to show it by: the agent
                // wrote through the client, and is told why in the error.
                session.app.reportApproval(
                    {
                        id: `refused-${this.nextId++}`,
                        title: `Write ${name}`,
                        options: [
                            { id: 'reject', label: 'Refused', outcome: 'deny', scope: 'once' },
                        ],
                    },
                    {
                        optionId: 'reject',
                        outcome: 'deny',
                        scope: { level: 'once' },
                        reason: problems.join('\n'),
                    },
                );
                throw RequestError.invalidParams(undefined, invalidEditMessage(file, problems));
            }
        }
        if (!wasReviewed(file, original, content, this.reviewed)) {
            const decision = await session.app.requestApproval({
                id: `review-${this.nextId++}`,
                title: `Review the edit to ${name}`,
                description: 'Nothing is written until you accept.',
                change: { path: file, original, modified: content },
                options: REVIEW_OPTIONS,
            });
            if (!decision) {
                throw RequestError.invalidParams(
                    undefined,
                    `Not written: the turn was stopped before the user reviewed this edit to ${file}.`,
                );
            }
            if (decision.outcome !== 'allow') {
                throw RequestError.invalidParams(
                    undefined,
                    `Not written: the user rejected this edit to ${file}. Ask them what they want instead.`,
                );
            }
        }
        await this.writeText(file, content);
        this.changes.add({ path: file, original, modified: content });
    }

    /**
     * Sends the reasons edits were refused, which the agent could only be
     * told as "refused" at the time, as the next prompt — once the turn is
     * over, and not when the user stopped it.
     */
    private turnEnded(session: Session, reason: TurnStopReason): void {
        // An HTTP client may have connected during the turn.
        void this.refreshServers();
        const reasons = this.followUps.splice(0);
        if (!reasons.length || reason === 'cancelled' || reason === 'error') return;
        // After the turn's end has reached every listener.
        setTimeout(() => void this.sendFollowUp(session, reasons.join('\n\n')), 0);
    }

    private async sendFollowUp(session: Session, text: string): Promise<void> {
        if (session !== this.session) return;
        // Shown as the user's: it is sent on their behalf.
        session.app.report({
            type: 'agent/message-chunk',
            role: 'user',
            text,
            messageId: `follow-up-${this.nextId++}`,
            at: Date.now(),
        });
        session.app.report({ type: 'agent/message-end' });
        try {
            await session.app.sendPrompt([{ type: 'text', text }], []);
        } catch (error) {
            session.app.report({
                type: 'agent/message-chunk',
                role: 'system',
                text: `Couldn't send the agent why its edit was refused: ${error instanceof Error ? error.message : String(error)}`,
                messageId: `follow-up-${this.nextId++}`,
                at: Date.now(),
            });
            session.app.report({ type: 'agent/message-end' });
        }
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

    private dispose(): void {
        ChatPanel.current = undefined;
        this.agent?.dispose();
        this.agent = undefined;
        this.session.dispose();
        this.forgetSession();
        this.stopServing();
        this.conversation.dispose();
        for (const disposable of this.disposables.splice(0)) disposable.dispose();
    }
}
