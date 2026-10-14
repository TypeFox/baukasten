import * as path from 'node:path';
import {
    Disposable,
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
    CHAT_VIEW_TYPE,
    CancelTurn,
    ChatViewReady,
    PermissionDecided,
    PermissionRequested,
    SendPrompt,
    StartAgent,
    TurnEnded,
    type AgentState,
    type PermissionDecidedParams,
    type SendPromptParams,
} from '../protocol/agent.js';
import { AcpAgent, type AcpHost, type AgentCommand } from './agent/acp-client.js';
import { CLAUDE } from './agent/agents.js';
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
        private readonly command: AgentCommand,
    ) {
        panel.onDidDispose(() => this.dispose(), null, this.disposables);
        const on = <P>(type: { method: string }, handler: (params: P) => void) =>
            this.disposables.push(messenger.onNotification<P>(type, handler, { sender: view }));

        on(ChatViewReady, () => this.setState(this.state));
        on(StartAgent, () => void this.restart());
        on<SendPromptParams>(SendPrompt, ({ text }) => void this.prompt(text));
        on(CancelTurn, () => void this.agent?.cancel());
        on<PermissionDecidedParams>(PermissionDecided, ({ requestId, response }) =>
            this.agent?.answerPermission(requestId, response),
        );
    }

    static show(extensionUri: Uri, messenger: Messenger): void {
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
        ChatPanel.current = new ChatPanel(panel, messenger, view, CLAUDE);
        void webviewHtml(panel.webview, extensionUri, 'chat-view').then((html) => {
            panel.webview.html = html;
        });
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
        this.starting ??= AcpAgent.start(this.command, root, this.host())
            .then((agent) => (this.agent = agent))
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
        this.state = state;
        this.messenger.sendNotification(AgentStateChanged, this.view, state);
    }

    private dispose(): void {
        ChatPanel.current = undefined;
        this.agent?.dispose();
        for (const disposable of this.disposables.splice(0)) disposable.dispose();
    }
}
