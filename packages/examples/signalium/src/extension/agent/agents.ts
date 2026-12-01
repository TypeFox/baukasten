import type { AcpAgentCommand } from 'baukasten-ui/agent/acp/node';

/**
 * An agent as the ACP Registry describes one: the same
 * fields, so the registry's `registry.json` can feed this list later. Only
 * the `npx` distribution is used here; every agent signs in with the user's
 * own account, and the extension never holds a key.
 */
export interface AgentManifest {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly description: string;
    readonly repository?: string;
    readonly distribution: {
        readonly npx: {
            readonly package: string;
            readonly args?: readonly string[];
            readonly env?: Readonly<Record<string, string>>;
        };
    };
    /** Not in the registry: what to do when the agent says it needs a sign-in. */
    readonly signIn: string;
    /**
     * Not in the registry: the session mode in which the agent asks before
     * every edit. Sessions start in it, so nothing reaches the disk unreviewed;
     * the user can still pick another mode.
     */
    readonly reviewedMode?: string;
}

/** The agents the picker offers, pinned to the registry's versions. */
export const AGENTS: readonly AgentManifest[] = [
    {
        id: 'claude-acp',
        name: 'Claude',
        version: '0.90.0',
        description: "ACP wrapper for Anthropic's Claude",
        repository: 'https://github.com/agentclientprotocol/claude-agent-acp',
        distribution: { npx: { package: '@agentclientprotocol/claude-agent-acp@0.90.0' } },
        signIn: 'Run `claude` in a terminal once and sign in; the agent uses the same account.',
    },
    {
        id: 'codex-acp',
        name: 'Codex',
        version: '2.2.2',
        description: "ACP adapter for OpenAI's coding assistant",
        repository: 'https://github.com/agentclientprotocol/codex-acp',
        distribution: { npx: { package: '@agentclientprotocol/codex-acp@2.2.2' } },
        signIn: 'Run `codex login` in a terminal (ChatGPT account), or set OPENAI_API_KEY before starting VS Code.',
        // Its default, "Auto review", edits workspace files without asking.
        reviewedMode: 'read-only',
    },
    {
        id: 'gemini',
        name: 'Gemini',
        version: '0.64.0',
        description: "Google's official CLI for Gemini",
        repository: 'https://github.com/google-gemini/gemini-cli',
        distribution: { npx: { package: '@google/gemini-cli@0.64.0', args: ['--acp'] } },
        signIn: 'Run `npx @google/gemini-cli` in a terminal once and sign in with Google, or set GEMINI_API_KEY.',
    },
];

export const DEFAULT_AGENT = AGENTS[0];

/** How to run an agent: through `npx`, which fetches it on first use. */
export function commandFor(agent: AgentManifest): AcpAgentCommand {
    const { package: name, args = [], env } = agent.distribution.npx;
    return { label: agent.name, command: 'npx', args: ['-y', name, ...args], env };
}
