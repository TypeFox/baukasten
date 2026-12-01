/**
 * baukasten-ui/agent/acp/node
 *
 * Runs an ACP agent as a child process and puts its session behind
 * `createAcpConnection`: for a Node backend beside the agent, such as an
 * editor's extension host or a web server, so none of them writes the
 * launcher again.
 *
 * The only entry that is Node-only. It imports `node:child_process` and
 * `@agentclientprotocol/sdk`, an optional peer dependency needed for this
 * entry alone; nothing reachable from any other entry imports either, which
 * `npm run build` checks (`scripts/check-node-imports.ts`). The SDK is
 * ESM-only, so this entry's CommonJS build needs a Node that can `require` an
 * ES module, or a bundler.
 *
 * Its types are structural like the rest: the connection it takes is the one
 * `baukasten-ui/agent/acp` makes, and the port it returns is that entry's.
 */

export { createAcpAgent } from './agent';
export type { AcpAgent, CreateAcpAgentOptions } from './agent';

export { AcpAgentError, spawnAcpAgent } from './spawn';
export type {
    AcpAgentCommand,
    AcpAgentFiles,
    AcpAgentProcess,
    AcpAgentSession,
    AcpAgentSetup,
    SpawnAcpAgentOptions,
} from './spawn';

export type { AcpEnvVariable, AcpHttpHeader, AcpMcpCapabilities, AcpMcpServer } from '../protocol';
