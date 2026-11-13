import React, { Fragment } from 'react';
import clsx from 'clsx';
import { Caret } from '../StreamingText';
import { parseInline, parseMarkdown, type InlineSpan, type MarkdownBlock } from './parse';
import * as styles from './Markdown.css';

/**
 * Turns a fenced block into tokenised markup.
 *
 * Returning `null` or `undefined` falls back to plain text, so a highlighter
 * that cannot handle a language simply declines rather than failing.
 */
export type HighlightFn = (code: string, language?: string) => React.ReactNode;

export interface MarkdownProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> {
    text: string;
    /** Puts a caret at the tail of the final block. @default false */
    streaming?: boolean;
    /**
     * Replaces the built-in renderer entirely.
     *
     * The built-in is minimal on purpose — see {@link parseMarkdown}. Pass a
     * real markdown library here when you need one; this component exists so
     * that choice stays yours rather than being a dependency everyone pays for.
     */
    renderer?: (props: { text: string; streaming: boolean }) => React.ReactNode;
    /**
     * Syntax highlighting for fenced blocks.
     *
     * A callback rather than a dependency. An application that already has a
     * tokeniser loaded — an editor, for instance — can pass its own and get
     * editor-accurate colours for nothing.
     */
    highlight?: HighlightFn;
}

function renderSpan(span: InlineSpan, index: number): React.ReactNode {
    switch (span.type) {
        case 'code':
            return (
                <code key={index} className={styles.inlineCode}>
                    {span.text}
                </code>
            );
        case 'strong':
            return <strong key={index}>{span.spans.map(renderSpan)}</strong>;
        default:
            return <Fragment key={index}>{span.text}</Fragment>;
    }
}

function renderSpans(text: string): React.ReactNode {
    return parseInline(text).map(renderSpan);
}

function renderBlock(
    block: MarkdownBlock,
    index: number,
    caret: boolean,
    highlight?: HighlightFn,
): React.ReactNode {
    switch (block.type) {
        case 'code': {
            const highlighted = highlight?.(block.code, block.language);
            return (
                <pre key={index} className={styles.codeBlock} data-language={block.language}>
                    {highlighted ?? block.code}
                </pre>
            );
        }

        case 'heading': {
            // Clamped to h3–h6: a transcript sits inside a page that already
            // has headings, and emitting an h1 from streamed content would
            // break the document outline for anyone navigating by heading.
            const Tag = `h${Math.min(6, block.level + 2)}` as 'h3';
            return (
                <Tag key={index} className={styles.heading}>
                    {renderSpans(block.text)}
                    {caret && <Caret />}
                </Tag>
            );
        }

        case 'list': {
            const Tag = block.ordered ? 'ol' : 'ul';
            return (
                <Tag key={index} className={styles.list}>
                    {block.items.map((item, itemIndex) => (
                        <li key={itemIndex}>
                            {renderSpans(item)}
                            {caret && itemIndex === block.items.length - 1 && <Caret />}
                        </li>
                    ))}
                </Tag>
            );
        }

        case 'table': {
            const last = block.rows.length - 1;
            const cell = (text: string, column: number, row: number) => (
                <>
                    {renderSpans(text)}
                    {caret && row === last && column === block.header.length - 1 && <Caret />}
                </>
            );
            return (
                // Wide tables scroll inside their own box rather than widening
                // the transcript, which in a side panel would push it off screen.
                <div key={index} className={styles.tableScroll}>
                    <table className={styles.table}>
                        <thead>
                            <tr>
                                {block.header.map((text, column) => (
                                    <th
                                        key={column}
                                        scope="col"
                                        style={{ textAlign: block.align[column] }}
                                    >
                                        {cell(text, column, -1)}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        {block.rows.length > 0 && (
                            <tbody>
                                {block.rows.map((cells, row) => (
                                    <tr key={row}>
                                        {cells.map((text, column) => (
                                            <td
                                                key={column}
                                                style={{ textAlign: block.align[column] }}
                                            >
                                                {cell(text, column, row)}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        )}
                    </table>
                </div>
            );
        }

        default:
            return (
                <p key={index} className={styles.paragraph}>
                    {renderSpans(block.text)}
                    {caret && <Caret />}
                </p>
            );
    }
}

/**
 * Markdown for streamed agent output.
 *
 * Two things make this different from rendering markdown anywhere else.
 *
 * The text is **still arriving**, so the parser is written to be stable under a
 * growing input rather than correct about a finished document — an unterminated
 * fence stays a code block, an unterminated backtick stays text, and neither
 * flips back and forth as chunks land.
 *
 * And the caret goes **inside** the last block rather than after the markup.
 * Appended outside, it drops to its own line every time a paragraph closes,
 * which reads as the agent having finished when it has not.
 *
 * @example
 * ```tsx
 * <Markdown text={entry.text} streaming={entry.streaming} />
 *
 * // With a real markdown library, and an editor's tokeniser for code
 * <Markdown
 *   text={entry.text}
 *   renderer={({ text }) => <ReactMarkdown>{text}</ReactMarkdown>}
 *   highlight={(code, lang) => monacoColorize(code, lang)}
 * />
 * ```
 */
export const Markdown: React.FC<MarkdownProps> = ({
    text,
    streaming = false,
    renderer,
    highlight,
    className,
    ...props
}) => {
    if (renderer) {
        return (
            <div className={clsx(styles.markdown, className)} {...props}>
                {renderer({ text, streaming })}
            </div>
        );
    }

    const blocks = parseMarkdown(text);

    return (
        <div className={clsx(styles.markdown, className)} {...props}>
            {blocks.map((block, index) =>
                renderBlock(
                    block,
                    index,
                    // Only the final block carries the cursor, and a code block
                    // never does — a blinking bar inside source reads as part
                    // of the code.
                    streaming && index === blocks.length - 1 && block.type !== 'code',
                    highlight,
                ),
            )}
        </div>
    );
};

Markdown.displayName = 'Markdown';
