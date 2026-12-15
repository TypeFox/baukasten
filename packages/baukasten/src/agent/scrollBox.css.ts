import { style } from '@vanilla-extract/css';

export const scrollBox = style({
    overflow: 'auto',
    // Drawn inside, as whatever holds the box often clips what is outside it.
    ':focus-visible': {
        outline: 'var(--bk-border-width-2) solid var(--bk-color-focus)',
        outlineOffset: 'calc(-1 * var(--bk-border-width-2))',
    },
});
