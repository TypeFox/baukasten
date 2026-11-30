/**
 * What Signalium plugs into an agent session beside the agent: the `@` and
 * `/` menus, the attachment picker and the MCP server as the developer panel
 * shows it — `baukasten-ui/agent/session`'s services, answered from the
 * Signalium core. The relay carries them to the chat view, so none of them
 * needs a message of its own. Free of VS Code, so they are tested without it; the attachment
 * picker, which is all VS Code, is in `attachment-picker.ts`.
 */
import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/sdk/types.js';
import {
    promptToText,
    serverId,
    type CommandSource,
    type MentionItem,
    type MentionSource,
    type PromptCommandNode,
    type PromptMentionNode,
    type PromptValue,
    type ServerDescriptor,
    type ServerSnapshot,
} from 'baukasten-ui/agent/session';
import type { AcpPromptContentBlock } from 'baukasten-ui/agent/acp';
import { createCommandSource } from 'baukasten-ui/agent/mcp';
import type { ToolsTransport } from '../protocol/agent.js';
import { MCP_PROTOCOL_VERSION } from '../tools/acp-binding.js';
import type { ConnectedClient } from '../tools/http.js';
import type { Mention, SignaliumTools } from '../tools/signalium-tools.js';

type Tools = Promise<SignaliumTools | undefined>;

/**
 * The Signalium server's id. Its prompts carry it as `serverId`, and so does a
 * pinned one, which is how {@link expandSignaliumCommand} tells it apart from
 * the agent's own commands.
 */
export const SIGNALIUM = serverId('signalium');

// ─── @ ──────────────────────────────────────────────────────────────────────

/** Declarations, modules and presets, from the Langium index. */
export function mentionSource(tools: Tools): MentionSource {
    return {
        async search({ query }) {
            const found = (await (await tools)?.mentions(query)) ?? [];
            return {
                items: found.map(
                    (mention): MentionItem => ({
                        id: mention.id,
                        kind: mention.kind,
                        label: mention.label,
                        description: mention.description,
                        group: mention.group,
                        // The block it is sent as: carried on the pinned mention.
                        data: mention.block,
                    }),
                ),
                // The open file changes as the user types.
                ttlMs: 2_000,
            };
        },
    };
}

/**
 * The block a pinned mention is sent as: the one the Langium index made — a
 * link to a declaration's file, or a module's or preset's documentation
 * embedded. Anything else falls through to the adapter's default.
 */
export function mentionBlock(mention: PromptMentionNode): AcpPromptContentBlock | undefined {
    const block = mention.data as Mention['block'] | undefined;
    return block?.type === 'resource' || block?.type === 'resource_link' ? block : undefined;
}

// ─── / ──────────────────────────────────────────────────────────────────────

/** The Signalium server's prompts, with argument completion, as `/` commands. */
export function signaliumCommands(tools: Tools): CommandSource {
    // The MCP adapter does the mapping; its port asks the core directly.
    const prompts = createCommandSource(
        {
            listPrompts: async () => ({ prompts: [...((await tools)?.listPrompts() ?? [])] }),
            // `@` takes resources from the Langium-backed source instead.
            listResources: async () => ({ resources: [] }),
            complete: async ({ ref, argument }) => ({
                completion: {
                    values:
                        ref.type === 'ref/prompt'
                            ? [
                                  ...((await tools)?.completeArgument(
                                      ref.name,
                                      argument.name,
                                      argument.value,
                                  ) ?? []),
                              ]
                            : [],
                },
            }),
        },
        { serverId: SIGNALIUM },
    );
    return {
        async search(query) {
            const page = await prompts.search(query);
            return { ...page, items: page.items.map((item) => ({ ...item, group: 'Signalium' })) };
        },
        completeArgument: prompts.completeArgument,
    };
}

/**
 * A pinned Signalium prompt, filled in, as the text to send, followed by
 * whatever the user typed after it. The agent has never heard of these
 * commands, so they are expanded here; its own go as `/name …`.
 */
export function expandSignaliumCommand(tools: Tools) {
    return async (command: PromptCommandNode, rest: PromptValue): Promise<string | undefined> => {
        if (command.serverId !== SIGNALIUM) return undefined;
        const loaded = await tools;
        if (!loaded) throw new Error('The Signalium tools are not loaded.');
        const expanded = loaded
            .getPrompt(command.name, { ...command.arguments })
            .messages.map((message) => message.content.text)
            .join('\n\n');
        const tail = promptToText(rest).trim();
        return tail ? `${expanded}\n\n${tail}` : expanded;
    };
}

// ─── The MCP server ─────────────────────────────────────────────────────────

/** How the running agent reached the tools, when one is running. */
export interface ToolsInUse {
    readonly transport?: ToolsTransport;
    /** Agents connected over HTTP, with the version each negotiated. */
    readonly clients: readonly ConnectedClient[];
}

/** The Signalium server as the developer panel shows it: health, tools, resources. */
export function serverSnapshot(
    tools: SignaliumTools | undefined,
    inUse: ToolsInUse | undefined,
): ServerSnapshot {
    const transport = inUse?.transport;
    const overAcp = transport?.transport === 'acp';
    const [client] = inUse?.clients ?? [];
    const server: ServerDescriptor = {
        id: SIGNALIUM,
        name: tools?.info.title ?? 'Signalium',
        version: tools?.info.version,
        description: 'Validate, describe, render and play patches; the language guide and presets.',
        protocolVersion: overAcp ? MCP_PROTOCOL_VERSION : client?.protocolVersion,
        supportedProtocolVersions: overAcp
            ? [MCP_PROTOCOL_VERSION]
            : [...SUPPORTED_PROTOCOL_VERSIONS],
        capabilities: ['tools', 'resources', 'prompts', 'elicitation'],
        health: !tools ? 'unreachable' : transport ? 'ok' : 'unknown',
        expectedProtocolVersion: overAcp ? undefined : client?.protocolVersion,
        statusMessage: !tools
            ? 'The tools did not load; agents start without them.'
            : !transport
              ? 'Offered to the agent when it starts.'
              : overAcp
                ? 'On the agent’s own connection (MCP-over-ACP).'
                : `Over HTTP at ${transport.url}${client ? `, used by ${client.name} ${client.version}` : ''}.`,
    };
    return {
        servers: [server],
        tools: (tools?.allTools() ?? []).map(({ name, title, description }) => ({
            name,
            title,
            description,
            serverId: SIGNALIUM,
        })),
        enabled: { [SIGNALIUM]: (tools?.listTools() ?? []).map(({ name }) => name) },
        resources: (tools?.listResources() ?? []).map((resource) => ({
            uri: resource.uri,
            name: resource.title,
            description: resource.description,
            mimeType: resource.mimeType,
            serverId: SIGNALIUM,
        })),
    };
}
