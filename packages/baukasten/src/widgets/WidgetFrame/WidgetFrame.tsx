import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { Icon } from '../../components/Icon';
import { IconButton } from '../../components/IconButton';
import { Spinner } from '../../components/Spinner';
import {
    WIDGET_SANDBOX,
    attachWidgetBridge,
    defaultOpenLink,
    type ViewActionHandler,
    type WidgetBridge,
} from '../hostBridge';
import type { McpAppsHostContext } from '../mcpApps';
import { readTheme, themeChanged, type WidgetTheme } from '../theme';
import type { WidgetError, WidgetId } from '../types';
import { useWidgetContext, useWidgetHubState, type WidgetDisplayMode } from '../widgetContext';
import { findWidget } from '../hubState';
import * as styles from './WidgetFrame.css';

/** What a frame does when the agent saves a new version of the renderer it shows. */
export type RendererChangePolicy = 'keep' | 'notify' | 'reload';

export interface WidgetFrameProps extends Omit<
    React.HTMLAttributes<HTMLDivElement>,
    'children' | 'title'
> {
    /** The widget, by the id `show_widget` gave it. */
    widgetId: string;
    /** The tallest it grows inline before scrolling inside. @default the provider's, 480 */
    maxHeight?: number;
    /**
     * When the renderer is saved again while this frame shows it:
     * `keep` the version on screen, `notify` with a reload button, or
     * `reload` at once. A widget that failed to render reloads either way.
     *
     * @default 'keep'
     */
    onRendererChange?: RendererChangePolicy;
    /**
     * Whether a reload keeps what the widget saved with `ctx.setState`, or
     * starts it afresh.
     *
     * @default 'keep'
     */
    reloadState?: 'keep' | 'discard';
    /** @default 'inline' */
    displayMode?: WidgetDisplayMode;
    /** The frame's accessible name. @default the widget's title */
    label?: string;
    /** Focus entered or left the widget. */
    onFocusChange?: (focused: boolean) => void;
}

/** Until the widget says how tall it is. */
const FIRST_HEIGHT = 120;

function errorLine(error: WidgetError): string {
    return error.line !== undefined ? `${error.message} (line ${error.line})` : error.message;
}

const PHASE_TITLES: Readonly<Record<WidgetError['phase'], string>> = {
    load: 'The widget could not load',
    render: 'The widget failed to render',
    update: 'The widget failed to update',
    runtime: 'The widget ran into an error',
};

/**
 * One widget: a sandboxed frame running its renderer, on the runtime's
 * origin, talking to the hub through the provider.
 *
 * Inline it is as tall as what it draws, up to `maxHeight`, and scrolls
 * inside beyond that. It starts at the height the widget last had, so a
 * transcript that loads again doesn't jump. Until the renderer has drawn,
 * it shows a spinner; when it fails, what failed and on which line.
 *
 * What the host can't see across origins the frame tells it: focus, which
 * draws a ring on the card; and keys the widget left alone, which arrive as
 * `keydown` events from the iframe so the host's shortcuts still work. While
 * a pointer is pressed on the page, frames let pointer events through, so a
 * drag doesn't stall over one.
 *
 * Needs a {@link WidgetProvider} above it.
 *
 * @example
 * ```tsx
 * <WidgetFrame widgetId={id} maxHeight={480} onRendererChange="notify" />
 * ```
 */
