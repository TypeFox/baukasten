import type { AgentCommand } from './acp-client.js';

/**
 * Claude Code through its ACP adapter, fetched by `npx` on first use. It
 * signs in with the same account as the `claude` CLI.
 */
export const CLAUDE: AgentCommand = {
    label: 'Claude',
    command: 'npx',
    args: ['-y', '@agentclientprotocol/claude-agent-acp'],
};
