/**
 * The messages between the extension and the patch view. Shared by both, so
 * it imports nothing from either.
 */

/** Sent by the extension whenever a Signalium document has been validated. */
export const DocumentUpdated = { method: 'signalium/DocumentUpdated' };

/** Sent by the view once it listens, so the extension can send the latest patch. */
export const PatchViewReady = { method: 'signalium/PatchViewReady' };

export interface DocumentUpdate {
    readonly uri: string;
    /** The patch, serialized by Langium's JsonSerializer. */
    readonly content: string;
}

/** The patch view's webview panel type. */
export const PATCH_VIEW_TYPE = 'signalium.patchView';
