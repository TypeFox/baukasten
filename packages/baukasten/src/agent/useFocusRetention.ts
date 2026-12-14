import { useCallback, useRef } from 'react';

/**
 * Keeps focus somewhere sensible when the focused control disappears.
 *
 * A control that removes itself — an approval's options on deciding, a form on
 * submitting, an attachment's chip on removing it — takes focus with it, and
 * the browser drops it to `<body>`. A keyboard user loses their place in a
 * transcript that may be hundreds of entries long. It is silent, so it reads
 * as the page having jumped.
 *
 * **When it disappears is not ours to know.** An answer may settle in the same
 * render, or travel to an agent in another process and come back as state. So
 * this does not look once, after a moment: it waits until the control has left
 * the page, for as long as the user stays on it.
 *
 * **Nor is what disappears with it.** An application often replaces a whole
 * form with a line saying it was answered, so the element that was meant to
 * take focus may be gone too. Focus then goes to the nearest element around it
 * that is still there: in a transcript, the entry's row.
 *
 * @example
 * ```tsx
 * const retain = useFocusRetention();
 *
 * <div ref={retain.containerRef}>
 *   <button onClick={() => { retain.capture(); decide(option); }}>Allow</button>
 * </div>
 * ```
 */
export interface UseFocusRetentionReturn {
    /**
     * Attach to the element that should take focus, when there is a better one
     * than the nearest that survives.
     */
    readonly containerRef: React.RefCallback<HTMLElement>;
    /** Call before the action that removes the focused control. */
    readonly capture: () => void;
}

/** Focuses `element`, which need not be focusable, for as long as focus stays on it. */
function focusInPlace(element: HTMLElement): void {
    // Focusable by script only, and only until focus moves on: a tab stop on
    // something that has none would be one more stop on every card on screen,
    // and one left behind would take focus from a click on the text inside.
    if (!element.hasAttribute('tabindex') && element.tabIndex < 0) {
        element.setAttribute('tabindex', '-1');
        element.addEventListener('blur', () => element.removeAttribute('tabindex'), { once: true });
    }
    // The control was in view, so where it was is too. Scrolling would take a
    // transcript that is following its output away from the end.
    element.focus({ preventScroll: true });
}

export function useFocusRetention(): UseFocusRetentionReturn {
    const container = useRef<HTMLElement | null>(null);
    /** Stops waiting on the last control captured. */
    const release = useRef<(() => void) | undefined>(undefined);

    const containerRef = useCallback((node: HTMLElement | null) => {
        container.current = node;
    }, []);

    const capture = useCallback(() => {
        release.current?.();

        const preferred = container.current;
        const { activeElement: control, body } =
            preferred?.ownerDocument ?? (typeof document === 'undefined' ? {} : document);
        // Focus was nowhere: an approval answered by its shortcut, say. There
        // is no place to keep, and the user may be about to choose one.
        if (!control || !body || control === body) return;
        // Focus was on something else that this action does not remove.
        if (preferred && !preferred.contains(control)) return;

        // Taken now, because once the control is gone it has no parents to ask.
        const around: Element[] = [];
        for (let at = control.parentElement; at && at !== body; at = at.parentElement) {
            around.push(at);
        }

        const stop = () => {
            removals.disconnect();
            control.removeEventListener('blur', onBlur);
            if (release.current === stop) release.current = undefined;
        };
        // Runs after the change and before the browser paints it, so no frame
        // has focus on `<body>`, which some screen readers announce.
        const removals = new MutationObserver(() => {
            if (control.isConnected) return;
            stop();
            const { activeElement } = control.ownerDocument;
            if (activeElement && activeElement !== body) return;
            const next = preferred?.isConnected ? preferred : around.find((at) => at.isConnected);
            if (next) focusInPlace(next as HTMLElement);
        });
        // The user moved on. Removing a focused element blurs it as well, but
        // by the time this has run the element is no longer on the page.
        const onBlur = () =>
            queueMicrotask(() => {
                if (control.isConnected) stop();
            });

        control.addEventListener('blur', onBlur);
        removals.observe(body, { childList: true, subtree: true });
        release.current = stop;
    }, []);

    return { containerRef, capture };
}
