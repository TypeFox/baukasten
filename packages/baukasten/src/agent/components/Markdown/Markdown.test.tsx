import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Markdown } from './Markdown';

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
