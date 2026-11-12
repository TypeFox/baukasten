/**
 * A deliberately small block parser for streaming markdown.
 *
 * Not a markdown implementation and not trying to be one — bring your own
 * renderer if you need real markdown. What it does cover is the subset agents
 * actually emit (paragraphs, lists, headings, fenced code, GFM tables, inline
 * code, bold)
 * and, more importantly, the property a general parser will not give you for
 * free: **stability under a growing input**.
 *
 * A half-arrived stream contains an unterminated code fence and a backtick
 * with no partner. A parser that resolves those optimistically flickers — text
 * becomes a code block becomes text again — on every chunk. The rules here are
 * chosen so that once a construct is recognised, more input never un-recognises
 * it:
 *
 * - an unterminated fence is a code block, because the closing fence will only
 *   confirm what we already decided;
 * - an unterminated inline backtick is literal text, because treating it as
 *   code would have to be undone if the line ends without a partner;
 * - a table needs its delimiter row (`|---|---|`): until that arrives, a row of
 *   pipes is a paragraph. Once it has, every later line up to a blank one is a
 *   row, so nothing more can turn it back.
 *
 * Pure and synchronous, so it is tested without a DOM.
 */

export interface MarkdownParagraph {
    readonly type: 'paragraph';
    readonly text: string;
}

export interface MarkdownHeading {
    readonly type: 'heading';
    readonly level: number;
    readonly text: string;
}

export interface MarkdownList {
    readonly type: 'list';
    readonly ordered: boolean;
    readonly items: readonly string[];
}

export interface MarkdownCode {
    readonly type: 'code';
    readonly code: string;
    readonly language?: string;
    /** False while the closing fence has not arrived. Rendered the same either way. */
    readonly closed: boolean;
}

/** A column's alignment, from the colons in the delimiter row. Absent means none given. */
export type MarkdownAlignment = 'left' | 'center' | 'right' | undefined;

/**
 * A GFM table. Every row has exactly as many cells as the header: a short row
 * is padded with empty cells and a long one cut, as GFM does. Cells are raw
 * inline text, for {@link parseInline}.
 */
export interface MarkdownTable {
    readonly type: 'table';
    readonly header: readonly string[];
    readonly align: readonly MarkdownAlignment[];
    readonly rows: readonly (readonly string[])[];
}

export type MarkdownBlock =
    | MarkdownParagraph
    | MarkdownHeading
    | MarkdownList
    | MarkdownCode
    | MarkdownTable;

const FENCE = /^```(\w*)\s*$/;
const FENCE_END = /^```\s*$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const UNORDERED = /^\s*[-*]\s+/;
const ORDERED = /^\s*\d+\.\s+/;
const DELIMITER_CELL = /^:?-+:?$/;

/**
 * A row's cells: split on pipes, with the outer ones optional and `\|` a
 * literal pipe.
 */
function splitRow(line: string): string[] {
    let row = line.trim();
    if (row.startsWith('|')) row = row.slice(1);
    if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);

    const cells: string[] = [];
    let cell = '';
    for (let at = 0; at < row.length; at++) {
        if (row[at] === '\\' && row[at + 1] === '|') {
            cell += '|';
            at++;
        } else if (row[at] === '|') {
            cells.push(cell.trim());
            cell = '';
        } else {
            cell += row[at];
        }
    }
    cells.push(cell.trim());
    return cells;
}

/**
 * The alignments `line` gives the columns of `header`, or undefined when it
 * is not a delimiter row with one cell per header cell. Both lines must hold a pipe, so a lone
 * `---` under a line of text stays text.
 */
function delimiterRow(header: string, line: string | undefined): MarkdownAlignment[] | undefined {
    if (line === undefined || !header.includes('|') || !line.includes('|')) return undefined;
    const cells = splitRow(line);
    if (cells.length !== splitRow(header).length) return undefined;
    if (!cells.every((cell) => DELIMITER_CELL.test(cell))) return undefined;
    return cells.map((cell) => {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        return left && right ? 'center' : right ? 'right' : left ? 'left' : undefined;
    });
}

