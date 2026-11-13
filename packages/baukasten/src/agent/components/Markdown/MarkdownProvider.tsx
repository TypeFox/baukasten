import React, { createContext, useContext, useMemo } from 'react';

/**
 * Turns a fenced block into tokenised markup.
 *
 * Returning `null` or `undefined` falls back to plain text, so a highlighter
 * that cannot handle a language simply declines rather than failing.
 */
export type HighlightFn = (code: string, language?: string) => React.ReactNode;

/**
 * Renders markdown in place of the built-in renderer.
 *
 * Returning `null` or `undefined` falls back to the built-in, as a highlighter
 * declines. That is how to use a general markdown library with streamed text:
 * such a parser decides afresh on every chunk, so an unclosed fence or table
 * can flicker between readings while a message arrives. Return `undefined`
 * while `streaming`, and the built-in, which is stable under a growing input,
 * draws the message until it is complete.
 */
export type MarkdownRenderer = (props: { text: string; streaming: boolean }) => React.ReactNode;

export interface MarkdownOptions {
    /** Replaces the built-in renderer; see {@link MarkdownRenderer}. */
    renderer?: MarkdownRenderer;
    /** Syntax highlighting for the built-in renderer's fenced blocks. */
    highlight?: HighlightFn;
}

const MarkdownContext = createContext<MarkdownOptions>({});

export interface MarkdownProviderProps extends MarkdownOptions {
    children: React.ReactNode;
}

/**
 * Sets the markdown renderer and highlighter for every `Markdown` inside,
 * including the ones in `Message` and the default transcript renderers, which
 * take no such props of their own.
 *
 * A `Markdown`'s own props win. A nested provider overrides only what it sets,
 * so an inner one can change the highlighter and keep the outer renderer.
 *
 * @example
 * ```tsx
 * <MarkdownProvider
 *   renderer={({ text, streaming }) =>
 *     streaming ? undefined : <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
 *   }
 *   highlight={(code, language) => editor.colorize(code, language)}
 * >
 *   <Transcript entries={entries} renderers={defaultRenderers()} />
 * </MarkdownProvider>
 * ```
 */
export const MarkdownProvider: React.FC<MarkdownProviderProps> = ({
    renderer,
    highlight,
    children,
}) => {
    const outer = useContext(MarkdownContext);
    const value = useMemo(
        () => ({
            renderer: renderer ?? outer.renderer,
            highlight: highlight ?? outer.highlight,
        }),
        [renderer, highlight, outer],
    );
    return <MarkdownContext.Provider value={value}>{children}</MarkdownContext.Provider>;
};

MarkdownProvider.displayName = 'MarkdownProvider';

/** The renderer and highlighter in force: a component's own first, then the provider's. */
export function useMarkdownOptions(own: MarkdownOptions = {}): MarkdownOptions {
    const inherited = useContext(MarkdownContext);
    return {
        renderer: own.renderer ?? inherited.renderer,
        highlight: own.highlight ?? inherited.highlight,
    };
}
