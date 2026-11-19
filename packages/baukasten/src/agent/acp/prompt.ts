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
 * its contents in `data` as {@link AcpAttachmentContents}, and is used as is
 * without reading anything.
 */

import { promptCommand, promptMentions, promptToText } from '../prompt';
import type { PromptAttachment, PromptCommandNode, PromptMentionNode, PromptValue } from '../types';
import type { AcpPromptCapabilities, AcpPromptContentBlock, AcpPromptResource } from './protocol';

/**
 * An attachment's contents, already read, as its `data`.
 *
 * ACP's own resource-contents shape, so a relay that reads a file before
 * posting it across a process boundary writes the thing the agent will be
 * sent: `text` for a text file, `blob` (base64) for anything else. `uri` is
 * where the file lives, when it lives somewhere the agent could also read; a
 * pasted or dropped file has no such place and gets an `attachment:` URI.
 *
 * With only a `uri`, the attachment is sent as a link for the agent to read
 * itself.
 */
export interface AcpAttachmentContents {
    readonly uri?: string;
    readonly text?: string;
    readonly blob?: string;
    readonly mimeType?: string;
}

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

function readContents(data: unknown): AcpAttachmentContents | undefined {
    if (!isRecord(data)) return undefined;
    const contents: AcpAttachmentContents = {
        uri: optionalString(data.uri),
        text: typeof data.text === 'string' ? data.text : undefined,
        blob: typeof data.blob === 'string' ? data.blob : undefined,
        mimeType: optionalString(data.mimeType),
    };
    return contents.uri !== undefined || contents.text !== undefined || contents.blob !== undefined
        ? contents
        : undefined;
}

async function attachmentBlock(attachment: PromptAttachment): Promise<AcpPromptContentBlock> {
    const given = readContents(attachment.data);
    const contents =
        given && (given.text !== undefined || given.blob !== undefined)
            ? given
            : attachment.file
              ? { ...(await readFile(attachment, attachment.file)), uri: given?.uri }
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
        const kind = mediaKind(attachment, mimeType);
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

function mediaKind(
    attachment: PromptAttachment,
    mimeType: string | undefined,
): 'image' | 'audio' | undefined {
    if (mimeType?.startsWith('image/')) return 'image';
    if (mimeType?.startsWith('audio/')) return 'audio';
    if (attachment.kind === 'image') return 'image';
    if (attachment.kind === 'audio') return 'audio';
    return undefined;
}

/** Types that are text whatever their top-level type says. */
const TEXT_TYPES =
    /^(text\/|application\/(json|xml|javascript|typescript|x-yaml|yaml|toml)\b)|\+(json|xml)\b/;

/**
 * Reads a file as text or as base64.
 *
 * A file whose type says text is read as text. One whose type says nothing — a
 * `.sig`, a `Makefile`, anything the browser has no mapping for — is read as
 * text if it decodes as UTF-8, which is what a person attaching it expects,
 * and as bytes if it does not. Images and audio are always bytes.
 */
async function readFile(attachment: PromptAttachment, file: File): Promise<AcpAttachmentContents> {
    const mimeType = optionalString(file.type) ?? optionalString(attachment.mimeType);
    let bytes: Uint8Array;
    try {
        bytes = new Uint8Array(await file.arrayBuffer());
    } catch (error) {
        throw new Error(
            `Couldn't read ${attachment.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
    }

    const binary =
        mediaKind(attachment, mimeType) !== undefined ||
        (mimeType !== undefined && !TEXT_TYPES.test(mimeType));
    if (!binary) {
        const text = decodeUtf8(bytes);
        if (text !== undefined) return { text, mimeType };
    }
    return { blob: toBase64(bytes), mimeType };
}

function decodeUtf8(bytes: Uint8Array): string | undefined {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return undefined;
    }
}

/**
 * Base64 without Node's `Buffer`, so this runs in a webview as well as an
 * extension host. Chunked because `String.fromCharCode(...bytes)` on a large
 * file overflows the argument limit.
 */
function toBase64(bytes: Uint8Array): string {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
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
