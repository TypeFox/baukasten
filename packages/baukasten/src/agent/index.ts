'use client';

/**
 * baukasten-ui/agent
 *
 * Components and headless state for agent-driven applications.
 *
 * Nothing here names a wire protocol. Adapters — which live in their own
 * subpaths so a protocol revision touches one place and tree-shakes away for
 * anyone not using it — map MCP, ACP or a bespoke stream onto these types.
 *
 * Wired into the package as `baukasten-ui/agent`, with the session layer
 * alone (no React) at `/agent/session`, the adapters at `/agent/mcp` and
 * `/agent/acp` and the scripted agent at `/agent/testing`. All five share one
 * module graph, so a `TranscriptAction` produced by an adapter is the same
 * type the reducer here consumes.
 */

// The session layer, React-free, also served alone as `/agent/session`.
export * from './session';

export { useTranscript } from './useTranscript';
export type { SendUserMessageOptions, UseTranscriptReturn } from './useTranscript';

export { useAgentSession } from './useAgentSession';
export type { InputEntry, UseAgentSessionOptions, UseAgentSessionReturn } from './useAgentSession';

export { commandTrigger, detectTrigger, mentionTrigger } from './triggers';
export type {
    ActiveTrigger,
    DetectOptions,
    Trigger,
    TriggerItem,
    TriggerPosition,
} from './triggers';

export { useAttachments } from './useAttachments';
export type { UseAttachmentsOptions, UseAttachmentsReturn } from './useAttachments';

export { useSourceQuery } from './useSourceQuery';
export type { UseSourceQueryOptions, UseSourceQueryReturn } from './useSourceQuery';

export { DensityProvider, densityForWidth, useAutoDensity, useDensity } from './density';
export type { Density, DensityProviderProps } from './density';

export {
    ExpansionProvider,
    useExpansion,
    useExpansionContext,
    useExpansionStore,
} from './expansion';
export type { ExpansionProviderProps, ExpansionStore } from './expansion';

export {
    countByKind,
    filterEntries,
    isEmptyFilter,
    isProblem,
    marksFor,
    matchesFilter,
    nextMark,
    pendingApprovals,
    undoneAfter,
} from './transcriptView';
export type { Mark, MarkKind, TranscriptFilterState } from './transcriptView';

export { useMarkNavigation } from './useMarkNavigation';
export type { UseMarkNavigationOptions, UseMarkNavigationReturn } from './useMarkNavigation';

export { defaultEntryFallback, mergeRenderers, renderEntry } from './renderers';
export type { EntryRenderer, EntryRendererProps, TranscriptRenderers } from './renderers';

// ─── Components ─────────────────────────────────────────────────────────────

export * from './components';
