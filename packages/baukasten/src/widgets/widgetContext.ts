/**
 * The context a `WidgetProvider` gives its frames, and the hooks that follow
 * its hub.
 */

import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import type { WidgetHubView } from './createWidgetHub';
import type { ViewActionHandler, WidgetLibraries } from './hostBridge';
import { findWidget } from './hubState';
import type { WidgetHubState, WidgetId, WidgetInstance } from './types';

export type WidgetDisplayMode = 'inline' | 'fullscreen';

/** What `WidgetFrame` takes from its provider. */
export interface WidgetContextValue {
    readonly hub: WidgetHubView;
    readonly runtimeUrl: string;
    readonly libraries: WidgetLibraries;
    readonly actions: Readonly<Record<string, ViewActionHandler>>;
    readonly openLink?: (url: string) => void | Promise<void>;
    readonly maxHeight: number;
    readonly platform: 'web' | 'desktop';
    /** The widget shown in the fullscreen modal, if any. */
    readonly fullscreen?: WidgetId;
    /** Asks for a mode for one widget; resolves with the mode its asking frame is in after. */
    requestDisplayMode(
        widgetId: WidgetId,
        mode: WidgetDisplayMode,
        from: WidgetDisplayMode,
    ): WidgetDisplayMode;
    /** Hears that the theme may have changed. */
    subscribeTheme(listener: () => void): () => void;
}

export const WidgetContext = createContext<WidgetContextValue | undefined>(undefined);

/** The provider's value. Throws outside a {@link WidgetProvider}, which a frame cannot work without. */
export function useWidgetContext(): WidgetContextValue {
    const value = useContext(WidgetContext);
    if (!value) throw new Error('A WidgetFrame needs a WidgetProvider above it.');
    return value;
}

/** The hub's state, followed. */
export function useWidgetHubState(hub?: WidgetHubView): WidgetHubState {
    const context = useContext(WidgetContext);
    const followed = hub ?? context?.hub;
    if (!followed) throw new Error('useWidgetHubState needs a hub, or a WidgetProvider above it.');
    const subscribe = useCallback(
        (listener: () => void) => followed.subscribe(listener),
        [followed],
    );
    return useSyncExternalStore(subscribe, () => followed.state);
}

/** One widget, followed; `undefined` until the hub has it. */
export function useWidget(
    widgetId: WidgetId | string,
    hub?: WidgetHubView,
): WidgetInstance | undefined {
    const state = useWidgetHubState(hub);
    return findWidget(state, widgetId as WidgetId);
}
