/**
 * Where the composer's `@` and `/` menus get their items: mentions and the
 * Signalium prompts from the extension, the agent's own commands from its
 * `available_commands_update`. The editor never learns which is which.
 */
import type { CommandItem, CommandSource, MentionItem, MentionSource } from 'baukasten-ui/agent';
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

/** The agent's commands and Signalium's prompts, in one `/` menu. */
export function commandSource(agentCommands: () => readonly CommandItem[]): CommandSource {
    let prompts: Promise<readonly PromptInfo[]> | undefined;
    return {
        async search({ query }) {
            prompts ??= messenger.sendRequest<void, readonly PromptInfo[]>(ListPrompts, EXTENSION);
            const signalium = (await prompts).map(
                (prompt): CommandItem => ({
                    name: prompt.name,
                    label: prompt.name,
                    description: prompt.description,
                    group: 'Signalium',
                    arguments: prompt.arguments,
                    data: { signalium: true } satisfies SignaliumCommand,
                }),
            );
            const agent = agentCommands().map((command) => ({ ...command, group: 'Agent' }));
            const wanted = query.toLowerCase();
            return {
                items: [...signalium, ...agent].filter((command) =>
                    command.name.toLowerCase().includes(wanted),
                ),
            };
        },
        async completeArgument(command, argument, partial) {
            return messenger.sendRequest<CompleteArgumentParams, readonly string[]>(
                CompleteArgument,
                EXTENSION,
                { prompt: command, argument, partial },
            );
        },
    };
}
