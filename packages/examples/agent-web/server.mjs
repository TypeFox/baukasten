/**
 * Runs Claude over ACP, holds the conversation, and serves it to every open
 * page over a WebSocket: the host half of the relay that Signalium runs in
 * its extension host.
 *
 *     AGENT_CWD=/path/to/project node server.mjs
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { createAcpAgent } from 'baukasten-ui/agent/acp/node';
import { createAgentSession, serveAgentSession } from 'baukasten-ui/agent/session';

const PORT = Number(process.env.PORT ?? 3101);
// npm runs a script in its package's directory, and says where it was run from.
const cwd = path.resolve(process.argv[2] ?? process.env.AGENT_CWD ?? process.env.INIT_CWD ?? '.');

const agent = createAcpAgent({
    command: {
        label: 'Claude',
        command: 'npx',
        args: ['-y', '@agentclientprotocol/claude-agent-acp@0.90.0'],
    },
    cwd,
    files: {
        readTextFile: (file) => readFile(file, 'utf8'),
        writeTextFile: async (file, content) => {
            await mkdir(path.dirname(file), { recursive: true });
            await writeFile(file, content, 'utf8');
        },
    },
});

// Only pages on this machine may connect: whoever holds the socket answers the agent's requests.
const server = new WebSocketServer({
    host: '127.0.0.1',
    port: PORT,
    path: '/agent',
    verifyClient: ({ origin }) =>
        !origin || ['localhost', '127.0.0.1'].includes(new URL(origin).hostname),
});

// One channel for every open page: the relay broadcasts, and tells views apart by id.
const listeners = new Set();
server.on('connection', (socket) => {
    socket.on('message', (data) => {
        let message;
        try {
            message = JSON.parse(String(data));
        } catch {
            return;
        }
        for (const listener of listeners) listener(message);
    });
});

// The conversation lives here, so a page that reloads, or opens in another tab, shows all of it.
const session = createAgentSession(agent.connection);

serveAgentSession(session, {
    send: (message) => {
        const data = JSON.stringify(message);
        for (const client of server.clients) {
            if (client.readyState === WebSocket.OPEN) client.send(data);
        }
    },
    onMessage: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    },
});

console.log(`Serving Claude in ${cwd} on ws://127.0.0.1:${PORT}/agent`);
// A failure is reported to the page as the agent's status, with a retry.
agent.start().catch((error) => console.error(error.message));

for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
        agent.stop();
        server.close();
        process.exit(0);
    });
}
