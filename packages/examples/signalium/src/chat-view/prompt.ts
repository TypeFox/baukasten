/**
 * A composed prompt as ACP content: the text, then a block for each mention
 * and each attachment. A Signalium prompt picked from `/` is expanded by the
 * extension into its text; an agent's command goes as `/name …`, as ACP says.
 */
import type { ContentBlock } from '@agentclientprotocol/sdk';
import {
    promptCommand,
    promptMentions,
    promptToText,
    type PromptAttachment,
    type PromptValue,
} from 'baukasten-ui/agent';
import { ExpandPrompt, type ExpandPromptParams, type Mention } from '../protocol/agent.js';
import { EXTENSION, messenger } from './messenger';
import { isSignaliumCommand } from './sources';

/** What a file picked in VS Code carries as its attachment's `data`. */
export interface PickedData {
    readonly uri: string;
    readonly text: string;
}

function pickedData(attachment: PromptAttachment): PickedData | undefined {
    const data = attachment.data as Partial<PickedData> | undefined;
    return typeof data?.uri === 'string' && typeof data.text === 'string'
        ? { uri: data.uri, text: data.text }
        : undefined;
}

export async function toContentBlocks(
    value: PromptValue,
    attachments: readonly PromptAttachment[],
): Promise<ContentBlock[]> {
    const command = promptCommand(value);
    let text = promptToText(value);
    if (command && isSignaliumCommand(command.data)) {
        const rest = promptToText(value.slice(1)).trim();
        const expanded = await messenger.sendRequest<ExpandPromptParams, string>(
            ExpandPrompt,
            EXTENSION,
            { name: command.name, arguments: command.arguments },
        );
        text = rest ? `${expanded}\n\n${rest}` : expanded;
    }

    const blocks: ContentBlock[] = [{ type: 'text', text }];
    const seen = new Set<string>();
    for (const mention of promptMentions(value)) {
        if (seen.has(mention.id)) continue;
        seen.add(mention.id);
        blocks.push({ ...(mention.data as Mention).block } as ContentBlock);
    }
    for (const attachment of attachments) {
        // Picked in VS Code: the extension already read it and knows its URI.
        // Pasted or dropped: only the file itself, under a URI of our own.
        const picked = pickedData(attachment);
        const resource = picked
            ? picked
            : attachment.file
              ? {
                    uri: `attachment:///${encodeURIComponent(attachment.name)}`,
                    text: await attachment.file.text(),
                }
              : undefined;
        if (!resource) continue;
        blocks.push({
            type: 'resource',
            resource: { ...resource, mimeType: attachment.mimeType || 'text/plain' },
        });
    }
    return blocks;
}
