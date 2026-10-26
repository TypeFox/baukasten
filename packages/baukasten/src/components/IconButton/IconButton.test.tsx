import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Icon } from '../Icon';
import { IconButton } from './IconButton';

describe('IconButton', () => {
    it('renders a codicon when given a codicon name', () => {
        render(<IconButton icon="attach" aria-label="Attach" />);
        const button = screen.getByRole('button', { name: 'Attach' });

        const glyph = button.querySelector('i.codicon.codicon-attach');
        expect(glyph).not.toBeNull();
        expect(button.textContent).toBe('');
    });

    it('sizes a named icon from the button, not from a fixed icon size', () => {
        render(<IconButton icon="attach" size="lg" aria-label="Attach" />);
        const glyph = screen.getByRole('button', { name: 'Attach' }).querySelector('i');

        const { container } = render(<Icon name="attach" />);
        expect(glyph?.className).toBe(container.querySelector('i')?.className);
    });

    it('passes an Icon element through unchanged', () => {
        render(<IconButton icon={<Icon name="close" size="xs" />} aria-label="Close" />);
        const glyph = screen.getByRole('button', { name: 'Close' }).querySelector('i');

        const { container } = render(<Icon name="close" size="xs" />);
        expect(glyph).not.toBeNull();
        expect(glyph?.className).toBe(container.querySelector('i')?.className);
    });

    it('renders any other element as given', () => {
        render(<IconButton icon={<svg data-testid="custom" />} aria-label="Custom" />);
        const button = screen.getByRole('button', { name: 'Custom' });
        expect(button.contains(screen.getByTestId('custom'))).toBe(true);
    });

    it('refuses strings that are not codicon names', () => {
        // `npm run check:protocol` typechecks this file: each line below must be a type error.
        const typo = (
            // @ts-expect-error 'atach' is not a codicon name
            <IconButton icon="atach" aria-label="Attach" />
        );
        const label = (
            // @ts-expect-error free text is not an icon
            <IconButton icon="Attach a file" aria-label="Attach" />
        );
        expect(typo).toBeTruthy();
        expect(label).toBeTruthy();
    });
});