export const WidgetFrame: React.FC<WidgetFrameProps> = ({
    widgetId,
    maxHeight,
    onRendererChange = 'keep',
    reloadState = 'keep',
    displayMode = 'inline',
    label,
    onFocusChange,
    className,
    ...props
}) => {
    const context = useWidgetContext();
    const { hub } = context;
    const id = widgetId as WidgetId;
    const state = useWidgetHubState();
    const widget = findWidget(state, id);
    const revision = widget ? state.renderers[widget.rendererId] : undefined;

    const rootRef = useRef<HTMLDivElement>(null);
    const frameRef = useRef<HTMLIFrameElement>(null);
    const bridgeRef = useRef<WidgetBridge | undefined>(undefined);
    const themeRef = useRef<WidgetTheme | undefined>(undefined);

    // A new frame for every reload: the same element would keep the old document.
    const [generation, setGeneration] = useState(0);
    const [loadedRevision, setLoadedRevision] = useState<string>();
    const [height, setHeight] = useState<number | undefined>(widget?.height);
    const [focused, setFocused] = useState(false);
    const [left, setLeft] = useState(false);
    const [tornDown, setTornDown] = useState(false);
    // The frame's colour scheme must match its page's, or Chromium paints it opaque.
    const [scheme, setScheme] = useState<'light' | 'dark'>();

    const inline = displayMode === 'inline';
    const elsewhere = inline && context.fullscreen === id;
    const closed = widget?.status === 'closed';
    const live = widget !== undefined && !elsewhere && !left && !(closed && tornDown);
    const limit = maxHeight ?? context.maxHeight;

    // What the bridge's callbacks read when they run, not when it was made.
    const latest = useRef({ context, displayMode, onFocusChange, limit });
    latest.current = { context, displayMode, onFocusChange, limit };

    /** View actions, looked up when called, so the provider's latest handlers answer. */
    const viewActions = useMemo(
        () =>
            new Proxy({} as Record<string, ViewActionHandler>, {
                get: (_, name) =>
                    typeof name === 'string' ? latest.current.context.actions[name] : undefined,
            }),
        [],
    );

    const hostContext = useCallback((): McpAppsHostContext => {
        const element = rootRef.current;
        const theme = element ? readTheme(element) : undefined;
        themeRef.current = theme;
        if (theme) setScheme(theme.kind === 'light' ? 'light' : 'dark');
        const mode = latest.current.displayMode;
        return {
            theme: theme?.kind === 'light' ? 'light' : 'dark',
            ...(theme ? { 'baukasten/themeKind': theme.kind } : {}),
            styles: { variables: theme?.variables ?? {} },
            displayMode: mode,
            availableDisplayModes: ['inline', 'fullscreen'],
            containerDimensions: mode === 'inline' ? { maxHeight: latest.current.limit } : {},
            locale: navigator.language,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            platform: latest.current.context.platform,
        };
    }, []);

    // The bridge, before the frame can speak: its first message comes after a fetch.
    useLayoutEffect(() => {
        const iframe = frameRef.current;
        if (!live || !iframe) return;
        const bridge = attachWidgetBridge({
            iframe,
            hub,
            widgetId: id,
            libraries: latest.current.context.libraries,
            viewActions,
            hostContext,
            onSize: setHeight,
            requestDisplayMode: (mode) =>
                latest.current.context.requestDisplayMode(id, mode, latest.current.displayMode),
            openLink: (url) =>
                latest.current.context.openLink
                    ? latest.current.context.openLink(url)
                    : defaultOpenLink(url),
            onLoaded: setLoadedRevision,
            onFocusChange: (next) => {
                setFocused(next);
                latest.current.onFocusChange?.(next);
            },
            onLeft: () => setLeft(true),
        });
        bridgeRef.current = bridge;
        return () => {
            bridgeRef.current = undefined;
            bridge.dispose();
        };
    }, [live, generation, hub, id, viewActions, hostContext]);

    // New data, as the hub has it. The bridge sends only what the frame lacks.
    const data = widget?.data;
    useEffect(() => {
        bridgeRef.current?.sendData(data);
    }, [data]);

    // The call that waited for it ended.
    const detached = widget?.await === 'detached';
    useEffect(() => {
        if (detached) bridgeRef.current?.cancelAwait('The call that waited for this widget ended.');
    }, [detached]);

    // The theme, again, whenever it may have changed.
    const { subscribeTheme } = context;
    useEffect(
        () =>
            subscribeTheme(() => {
                const element = rootRef.current;
                if (!element || !bridgeRef.current) return;
                const next = readTheme(element);
                if (!themeChanged(themeRef.current, next)) return;
                themeRef.current = next;
                setScheme(next.kind === 'light' ? 'light' : 'dark');
                bridgeRef.current.setHostContext({
                    theme: next.kind === 'light' ? 'light' : 'dark',
                    'baukasten/themeKind': next.kind,
                    styles: { variables: next.variables },
                });
            }),
        [subscribeTheme],
    );

    // Closed: the renderer cleans up, then the frame goes.
    useEffect(() => {
        if (!closed || tornDown) return;
        const bridge = bridgeRef.current;
        if (!bridge) {
            setTornDown(true);
            return;
        }
        void bridge.teardown(500).then(() => setTornDown(true));
    }, [closed, tornDown]);

    const reload = useCallback(async () => {
        if (reloadState === 'discard') await hub.setViewState(id, undefined).catch(() => undefined);
        await bridgeRef.current?.teardown(500);
        setLoadedRevision(undefined);
        setLeft(false);
        setGeneration((count) => count + 1);
    }, [hub, id, reloadState]);

    const stale =
        loadedRevision !== undefined && revision !== undefined && revision !== loadedRevision;
    const failed = widget?.status === 'error';
    useEffect(() => {
        if (stale && (onRendererChange === 'reload' || failed)) void reload();
    }, [stale, onRendererChange, failed, reload]);

    const waiting = widget?.status === 'pending';
    const title = label ?? widget?.title ?? 'Widget';
    const shownHeight = Math.min(height ?? widget?.height ?? FIRST_HEIGHT, limit);

    return (
        <div
            ref={rootRef}
            className={clsx(
                styles.frame({ mode: displayMode, focused, waiting: waiting && !elsewhere }),
                className,
            )}
            data-widget-id={widgetId}
            data-status={widget?.status ?? 'missing'}
            {...props}
        >
            {!widget ? (
                <div className={styles.note}>
                    <Spinner size="sm" />
                    <span className={styles.noteText}>Waiting for the widget…</span>
                </div>
            ) : elsewhere ? (
                <div className={styles.note}>
                    <Icon name="screen-full" size="sm" aria-hidden />
                    <span className={styles.noteText}>{title} is open in full screen.</span>
                </div>
            ) : closed && tornDown ? (
                <div className={styles.note}>
                    <Icon name="close" size="sm" aria-hidden />
                    <span className={styles.noteText}>{title} was closed.</span>
                </div>
            ) : left ? (
                <div className={styles.problem({ severity: 'error' })} role="alert">
                    <span className={styles.problemIcon.error}>
                        <Icon name="error" size="sm" aria-hidden />
                    </span>
                    <span className={styles.noteText}>
                        {widget.error?.message ?? 'The widget left its page, and was stopped.'}
                    </span>
                    <IconButton
                        icon="refresh"
                        size="sm"
                        variant="ghost"
                        aria-label="Load the widget again"
                        onClick={() => void reload()}
                    />
                </div>
            ) : (
                <>
                    <iframe
                        key={generation}
                        ref={frameRef}
                        src={context.runtimeUrl}
                        title={title}
                        sandbox={WIDGET_SANDBOX}
                        allow=""
                        referrerPolicy="no-referrer"
                        className={styles.iframe({ waiting: waiting || failed, fill: !inline })}
                        style={{
                            ...(inline ? { height: failed ? 0 : shownHeight } : {}),
                            ...(scheme ? { colorScheme: scheme } : {}),
                        }}
                    />
                    {waiting && (
                        <div className={styles.overlay}>
                            <Spinner size="sm" />
                        </div>
                    )}
                    {failed && widget.error && (
                        <div className={styles.problem({ severity: 'error' })} role="alert">
                            <span className={styles.problemIcon.error}>
                                <Icon name="error" size="sm" aria-hidden />
                            </span>
                            <div className={styles.noteText}>
                                <strong>{PHASE_TITLES[widget.error.phase]}</strong>
                                <pre className={styles.errorDetail}>{errorLine(widget.error)}</pre>
                            </div>
                        </div>
                    )}
                    {!failed && widget.error && (
                        <div className={styles.problem({ severity: 'warning' })} role="status">
                            <span className={styles.problemIcon.warning}>
                                <Icon name="warning" size="sm" aria-hidden />
                            </span>
                            <span className={styles.noteText} title={errorLine(widget.error)}>
                                {errorLine(widget.error)}
                            </span>
                        </div>
                    )}
                    {stale && onRendererChange === 'notify' && !failed && (
                        <div className={styles.stale}>
                            <IconButton
                                icon="refresh"
                                size="sm"
                                variant="secondary"
                                aria-label="The renderer changed: reload the widget"
                                title="The renderer changed: reload the widget"
                                onClick={() => void reload()}
                            />
                        </div>
                    )}
                </>
            )}
        </div>
    );
};
