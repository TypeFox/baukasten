/**
 * Runs an ACP agent, holds the conversation and the agent's widgets, and
 * serves both to every open page over one WebSocket: the host half of the
 * relays that Signalium runs in its extension host.
 *
 *     AGENT_CWD=/path/to/project node server.mjs
 */
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { createAcpAgent } from 'baukasten-ui/agent/acp/node';
import {
    createAgentSession,
    createPermissionMemory,
    serveAgentSession,
    withAppApprovals,
} from 'baukasten-ui/agent/session';
import {
    attachWidgetHub,
    createWidgetHub,
    serveWidgetHub,
    widgetTools,
} from 'baukasten-ui/widgets/hub';
import { createFileRendererStore, serveTools, serveWidgetRuntime } from 'baukasten-ui/widgets/node';
import { WIDGET_LIBRARIES } from './widget-libraries.mjs';

const PORT = Number(process.env.PORT ?? 3101);
// The page loads the widget runtime from here: see RUNTIME_ORIGIN in src/App.tsx.
const RUNTIME_PORT = 3102;
const here = path.dirname(fileURLToPath(import.meta.url));
// npm runs a script in its package's directory, and says where it was run from.
const cwd = path.resolve(process.argv[2] ?? process.env.AGENT_CWD ?? process.env.INIT_CWD ?? '.');

/** A text file of the project, by a path relative to it; never one outside it. */
async function readProjectFile(file) {
    const root = await realpath(cwd);
    const full = await realpath(path.resolve(root, String(file)));
    const relative = path.relative(root, full);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Error(`${file} is outside the project.`);
    }
    const text = await readFile(full, 'utf8');
    const limit = 200_000;
    return text.length > limit
        ? { path: relative, text: text.slice(0, limit), truncated: true }
        : { path: relative, text };
}

const FILE_ARGUMENTS = {
    type: 'object',
    properties: {
        path: { type: 'string', description: 'Relative to the project root.' },
        line: { type: 'integer', minimum: 1 },
    },
    required: ['path'],
    additionalProperties: false,
};

// The agent's widgets. Its renderers are files in the project, beside the code
// they show, so they can be reviewed and committed, and are there next time.
const store = createFileRendererStore(path.join(cwd, '.baukasten', 'renderers'));
const hub = createWidgetHub({
    store,
    libraries: WIDGET_LIBRARIES.map(({ build, ...library }) => library),
    actions: [
        {
            name: 'readFile',
            where: 'hub',
            description:
                'Reads a text file of the project. Returns { path, text, truncated? }; files over 200,000 characters are cut.',
            inputSchema: FILE_ARGUMENTS,
            run: ({ path: file }) => readProjectFile(file),
        },
        {
            name: 'openFile',
            where: 'view',
            description:
                'Shows the user a file of the project in a panel beside the conversation, at a line if given. Returns { opened }.',
            inputSchema: FILE_ARGUMENTS,
        },
    ],
    guidance:
        'This page has no editor: ctx.actions.openFile is how a widget shows the user a file. Paths are relative to the project root.',
});
const tools = serveTools([widgetTools(hub)]);

const agent = createAcpAgent({
    command: {
        label: 'Agent',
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
    // The widget tools, over the agent's own connection if it can take them
    // there, otherwise on a loopback port that only this agent holds the key to.
    mcpServers: tools.mcpServers,
    extMethod: tools.extMethod,
    extNotification: tools.extNotification,
    // Claude may use them without asking: a widget runs sandboxed, and the
    // page asks before one reaches the network.
    sessionMeta: { claudeCode: { options: { allowedTools: ['mcp__widgets'] } } },
});

// Approvals the hub raises (a widget's network, its actions) are asked in the
// transcript beside the agent's, and "always" is remembered.
const connection = withAppApprovals(agent.connection);
// The conversation lives here, so a page that reloads, or opens in another tab, shows all of it.
const session = createAgentSession(connection);
attachWidgetHub(hub, session, { approvals: connection, memory: createPermissionMemory() });

// Only pages on this machine may connect: whoever holds the socket answers the agent's requests.
const server = new WebSocketServer({
    host: '127.0.0.1',
    port: PORT,
    path: '/agent',
    verifyClient: ({ origin }) =>
        !origin || ['localhost', '127.0.0.1'].includes(new URL(origin).hostname),
});

// One channel for every open page and both relays: each relay broadcasts,
// tells views apart by id, and ignores the other's messages.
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
const channel = {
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
};
serveAgentSession(session, channel);
serveWidgetHub(hub, channel);

// The widgets' runtime, on a second origin: a frame of it can't reach this
// page. It serves the libraries too, which the page hands to each frame.
const runtime = await serveWidgetRuntime({
    port: RUNTIME_PORT,
    directories: { '/libs/': path.join(here, '.widget-libraries') },
});

console.log(`Serving the agent in ${cwd} on ws://127.0.0.1:${PORT}/agent`);
console.log(`Serving the widget runtime on ${runtime.url}`);
// A failure is reported to the page as the agent's status, with a retry.
agent.start().catch((error) => console.error(error.message));

for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
        agent.stop();
        hub.dispose();
        store.dispose();
        void tools.close();
        void runtime.close();
        server.close();
        process.exit(0);
    });
}
