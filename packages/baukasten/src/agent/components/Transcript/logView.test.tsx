import { useState, type ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DensityProvider } from '../../density';
import { marksFor, type TranscriptFilterState } from '../../transcriptView';
import type { MessageEntry, TranscriptEntry } from '../../types';
import { Transcript } from './Transcript';
import { TranscriptFilter } from './TranscriptFilter';
import { OverviewRuler } from './OverviewRuler';

const entries: TranscriptEntry[] = [
    { id: 'm0', kind: 'message', role: 'user', text: 'Add retries', streaming: false },
    {
        id: 't0',
        kind: 'tool',
        tool: { correlationId: 't0', kind: 'read', title: 'Read', status: 'completed' },
    },
    {
        id: 't1',
        kind: 'tool',
        tool: {
            correlationId: 't1',
            kind: 'execute',
            title: 'Terminal',
            status: 'failed',
            error: { scope: 'protocol', message: 'Version mismatch' },
        },
    },
    { id: 'm1', kind: 'message', role: 'agent', text: 'Done', streaming: false },
];

const renderers = {
    message: ({ entry }: { entry: MessageEntry }) => <p>{entry.text}</p>,
};

function Filters({ counts }: { counts?: Record<string, number> }) {
    const [value, setValue] = useState<TranscriptFilterState>({});
    return (
        <>
            <TranscriptFilter value={value} onChange={setValue} counts={counts} />
            <output>{JSON.stringify(value)}</output>
        </>
    );
}