/** Whether a table starts at `at`: a header row with its delimiter row under it. */
function startsTable(lines: readonly string[], at: number): boolean {
    return delimiterRow(lines[at], lines[at + 1]) !== undefined;
}

function startsBlock(line: string): boolean {
    return (
        FENCE.test(line) ||
        HEADING.test(line) ||
        UNORDERED.test(line) ||
        ORDERED.test(line) ||
        line.trim() === ''
    );
}

export function parseMarkdown(text: string): readonly MarkdownBlock[] {
    const lines = text.split('\n');
    const blocks: MarkdownBlock[] = [];
    let at = 0;

    while (at < lines.length) {
        const line = lines[at];

        const fence = FENCE.exec(line);
        if (fence) {
            const language = fence[1] === '' ? undefined : fence[1];
            const body: string[] = [];
            at++;

            let closed = false;
            while (at < lines.length) {
                if (FENCE_END.test(lines[at])) {
                    closed = true;
                    at++;
                    break;
                }
                body.push(lines[at]);
                at++;
            }

            blocks.push({ type: 'code', code: body.join('\n'), language, closed });
            continue;
        }

        if (line.trim() === '') {
            at++;
            continue;
        }

        const heading = HEADING.exec(line);
        if (heading) {
            blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] });
            at++;
            continue;
        }

        const align = delimiterRow(line, lines[at + 1]);
        if (align) {
            const header = splitRow(line);
            const rows: string[][] = [];
            at += 2;

            // GFM ends a table at a blank line or another block, not at a
            // line without pipes: that is a one-cell row.
            while (at < lines.length && !startsBlock(lines[at])) {
                const cells = splitRow(lines[at]);
                rows.push(header.map((_, column) => cells[column] ?? ''));
                at++;
            }

            blocks.push({ type: 'table', header, align, rows });
            continue;
        }

        const ordered = ORDERED.test(line);
        if (ordered || UNORDERED.test(line)) {
            const marker = ordered ? ORDERED : UNORDERED;
            const items: string[] = [];

            while (at < lines.length && marker.test(lines[at])) {
                items.push(lines[at].replace(marker, ''));
                at++;
            }

            blocks.push({ type: 'list', ordered, items });
            continue;
        }

        const paragraph: string[] = [];
        // A table may interrupt a paragraph, as in GFM: its header row is not
        // the paragraph's last line once the delimiter row arrives under it.
        while (at < lines.length && !startsBlock(lines[at]) && !startsTable(lines, at)) {
            paragraph.push(lines[at]);
            at++;
        }

        blocks.push({ type: 'paragraph', text: paragraph.join('\n') });
    }

    return blocks;
}

export interface InlineText {
    readonly type: 'text';
    readonly text: string;
}

export interface InlineCode {
    readonly type: 'code';
    readonly text: string;
}

export interface InlineStrong {
    readonly type: 'strong';
    readonly text: string;
}

export type InlineSpan = InlineText | InlineCode | InlineStrong;

// Both require a closing partner on the same line. An unterminated span stays
// literal text, which is the stable reading while a line is still arriving.
const INLINE_CODE = /(`[^`\n]+`)/g;
const STRONG = /(\*\*[^*\n]+\*\*)/g;

/** Splits one line into spans. Only closed constructs are recognised. */
export function parseInline(text: string): readonly InlineSpan[] {
    const spans: InlineSpan[] = [];

    for (const chunk of text.split(INLINE_CODE)) {
        if (chunk === '') continue;

        if (chunk.startsWith('`') && chunk.endsWith('`') && chunk.length > 2) {
            spans.push({ type: 'code', text: chunk.slice(1, -1) });
            continue;
        }

        for (const piece of chunk.split(STRONG)) {
            if (piece === '') continue;

            if (piece.startsWith('**') && piece.endsWith('**') && piece.length > 4) {
                spans.push({ type: 'strong', text: piece.slice(2, -2) });
            } else {
                spans.push({ type: 'text', text: piece });
            }
        }
    }

    return spans;
}
