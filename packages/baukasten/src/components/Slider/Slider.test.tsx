import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { Slider } from './Slider';

function parts(container: HTMLElement) {
    const wrapper = container.firstElementChild as HTMLElement;
    const track = container.querySelector('input[type="range"]')!.parentElement as HTMLElement;
    return { wrapper, track, children: Array.from(wrapper.children) as HTMLElement[] };
}

/** jsdom reports a margin no rule sets as an empty string. */
const NO_MARGIN = ['', '0px'];

/**
 * The tokens the margins use. jsdom resolves `var()`, and computes a token
 * nothing defines to `0px`, which would pass for "no margin" whatever the rule.
 */
const SPACING = { '--bk-spacing-8': '32px', '--bk-spacing-10': '40px', '--bk-spacing-12': '48px' };

beforeAll(() => {
    for (const [token, size] of Object.entries(SPACING)) {
        document.documentElement.style.setProperty(token, size);
    }
});

afterAll(() => {
    for (const token of Object.keys(SPACING)) document.documentElement.style.removeProperty(token);
});

describe('Slider layout', () => {
    it('a bare slider renders only the track and reserves no space below it', () => {
        const { container } = render(<Slider aria-label="volume" />);
        const { track, children } = parts(container);

        expect(children).toEqual([track]);
        expect(NO_MARGIN).toContain(getComputedStyle(track).marginBottom);
    });

    it('marks without labels reserve no space below the track', () => {
        const { container } = render(<Slider marks={10} aria-label="volume" />);
        const { track } = parts(container);

        expect(NO_MARGIN).toContain(getComputedStyle(track).marginBottom);
    });

    it('labelled marks keep room for their labels below the track', () => {
        const marks = [{ value: 0, label: 'Min' }, { value: 100 }];

        const md = parts(render(<Slider marks={marks} aria-label="md" />).container);
        expect(getComputedStyle(md.track).marginBottom).toBe('40px');

        const xs = parts(render(<Slider size="xs" marks={marks} aria-label="xs" />).container);
        expect(getComputedStyle(xs.track).marginBottom).toBe('32px');

        const xl = parts(render(<Slider size="xl" marks={marks} aria-label="xl" />).container);
        expect(getComputedStyle(xl.track).marginBottom).toBe('48px');
    });

    it('renders the labels row with min and max when showMinMax is set', () => {
        const { container } = render(<Slider min={5} max={42} showMinMax aria-label="x" />);
        const { track, children } = parts(container);

        expect(children).toHaveLength(2);
        expect(children[1]).toBe(track);
        expect(children[0].textContent).toBe('542');
    });

    it('renders the labels row with the value when showValue is set', () => {
        const { container } = render(
            <Slider value={30} showValue formatValue={(v) => `${v}%`} aria-label="x" />,
        );
        const { children } = parts(container);

        expect(children).toHaveLength(2);
        expect(children[0].textContent).toBe('30%');
    });
});
