/**
 * Compiled against `dist`, the way a consumer sees the package.
 *
 * Each component's own `index.ts` lists the types it makes public, but a
 * consumer only sees what `core.ts` and `extra.ts` re-export from it, and
 * those lists are kept by hand. A type left off a barrel still compiles
 * everywhere inside the library, whose tests import from source, so the gap
 * only shows when a consumer tries to name it and has to derive it from
 * props instead. This file names those types through the published entries,
 * so a type that drops off a barrel fails the build.
 *
 * Run by `npm run check:consumer-types` (part of `npm run build`).
 */
import type {
    BadgeProps,
    BadgeVariant,
    TableBodyProps,
    TableCellProps,
    TableHeadProps,
    TableHeaderCellProps,
    TableProps,
    TableRowProps,
} from 'baukasten-ui/core';

// Badge: the variant union is nameable on its own, not only through props.
const variant: BadgeVariant = 'success';
export const badgeProps: BadgeProps = { variant, children: 'Ready' };

// Table: every compound part's props, `Table.Body` included.
export type TablePartProps = [
    TableProps,
    TableHeadProps,
    TableBodyProps,
    TableRowProps,
    TableCellProps,
    TableHeaderCellProps,
];
