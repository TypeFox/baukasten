import * as vscode from 'vscode';
import { createAcpAgent } from 'baukasten-ui/agent/acp/node';
import { createAgentSession, serveAgentSession } from 'baukasten-ui/agent/session';

export function activate(context: vscode.ExtensionContext) {
    context.subscriptions.push(
        vscode.commands.registerCommand('myAgent.openChat', () => openChat(context.extensionUri)),
    );
}

function openChat(extensionUri: vscode.Uri) {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
        void vscode.window.showErrorMessage('Open a folder first.');
        return;
    }

    const dist = vscode.Uri.joinPath(extensionUri, 'dist');
    const panel = vscode.window.createWebviewPanel('myAgent', 'Agent', vscode.ViewColumn.Beside, {
        enableScripts: true,
        localResourceRoots: [dist],
    });

    // Any agent that speaks ACP will do: change the command for another.
    const agent = createAcpAgent({
        command: {
            label: 'Agent',
            command: 'npx',
            args: ['-y', '@agentclientprotocol/claude-agent-acp'],
        },
        cwd: folder.uri.fsPath,
    });
    const stopServing = serveAgentSession(createAgentSession(agent.connection), {
        send: (message) => void panel.webview.postMessage(message),
        onMessage: (listener) => {
            const listening = panel.webview.onDidReceiveMessage(listener);
            return () => listening.dispose();
        },
    });
    panel.onDidDispose(() => {
        stopServing();
        agent.stop();
    });

    panel.webview.html = html(panel.webview, dist);
    // A failure is shown in the chat, so there is nothing more to do here.
    agent.start().catch(() => undefined);
}

function html(webview: vscode.Webview, dist: vscode.Uri): string {
    const file = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(dist, name));
    const csp = [
        "default-src 'none'",
        `script-src ${webview.cspSource}`,
        `style-src ${webview.cspSource} 'unsafe-inline'`,
        'font-src data:',
    ].join('; ');
    return `<!doctype html>
<html>
    <head>
        <meta http-equiv="Content-Security-Policy" content="${csp}" />
        <link rel="stylesheet" href="${file('webview.css')}" />
    </head>
    <body style="padding: 0">
        <div id="root"></div>
        <script src="${file('webview.js')}"></script>
    </body>
</html>`;
}
