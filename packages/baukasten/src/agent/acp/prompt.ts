/**
 * A composed prompt as ACP content blocks.
 *
 * The composer holds a {@link PromptValue} — text runs with pinned mentions and
 * a leading command — and a list of attachments. ACP wants an array of content
 * blocks. Every application that sends a prompt wrote the conversion between
 * the two, and wrote the same three decisions into it: what a command becomes,
 * what a mention becomes, and how a file the user dropped gets onto the wire.
 *
 * **Why this is async.** An attachment from {@link useAttachments} carries a
 * `File`, and the only way to read one is a promise. The alternative — a
 * synchronous mapper over data read beforehand — moves the reading into every
 * caller rather than removing it, and each caller then has to know which
 * attachments need it and how a binary file becomes base64. The one place this
 * runs is just before `session/prompt`, which is awaited anyway, so the promise
 * costs nothing there. An attachment that has *already* been read — by a relay
 * on the far side of a process boundary, where a `File` means nothing — carries
 * its contents in `contents`, and is used as is without reading anything.
 * `data` is the application's and is never read here; a hook that wants it
 * is {@link AcpPromptOptions.attachment}.
 */

import { attachmentMediaKind, readAttachmentFile } from '../attachments';
import { promptCommand, promptMentions, promptToText } from '../prompt';
import type {
    AttachmentContents,
    PromptAttachment,
    PromptCommandNode,
    PromptMentionNode,
    PromptValue,
} from '../types';
import type { AcpPromptCapabilities, AcpPromptContentBlock, AcpPromptResource } from './protocol';

/** Content a mention carries in its `data` to be sent as a resource rather than a label. */
export interface AcpMentionContents {
    readonly uri: string;
    /** When present, the mention is sent whole as an embedded resource. */
    readonly text?: string;
    readonly mimeType?: string;
}

/**
 * A block, several, `null` for "send nothing for this", or `undefined` to fall
 * through to the default.
 */
type HookResult = AcpPromptContentBlock | readonly AcpPromptContentBlock[] | null | undefined;

export interface AcpPromptOptions {
    /**
     * What the agent said in `initialize` that it accepts.
     *
     * When given, the prompt keeps to it: an embedded text resource becomes a
     * text block for an agent without `embeddedContext`, and an image, audio or
     * binary file the agent cannot take makes the conversion reject, saying
     * which attachment — sending it anyway is a protocol error the user would
     * see as a failed turn with no reason. When omitted, nothing is gated: the
     * caller is vouching for the agent.
     */
    readonly capabilities?: AcpPromptCapabilities;

    /**
     * Turns a command the *application* owns into text, before it is sent.
     *
     * Return the whole prompt's text, or `undefined` to send the command as
     * ACP does — `/name` followed by whatever the user typed after it, which
     * the agent parses. For a command that came from the application rather
     * than the agent (a prompt template, say), the agent has never heard of
     * the name, so the application expands it first; `command.serverId` is
     * usually how it tells the two apart.
     *
     * @example
     * ```ts
     * expandCommand: async (command, rest) => {
     *     if (command.serverId !== MINE) return undefined;
     *     const text = await expand(command.name, command.arguments);
     *     const tail = promptToText(rest).trim();
     *     return tail ? `${text}\n\n${tail}` : text;
     * }
     * ```
     */
    readonly expandCommand?: (
        command: PromptCommandNode,
        rest: PromptValue,
    ) => string | undefined | Promise<string | undefined>;

    /**
     * The block for one mention, when the default is not right.
     *
     * The default reads {@link AcpMentionContents} from `mention.data`, then
     * falls back to the mention's `id` when it is a URI; anything else sends
     * no block, and the mention reaches the agent only as its label in the
     * text.
     */
    readonly mention?: (mention: PromptMentionNode) => HookResult;

    /**
     * The blocks for one attachment, when the default is not right — an
     * attachment of the application's own that is not a file at all.
     */
    readonly attachment?: (attachment: PromptAttachment) => HookResult | Promise<HookResult>;
}

/**
 * The prompt's text, then a block per distinct mention, then a block per
 * attachment.
 *
 * Mentions are sent once each however often they appear: the text already
 * says where, and the agent needs the thing itself only once.
 *
 * Rejects with an `Error` the user can read when an attachment cannot be read
 * or the agent cannot take it.
 */
export async function toAcpPrompt(
    value: PromptValue,
    attachments: readonly PromptAttachment[],
    options: AcpPromptOptions = {},
): Promise<AcpPromptContentBlock[]> {
    const text = await promptText(value, options);

    // Each block with the name the user knows it by, for an error that says
    // which attachment the agent could not take.
    const extra: (readonly [AcpPromptContentBlock, string])[] = [];
    const seen = new Set<string>();
    for (const mention of promptMentions(value)) {
        if (seen.has(mention.id)) continue;
        seen.add(mention.id);
        const hooked = options.mention?.(mention);
        for (const block of blocks(hooked !== undefined ? hooked : mentionBlock(mention))) {
            extra.push([block, mention.label]);
        }
    }

    for (const attachment of attachments) {
        const hooked = await options.attachment?.(attachment);
        const produced = hooked !== undefined ? hooked : await attachmentBlock(attachment);
        for (const block of blocks(produced)) extra.push([block, attachment.name]);
    }

    // A prompt of only attachments has no sentence to send, and an empty text
    // block in front of them says nothing.
    const head: AcpPromptContentBlock[] =
        text.trim() === '' && extra.length > 0 ? [] : [{ type: 'text', text }];

    // Gated last, so a hook's block is held to the capabilities like the
    // default's.
    return [...head, ...extra.map(([block, name]) => gate(block, name, options.capabilities))];
}

