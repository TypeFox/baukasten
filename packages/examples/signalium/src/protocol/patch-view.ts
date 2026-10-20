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

/** Sent by the view when a node is clicked: show where it is declared. */
export const RevealDeclaration = { method: 'signalium/RevealDeclaration' };
export interface Reveal {
    readonly uri: string;
    /** 0-based, as in the language server's ranges. */
    readonly line: number;
    readonly character: number;
}

/**
 * A request from the extension: render a patch offline and measure the mix,
 * for an agent's render tool. Answered with {@link RenderResult}; the view
 * reports how far it got with {@link RenderProgress} meanwhile.
 */
export const RenderPatch = { method: 'signalium/RenderPatch' };
export interface RenderParams {
    /** Echoed in each {@link RenderProgress}. */
    readonly id: string;
    /** The patch, serialized by Langium's JsonSerializer. */
    readonly content: string;
    readonly bars: number;
}
export interface RenderResult {
    readonly seconds: number;
    readonly bars: number;
    readonly rms: number;
    readonly peak: number;
    readonly clippedSamples: number;
    readonly bands: { readonly low: number; readonly mid: number; readonly high: number };
}

export const RenderProgress = { method: 'signalium/RenderProgress' };
export interface RenderProgressParams {
    readonly id: string;
    readonly done: number;
    readonly total: number;
    readonly message: string;
}

/**
 * A request from the extension: play this patch live, for an agent's play
 * tool (the user has agreed to playback). Answered with what happened.
 */
export const PlayPatch = { method: 'signalium/PlayPatch' };
export interface PlayParams {
    readonly uri: string;
    /** The patch, serialized by Langium's JsonSerializer. */
    readonly content: string;
}
export interface PlayResult {
    readonly playing: boolean;
    /** Why not, when it isn't. */
    readonly reason?: string;
}

/** A request from the extension: stop live playback. */
export const StopPatch = { method: 'signalium/StopPatch' };

/** The patch view's webview panel type. */
export const PATCH_VIEW_TYPE = 'signalium.patchView';
