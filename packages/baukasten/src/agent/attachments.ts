/**
 * Reading an attachment into plain data.
 *
 * An attachment from {@link useAttachments} carries a `File`, which is a
 * handle into the process that holds it. That is fine for an adapter running
 * beside the composer, and useless for one in another process: a webview can
 * post a `File`'s bytes to an extension host, but not the `File`. So the bytes
 * are read where the file is, into {@link AttachmentContents}, and the
 * attachment crosses with those instead.
 *
 * The reading lives here rather than in an adapter because it decides nothing
 * about a protocol — only whether a file is text or bytes — and both sides of
 * a relay need the same answer: the view reads before posting, and an adapter
 * beside the composer reads before sending.
 */

import type { AttachmentContents, PromptAttachment } from './types';

/** Whether an attachment is an image or audio, which are always sent as bytes. */
export function attachmentMediaKind(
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

function nonEmpty(value: string | undefined): string | undefined {
    return value === '' ? undefined : value;
}

/**
 * Reads a file as text or as base64.
 *
 * A file whose type says text is read as text. One whose type says nothing — a
 * `.sig`, a `Makefile`, anything the browser has no mapping for — is read as
 * text if it decodes as UTF-8, which is what a person attaching it expects,
 * and as bytes if it does not. Images and audio are always bytes.
 *
 * Rejects with an `Error` that names the attachment when the file cannot be
 * read — it may have been deleted, or the permission to read it withdrawn,
 * since it was attached.
 */
export async function readAttachmentFile(
    attachment: PromptAttachment,
    file: File,
): Promise<AttachmentContents> {
    const mimeType = nonEmpty(file.type) ?? nonEmpty(attachment.mimeType);
    let bytes: Uint8Array;
    try {
        bytes = new Uint8Array(await file.arrayBuffer());
    } catch (error) {
        throw new Error(
            `Couldn't read ${attachment.name}: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }

    const binary =
        attachmentMediaKind(attachment, mimeType) !== undefined ||
        (mimeType !== undefined && !TEXT_TYPES.test(mimeType));
    if (!binary) {
        const text = decodeUtf8(bytes);
        if (text !== undefined) return mimeType ? { text, mimeType } : { text };
    }
    return mimeType ? { blob: toBase64(bytes), mimeType } : { blob: toBase64(bytes) };
}

/**
 * The attachment as plain data, ready to cross a process boundary.
 *
 * Its `file` is read into `contents` (keeping a `uri` already there), and its
 * `file` and `previewUrl` are dropped: an object URL names a blob in this
 * document only, and would be a broken link anywhere else. Contents already
 * read are kept as they are, without reading the file again.
 *
 * Everything else — `data` included — is passed through, so it has to be plain
 * data already; that is the application's to keep.
 */
export async function toPortableAttachment(
    attachment: PromptAttachment,
): Promise<PromptAttachment> {
    const portable = { ...attachment };
    delete portable.file;
    delete portable.previewUrl;

    const { file, contents } = attachment;
    if (!file || contents?.text !== undefined || contents?.blob !== undefined) return portable;

    const read = await readAttachmentFile(attachment, file);
    return { ...portable, contents: contents?.uri ? { ...read, uri: contents.uri } : read };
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
