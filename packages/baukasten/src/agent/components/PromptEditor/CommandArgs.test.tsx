import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { commandTrigger } from '../../triggers';
import { promptCommand } from '../../prompt';
import type { CommandSource, PromptValue } from '../../types';
import { CommandArgs } from './CommandArgs';
import { PromptEditor } from './PromptEditor';

/**
 * A `/review` that declares two arguments, one required.
 *
 * The declarations are what makes a pinned command a small editor rather than
 * a chip — without them there is nothing to fill in and the token is finished
 * the moment it is created.
 */
const ALL = [
    {
        name: 'review',
        label: 'review',
        arguments: [
            { name: 'path', description: 'File to review', required: true },
            { name: 'depth' },
        ],
    },
    { name: 'explain', label: 'explain' },
];

const commands: CommandSource = {
    async search({ query }) {
        return { items: ALL.filter((item) => item.name.includes(query)) };
    },

    async completeArgument(command, argument, partial) {
        if (command !== 'review' || argument !== 'path') return [];
        return ['src/uploader.ts', 'src/queue.ts'].filter((path) => path.includes(partial));
    },
};

function Harness({ onValue }: { onValue?: (value: PromptValue) => void }) {
    const [value, setValue] = useState<PromptValue>([]);

    return (
        <PromptEditor
            value={value}
            onChange={(next) => {
                setValue(next);
                onValue?.(next);
            }}
            triggers={[commandTrigger(commands)]}
        />
    );
}

/**
 * The editing surface.
 *
 * `combobox`, not `textbox`: an editor with triggers owns a popup listbox, and
 * `aria-expanded` is discarded on a textbox in ARIA 1.2 — which is why arrowing
 * through results used to announce nothing at all.
 */
function surfaceOf(): HTMLElement {
    return screen.getByRole('combobox');
}

/**
 * Types a query and picks the highlighted result, which is how a command is
 * pinned.
 *
 * Finds the surface itself rather than being handed one, so the role it is
 * queried by lives in exactly one place.
 */
async function pick(query: string): Promise<HTMLElement> {
    const surface = surfaceOf();
    // Focused, as it is when someone types: where focus goes after the pick
    // is part of what is being tested.
    surface.focus();
    surface.textContent = query;

    const range = document.createRange();
    range.selectNodeContents(surface);
    range.collapse(false);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    fireEvent.input(surface);
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(0));
    fireEvent.keyDown(surface, { key: 'Enter' });

    // Returned so a test that needs the surface afterwards does not query again.
    return surface;
}

