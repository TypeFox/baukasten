/**
 * A line diff, written here rather than depended on.
 *
 * This is the one place in the entry point where writing beats depending: the
 * alternative is a hard runtime dependency on a diff engine for the benefit of
 * a single component, in a package that has already been through the exercise
 * of removing exactly that kind of weight.
 *
 * Myers' algorithm, O((N+M)D) — fast when the change is small relative to the
 * file, which is the shape of every agent edit. Pure, so it is tested against
 * fixtures with no DOM.
 */

export type DiffOp = 'equal' | 'insert' | 'delete';

export interface DiffLine {
    readonly op: DiffOp;
    readonly text: string;
    /** 1-based line number on the left. Absent for an insertion. */
    readonly oldNumber?: number;
    /** 1-based line number on the right. Absent for a deletion. */
    readonly newNumber?: number;
}

export interface DiffHunk {
    readonly lines: readonly DiffLine[];
    readonly oldStart: number;
    readonly newStart: number;
}

export interface DiffStats {
    readonly added: number;
    readonly removed: number;
}

function splitLines(text: string): string[] {
    if (text === '') return [];
    const lines = text.split('\n');
    // A trailing newline produces an empty final element that is not a line.
    if (lines[lines.length - 1] === '') lines.pop();
    return lines;
}

/**
 * The edit distance past which the diff gives up on being minimal.
 *
 * The backtrace costs memory quadratic in the distance, so an agent rewriting a
 * large file wholesale — distance in the thousands — would exhaust a webview's
 * memory computing an answer nobody can review line by line anyway. Past this,
 * the file is shown as replaced. 2000 keeps the trace near 16 MB at worst.
 */
const MAX_EDIT_DISTANCE = 2000;

/** Every old line removed, then every new one added: true, if not minimal. */
function replaced(a: readonly string[], b: readonly string[]): DiffLine[] {
    return [
        ...a.map((text, index): DiffLine => ({ op: 'delete', text, oldNumber: index + 1 })),
        ...b.map((text, index): DiffLine => ({ op: 'insert', text, newNumber: index + 1 })),
    ];
}

/**
 * The shortest edit script between two line arrays.
 *
 * Walks forward recording a trace of the furthest-reaching path at each edit
 * distance, then backtracks through it to recover the actual operations. Each
 * step keeps only the diagonals it can reach, `-d..d`, rather than the whole
 * array — the difference between memory growing with the change and with the
 * change times the file.
 */
function myers(a: readonly string[], b: readonly string[]): DiffLine[] {
    const n = a.length;
    const m = b.length;
    const max = n + m;
    const offset = max;
    const v = new Int32Array(2 * max + 2);
    const trace: Int32Array[] = [];

    let editDistance = -1;

    outer: for (let d = 0; d <= Math.min(max, MAX_EDIT_DISTANCE); d++) {
        // Diagonals -d..d, so diagonal k sits at index k + d.
        trace.push(v.slice(offset - d, offset + d + 1));

        for (let k = -d; k <= d; k += 2) {
            let x: number;
            if (k === -d || (k !== d && v[k - 1 + offset] < v[k + 1 + offset])) {
                x = v[k + 1 + offset];
            } else {
                x = v[k - 1 + offset] + 1;
            }

            let y = x - k;
            // Slide down the diagonal for as long as the lines agree; this is
            // where the algorithm earns its speed on a small change.
            while (x < n && y < m && a[x] === b[y]) {
                x++;
                y++;
            }

            v[k + offset] = x;

            if (x >= n && y >= m) {
                editDistance = d;
                break outer;
            }
        }
    }

    if (editDistance === -1) return replaced(a, b);

    const reversed: DiffLine[] = [];
    let x = n;
    let y = m;

    for (let d = editDistance; d > 0; d--) {
        const previous = trace[d];
        const k = x - y;

        const prevK =
            k === -d || (k !== d && previous[k - 1 + d] < previous[k + 1 + d]) ? k + 1 : k - 1;

        const prevX = previous[prevK + d];
        const prevY = prevX - prevK;

        while (x > prevX && y > prevY) {
            reversed.push({ op: 'equal', text: a[x - 1], oldNumber: x, newNumber: y });
            x--;
            y--;
        }

        if (x > prevX) {
            reversed.push({ op: 'delete', text: a[x - 1], oldNumber: x });
            x--;
        } else if (y > prevY) {
            reversed.push({ op: 'insert', text: b[y - 1], newNumber: y });
            y--;
        }
    }

    while (x > 0 && y > 0) {
        reversed.push({ op: 'equal', text: a[x - 1], oldNumber: x, newNumber: y });
        x--;
        y--;
    }

    return reversed.reverse();
}