describe('TranscriptFilter', () => {
    it('starts with everything on', () => {
        render(<Filters />);

        for (const label of ['Messages', 'Tool calls', 'Approvals']) {
            expect(screen.getByRole('button', { name: label })).toHaveAttribute(
                'aria-pressed',
                'true',
            );
        }
    });

    it('turns a kind off on the first click rather than narrowing to it', () => {
        render(<Filters />);
        fireEvent.click(screen.getByRole('button', { name: 'Tool calls' }));

        // Everything is on to begin with, so a row of pressed toggles means
        // "all of these". Making the first click narrow to one would contradict
        // what the control is showing.
        const state = JSON.parse(screen.getByRole('status').textContent!);
        expect(state.kinds).not.toContain('tool');
        expect(state.kinds).toContain('message');
    });

    it('drops back to "everything" when the last kind is turned back on', () => {
        render(<Filters />);
        const tools = screen.getByRole('button', { name: 'Tool calls' });

        fireEvent.click(tools);
        fireEvent.click(tools);

        // Undefined rather than a list of all of them, so `isEmptyFilter` can
        // skip the work entirely.
        expect(JSON.parse(screen.getByRole('status').textContent!).kinds).toBeUndefined();
    });

    it('puts the count in the accessible name, since compact hides the label', () => {
        render(<Filters counts={{ tool: 12 }} />);

        // At compact density the toggle is an icon alone; without this a screen
        // reader user gets less than a sighted one from the same control.
        expect(screen.getByRole('button', { name: 'Tool calls (12)' })).toBeInTheDocument();
    });

    it('hides the text labels at compact density but keeps the names', () => {
        render(
            <DensityProvider density="compact">
                <Filters />
            </DensityProvider>,
        );

        expect(screen.queryByText('Tool calls')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Tool calls' })).toBeInTheDocument();
    });

    it('offers collapse and expand only when the host can honour them', () => {
        const { rerender } = render(<Filters />);
        expect(screen.queryByRole('button', { name: 'Collapse all' })).not.toBeInTheDocument();

        const onCollapseAll = vi.fn();
        rerender(
            <>
                <TranscriptFilter
                    value={{}}
                    onChange={() => undefined}
                    onCollapseAll={onCollapseAll}
                />
            </>,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
        expect(onCollapseAll).toHaveBeenCalled();
    });
});

describe('OverviewRuler', () => {
    it('gives every mark a real button, so the ruler works by keyboard', () => {
        render(<OverviewRuler marks={marksFor(entries)} />);

        // A decorative strip that only answers a click on a four-pixel target
        // is not navigation.
        const marks = within(screen.getByRole('group')).getAllByRole('button');
        expect(marks.length).toBeGreaterThan(0);
    });

    it('names a mark by what it is and where it is', () => {
        render(<OverviewRuler marks={marksFor(entries)} />);
        expect(
            screen.getByRole('button', { name: 'Protocol error — entry 3' }),
        ).toBeInTheDocument();
    });

    it('reports which entry was chosen', () => {
        const onSelect = vi.fn();
        render(<OverviewRuler marks={marksFor(entries)} onSelect={onSelect} />);

        fireEvent.click(screen.getByRole('button', { name: /Protocol error/ }));
        expect(onSelect).toHaveBeenCalledWith('t1');
    });

    it('names a refusal by the client', () => {
        render(<OverviewRuler marks={[{ entryId: 'a:1', index: 0, kind: 'refused', at: 0 }]} />);
        expect(
            screen.getByRole('button', { name: 'Refused by the client — entry 1' }),
        ).toBeInTheDocument();
    });

    it('marks the one navigation landed on', () => {
        render(<OverviewRuler marks={marksFor(entries)} activeEntryId="t1" />);
        expect(screen.getByRole('button', { name: /Protocol error/ })).toHaveAttribute(
            'aria-current',
            'true',
        );
    });
});

describe('checkpoints in the transcript', () => {
    it('dims what a rewind would undo rather than removing it', () => {
        const { container } = render(
            <Transcript entries={entries} renderers={renderers} checkpointId="t0" />,
        );

        // Removing them would leave the user unable to read what they would be
        // throwing away, or to change their mind.
        expect(screen.getByText('Done')).toBeInTheDocument();
        expect(container.querySelector('[data-entry-id="m1"]')).toHaveAttribute('data-undone');
        expect(container.querySelector('[data-entry-id="m0"]')).not.toHaveAttribute('data-undone');
    });

    it('keeps the checkpointed entry itself', () => {
        const { container } = render(
            <Transcript entries={entries} renderers={renderers} checkpointId="t0" />,
        );

        expect(container.querySelector('[data-entry-id="t0"]')).not.toHaveAttribute('data-undone');
    });

    it('takes undone entries out of the tab order', () => {
        const { container } = render(
            <Transcript entries={entries} renderers={renderers} checkpointId="m0" />,
        );

        // A control inside an undone entry has nothing left to act on.
        expect(container.querySelector('[data-entry-id="t0"]')).toHaveAttribute('inert');
    });

    it('undoes nothing without a checkpoint', () => {
        const { container } = render(<Transcript entries={entries} renderers={renderers} />);
        expect(container.querySelector('[data-undone]')).toBeNull();
    });
});

describe('the transcript hosts the ruler', () => {
    it('renders one when given marks, and nothing when not', () => {
        const { rerender } = render(<Transcript entries={entries} renderers={renderers} />);
        expect(screen.queryByRole('group', { name: 'Session overview' })).not.toBeInTheDocument();

        rerender(<Transcript entries={entries} renderers={renderers} marks={marksFor(entries)} />);
        expect(screen.getByRole('group', { name: 'Session overview' })).toBeInTheDocument();
    });

    it('reports navigation from the ruler', () => {
        const onNavigate = vi.fn();
        render(
            <Transcript
                entries={entries}
                renderers={renderers}
                marks={marksFor(entries)}
                onNavigate={onNavigate}
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: /Protocol error/ }));
        expect(onNavigate).toHaveBeenCalledWith('t1');
    });
});

