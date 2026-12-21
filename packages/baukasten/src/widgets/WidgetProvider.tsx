/**
 * What every widget in a view shares: the hub it follows, where the runtime
 * is, the libraries and view actions this view offers, and what a display
 * mode means here.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, ModalBody, ModalHeader } from '../components/Modal';
import type { WidgetHubView } from './createWidgetHub';
import type { ViewActionHandler, WidgetLibraries } from './hostBridge';
import { findWidget } from './hubState';
import type { WidgetId } from './types';
import { watchTheme } from './theme';
import { WidgetContext, type WidgetContextValue, type WidgetDisplayMode } from './widgetContext';
import { WidgetFrame } from './WidgetFrame/WidgetFrame';
import * as styles from './WidgetFrame/WidgetFrame.css';

export interface WidgetProviderProps {
    /** The hub, beside the view or through `connectToWidgetHub`. */
    hub: WidgetHubView;
    /**
     * The runtime page, on an origin other than this page's:
     * `serveWidgetRuntime`'s `url`, or wherever the application serves
     * `baukasten-ui/widgets/runtime/index.html`.
     */
    runtimeUrl: string;
    /** The modules renderers may import, by specifier: a URL each, or a loader. */
    libraries?: WidgetLibraries;
    /** Handlers of the host actions registered to run in the view (`where: 'view'`). */
    actions?: Readonly<Record<string, ViewActionHandler>>;
    /**
     * A widget asked for another display mode. Return `true` when the
     * application shows it itself — in an editor tab, say. Otherwise
     * fullscreen opens the widget in a modal over the page.
     */
    onDisplayMode?: (widgetId: WidgetId, mode: WidgetDisplayMode) => boolean | void;
    /** Opens a link a widget asked for. @default a new window, http and https only */
    openLink?: (url: string) => void | Promise<void>;
    /** The tallest an inline widget grows before it scrolls inside. @default 480 */
    maxHeight?: number;
    /** What widgets are told the host is. @default 'web' */
    platform?: 'web' | 'desktop';
    children?: React.ReactNode;
}

/**
 * Lifts pointer events off every widget while a pointer is pressed on the
 * page: a drag or a resize that crosses a frame would otherwise lose the
 * pointer to it. One attribute on the root, which the frames' style reads.
 */
function useDragGuard(): void {
    useEffect(() => {
        const root = document.documentElement;
        const press = () => root.setAttribute(styles.DRAGGING_ATTRIBUTE, '');
        const release = () => root.removeAttribute(styles.DRAGGING_ATTRIBUTE);
        document.addEventListener('pointerdown', press, true);
        document.addEventListener('pointerup', release, true);
        document.addEventListener('pointercancel', release, true);
        window.addEventListener('blur', release);
        return () => {
            release();
            document.removeEventListener('pointerdown', press, true);
            document.removeEventListener('pointerup', release, true);
            document.removeEventListener('pointercancel', release, true);
            window.removeEventListener('blur', release);
        };
    }, []);
}

/**
 * Gives every `WidgetFrame` below it the hub, the runtime and what this view
 * offers widgets.
 *
 * @example
 * ```tsx
 * <WidgetProvider hub={hub} runtimeUrl={runtime.url} libraries={libraries}
 *                 actions={{ openFile: ({ path }) => openEditor(path) }}>
 *   <WidgetFrame widgetId={id} />
 * </WidgetProvider>
 * ```
 */
export const WidgetProvider: React.FC<WidgetProviderProps> = ({
    hub,
    runtimeUrl,
    libraries,
    actions,
    onDisplayMode,
    openLink,
    maxHeight = 480,
    platform = 'web',
    children,
}) => {
    const [fullscreen, setFullscreen] = useState<WidgetId | undefined>();
    useDragGuard();

    // One watcher for every frame: each reads the theme where it sits.
    const themeListeners = useRef(new Set<() => void>());
    useEffect(
        () =>
            watchTheme(document, () => {
                for (const listener of [...themeListeners.current]) listener();
            }),
        [],
    );
    const subscribeTheme = useCallback((listener: () => void) => {
        themeListeners.current.add(listener);
        return () => {
            themeListeners.current.delete(listener);
        };
    }, []);

    const handler = useRef(onDisplayMode);
    handler.current = onDisplayMode;
    const requestDisplayMode = useCallback(
        (
            widgetId: WidgetId,
            mode: WidgetDisplayMode,
            from: WidgetDisplayMode,
        ): WidgetDisplayMode => {
            if (mode === from) return from;
            if (handler.current?.(widgetId, mode) === true) return from;
            setFullscreen(mode === 'fullscreen' ? widgetId : undefined);
            // The inline frame stays inline, showing where the widget went; the modal's frame closes.
            return 'inline';
        },
        [],
    );

    const value = useMemo<WidgetContextValue>(
        () => ({
            hub,
            runtimeUrl,
            libraries: libraries ?? {},
            actions: actions ?? {},
            openLink,
            maxHeight,
            platform,
            fullscreen,
            requestDisplayMode,
            subscribeTheme,
        }),
        [
            hub,
            runtimeUrl,
            libraries,
            actions,
            openLink,
            maxHeight,
            platform,
            fullscreen,
            requestDisplayMode,
            subscribeTheme,
        ],
    );

    const title = fullscreen ? findWidget(hub.state, fullscreen)?.title : undefined;

    return (
        <WidgetContext.Provider value={value}>
            {children}
            <Modal
                open={fullscreen !== undefined}
                onClose={() => setFullscreen(undefined)}
                size="fullscreen"
            >
                <ModalHeader onClose={() => setFullscreen(undefined)}>
                    {title ?? 'Widget'}
                </ModalHeader>
                <ModalBody className={styles.fullscreenBody}>
                    {fullscreen && <WidgetFrame widgetId={fullscreen} displayMode="fullscreen" />}
                </ModalBody>
            </Modal>
        </WidgetContext.Provider>
    );
};