/**
 * Stands in for a missing final newline while comparing. A control character
 * no text line carries, so a last line with and without its newline differ.
 */
const NO_NEWLINE = '\u0000';

export function diffLines(oldText: string, newText: string): readonly DiffLine[] {
    const a = splitLines(oldText);
    const b = splitLines(newText);

    // Adding or removing only the final newline is a change; split alone, the
    // two texts were identical and the diff said "no changes".
    const marked =
        a.length > 0 && b.length > 0 && oldText.endsWith('\n') !== newText.endsWith('\n');
    if (!marked) return myers(a, b);

    const mark = (lines: string[], text: string) => {
        if (!text.endsWith('\n')) lines[lines.length - 1] += NO_NEWLINE;
    };
    mark(a, oldText);
    mark(b, newText);

    return myers(a, b).map((line) =>
        line.text.endsWith(NO_NEWLINE) ? { ...line, text: line.text.slice(0, -1) } : line,
    );
}

export function diffStats(lines: readonly DiffLine[]): DiffStats {
    let added = 0;
    let removed = 0;

    for (const line of lines) {
        if (line.op === 'insert') added++;
        else if (line.op === 'delete') removed++;
    }

    return { added, removed };
}

/**
 * Groups changes into hunks with surrounding context.
 *
 * Long unchanged stretches are dropped rather than rendered. An agent edit is
 * typically three hunks in a four-hundred-line file, and showing all four
 * hundred buries the part the reader is being asked to judge.
 */
export function toHunks(lines: readonly DiffLine[], context = 3): readonly DiffHunk[] {
    const changed = lines
        .map((line, index) => (line.op === 'equal' ? -1 : index))
        .filter((index) => index !== -1);

    if (changed.length === 0) return [];

    const ranges: Array<[number, number]> = [];
    for (const index of changed) {
        const start = Math.max(0, index - context);
        const end = Math.min(lines.length - 1, index + context);
        const last = ranges[ranges.length - 1];

        // Overlapping or touching context windows become one hunk, so a
        // reader never sees two headers with nothing between them.
        if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
        else ranges.push([start, end]);
    }

    return ranges.map(([start, end]) => ({
        lines: lines.slice(start, end + 1),
        oldStart: startOf(lines, start, end, 'oldNumber'),
        newStart: startOf(lines, start, end, 'newNumber'),
    }));
}

/**
 * Where a hunk starts on one side.
 *
 * Its first line on that side — or, when the hunk has none there (an insertion
 * seen with no context), the line just before it, as a unified diff numbers an
 * empty side; 0 at the very top of the file. Defaulting to 0 put every such
 * hunk at the start of the file.
 */
function startOf(
    lines: readonly DiffLine[],
    start: number,
    end: number,
    side: 'oldNumber' | 'newNumber',
): number {
    for (let index = start; index <= end; index++) {
        const number = lines[index][side];
        if (number !== undefined) return number;
    }
    for (let index = start - 1; index >= 0; index--) {
        const number = lines[index][side];
        if (number !== undefined) return number;
    }
    return 0;
}
