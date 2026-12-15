import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { darkModern, lightModern } from '../../../web-wrapper/src/themes';
import { Badge } from '../components/Badge';
import { Tag } from '../components/Tag';
import { GlobalStyles } from '../styles';
import { Approval } from './components/Approval';
import { DiffView } from './components/DiffView';
import { Message } from './components/Message';

type Rgba = readonly [number, number, number, number];

/** Any CSS colour as the browser paints it: computed values may be `color-mix` or `oklab`. */
function paint(color: string): Rgba {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d')!;
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
}

/** What is behind `element`, blended down to the first opaque background. */
function backdrop(element: Element): Rgba {
    const layers: Rgba[] = [];
    for (let at: Element | null = element; at; at = at.parentElement) {
        const layer = paint(getComputedStyle(at).backgroundColor);
        layers.push(layer);
        if (layer[3] === 1) break;
    }
    return layers.reduceRight<Rgba>(
        (under, [r, g, b, a]) => [
            r * a + under[0] * (1 - a),
            g * a + under[1] * (1 - a),
            b * a + under[2] * (1 - a),
            1,
        ],
        [255, 255, 255, 1],
    );
}

function luminance([r, g, b]: Rgba): number {
    const [x, y, z] = [r, g, b].map((channel) => {
        const c = channel / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
}

function contrast(element: Element): number {
    const [light, dark] = [
        luminance(paint(getComputedStyle(element).color)),
        luminance(backdrop(element)),
    ].sort((a, b) => b - a);
    return (light + 0.05) / (dark + 0.05);
}

/** What WCAG AA asks of text this size. */
const AA = 4.5;

const VARIANTS = ['success', 'warning', 'error', 'info'] as const;

describe.each([
    ['Light Modern', lightModern],
    ['Dark Modern', darkModern],
])('on %s', (_, theme) => {
    // On the root, where the library's tokens read them.
    const { style } = document.documentElement;
    beforeEach(() => {
        for (const [name, value] of Object.entries(theme.variables)) style.setProperty(name, value);
    });
    afterEach(() => {
        for (const name of Object.keys(theme.variables)) style.removeProperty(name);
    });

    const show = (children: React.ReactNode) =>
        render(
            <div style={{ backgroundColor: 'var(--bk-color-background)' }}>
                <GlobalStyles />
                {children}
            </div>,
        );

    it.each(VARIANTS)('a %s badge and tag can be read, filled and outlined', (variant) => {
        show(
            <>
                <Badge variant={variant}>badge</Badge>
                <Badge variant={variant} outline>
                    outlined badge
                </Badge>
                <Tag variant={variant}>tag</Tag>
                <Tag variant={variant} outline>
                    outlined tag
                </Tag>
            </>,
        );
        for (const text of ['badge', 'outlined badge', 'tag', 'outlined tag']) {
            expect(contrast(screen.getByText(text)), text).toBeGreaterThanOrEqual(AA);
        }
    });

    it('a diff says how much was added and removed', () => {
        show(<DiffView path="a.ts" original={'a\nb'} modified={'a\nc\nd'} />);
        expect(contrast(screen.getByText('+2'))).toBeGreaterThanOrEqual(AA);
        expect(contrast(screen.getByText(/^[−-]1$/))).toBeGreaterThanOrEqual(AA);
    });

    it('an answer and a failure can be read', () => {
        const request = {
            id: 'a',
            title: 'Run it?',
            options: [{ id: 'y', label: 'Allow', outcome: 'allow', scope: 'once' }],
        } as const;
        const scope = { level: 'once' } as const;
        show(
            <>
                <Approval
                    entry={{
                        id: '1',
                        kind: 'approval',
                        request,
                        decision: { optionId: 'y', outcome: 'allow', scope },
                    }}
                />
                <Message
                    entry={{
                        id: '2',
                        kind: 'message',
                        role: 'user',
                        text: 'hi',
                        delivery: 'failed',
                        error: 'No connection.',
                    }}
                />
            </>,
        );
        expect(contrast(screen.getByText('Allow'))).toBeGreaterThanOrEqual(AA);
        expect(contrast(screen.getByText('No connection.'))).toBeGreaterThanOrEqual(AA);
    });
});
