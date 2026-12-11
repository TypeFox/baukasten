import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { GlobalStyles } from '../styles';
import { DiffView, SessionChanges } from './components/DiffView';
import { ResourcePreview } from './components/ResourcePreview';
import { ToolCall } from './components/ToolCall';

/** The text node holding `text`. */
function textNode(root: HTMLElement, text: string): Text {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
        if (walker.currentNode.textContent === text) return walker.currentNode as Text;
    }
    throw new Error(`"${text}" is not in the document`);
}

/** Where each character of `node` is drawn. */
function drawn(node: Text) {
    return Array.from(node.data, (character, index) => {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const { left, right } = range.getBoundingClientRect();
        return { character, left, right };
    });
}

/** The characters of `node` as they read on screen, left to right. */
function asRead(node: Text): string {
    return drawn(node)
        .sort((a, b) => a.left - b.left)
        .map(({ character }) => character)
        .join('');
}

/** Every component that shows a path, a command or a URI cut from the left. */
const SHOWN_BY: Record<string, (text: string) => ReactElement> = {
    ToolCall: (text) => (
        <ToolCall
            entry={{
                id: 't:1',
                kind: 'tool',
                tool: {
                    correlationId: '1',
                    kind: 'read',
                    title: 'Read',
                    target: text,
                    status: 'completed',
                },
            }}
        />
    ),
    DiffView: (text) => <DiffView path={text} original="a" modified="b" />,
    SessionChanges: (text) => (
        <SessionChanges changes={[{ path: text, original: 'a', modified: 'b' }]} />
    ),
    ResourcePreview: (text) => <ResourcePreview resource={{ uri: text }} />,
};

function show(component: string, text: string, width: number): Text {
    const { container } = render(
        <div style={{ width }}>
            <GlobalStyles />
            {SHOWN_BY[component](text)}
        </div>,
    );
    return textNode(container, text);
}

describe.each(Object.keys(SHOWN_BY))('%s', (component) => {
    it.each([
        '/Users/me/app/.env',
        '.gitignore',
        'src/[slug]/(group)/',
        'flushQueue(',
        'npm test -- --run "a b"',
        'https://example.com/a/?q=1&r=(2)',
    ])('reads %s in its own order', (text) => {
        expect(asRead(show(component, text, 900))).toBe(text);
    });

    it('keeps the folders and the extension around a right-to-left file name', () => {
        const read = asRead(show(component, '/src/שלום.ts', 900));
        expect(read.startsWith('/src/')).toBe(true);
        expect(read.endsWith('.ts')).toBe(true);
    });

    it('cuts a long path from the left, so the file name stays in view', () => {
        const path = `/Users/me/${'deeply/nested/'.repeat(20)}uploader.ts`;
        const node = show(component, path, 320);
        const box = node.parentElement!.closest('span')!.getBoundingClientRect();
        const characters = drawn(node);

        expect(characters[0].right).toBeLessThan(box.left);
        for (const { left, right } of characters.slice(-'uploader.ts'.length)) {
            expect(left).toBeGreaterThanOrEqual(box.left - 1);
            expect(right).toBeLessThanOrEqual(box.right + 1);
        }
    });
});
