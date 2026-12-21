/**
 * Widgets in a `Transcript`: each is an entry of kind `widget`, which
 * `attachWidgetHub` adds when the agent shows one.
 */

import type { EntryRenderer } from '../agent/renderers';
import type { CustomEntry, TranscriptEntry } from '../agent/types';
import { WIDGET_ENTRY_KIND, type WidgetEntryData } from './attachWidgetHub';
import { WidgetFrame, type WidgetFrameProps } from './WidgetFrame/WidgetFrame';

/** Whether an entry is a widget's. */
export function isWidgetEntry(
    entry: TranscriptEntry | undefined,
): entry is CustomEntry & { readonly data: WidgetEntryData } {
    return (
        entry?.kind === WIDGET_ENTRY_KIND &&
        typeof (entry as CustomEntry).data === 'object' &&
        typeof ((entry as CustomEntry).data as Partial<WidgetEntryData> | null)?.widgetId ===
            'string'
    );
}

/**
 * The renderer for `widget` entries, for `TranscriptRenderers.custom`. The
 * frames take `options`; a chat defaults to keeping what is on screen when
 * a renderer changes.
 *
 * Pass {@link isWidgetEntry} as the Transcript's `keepMounted`, so a long
 * conversation's windowing does not unload the widgets it scrolls past.
 *
 * @example
 * ```tsx
 * <WidgetProvider hub={hub} runtimeUrl={runtimeUrl} libraries={libraries}>
 *   <Transcript
 *     entries={entries}
 *     renderers={{ ...renderers, custom: { widget: widgetEntryRenderer() } }}
 *     keepMounted={isWidgetEntry}
 *   />
 * </WidgetProvider>
 * ```
 */
export function widgetEntryRenderer(
    options: Omit<WidgetFrameProps, 'widgetId'> = {},
): EntryRenderer<CustomEntry> {
    return function WidgetEntry({ entry }) {
        if (!isWidgetEntry(entry)) return null;
        return <WidgetFrame {...options} widgetId={entry.data.widgetId} />;
    };
}
