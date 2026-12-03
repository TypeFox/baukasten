/**
 * An agent's program and its session as one: {@link spawnAcpAgent} behind a
 * connection from `createAcpConnection`, started and restarted through it.
 *
 * The simple case, for a server that serves one agent to a UI elsewhere:
 *
 * ```ts
 * const agent = createAcpAgent({
 *     command: { label: 'Claude', command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp'] },
 *     cwd: workspace,
 *     files: { readTextFile, writeTextFile },
 * });
 * serveAgentSession(createAgentSession(agent.connection), channel);
 * void agent.start();
 * ```
 *
 * An application that looks at what the agent sends before the connection
 * does, or runs several agents against one connection over its life, calls
 * {@link spawnAcpAgent} itself; this is that, done the plain way.
 */
import { createAcpConnection, type AcpConnection, type AcpConnectionOptions } from '../connection';
import {
    spawnAcpAgent,
    type AcpAgentProcess,
    type AcpAgentSession,
    type SpawnAcpAgentOptions,
} from './spawn';

export interface CreateAcpAgentOptions extends Omit<SpawnAcpAgentOptions, 'session'> {
    /**
     * How the connection is made, but for what this sets: the port, the
     * agent's name and `start`.
     */
    readonly connection?: Omit<AcpConnectionOptions, 'port' | 'agent' | 'start'>;
}

export interface AcpAgent {
    /**
     * The session, as a UI drives it. Its `start` is this agent's, so a
     * failure banner's retry starts the program again.
     */
    readonly connection: AcpConnection;
    /**
     * Starts the agent, or restarts it when it is running; resolves once it
     * is ready for a prompt. A start already under way is the one returned.
     * Rejects, as well as reporting it, when the agent can't start.
     */
    start(): Promise<void>;
    /** Stops the agent, and reports it stopped. A start under way is abandoned. */
    stop(): void;
}

export function createAcpAgent(options: CreateAcpAgentOptions): AcpAgent {
    const { connection: connectionOptions, ...spawnOptions } = options;
    const { label } = options.command;

    let running: AcpAgentProcess | undefined;
    let starting: Promise<void> | undefined;
    /** Bumped by every stop, so a launch it overtook disposes what it spawned and says nothing. */
    let launch = 0;

    const connection = createAcpConnection({
        ...connectionOptions,
        port: () => running?.port,
        agent: label,
        start: () => void start().catch(() => undefined),
    });

    function stop(): void {
        launch++;
        starting = undefined;
        running?.dispose();
        running = undefined;
        // Said after the process is gone, so whatever is still waiting is
        // answered as cancelled and the session is forgotten.
        connection.reportStatus({ state: 'stopped' });
    }

    function start(): Promise<void> {
        if (starting) return starting;
        if (running) stop();

        const mine = ++launch;
        const current = () => mine === launch;
        const session: AcpAgentSession = {
            sessionUpdate: connection.sessionUpdate,
            requestPermission: connection.requestPermission,
            createElicitation: connection.createElicitation,
            sessionOpened: (opened, capabilities) => {
                if (current()) connection.sessionOpened(opened, capabilities);
            },
            reportStatus: (status) => {
                if (!current()) return;
                // A failed agent is gone; the next start spawns a fresh one.
                if (status.state === 'failed') {
                    running?.dispose();
                    running = undefined;
                }
                connection.reportStatus(status);
            },
        };

        const launched: Promise<void> = spawnAcpAgent({ ...spawnOptions, session })
            .then((agent) => {
                if (!current()) {
                    agent.dispose();
                    throw new Error(`${label} was stopped before it was ready.`);
                }
                running = agent;
            })
            .finally(() => {
                if (starting === launched) starting = undefined;
            });
        starting = launched;
        return launched;
    }

    return { connection, start, stop };
}
