import { style } from '@vanilla-extract/css';

/**
 * One line that gives up its start, not its end, when it does not fit.
 *
 * `direction: rtl` is what puts the overflow, and the ellipsis, on the left. It
 * must never reach the text itself: see `TailText`.
 */
export const tailText = style({
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    direction: 'rtl',
    textAlign: 'left',
});
