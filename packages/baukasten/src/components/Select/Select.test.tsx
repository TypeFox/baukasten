import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { Select } from './Select';

const OPTIONS = ['a', 'b', 'c', 'd'].map((value) => ({ value, label: value.toUpperCase() }));

function Controlled({ initial = 'b' }: { initial?: string }) {
    const [value, setValue] = useState(initial);
    return <Select aria-label="Letter" options={OPTIONS} value={value} onChange={setValue} />;
}

// jsdom lays nothing out, so it has no scrollIntoView for the highlight to call.
beforeAll(() => {
    Element.prototype.scrollIntoView ??= () => undefined;
});

const trigger = () => screen.getByRole('combobox', { name: 'Letter' });
const press = async (key: string) => {
    fireEvent.keyDown(trigger(), { key });
    await act(async () => {});
};

describe('Select by keyboard', () => {
    it('opens on Enter with the selected option highlighted', async () => {
        render(<Controlled />);
        await press('Enter');
        expect(trigger()).toHaveAttribute('aria-expanded', 'true');
        // Enter again takes the highlighted option, which is still B.
        await press('Enter');
        expect(trigger()).toHaveAttribute('aria-expanded', 'false');
        expect(trigger()).toHaveTextContent('B');
    });

    it('moves with the arrow keys and selects with Enter', async () => {
        render(<Controlled />);
        await press('ArrowDown');
        expect(trigger()).toHaveAttribute('aria-expanded', 'true');
        await press('ArrowDown');
        await press('ArrowDown');
        await press('ArrowUp');
        await press('Enter');
        expect(trigger()).toHaveTextContent('C');
    });

    it('jumps with Home and End, and closes on Escape without changing', async () => {
        render(<Controlled />);
        await press(' ');
        await press('End');
        await press('Enter');
        expect(trigger()).toHaveTextContent('D');

        await press('Enter');
        await press('Home');
        await press('Escape');
        expect(trigger()).toHaveAttribute('aria-expanded', 'false');
        expect(trigger()).toHaveTextContent('D');
    });
});
