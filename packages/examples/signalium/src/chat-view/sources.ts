/**
 * Where the composer's `@` and `/` menus get their items: mentions and the
 * Signalium prompts from the extension, the agent's own commands from its
 * `available_commands_update`. The editor never learns which is which.
 */
import {
    serverId,
    type CommandItem,
    type CommandSource,
    type MentionItem,
    type MentionSource,
} from 'baukasten-ui/agent';
import { createCommandSource, type McpPort } from 'baukasten-ui/agent/mcp';
import {
    CompleteArgument,
    ListPrompts,
    SearchMentions,
    type CompleteArgumentParams,
    type Mention,
    type PromptInfo,
    type SearchMentionsParams,
} from '../protocol/agent.js';
import { EXTENSION, messenger } from './messenger';

/** Marks a command as one of Signalium's prompts rather than the agent's. */
export interface SignaliumCommand {
    readonly signalium: true;
}

export function isSignaliumCommand(data: unknown): data is SignaliumCommand {
    return (data as Partial<SignaliumCommand> | undefined)?.signalium === true;
}

export const mentionSource: MentionSource = {
    async search({ query }) {
        const found = await messenger.sendRequest<SearchMentionsParams, readonly Mention[]>(
            SearchMentions,
            EXTENSION,
            { query },
        );
        return {
            items: found.map(
                (mention): MentionItem => ({
                    id: mention.id,
                    kind: mention.kind,
                    label: mention.label,
                    description: mention.description,
                    group: mention.group,
                    data: mention,
                }),
            ),
            // The open file changes as the user types.
            ttlMs: 2_000,
        };
    },
};

/**
 * The Signalium server, as the MCP adapter's port: its prompts and argument
 * completion, asked of the extension. The adapter does the mapping.
 */
const signaliumPort: McpPort = {
    async listPrompts() {
        return {
            prompts: await messenger.sendRequest<void, readonly PromptInfo[]>(
                ListPrompts,
                EXTENSION,
            ),
        };
    },
    async listResources() {
        // `@` takes resources from the Langium-backed source instead.
        return { resources: [] };
    },
    async complete({ ref, argument }) {
        const values =
            ref.type === 'ref/prompt'
                ? await messenger.sendRequest<CompleteArgumentParams, readonly string[]>(
                      CompleteArgument,
                      EXTENSION,
                      { prompt: ref.name, argument: argument.name, partial: argument.value },
                  )
                : [];
        return { completion: { values } };
    },
};

/** The agent's commands and Signalium's prompts, in one `/` menu. */
export function commandSource(agentCommands: () => readonly CommandItem[]): CommandSource {
    const prompts = createCommandSource(signaliumPort, { serverId: serverId('signalium') });
    return {
        async search(query) {
            const { items } = await prompts.search(query);
            // A pinned command keeps only its data, so the mark goes there.
            const signalium = items.map((item) => ({
                ...item,
                group: 'Signalium',
                data: { signalium: true } satisfies SignaliumCommand,
            }));
            const agent = agentCommands().map((command) => ({ ...command, group: 'Agent' }));
            const wanted = query.query.toLowerCase();
            return {
                items: [
                    ...signalium,
                    ...agent.filter((command) => command.name.toLowerCase().includes(wanted)),
                ],
            };
        },
        // Only Signalium's prompts declare arguments: ACP commands take free text.
        completeArgument: prompts.completeArgument,
    };
}
