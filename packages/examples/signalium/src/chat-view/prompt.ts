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

/** Where an attached file came from, when the extension picked it. */
const origins = new WeakMap<File, string>();

/** A file the extension read, as an attachment `useAttachments` can hold. */
export function attachmentFile(name: string, text: string, mimeType: string, uri: string): File {
    const file = new File([text], name, { type: mimeType });
    origins.set(file, uri);
    return file;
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
        if (!attachment.file) continue;
        blocks.push({
            type: 'resource',
            resource: {
                uri:
                    origins.get(attachment.file) ??
                    `attachment:///${encodeURIComponent(attachment.name)}`,
                mimeType: attachment.mimeType || 'text/plain',
                text: await attachment.file.text(),
            },
        });
    }
    return blocks;
}
