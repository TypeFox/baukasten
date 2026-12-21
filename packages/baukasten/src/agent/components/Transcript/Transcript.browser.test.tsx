import { act, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GlobalStyles } from '../../../styles';
import { defaultRenderers } from '../defaultRenderers';
import type { TranscriptEntry } from '../../types';
import { Transcript } from './Transcript';

const renderers = defaultRenderers();

function messages(count: number, body = ''): readonly TranscriptEntry[] {
    return Array.from({ length: count }, (_, index) => ({
        id: `m${index}`,
        kind: 'message' as const,
        role: 'agent' as const,
        text: `entry ${index}${body}`,
        streaming: false,
    }));
}

/** A transcript in a panel of a fixed height, as an application gives it. */
function Panel({ count, body }: { count: number; body?: string }) {
    return (
        <div style={{ height: 400, display: 'flex' }}>
            <GlobalStyles />
            <Transcript entries={messages(count, body)} renderers={renderers} />
        </div>
    );
}

/** Long enough for the virtualizer, its observers and the scroll events to have had their say. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 150)));

const entryBox = (text: string) => screen.getByText(text).getBoundingClientRect();

function expectInView(text: string) {
    const log = screen.getByRole('log').getBoundingClientRect();
    const entry = entryBox(text);
    expect(entry.top).toBeGreaterThanOrEqual(log.top - 1);
    expect(entry.bottom).toBeLessThanOrEqual(log.bottom + 1);
}

const jump = () => screen.queryByRole('button', { name: /Jump to latest/ });

describe.each([
    ['below the windowing threshold', 60],
    ['above the windowing threshold', 300],
])('mounted with a conversation in it, %s', (_, count) => {
    it('opens at the latest entry', async () => {
        render(<Panel count={count} />);
        await settle();

        expectInView(`entry ${count - 1}`);
        expect(jump()).not.toBeInTheDocument();
    });

    it('goes on following', async () => {
        const { rerender } = render(<Panel count={count} />);
        await settle();
        rerender(<Panel count={count + 5} />);
        await settle();

        expectInView(`entry ${count + 4}`);
    });
});

it('opens at the end of entries far taller than the estimate', async () => {
    render(<Panel count={300} body={'\n\nand more'.repeat(12)} />);
    await settle();

    const log = screen.getByRole('log');
    expect(log.scrollHeight - log.scrollTop - log.clientHeight).toBeLessThanOrEqual(1);
    expect(screen.getByText('entry 299')).toBeInTheDocument();
    expect(jump()).not.toBeInTheDocument();
});

describe('growing past the windowing threshold', () => {
    it('stays at the end for a reader who is following', async () => {
        const { rerender } = render(<Panel count={78} />);
        await settle();
        rerender(<Panel count={90} />);
        await settle();

        expectInView('entry 89');
        expect(jump()).not.toBeInTheDocument();
    });

    it('leaves a reader who scrolled up where they were', async () => {
        const { rerender } = render(<Panel count={78} />);
        await settle();
        screen.getByText('entry 30').scrollIntoView({ block: 'start' });
        await waitFor(() => expect(jump()).toBeInTheDocument());
        const before = entryBox('entry 30').top;

        rerender(<Panel count={90} />);
        await settle();

        expect(Math.abs(entryBox('entry 30').top - before)).toBeLessThan(4);
        expect(jump()).toBeInTheDocument();
    });
});

describe('a long transcript', () => {
    it('mounts only the rows around the viewport, at the height of them all', () => {
        render(<Panel count={300} />);

        const log = screen.getByRole('log');
        const mounted = log.querySelectorAll('[data-entry-id]').length;
        expect(mounted).toBeGreaterThan(0);
        expect(mounted).toBeLessThan(60);
        expect(log.clientHeight).toBe(400);
        expect(log.scrollHeight).toBeGreaterThan(300 * 20);
    });
});

describe('keepMounted', () => {
    it('keeps the rows it names mounted, the same element, wherever the reader scrolls', async () => {
        const entries = messages(300);
        const keep = (entry: TranscriptEntry) => entry.id === 'm5';
        render(
            <div style={{ height: 400, display: 'flex' }}>
                <GlobalStyles />
                <Transcript entries={entries} renderers={renderers} keepMounted={keep} />
            </div>,
        );
        await settle();

        // Far above the window, and still there.
        const kept = screen.getByText('entry 5');
        expect(screen.queryByText('entry 6')).not.toBeInTheDocument();

        const log = screen.getByRole('log');
        log.scrollTop = log.scrollHeight / 2;
        await settle();
        expect(screen.getByText('entry 5')).toBe(kept);

        log.scrollTop = 0;
        await settle();
        expect(screen.getByText('entry 5')).toBe(kept);
        expectInView('entry 5');
    });
});
