import React, { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { Icon } from '../../../components/Icon';
import { renderEntry, type TranscriptRenderers } from '../../renderers';
import type { TranscriptEntry } from '../../types';
import { useDensity, type Density } from '../../density';
import { ExpansionProvider, useExpansionContext, useExpansionStore } from '../../expansion';
import {
    DEFAULT_NAVIGABLE_KINDS,
    MARK_LABELS,
    nextMark,
    undoneAfter,
    type Mark,
    type MarkKind,
} from '../../transcriptView';
import { visuallyHidden } from '../../a11y.css';
import { OverviewRuler } from './OverviewRuler';
import { useStickToBottom } from './useStickToBottom';
import * as styles from './Transcript.css';

export interface TranscriptProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> {
    entries: readonly TranscriptEntry[];
    /** Renderers by entry kind. Unregistered kinds fall back rather than break. */
    renderers?: TranscriptRenderers;
    /** Shown when there is nothing yet. */
    empty?: React.ReactNode;
    /** Label for the jump affordance. @default 'Jump to latest' */
    jumpLabel?: string;
    /**
     * Accessible name for the log region.
     * @default 'Conversation'
     */
    label?: string;
    /** Pixels from the bottom that still count as following. @default 32 */
    threshold?: number;
    /**
     * Entry count above which the list is windowed.
     *
     * Off below the threshold on purpose. Virtualising a short transcript costs
     * a measurement pass and an absolutely-positioned layout to save nothing,
     * and it is the layout that makes entries harder to style and copy out of.
     *
     * @default 80
     */
    virtualizeThreshold?: number;
    /**
     * Starting height guess per entry, before anything is measured.
     *
     * Entries here are variable-height *and grow while streaming*, so every row
     * is measured rather than assumed — this only decides how wrong the
     * scrollbar is for the first frame.
     *
     * @default 96
     */
    estimatedEntryHeight?: number;
    /**
     * Marks down the edge, from `marksFor(entries)`.
     *
     * Supplied rather than derived here so the caller decides what is worth
     * marking — and so the marks can describe the *whole* session while the
     * list itself is filtered.
     */
    marks?: readonly Mark[];
    /** Ruler selection and error navigation both land here. */
    onNavigate?: (entryId: string) => void;
    /**
     * The entry navigation last landed on: highlighted on the ruler and the
     * point F8 / Shift+F8 step on from.
     *
     * Optional. Left out, the transcript tracks it itself. Supplied, a change
     * from outside — a "Next problem" button driving `useMarkNavigation` —
     * also scrolls the entry into view.
     */
    activeEntryId?: string;
    /**
     * Which marks F8 / Shift+F8 stop at. The ruler still shows every mark.
     *
     * @default ['failure', 'protocol-failure', 'blocked']
     */
    navigableKinds?: readonly MarkKind[];
    /**
     * The last entry that survives a rewind. Everything after it is dimmed.
     *
     * Presentation only. What restoring does to a working tree, the model
     * context or a server is the application's business — this shows which
     * entries are affected, keeps them readable so the user can change their
     * mind, and takes them out of the tab order because a control inside an
     * undone entry has nothing left to act on.
     */
    checkpointId?: string | null;
    /**
     * Entries whose rows stay mounted while windowing would take them off the
     * page: a row holding an iframe, which would load again from scratch and
     * lose whatever it held.
     *
     * Only matters above {@link virtualizeThreshold}; below it every row is
     * mounted. A kept row costs what any row on the page costs, so keep few.
     */
    keepMounted?: (entry: TranscriptEntry) => boolean;
    density?: Density;
}

/** What the virtualizer has to know of a transcript it takes over. */
interface FlowLayout {
    /** Each row's height and the gap after it, by entry id. */
    readonly heights: ReadonlyMap<string, number>;
    readonly viewport: { readonly width: number; readonly height: number };
}

const NOT_LAID_OUT: FlowLayout = { heights: new Map(), viewport: { width: 0, height: 0 } };

/** Measures the transcript in `container` while every row is still on the page. */
function measureFlow(container: HTMLElement | null): FlowLayout {
    const rows = container?.querySelectorAll<HTMLElement>('[data-entry-id]');
    if (!container || !rows?.length) return NOT_LAID_OUT;

    const gap = parseFloat(getComputedStyle(rows[0].parentElement ?? container).rowGap) || 0;
    const heights = new Map<string, number>();
    for (const row of rows) {
        const { height } = row.getBoundingClientRect();
        if (height > 0) heights.set(row.dataset.entryId ?? '', height + gap);
    }
    return {
        heights,
        viewport: { width: container.clientWidth, height: container.clientHeight },
    };
}

/**
 * The scrolling conversation.
 *
 * Owns two things that every agent UI reimplements and most get wrong.
 *
 * **Following output without fighting the reader.** It stays at the bottom
 * while the reader is there, releases the moment they scroll away, and offers
 * a way back rather than dragging them. See {@link useStickToBottom} for why
 * the obvious version is worse than it looks.
 *
 * **Rendering entries it does not know about.** Entry kinds are resolved
 * through a renderer map, not a switch, so an application can register its own
 * kind and inherit everything here. An unregistered kind renders a fallback
 * instead of throwing or vanishing.
 *
 * Marked `role="log"` rather than `aria-live`: a log region announces additions
 * without re-reading what came before, which is the difference between a
 * screen reader being useful during a long run and being unbearable.
 *
 * **It sizes itself as a flex item.** The root is `flex: 1` with
 * `min-height: 0`, because the normal arrangement is a column with a filter bar
 * above and a composer below, and this takes what is left. The consequence is
 * that its parent must be a flex container — dropped into a plain block with a
 * fixed height, `flex: 1` is ignored, the transcript falls back to content
 * height, and it overflows without ever scrolling. That failure is silent, so
 * it is worth stating:
 *
 * ```tsx
 * <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
 *   <TranscriptFilter … />
 *   <Transcript … />
 *   <Composer …>…</Composer>
 * </div>
 * ```
 *
 * **F8 and Shift+F8 step between marks** while focus is anywhere inside it —
 * the editor's next/previous problem keys, so the habit carries over. They
 * stop at the kinds in `navigableKinds`, skip marks whose entries a filter has
 * hidden, wrap at the ends, move focus to the entry landed on and announce it
 * ("Protocol error, 2 of 3") in a polite status region. The keys are bound on
 * this component rather than the document, so a composer beside it keeps them.
 *
 * Expansion state for the rows is held here rather than in them, since
 * windowing unmounts a row that scrolls out of the overscan window. Provide an
 * {@link ExpansionProvider} above this component when something outside it —
 * a collapse-all control in a filter bar — needs the same state.
 *
 * @example
 * ```tsx
 * const { entries } = useTranscript();
 *
 * <Transcript
 *   entries={entries}
 *   renderers={{
 *     message: ({ entry }) => <Message entry={entry} />,
 *     tool: ({ entry }) => <ToolCall entry={entry} />,
 *   }}
 * />
 * ```
 */
export const Transcript: React.FC<TranscriptProps> = ({
    entries,
    renderers = {},
    empty,
    jumpLabel = 'Jump to latest',
    label = 'Conversation',
    threshold = 32,
    virtualizeThreshold = 80,
    estimatedEntryHeight = 96,
    marks,
    onNavigate,
    activeEntryId: activeEntryIdProp,
    navigableKinds = DEFAULT_NAVIGABLE_KINDS,
    checkpointId,
    keepMounted,
    density: densityProp,
    className,
    onKeyDown,
    ...props
}) => {
    const density = useDensity(densityProp);
    const undone = useMemo(() => undoneAfter(entries, checkpointId), [entries, checkpointId]);

    /**
     * Expansion lives above the rows, because windowing unmounts them.
     *
     * A store supplied from higher up wins — a collapse-all button in a filter
     * bar sits outside this component and needs to reach the same state. When
     * there is none we own one, so the common case fixes itself with no change
     * at the call site. The hook runs either way; only the value passed down
     * changes.
     */
    const inheritedExpansion = useExpansionContext();
    const ownExpansion = useExpansionStore();
    const expansion = inheritedExpansion ?? ownExpansion;

    // An emptied transcript has started over, and ids from the old one — a
    // source's `call_001` — come back. What was expanded must not come with
    // them. Only our own store: one provided from outside is the caller's.
    const startedOver = entries.length === 0;
    const resetOwnExpansion = ownExpansion.reset;
    useEffect(() => {
        if (startedOver) resetOwnExpansion();
    }, [startedOver, resetOwnExpansion]);
    const { containerRef, contentRef, isPinned, scrollToBottom } = useStickToBottom<HTMLDivElement>(
        {
            threshold,
            dependency: entries,
        },
    );

    // How much arrived while the reader was away. Reset on return, so the
    // count answers "what have I missed" rather than "how long is this".
    const [missed, setMissed] = useState(0);
    const lastCount = useRef(entries.length);

    useEffect(() => {
        const grew = entries.length - lastCount.current;
        lastCount.current = entries.length;

        if (isPinned) {
            setMissed(0);
        } else if (grew > 0) {
            setMissed((count) => count + grew);
        }
    }, [entries.length, isPinned]);

    const windowed = entries.length > virtualizeThreshold;

    // Measured as windowing takes over, in the render that does it: the rows are
    // about to be unmounted, all but those in view. Without their heights, the
    // ones above would be guessed and move what the reader is looking at;
    // without the viewport's, the first windowed render would have no rows at
    // all, and each would come back having lost its state.
    const flow = useRef({ windowed: false, layout: NOT_LAID_OUT });
    if (windowed !== flow.current.windowed) {
        flow.current = {
            windowed,
            layout: windowed ? measureFlow(containerRef.current) : NOT_LAID_OUT,
        };
    }
    const { heights, viewport } = flow.current.layout;

    // The rows windowing must leave mounted, by index.
    const kept = useMemo(
        () =>
            keepMounted && windowed
                ? entries.flatMap((entry, index) => (keepMounted(entry) ? [index] : []))
                : [],
        [entries, keepMounted, windowed],
    );
    const rangeExtractor = useMemo(
        () =>
            kept.length === 0
                ? defaultRangeExtractor
                : (range: Range) => {
                      const indexes = new Set(defaultRangeExtractor(range));
                      for (const index of kept) if (index < range.count) indexes.add(index);
                      // In order, so React moves no row: moving an iframe reloads it.
                      return [...indexes].sort((a, b) => a - b);
                  },
        [kept],
    );

    // Hooks cannot be called conditionally, so the virtualizer always exists.
    // Below the threshold it is disabled rather than only given no rows: on
    // attaching to the scroll element it scrolls it to its initial offset,
    // which undid the scroll to the latest entry that mounting had just made.
    const virtualizer = useVirtualizer({
        enabled: windowed,
        count: windowed ? entries.length : 0,
        getScrollElement: () => containerRef.current,
        estimateSize: (index) => heights.get(entries[index].id) ?? estimatedEntryHeight,
        getItemKey: (index) => entries[index].id,
        // The end for a reader who is following, and otherwise where they are.
        // The end is every row's height, which is past the furthest the element
        // can scroll, and the browser stops there.
        initialOffset: () =>
            isPinned || !containerRef.current
                ? entries.reduce(
                      (end, { id }) => end + (heights.get(id) ?? estimatedEntryHeight),
                      0,
                  )
                : containerRef.current.scrollTop,
        initialRect: viewport,
        overscan: 8,
        rangeExtractor,
    });

    /**
     * The rows to draw, in one shape whichever layout is in force.
     *
     * Both branches must render the same element type under the same key, or
     * React treats every row as new when the threshold is crossed — and
     * crossing it happens mid-run, unannounced, at entry 81. That destroyed
     * every row's local state at once: expanded tool bodies, open thoughts and
     * expanded arguments all snapped shut with no user action.
     */
    const rows = windowed
        ? virtualizer.getVirtualItems().map((item) => ({
              entry: entries[item.index],
              index: item.index,
              start: item.start,
          }))
        : entries.map((entry, index) => ({ entry, index, start: 0 }));

    /**
     * Brings an entry into view, however the list is currently laid out.
     *
     * Two paths because the windowed one has no element to scroll to until the
     * virtualizer has been told to produce it.
     */
    const scrollToEntry = (entryId: string): boolean => {
        const index = entries.findIndex((entry) => entry.id === entryId);
        if (index === -1) return false;

        if (windowed) {
            virtualizer.scrollToIndex(index, { align: 'center' });
        } else {
            containerRef.current
                ?.querySelector(`[data-entry-id="${CSS.escape(entryId)}"]`)
                ?.scrollIntoView?.({ block: 'center' });
        }
        return true;
    };

    // Controlled when the caller passes `activeEntryId`, otherwise held here,
    // so the ruler highlight and F8 work with no wiring at the call site.
    const [ownActiveEntryId, setOwnActiveEntryId] = useState<string | undefined>(undefined);
    const activeEntryId = activeEntryIdProp ?? ownActiveEntryId;

    // Whole-session marks over a filtered list are expected, so only marks
    // whose entries are actually drawn can be stepped to.
    const navigable = useMemo(() => {
        if (!marks) return [];
        const shown = new Set(entries.map((entry) => entry.id));
        return marks.filter(
            (mark) => navigableKinds.includes(mark.kind) && shown.has(mark.entryId),
        );
    }, [marks, entries, navigableKinds]);

    /**
     * The last entry this component scrolled to itself, so a controlled
     * `activeEntryId` echoing that navigation back does not scroll again.
     */
    const landedOn = useRef<string | undefined>(undefined);

    /**
     * The entry to focus once it is rendered and focusable. Focus waits for a
     * render because a row only takes `tabIndex={-1}` once it is active, and a
     * windowed row does not exist until the virtualizer has scrolled to it.
     */
    const pendingFocus = useRef<string | null>(null);

    const navigateTo = (entryId: string, { focus }: { focus: boolean }) => {
        if (!scrollToEntry(entryId)) return;
        landedOn.current = entryId;
        setOwnActiveEntryId(entryId);
        // An undone row is inert and cannot take focus. It is still scrolled
        // to and announced.
        pendingFocus.current = focus && !undone.has(entryId) ? entryId : null;
        onNavigate?.(entryId);
    };

    useEffect(() => {
        if (activeEntryIdProp === undefined || activeEntryIdProp === landedOn.current) return;
        landedOn.current = activeEntryIdProp;
        scrollToEntry(activeEntryIdProp);
        // Only a change of the prop itself scrolls. The list changing
        // underneath must not drag the reader back to the active entry.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeEntryIdProp]);

    // No dependency list on purpose: a windowed row appears a render or two
    // after the virtualizer is told to scroll to it.
    useEffect(() => {
        const entryId = pendingFocus.current;
        if (!entryId) return;
        const row = containerRef.current?.querySelector<HTMLElement>(
            `[data-entry-id="${CSS.escape(entryId)}"]`,
        );
        if (!row || row.tabIndex !== -1) return;
        pendingFocus.current = null;
        row.focus({ preventScroll: true });
    });

    /**
     * What the status region says. The sequence number re-keys the text, so
     * landing on the same mark twice is announced twice rather than read as no
     * change.
     */
    const [announcement, setAnnouncement] = useState<{ text: string; seq: number } | null>(null);
    const announce = (text: string) =>
        setAnnouncement((previous) => ({ text, seq: (previous?.seq ?? 0) + 1 }));

    const step = (direction: 1 | -1) => {
        if (navigable.length === 0) {
            announce('Nothing to go to');
            return;
        }

        // Positions compare in mark index space, which is the whole session's,
        // not the (possibly filtered) list's.
        const current = marks?.find((mark) => mark.entryId === activeEntryId);
        const from = current?.index ?? -1;
        const target = nextMark(navigable, from, direction);
        if (!target) return;

        const wrapped =
            current !== undefined &&
            (direction === 1 ? target.index <= from : target.index >= from);
        const position = navigable.indexOf(target) + 1;

        navigateTo(target.entryId, { focus: true });
        announce(
            `${MARK_LABELS[target.kind]}, ${position} of ${navigable.length}` +
                (wrapped ? `, wrapped to ${direction === 1 ? 'first' : 'last'}` : ''),
        );
    };

    /**
     * F8 / Shift+F8, the editor's next/previous problem keys.
     *
     * Bound on the root rather than the document, so it covers the log, the
     * rows and the ruler without reaching a composer elsewhere on the page.
     * Modified presses are left alone, since those chords belong to the host,
     * and so is a press the caller's own handler has already dealt with.
     */
    const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || !marks || event.key !== 'F8') return;
        if (event.altKey || event.ctrlKey || event.metaKey) return;

        event.preventDefault();
        step(event.shiftKey ? -1 : 1);
    };

    const keyShortcuts = navigable.length > 0 ? 'F8 Shift+F8' : undefined;

    return (
        <ExpansionProvider store={expansion}>
            <div
                className={clsx(styles.transcript({ density }), className)}
                onKeyDown={handleKeyDown}
                {...props}
            >
                <div className={styles.body}>
                    <div
                        ref={containerRef}
                        className={styles.scroll}
                        role="log"
                        aria-label={label}
                        // A transcript of plain messages contains nothing focusable,
                        // so without this the scroll container could not be reached
                        // by keyboard at all and long output was pointer-only.
                        // WCAG 2.1.1.
                        tabIndex={0}
                        // Additions only. The default `aria-relevant` includes text
                        // changes, and this region is full of streaming text — so a
                        // screen reader re-announced a message on every chunk,
                        // which during a long response is continuous noise.
                        aria-relevant="additions"
                        // The whole region is not a unit: a new entry should be
                        // announced, not the entries around it re-read.
                        aria-atomic="false"
                        aria-keyshortcuts={keyShortcuts}
                    >
                        {entries.length === 0 && empty ? (
                            <div className={styles.empty}>{empty}</div>
                        ) : (
                            <div
                                ref={contentRef}
                                className={windowed ? styles.virtualContent : styles.content}
                                style={
                                    windowed ? { height: virtualizer.getTotalSize() } : undefined
                                }
                            >
                                {rows.map(({ entry, index, start }) => {
                                    const isUndone = undone.has(entry.id);
                                    // Focusable only while active, so navigation
                                    // can put focus on the entry it landed on
                                    // without every row joining the tab order.
                                    const isActive = entry.id === activeEntryId && !isUndone;

                                    return (
                                        <div
                                            key={entry.id}
                                            // Measured rather than estimated: entries grow
                                            // while they stream, so a cached height is
                                            // wrong within a frame of being taken.
                                            ref={windowed ? virtualizer.measureElement : undefined}
                                            data-index={index}
                                            data-entry-id={entry.id}
                                            data-undone={isUndone || undefined}
                                            // Out of the tab order, not hidden: the
                                            // user has to be able to read what a
                                            // rewind would undo in order to change
                                            // their mind about it, but a control
                                            // inside an undone entry has nothing
                                            // left to act on.
                                            inert={isUndone ? true : undefined}
                                            tabIndex={isActive ? -1 : undefined}
                                            className={clsx(
                                                windowed ? styles.virtualRow : styles.row,
                                                isUndone && styles.undone,
                                            )}
                                            style={
                                                windowed
                                                    ? { transform: `translateY(${start}px)` }
                                                    : undefined
                                            }
                                        >
                                            {renderEntry(renderers, {
                                                entry,
                                                index,
                                                isLast: index === entries.length - 1,
                                            })}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    {marks && marks.length > 0 && (
                        <OverviewRuler
                            marks={marks}
                            activeEntryId={activeEntryId}
                            // A pointer user keeps their place: clicking a mark
                            // scrolls and highlights but leaves focus alone.
                            onSelect={(entryId) => navigateTo(entryId, { focus: false })}
                            aria-keyshortcuts={keyShortcuts}
                        />
                    )}
                </div>

                {/*
                 * A sibling of the log, not inside it: the log announces
                 * additions, so text placed there would be read out as a new
                 * entry in the conversation.
                 */}
                {marks && (
                    <div role="status" aria-live="polite" className={visuallyHidden}>
                        {announcement && <span key={announcement.seq}>{announcement.text}</span>}
                    </div>
                )}

                {!isPinned && (
                    <button
                        type="button"
                        className={styles.jumpToLatest}
                        onClick={() => scrollToBottom('smooth')}
                    >
                        <Icon name="arrow-down" size="xs" />
                        {jumpLabel}
                        {missed > 0 && ` (${missed})`}
                    </button>
                )}
            </div>
        </ExpansionProvider>
    );
};

Transcript.displayName = 'Transcript';