describe('a pinned command with arguments', () => {
    it('offers a field for each declared argument', async () => {
        render(<Harness />);
        await pick('/review');

        await waitFor(() => expect(screen.getByLabelText('File to review')).toBeInTheDocument());
        // Falls back to the name when the source gave no description.
        expect(screen.getByLabelText('depth')).toBeInTheDocument();
    });

    it('puts what is typed into the value, under the argument name', async () => {
        const seen: PromptValue[] = [];
        render(<Harness onValue={(value) => seen.push(value)} />);
        await pick('/review');

        const field = await screen.findByLabelText('File to review');
        fireEvent.change(field, { target: { value: 'src/uploader.ts' } });

        await waitFor(() =>
            expect(promptCommand(seen[seen.length - 1])?.arguments).toEqual({
                path: 'src/uploader.ts',
            }),
        );
    });

    it('stays editable — changing a value does not re-pin the command', async () => {
        const seen: PromptValue[] = [];
        render(<Harness onValue={(value) => seen.push(value)} />);
        const surface = await pick('/review');

        const field = await screen.findByLabelText('File to review');
        fireEvent.change(field, { target: { value: 'src/queue.ts' } });
        await waitFor(() =>
            expect(promptCommand(seen[seen.length - 1])?.arguments.path).toBe('src/queue.ts'),
        );

        fireEvent.change(screen.getByLabelText('File to review'), {
            target: { value: 'src/uploader.ts' },
        });

        // One token throughout. The alternative — deleting and retyping the
        // command to change one value — is what this exists to avoid.
        await waitFor(() =>
            expect(promptCommand(seen[seen.length - 1])?.arguments.path).toBe('src/uploader.ts'),
        );
        expect(surface.querySelectorAll('[data-bk-token]')).toHaveLength(1);
    });

    it('offers completions from the source, filtered by what is typed', async () => {
        render(<Harness />);
        await pick('/review');

        const field = await screen.findByLabelText('File to review');
        fireEvent.focus(field);
        fireEvent.change(field, { target: { value: 'upl' } });

        await waitFor(() => {
            const list = document.querySelector('datalist');
            expect(list?.querySelectorAll('option')).toHaveLength(1);
        });
        expect(document.querySelector('datalist option')).toHaveValue('src/uploader.ts');
    });

    it('works when the source offers no completion at all', async () => {
        // `completeArgument` is optional on the interface, and plenty of
        // sources will not implement it.
        const bare: CommandSource = { search: commands.search };

        function Bare() {
            const [value, setValue] = useState<PromptValue>([]);
            return (
                <PromptEditor value={value} onChange={setValue} triggers={[commandTrigger(bare)]} />
            );
        }

        render(<Bare />);
        await pick('/review');

        const field = await screen.findByLabelText('File to review');
        fireEvent.focus(field);
        fireEvent.change(field, { target: { value: 'typed by hand' } });

        await waitFor(() => expect(field).toHaveValue('typed by hand'));
        expect(document.querySelector('datalist')).toBeNull();
    });

    it('does not let typing in an argument arm the command for deletion', async () => {
        render(<Harness />);
        const surface = await pick('/review');

        const field = await screen.findByLabelText('File to review');
        fireEvent.keyDown(field, { key: 'Backspace' });
        fireEvent.keyDown(field, { key: 'Backspace' });

        // The editor's Backspace handling arms and then removes the token
        // beside the caret. Inside a field it must do neither, or correcting a
        // typo would delete the command being corrected.
        expect(surface.querySelectorAll('[data-bk-token]')).toHaveLength(1);
    });

    it('marks a command whose required argument is still empty', async () => {
        render(<Harness />);
        await pick('/review');

        const field = await screen.findByLabelText('File to review');
        expect(field).toBeRequired();

        fireEvent.change(field, { target: { value: 'src/uploader.ts' } });
        await waitFor(() =>
            expect(screen.queryByLabelText('Required argument missing')).not.toBeInTheDocument(),
        );
    });

    it('leaves a command that declares nothing as a plain chip', async () => {
        render(<Harness />);
        const surface = await pick('/explain');

        await waitFor(() =>
            expect(surface.querySelector('[data-bk-token]')?.textContent).toBe('/explain'),
        );
        expect(screen.queryByRole('textbox', { name: 'path' })).not.toBeInTheDocument();
    });
});

describe('completion is optional at every level', () => {
    it('survives a source whose completeArgument rejects', async () => {
        const failing: CommandSource = {
            search: commands.search,
            completeArgument: vi.fn().mockRejectedValue(new Error('offline')),
        };

        function Failing() {
            const [value, setValue] = useState<PromptValue>([]);
            return (
                <PromptEditor
                    value={value}
                    onChange={setValue}
                    triggers={[commandTrigger(failing)]}
                />
            );
        }

        render(<Failing />);
        await pick('/review');

        const field = await screen.findByLabelText('File to review');
        fireEvent.focus(field);
        fireEvent.change(field, { target: { value: 'x' } });

        // A source that cannot answer is not the user's problem: the field
        // still takes what they type.
        await waitFor(() => expect(field).toHaveValue('x'));
    });
});

describe('completion context', () => {
    it("passes the other arguments' values, so a completion can depend on them", async () => {
        const completeArgument = vi.fn(async () => []);
        render(
            <CommandArgs
                node={{
                    type: 'command',
                    name: 'review',
                    label: 'review',
                    arguments: { path: 'src/uploader.ts', depth: '' },
                }}
                args={ALL[0].arguments!}
                source={{ ...commands, completeArgument }}
                onChange={() => {}}
            />,
        );

        fireEvent.focus(screen.getByPlaceholderText('depth'));

        await waitFor(() =>
            expect(completeArgument).toHaveBeenCalledWith(
                'review',
                'depth',
                '',
                expect.any(AbortSignal),
                { path: 'src/uploader.ts' },
            ),
        );
    });
});

