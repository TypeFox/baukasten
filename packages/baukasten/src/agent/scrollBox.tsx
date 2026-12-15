import React, { useCallback, useRef } from 'react';
import clsx from 'clsx';
import { scrollBox } from './scrollBox.css';

/**
 * A box that scrolls, and that a keyboard can scroll while there is something
 * to scroll to.
 *
 * A diff or a wide table holds nothing that takes focus, so without a tab stop
 * of its own a keyboard user cannot see past its edge. One that fits needs
 * none: a transcript is full of short diffs, and each would be a stop on the
 * way to somewhere else.
 */
export const ScrollBox: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
    className,
    ...props
}) => {
    const stop = useRef<(() => void) | undefined>(undefined);

    const watch = useCallback((box: HTMLDivElement | null) => {
        stop.current?.();
        stop.current = undefined;
        if (!box || typeof ResizeObserver === 'undefined') return;

        const update = () => {
            const scrolls =
                box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight;
            if (scrolls) box.tabIndex = 0;
            // Not from under a reader who is in it.
            else if (box.ownerDocument.activeElement !== box) box.removeAttribute('tabindex');
        };
        // The box for how much room there is, its children for how much they need.
        const sizes = new ResizeObserver(update);
        sizes.observe(box);
        for (const child of box.children) sizes.observe(child);
        stop.current = () => sizes.disconnect();
    }, []);

    return <div ref={watch} className={clsx(scrollBox, className)} {...props} />;
};
