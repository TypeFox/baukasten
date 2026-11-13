import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Message } from '../Message';
import { Markdown } from './Markdown';
import { MarkdownProvider } from './MarkdownProvider';

const TABLE = '| Type | Declared by |\n|---|--:|\n| pattern | `seq` |\n| audio | **voice** |';

describe('tables', () => {
    it('renders a table with column headers and inline spans in the cells', () => {
        const { container } = render(<Markdown text={TABLE} />);

        expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
            'Type',
            'Declared by',
        ]);
        expect(screen.getAllByRole('row')).toHaveLength(3);
        expect(screen.getByText('seq').tagName).toBe('CODE');
        expect(screen.getByText('voice').tagName).toBe('STRONG');
        expect(container.querySelector('td:nth-child(2)')).toHaveStyle({ textAlign: 'right' });
        expect(container.textContent).not.toContain('|');
    });

    it('puts the streaming caret in the last cell', () => {
        const { container } = render(<Markdown text={TABLE} streaming />);
        const cells = container.querySelectorAll('td');

        expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(1);
        expect(cells[cells.length - 1].querySelector('[aria-hidden="true"]')).not.toBeNull();
    });

    it('puts the caret in the last header cell before any row arrives', () => {
        const { container } = render(<Markdown text={'| a | b |\n|---|---|'} streaming />);

        expect(container.querySelector('th:last-child [aria-hidden="true"]')).not.toBeNull();
        expect(container.querySelector('tbody')).toBeNull();
    });
});

describe('bold', () => {
    it('renders bold around inline code as bold code, with no stars left', () => {
        const { container } = render(<Markdown text={'**`tempo 113`** passed'} />);

        expect(screen.getByText('tempo 113').tagName).toBe('CODE');
        expect(screen.getByText('tempo 113').parentElement?.tagName).toBe('STRONG');
        expect(container.textContent).toBe('tempo 113 passed');
    });
});

describe('MarkdownProvider', () => {
    const framed = ({ text }: { text: string }) => <pre data-testid="host">{text}</pre>;

    it('reaches a Markdown that takes no renderer of its own', () => {
        render(
            <MarkdownProvider renderer={framed}>
                <Markdown text="**hi**" />
            </MarkdownProvider>,
        );

        expect(screen.getByTestId('host').textContent).toBe('**hi**');
    });

    it('lets a Markdown’s own props win', () => {
        render(
            <MarkdownProvider renderer={framed}>
                <Markdown text="**hi**" renderer={() => <em>own</em>} />
            </MarkdownProvider>,
        );

        expect(screen.getByText('own').tagName).toBe('EM');
        expect(screen.queryByTestId('host')).toBeNull();
    });

    it('falls back to the built-in when the renderer returns undefined', () => {
        render(
            <MarkdownProvider renderer={({ streaming }) => (streaming ? undefined : <i>done</i>)}>
                <Markdown text="**hi**" streaming />
            </MarkdownProvider>,
        );

        expect(screen.getByText('hi').tagName).toBe('STRONG');
    });

    it('gives the highlighter to the built-in’s fenced blocks', () => {
        render(
            <MarkdownProvider highlight={(code) => <mark>{code}</mark>}>
                <Markdown text={'```ts\nconst a = 1;\n```'} />
            </MarkdownProvider>,
        );

        expect(screen.getByText('const a = 1;').tagName).toBe('MARK');
    });

    it('lets a nested provider override only what it sets', () => {
        render(
            <MarkdownProvider highlight={(code) => <mark>{code}</mark>}>
                <MarkdownProvider renderer={() => undefined}>
                    <Markdown text={'```\nx\n```'} />
                </MarkdownProvider>
            </MarkdownProvider>,
        );

        expect(screen.getByText('x').tagName).toBe('MARK');
    });

    it('reaches the Markdown inside a Message', () => {
        render(
            <MarkdownProvider renderer={framed}>
                <Message
                    entry={{
                        id: 'm',
                        kind: 'message',
                        role: 'agent',
                        text: 'hi',
                        streaming: false,
                    }}
                />
            </MarkdownProvider>,
        );

        expect(screen.getByTestId('host').textContent).toBe('hi');
    });
});
