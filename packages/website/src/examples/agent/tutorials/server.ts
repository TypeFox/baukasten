import { WebSocketServer, type WebSocket } from 'ws';
import { createAcpAgent } from 'baukasten-ui/agent/acp/node';
import { createAgentSession, serveAgentSession } from 'baukasten-ui/agent/session';

// Starts Claude's agent as a child process, working in this directory.
const agent = createAcpAgent({
    command: {
        label: 'Claude',
        command: 'npx',
        args: ['-y', '@agentclientprotocol/claude-agent-acp'],
    },
    cwd: process.cwd(),
    // Optional: what Claude takes beyond the protocol.
    sessionMeta: { systemPrompt: { append: 'Keep answers short.' } },
});

// The conversation lives here, so every page that connects sees the same one.
const session = createAgentSession(agent.connection);

// Whoever can connect can answer for you, so listen on this machine only and
// turn away other sites' pages.
const server = new WebSocketServer({
    host: '127.0.0.1',
    port: 3101,
    verifyClient: ({ origin }: { origin?: string }) =>
        !origin || new URL(origin).hostname === 'localhost',
});

const listeners = new Set<(message: unknown) => void>();
server.on('connection', (socket: WebSocket) => {
    socket.on('message', (data) => {
        const message: unknown = JSON.parse(String(data));
        for (const listener of listeners) listener(message);
    });
});

serveAgentSession(session, {
    send: (message) => {
        for (const client of server.clients) client.send(JSON.stringify(message));
    },
    onMessage: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
    },
});

agent.start().catch((error: Error) => console.error(error.message));
process.on('SIGINT', () => {
    agent.stop();
    process.exit();
});
