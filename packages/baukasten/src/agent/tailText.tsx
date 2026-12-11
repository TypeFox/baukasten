import React from 'react';
import clsx from 'clsx';
import { tailText } from './tailText.css';

export interface TailTextProps extends Omit<React.HTMLAttributes<HTMLSpanElement>, 'children'> {
    children: string;
}

/**
 * A path, a command or a URI on one line, cut from the left when it is too long.
 *
 * The end is the half worth keeping: rows in a list share their folders and
 * differ in their file names.
 *
 * The cut comes from laying the box out right to left, and the text inside is
 * isolated from that as left-to-right. Without the isolation the browser takes
 * the punctuation at either end to belong to the right-to-left line and moves
 * it across: `/app/.env` was drawn as `app/.env/`, and `.gitignore` as
 * `gitignore.`, on the very cards that ask whether the agent may touch them.
 */
export const TailText: React.FC<TailTextProps> = ({ children, className, ...props }) => (
    <span className={clsx(tailText, className)} {...props}>
        <bdi dir="ltr">{children}</bdi>
    </span>
);
