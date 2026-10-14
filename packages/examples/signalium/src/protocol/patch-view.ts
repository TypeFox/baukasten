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
    /** Its errors; with any, the view keeps playing the last patch without. */
    readonly errors: readonly Problem[];
}

/** An error in a patch, as the view shows it. */
export interface Problem {
    /** 1-based. */
    readonly line: number;
    readonly message: string;
    readonly code?: string;
}

/** Sent by the extension when a Signalium document is saved: the cue to recompile the sound. */
export const DocumentSaved = { method: 'signalium/DocumentSaved' };
export interface DocumentSave {
    readonly uri: string;
}

/** The patch view's webview panel type. */
export const PATCH_VIEW_TYPE = 'signalium.patchView';
