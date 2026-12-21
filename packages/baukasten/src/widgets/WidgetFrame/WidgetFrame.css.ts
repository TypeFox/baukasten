import { style, styleVariants } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

/** Set on the root element while a pointer is pressed on the page. */
export const DRAGGING_ATTRIBUTE = 'data-bk-widgets-dragging';

/**
 * A widget sits in the conversation like a card: bordered, so where the
 * agent's text ends and the widget's own drawing begins is never a guess.
 */
export const frame = recipe({
    base: {
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        minWidth: 0,
        borderRadius: 'var(--bk-radius-md)',
        overflow: 'hidden',
    },
    variants: {
        mode: {
            inline: {
                border: 'var(--bk-border-width-1) solid var(--bk-color-border)',
            },
            fullscreen: {
                flex: 1,
                minHeight: 0,
                height: '100%',
                borderRadius: 0,
            },
        },
        /**
         * Focus is inside the frame, where the host's focus ring can't be
         * drawn: the card draws it.
         */
        focused: {
            true: {
                outline: 'var(--bk-border-width-1) solid var(--bk-color-focus)',
                outlineOffset: 'calc(-1 * var(--bk-border-width-1))',
            },
            false: {},
        },
        /** Room for the spinner, whatever height the renderer has reported so far. */
        waiting: {
            true: { minHeight: 'var(--bk-size-xl)' },
            false: {},
        },
    },
    defaultVariants: { mode: 'inline', focused: false, waiting: false },
});

export const iframe = recipe({
    base: {
        display: 'block',
        width: '100%',
        border: 'none',
        background: 'transparent',
        selectors: {
            [`[${DRAGGING_ATTRIBUTE}] &`]: { pointerEvents: 'none' },
        },
    },
    variants: {
        /** Laid out but not shown until the renderer has drawn: no flash of an empty frame. */
        waiting: {
            true: { opacity: 0 },
            false: { transition: 'var(--bk-transition-opacity)' },
        },
        fill: {
            true: { flex: 1, minHeight: 0 },
            false: {},
        },
    },
    defaultVariants: { waiting: false, fill: false },
});

export const overlay = style({
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'none',
});

/** A line in place of the frame, or beside it: closed, shown elsewhere, an error. */
export const note = style({
    display: 'flex',
    alignItems: 'center',
    gap: 'var(--bk-gap-sm)',
    padding: 'var(--bk-padding-md)',
    fontSize: 'var(--bk-font-size-sm)',
    color: 'var(--bk-color-foreground-muted)',
    minWidth: 0,
});

export const noteText = style({
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
});

/**
 * What went wrong, in the frame's place or below it: tinted as an `Alert` is,
 * so the text keeps the foreground's contrast.
 */
export const problem = recipe({
    base: [
        note,
        {
            color: 'var(--bk-color-foreground)',
            borderTop: 'var(--bk-border-width-1) solid var(--bk-color-border)',
            selectors: { '&:first-child': { borderTop: 'none' } },
        },
    ],
    variants: {
        /** It broke: it never drew, or no longer can. */
        severity: {
            error: {
                backgroundColor: 'color-mix(in srgb, var(--bk-color-danger) 10%, transparent)',
            },
            /** It still shows; something in it failed later. */
            warning: {
                backgroundColor: 'color-mix(in srgb, var(--bk-color-warning) 10%, transparent)',
            },
        },
    },
    defaultVariants: { severity: 'error' },
});

export const problemIcon = styleVariants({
    error: { color: 'var(--bk-color-danger)', flexShrink: 0, alignSelf: 'flex-start' },
    warning: { color: 'var(--bk-color-warning)', flexShrink: 0, alignSelf: 'flex-start' },
});

export const errorDetail = style({
    margin: 0,
    marginTop: 'var(--bk-gap-xs)',
    fontFamily: 'var(--bk-font-family-mono)',
    fontSize: 'var(--bk-font-size-xs)',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
});

/** The renderer changed and the frame still shows the old one. */
export const stale = style({
    position: 'absolute',
    top: 'var(--bk-gap-xs)',
    right: 'var(--bk-gap-xs)',
    zIndex: 1,
});

export const fullscreenBody = style({
    display: 'flex',
    flexDirection: 'column',
    flex: 1,
    minHeight: 0,
    padding: 0,
});
