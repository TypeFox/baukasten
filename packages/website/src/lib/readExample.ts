import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The source of a file in `src/examples`, for a page to show beside the thing
 * itself. Read when the site is built, so what is shown is what runs, and what
 * runs has been typechecked. For server components only.
 */
export function readExample(file: string): string {
    const source = readFileSync(path.join(process.cwd(), 'src/examples', file), 'utf8');
    // Next.js needs the directive; whoever copies the example may not.
    return source.replace(/^'use client';\n+/, '').trimEnd();
}
