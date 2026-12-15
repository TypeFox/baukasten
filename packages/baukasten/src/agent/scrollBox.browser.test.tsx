import { render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { GlobalStyles } from '../styles';
import { DiffView } from './components/DiffView';
import { Markdown } from './components/Markdown';

const lines = (count: number) => Array.from({ length: count }, (_, at) => `line ${at}`).join('\n');

it('a diff too long for its box is scrolled with the keyboard', async () => {
    render(
        <>
            <GlobalStyles />
            <DiffView path="long.ts" original="" modified={lines(200)} />
        </>,
    );
    const box = screen.getByRole('group', { name: 'Changes to long.ts' });
    await waitFor(() => expect(box.tabIndex).toBe(0));

    await userEvent.tab();
    expect(box).toHaveFocus();
    await userEvent.keyboard('{End}');
    await waitFor(() => expect(box.scrollTop).toBeGreaterThan(0));
});

it('a diff that fits adds no tab stop, and gets one when it outgrows its box', async () => {
    const { rerender } = render(<DiffView path="a.ts" original="" modified={lines(3)} />);
    const box = screen.getByRole('group', { name: 'Changes to a.ts' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(box).not.toHaveAttribute('tabindex');

    rerender(<DiffView path="a.ts" original="" modified={lines(200)} />);
    await waitFor(() => expect(box).toHaveAttribute('tabindex', '0'));
});

it('so is a table wider than its panel', async () => {
    const row = Array.from({ length: 12 }, (_, at) => `column number ${at}`).join(' | ');
    const rule = Array.from({ length: 12 }, () => '---').join(' | ');
    render(
        <div style={{ width: 300 }}>
            <GlobalStyles />
            <Markdown text={`| ${row} |\n| ${rule} |\n| ${row} |`} />
        </div>,
    );
    const box = screen.getByRole('table').parentElement!;
    await waitFor(() => expect(box.tabIndex).toBe(0));
});