async function promptText(value: PromptValue, options: AcpPromptOptions): Promise<string> {
    const command = promptCommand(value);
    if (command && options.expandCommand) {
        const expanded = await options.expandCommand(command, value.slice(1));
        if (expanded !== undefined) return expanded;
    }
    // A command is written `/name …`: ACP has no structured form for one, and
    // the agent parses what follows the name as the command's input.
    return promptToText(value);
}

function blocks(result: HookResult): readonly AcpPromptContentBlock[] {
    if (result == null) return [];
    return isBlockList(result) ? result : [result];
}

function isBlockList(
    result: AcpPromptContentBlock | readonly AcpPromptContentBlock[],
): result is readonly AcpPromptContentBlock[] {
    return Array.isArray(result);
}

/** A URI with a scheme — `file:`, `https:`, an application's own. */
const URI = /^[a-z][a-z0-9+.-]*:/i;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function optionalString(value: unknown): string | undefined {
    return typeof value === 'string' && value !== '' ? value : undefined;
}

function mentionBlock(mention: PromptMentionNode): AcpPromptContentBlock | null {
    const data = isRecord(mention.data) ? mention.data : {};
    const uri = optionalString(data.uri) ?? (URI.test(mention.id) ? mention.id : undefined);
    if (uri === undefined) return null;

    const mimeType = optionalString(data.mimeType);
    if (typeof data.text === 'string') {
        return {
            type: 'resource',
            resource: { uri, text: data.text, ...(mimeType ? { mimeType } : {}) },
        };
    }
    return { type: 'resource_link', uri, name: mention.label, ...(mimeType ? { mimeType } : {}) };
}

/** The contents given, or none when they hold nothing to send. */
function readContents(given: AttachmentContents | undefined): AttachmentContents | undefined {
    if (!given) return undefined;
    const contents: AttachmentContents = {
        uri: optionalString(given.uri),
        text: typeof given.text === 'string' ? given.text : undefined,
        blob: typeof given.blob === 'string' ? given.blob : undefined,
        mimeType: optionalString(given.mimeType),
    };
    return contents.uri !== undefined || contents.text !== undefined || contents.blob !== undefined
        ? contents
        : undefined;
}

async function attachmentBlock(attachment: PromptAttachment): Promise<AcpPromptContentBlock> {
    const given = readContents(attachment.contents);
    const contents =
        given && (given.text !== undefined || given.blob !== undefined)
            ? given
            : attachment.file
              ? { ...(await readAttachmentFile(attachment, attachment.file)), uri: given?.uri }
              : given;

    if (!contents) {
        throw new Error(
            `Couldn't attach ${attachment.name}: there is nothing to send. ` +
                'Attach the file again.',
        );
    }

    const mimeType = contents.mimeType ?? optionalString(attachment.mimeType);
    const uri = contents.uri ?? `attachment:///${encodeURIComponent(attachment.name)}`;

    if (contents.text !== undefined) {
        return {
            type: 'resource',
            resource: { uri, text: contents.text, mimeType: mimeType ?? 'text/plain' },
        };
    }

    if (contents.blob !== undefined) {
        const kind = attachmentMediaKind(attachment, mimeType);
        if (kind === 'image' && mimeType) {
            return { type: 'image', data: contents.blob, mimeType };
        }
        if (kind === 'audio' && mimeType) {
            return { type: 'audio', data: contents.blob, mimeType };
        }
        return {
            type: 'resource',
            resource: { uri, blob: contents.blob, ...(mimeType ? { mimeType } : {}) },
        };
    }

    return { type: 'resource_link', uri, name: attachment.name, ...(mimeType ? { mimeType } : {}) };
}

/**
 * Holds a block to what the agent accepts.
 *
 * Text and links pass: every agent must take them. An embedded text resource
 * degrades to text, which loses only the framing. Nothing else degrades
 * honestly — a link to an `attachment:` URI the agent cannot open is a lie
 * about what was sent — so the rest is refused, naming the attachment.
 */
function gate(
    block: AcpPromptContentBlock,
    name: string,
    capabilities: AcpPromptCapabilities | undefined,
): AcpPromptContentBlock {
    if (!capabilities) return block;

    switch (block.type) {
        case 'image':
            if (capabilities.image) return block;
            throw new Error(`Couldn't send ${name}: this agent doesn't accept images.`);
        case 'audio':
            if (capabilities.audio) return block;
            throw new Error(`Couldn't send ${name}: this agent doesn't accept audio.`);
        case 'resource':
            return capabilities.embeddedContext ? block : inline(block, name);
        default:
            return block;
    }
}

function inline(block: AcpPromptResource, name: string): AcpPromptContentBlock {
    const { resource } = block;
    if ('text' in resource) return { type: 'text', text: `${resource.uri}:\n${resource.text}` };
    throw new Error(`Couldn't send ${name}: this agent doesn't accept attached files.`);
}
