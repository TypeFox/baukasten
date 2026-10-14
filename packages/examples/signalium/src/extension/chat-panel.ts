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
import type { Messenger } from 'vscode-messenger';
import {
    AgentStateChanged,
    AgentUpdate,
    AgentsAvailable,
    CHAT_VIEW_TYPE,
    CancelTurn,
    ChatViewReady,
    ChooseAgent,
    PermissionDecided,
    PermissionRequested,
    SendPrompt,
    StartAgent,
    ToolsServed,
    TurnEnded,
    type AgentState,
    type AgentsAvailableParams,
    type ChooseAgentParams,
    type PermissionDecidedParams,
    type SendPromptParams,
} from '../protocol/agent.js';
import { AcpAgent, type AcpHost, type AgentCommand } from './agent/acp-client.js';
import { AGENTS, DEFAULT_AGENT, commandFor, type AgentManifest } from './agent/agents.js';
import type { SignaliumTools } from '../tools/signalium-tools.js';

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
        on<SendPromptParams>(SendPrompt, ({ text }) => void this.prompt(text));
        on(CancelTurn, () => void this.agent?.cancel());
        on<PermissionDecidedParams>(PermissionDecided, ({ requestId, response }) =>
            this.agent?.answerPermission(requestId, response),
        );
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

    /** Switches agents: the running one stops, and the next prompt starts a new session. */
    private async choose(id: string): Promise<void> {
        const agent = AGENTS.find((candidate) => candidate.id === id);
        if (!agent || agent.id === this.chosen.id) return;
        this.chosen = agent;
        await this.memory.update(CHOSEN_AGENT, agent.id);
        this.agent?.dispose();
        this.agent = undefined;
        this.announceAgents();
        this.setState({ state: 'stopped' });
    }

    private async prompt(text: string): Promise<void> {
        try {
            const agent = this.agent ?? (await this.start());
            const stopReason = await agent.prompt(text);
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
                return (this.agent = agent);
            })
            .finally(() => (this.starting = undefined));
        return this.starting;
    }

    private async restart(): Promise<void> {
        this.agent?.dispose();
        this.agent = undefined;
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
            onUpdate: (update) => this.messenger.sendNotification(AgentUpdate, this.view, update),
            onPermission: (requestId, request) =>
                this.messenger.sendNotification(PermissionRequested, this.view, {
                    requestId,
                    request,
                }),
            onTools: (transport) =>
                this.messenger.sendNotification(ToolsServed, this.view, transport),
            readTextFile: async (file) => {
                // An open editor's text, unsaved edits included, wins over the disk.
                const open = workspace.textDocuments.find(
                    (doc) => doc.uri.fsPath === path.normalize(file),
                );
                if (open) return open.getText();
                return new TextDecoder().decode(await workspace.fs.readFile(Uri.file(file)));
            },
            writeTextFile: async (file, content) => {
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
            },
        };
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
        for (const disposable of this.disposables.splice(0)) disposable.dispose();
    }
}