describe('argument titles', () => {
    it('shows an argument by its title, while its value stays under its name', () => {
        const onChange = vi.fn();
        render(
            <CommandArgs
                node={{ type: 'command', name: 'review', label: 'review', arguments: {} }}
                args={[{ name: 'path', title: 'File to review' }]}
                onChange={onChange}
            />,
        );

        fireEvent.change(screen.getByPlaceholderText('File to review'), {
            target: { value: 'a.ts' },
        });
        expect(onChange).toHaveBeenCalledWith(
            expect.objectContaining({ arguments: { path: 'a.ts' } }),
        );
    });
});

describe("focus moves into a pinned command's arguments", () => {
    it('focuses the first argument once the command is picked', async () => {
        render(<Harness />);
        await pick('/review');

        const field = await screen.findByLabelText('File to review');
        await waitFor(() => expect(document.activeElement).toBe(field));
    });

    it('skips an argument that already has a value', async () => {
        render(
            <CommandArgs
                node={{
                    type: 'command',
                    name: 'review',
                    label: 'review',
                    arguments: { path: 'src/a.ts' },
                }}
                args={ALL[0].arguments!}
                autoFocus
                onChange={() => {}}
            />,
        );

        await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('depth')));
    });

    it('moves to the next argument on Enter', async () => {
        render(<Harness />);
        await pick('/review');

        const first = await screen.findByLabelText('File to review');
        first.focus();
        fireEvent.keyDown(first, { key: 'Enter' });

        expect(document.activeElement).toBe(screen.getByLabelText('depth'));
    });

    it('returns to the editor on Enter in the last argument, keeping the command', async () => {
        render(<Harness />);
        const surface = await pick('/review');

        const last = await screen.findByLabelText('depth');
        last.focus();
        fireEvent.keyDown(last, { key: 'Enter' });

        expect(document.activeElement).toBe(surface);
        expect(surface.querySelectorAll('[data-bk-token]')).toHaveLength(1);
    });

    it('returns to the editor on Tab in the last argument', async () => {
        render(<Harness />);
        const surface = await pick('/review');

        const last = await screen.findByLabelText('depth');
        last.focus();
        const allowed = fireEvent.keyDown(last, { key: 'Tab' });

        expect(allowed).toBe(false);
        expect(document.activeElement).toBe(surface);
    });

    it('leaves the caret after the command, so typing carries on the prompt', async () => {
        const seen: PromptValue[] = [];
        render(<Harness onValue={(value) => seen.push(value)} />);
        const surface = await pick('/review');

        const last = await screen.findByLabelText('depth');
        last.focus();
        fireEvent.keyDown(last, { key: 'Enter' });
        expect(document.activeElement).toBe(surface);

        window.getSelection()!.getRangeAt(0).insertNode(document.createTextNode('now'));
        fireEvent.input(surface);

        await waitFor(() => {
            const value = seen[seen.length - 1];
            expect(promptCommand(value)?.name).toBe('review');
            expect(value[value.length - 1]).toEqual({ type: 'text', text: ' now' });
        });
    });

    it('does not move on while a completion is being chosen', async () => {
        render(<Harness />);
        await pick('/review');

        const field = await screen.findByLabelText('File to review');
        field.focus();
        fireEvent.change(field, { target: { value: 'src' } });
        await waitFor(() => expect(document.querySelectorAll('datalist option')).toHaveLength(2));

        // Arrowing through the browser's suggestion list, then Enter to take
        // one: that Enter belongs to the list.
        fireEvent.keyDown(field, { key: 'ArrowDown' });
        fireEvent.keyDown(field, { key: 'Enter' });
        expect(document.activeElement).toBe(field);

        // Once a suggestion is taken, Enter moves on again.
        fireEvent.change(field, { target: { value: 'src/queue.ts' } });
        fireEvent.keyDown(field, { key: 'Enter' });
        expect(document.activeElement).toBe(screen.getByLabelText('depth'));
    });

    it('does not move on while an IME composition is being confirmed', async () => {
        render(<Harness />);
        await pick('/review');

        const field = await screen.findByLabelText('File to review');
        field.focus();
        fireEvent.keyDown(field, { key: 'Enter', isComposing: true });

        expect(document.activeElement).toBe(field);
    });

    it('leaves focus in the editor for a command with no arguments', async () => {
        render(<Harness />);
        const surface = await pick('/explain');

        await waitFor(() =>
            expect(surface.querySelector('[data-bk-token]')?.textContent).toBe('/explain'),
        );
        expect(document.activeElement).toBe(surface);
    });
});