describe('stepping between marks by keyboard', () => {
    const failed = (id: string): TranscriptEntry => ({
        id,
        kind: 'tool',
        tool: {
            correlationId: id,
            kind: 'execute',
            title: 'Terminal',
            status: 'failed',
            error: { scope: 'protocol', message: 'Broke' },
        },
    });
    const edit = (id: string): TranscriptEntry => ({
        id,
        kind: 'tool',
        tool: { correlationId: id, kind: 'edit', title: 'Edit', status: 'completed' },
    });
    const say = (id: string): TranscriptEntry => ({
        id,
        kind: 'message',
        role: 'agent',
        text: `Said ${id}`,
        streaming: false,
    });

    const session: TranscriptEntry[] = [
        say('m0'),
        failed('t1'),
        say('m1'),
        edit('e1'),
        failed('t2'),
    ];

    const setup = (props: Partial<ComponentProps<typeof Transcript>> = {}) => {
        const onNavigate = vi.fn();
        const utils = render(
            <Transcript
                entries={session}
                renderers={renderers}
                marks={marksFor(session)}
                onNavigate={onNavigate}
                {...props}
            />,
        );
        const log = screen.getByRole('log');
        return { ...utils, onNavigate, log };
    };

    it('goes to the first problem on F8 and the last on Shift+F8', () => {
        const first = setup();
        fireEvent.keyDown(first.log, { key: 'F8' });
        expect(first.onNavigate).toHaveBeenLastCalledWith('t1');

        cleanup();
        const second = setup();
        fireEvent.keyDown(second.log, { key: 'F8', shiftKey: true });
        expect(second.onNavigate).toHaveBeenLastCalledWith('t2');
    });

    it('steps forward from where it landed, and wraps', () => {
        const { onNavigate, log } = setup();

        fireEvent.keyDown(log, { key: 'F8' });
        fireEvent.keyDown(log, { key: 'F8' });
        fireEvent.keyDown(log, { key: 'F8' });

        expect(onNavigate.mock.calls.map(([id]) => id)).toEqual(['t1', 't2', 't1']);
    });

    it('steps backward from where it landed', () => {
        const { onNavigate, log } = setup();

        fireEvent.keyDown(log, { key: 'F8' });
        fireEvent.keyDown(log, { key: 'F8' });
        fireEvent.keyDown(log, { key: 'F8', shiftKey: true });

        expect(onNavigate.mock.calls.map(([id]) => id)).toEqual(['t1', 't2', 't1']);
    });

    it('highlights the landed mark on the ruler', () => {
        const { log } = setup();
        fireEvent.keyDown(log, { key: 'F8' });

        const current = within(screen.getByRole('group', { name: 'Session overview' }))
            .getAllByRole('button')
            .filter((button) => button.getAttribute('aria-current') === 'true');
        expect(current).toHaveLength(1);
        expect(current[0]).toHaveAccessibleName('Protocol error — entry 2');
    });

    it('marks a ruler click as the current one too', () => {
        setup();
        fireEvent.click(screen.getByRole('button', { name: 'Edit — entry 4' }));
        expect(screen.getByRole('button', { name: 'Edit — entry 4' })).toHaveAttribute(
            'aria-current',
            'true',
        );
    });

    it('announces where it landed, politely and outside the log', () => {
        const { log } = setup();
        fireEvent.keyDown(log, { key: 'F8' });

        const status = screen.getByRole('status');
        expect(status).toHaveAttribute('aria-live', 'polite');
        expect(status).toHaveTextContent('Protocol error, 1 of 2');
        // Inside the log, `aria-relevant="additions"` would read it as a new entry.
        expect(log).not.toContainElement(status);
    });

    it('says when it wrapped', () => {
        const { log } = setup();
        fireEvent.keyDown(log, { key: 'F8' });
        fireEvent.keyDown(log, { key: 'F8' });
        fireEvent.keyDown(log, { key: 'F8' });

        expect(screen.getByRole('status')).toHaveTextContent(
            'Protocol error, 1 of 2, wrapped to first',
        );
    });

    it('says so when there is nothing to go to', () => {
        const calm = [say('m0'), edit('e1')];
        const onNavigate = vi.fn();
        render(
            <Transcript
                entries={calm}
                renderers={renderers}
                marks={marksFor(calm)}
                onNavigate={onNavigate}
            />,
        );

        fireEvent.keyDown(screen.getByRole('log'), { key: 'F8' });
        expect(onNavigate).not.toHaveBeenCalled();
        expect(screen.getByRole('status')).toHaveTextContent('Nothing to go to');
    });

    it('moves focus to the landed entry without adding rows to the tab order', () => {
        const { container, log } = setup();
        expect(container.querySelector('[data-entry-id][tabindex]')).toBeNull();

        fireEvent.keyDown(log, { key: 'F8' });

        const row = container.querySelector('[data-entry-id="t1"]');
        expect(row).toHaveAttribute('tabindex', '-1');
        expect(document.activeElement).toBe(row);
    });

    it('does not move focus when the ruler is clicked', () => {
        const { log } = setup();
        log.focus();
        fireEvent.click(screen.getByRole('button', { name: 'Protocol error — entry 2' }));
        expect(document.activeElement).toBe(log);
    });

    it('works from a focused ruler mark', () => {
        const { onNavigate } = setup();
        const mark = screen.getByRole('button', { name: 'Edit — entry 4' });
        mark.focus();
        fireEvent.keyDown(mark, { key: 'F8' });
        expect(onNavigate).toHaveBeenLastCalledWith('t1');
    });

    it.each([
        ['Ctrl', { ctrlKey: true }],
        ['Alt', { altKey: true }],
        ['Meta', { metaKey: true }],
    ])('leaves F8 alone with %s held', (_name, modifier) => {
        const { onNavigate, log } = setup();
        fireEvent.keyDown(log, { key: 'F8', ...modifier });
        expect(onNavigate).not.toHaveBeenCalled();
    });

    it("defers to a caller's onKeyDown that handled the key", () => {
        const { onNavigate, log } = setup({ onKeyDown: (event) => event.preventDefault() });
        fireEvent.keyDown(log, { key: 'F8' });
        expect(onNavigate).not.toHaveBeenCalled();
    });

    it('ignores keys pressed outside the transcript', () => {
        const onNavigate = vi.fn();
        render(
            <>
                <textarea aria-label="Composer" />
                <Transcript
                    entries={session}
                    renderers={renderers}
                    marks={marksFor(session)}
                    onNavigate={onNavigate}
                />
            </>,
        );

        fireEvent.keyDown(screen.getByRole('textbox', { name: 'Composer' }), { key: 'F8' });
        expect(onNavigate).not.toHaveBeenCalled();
    });

    it('steps through edits only when asked to', () => {
        const { onNavigate, log } = setup({ navigableKinds: ['edit'] });
        fireEvent.keyDown(log, { key: 'F8' });
        expect(onNavigate).toHaveBeenLastCalledWith('e1');
        expect(screen.getByRole('status')).toHaveTextContent('Edit, 1 of 1');
    });

    it('skips marks whose entries the filter has hidden', () => {
        const onNavigate = vi.fn();
        const shown = session.filter((entry) => entry.id !== 't1');
        render(
            <Transcript
                entries={shown}
                renderers={renderers}
                marks={marksFor(session)}
                onNavigate={onNavigate}
            />,
        );

        fireEvent.keyDown(screen.getByRole('log'), { key: 'F8' });
        expect(onNavigate.mock.calls).toEqual([['t2']]);
        expect(screen.getByRole('status')).toHaveTextContent('Protocol error, 1 of 1');
    });

    it('scrolls to and marks an active entry set from outside', () => {
        const scrollIntoView = vi.fn();
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scrollIntoView;
        try {
            const { rerender, container } = setup();
            rerender(
                <Transcript
                    entries={session}
                    renderers={renderers}
                    marks={marksFor(session)}
                    activeEntryId="t2"
                />,
            );

            expect(scrollIntoView.mock.contexts).toContain(
                container.querySelector('[data-entry-id="t2"]'),
            );
            expect(
                screen.getByRole('button', { name: 'Protocol error — entry 5' }),
            ).toHaveAttribute('aria-current', 'true');
        } finally {
            Element.prototype.scrollIntoView = original;
        }
    });

    it('navigates a windowed list too', () => {
        const long: TranscriptEntry[] = Array.from({ length: 120 }, (_, index) =>
            index === 100 ? failed(`f${index}`) : say(`s${index}`),
        );
        const onNavigate = vi.fn();
        render(
            <Transcript
                entries={long}
                renderers={renderers}
                marks={marksFor(long)}
                onNavigate={onNavigate}
            />,
        );

        fireEvent.keyDown(screen.getByRole('log'), { key: 'F8' });
        expect(onNavigate).toHaveBeenLastCalledWith('f100');
        expect(screen.getByRole('status')).toHaveTextContent('Protocol error, 1 of 1');
    });

    it('advertises the keys only when there is something to step through', () => {
        const { log, rerender } = setup();
        expect(log).toHaveAttribute('aria-keyshortcuts', 'F8 Shift+F8');

        const calm = [say('m0')];
        rerender(<Transcript entries={calm} renderers={renderers} marks={marksFor(calm)} />);
        expect(screen.getByRole('log')).not.toHaveAttribute('aria-keyshortcuts');
    });
});
