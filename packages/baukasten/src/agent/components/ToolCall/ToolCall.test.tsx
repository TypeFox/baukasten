import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InputRequest, ToolEntry, ToolInvocation } from '../../types';
import { InputRequired } from '../InputRequired';
import { ToolCall } from './ToolCall';
import { formatElapsed } from './useElapsed';

function entry(tool: Partial<ToolInvocation> = {}, rest: Partial<ToolEntry> = {}): ToolEntry {
    return {
        id: 't:c1',
        kind: 'tool',
        tool: {
            correlationId: 'c1',
            kind: 'read',
            title: 'Read',
            status: 'completed',
            ...tool,
        },
        ...rest,
    };
}

const LONG_TARGET =
    '/Users/someone/code/baukasten/packages/baukasten/src/agent/components/ToolCall/ToolCall.tsx';

describe('status', () => {
    it('distinguishes all four statuses, not just running and done', () => {
        for (const status of ['pending', 'running', 'completed', 'failed'] as const) {
            const { container, unmount } = render(<ToolCall entry={entry({ status })} />);
            expect(container.querySelector(`[data-status="${status}"]`)).not.toBeNull();
            unmount();
        }
    });

    it('shows the target in the header', () => {
        render(<ToolCall entry={entry({ target: 'src/services/telemetry/uploader.ts' })} />);
        expect(screen.getByRole('button')).toHaveTextContent('src/services/telemetry/uploader.ts');
    });

    it('shows the full target in a tooltip when the header takes keyboard focus', async () => {
        render(<ToolCall entry={entry({ target: LONG_TARGET })}>body</ToolCall>);

        await act(async () => {
            fireEvent.focus(screen.getByRole('button'));
        });

        expect(screen.getByRole('tooltip')).toHaveTextContent(LONG_TARGET);
    });

    it('shows the full target in a tooltip on hover, even when the card cannot expand', async () => {
        render(<ToolCall entry={entry({ target: LONG_TARGET })} />);
        const header = screen.getByRole('button');
        expect(header).toBeDisabled();

        fireEvent.mouseEnter(header.parentElement!);

        // Hover opens after a short delay, so a pointer crossing a transcript
        // does not flash a tooltip on every row.
        expect(await screen.findByRole('tooltip')).toHaveTextContent(LONG_TARGET);
    });

    it('offers no tooltip for a call without a target', async () => {
        render(<ToolCall entry={entry()}>body</ToolCall>);

        await act(async () => {
            fireEvent.focus(screen.getByRole('button'));
        });

        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    it('prefers a server-supplied icon over the local kind mapping', () => {
        render(<ToolCall entry={entry({ icons: [{ src: 'https://example.test/tool.png' }] })} />);

        const img = document.querySelector('img');
        expect(img).not.toBeNull();
        expect(img?.getAttribute('src')).toBe('https://example.test/tool.png');
    });

    it('renders a kind it has never seen without breaking', () => {
        expect(() => render(<ToolCall entry={entry({ kind: 'teleport' })} />)).not.toThrow();
    });
});

describe('expansion', () => {
    it('does not offer expansion when there is no body', () => {
        render(<ToolCall entry={entry()} />);
        expect(screen.getByRole('button')).toBeDisabled();
    });

    it('expands and collapses a body', () => {
        render(<ToolCall entry={entry()}>output text</ToolCall>);

        expect(screen.queryByText('output text')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button'));
        expect(screen.getByText('output text')).toBeInTheDocument();
        expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'true');

        fireEvent.click(screen.getByRole('button'));
        expect(screen.queryByText('output text')).not.toBeInTheDocument();
    });
});

describe('output', () => {
    it("shows the tool's output as the body when the caller gives none", () => {
        render(
            <ToolCall
                entry={entry({
                    output: [
                        { type: 'text', text: 'Found 3 files' },
                        { type: 'resource', uri: 'file:///a.ts', name: 'a.ts', text: 'export {}' },
                    ],
                })}
            />,
        );

        fireEvent.click(screen.getByRole('button'));
        expect(screen.getByText('Found 3 files')).toBeInTheDocument();
        expect(screen.getByText('a.ts')).toBeInTheDocument();
        expect(screen.getByText('export {}')).toBeInTheDocument();
    });

    it('prefers the caller body over the output', () => {
        render(
            <ToolCall entry={entry({ output: [{ type: 'text', text: 'raw' }] })}>custom</ToolCall>,
        );

        fireEvent.click(screen.getByRole('button'));
        expect(screen.getByText('custom')).toBeInTheDocument();
        expect(screen.queryByText('raw')).not.toBeInTheDocument();
    });

    it('renders an image only when its type is an image', () => {
        render(
            <ToolCall
                entry={entry({
                    output: [
                        { type: 'image', data: 'AAAA', mimeType: 'image/png' },
                        { type: 'image', data: 'PHNjcmlwdD4=', mimeType: 'text/html' },
                    ],
                })}
                defaultExpanded
            />,
        );

        const images = screen.getAllByRole('img', { name: 'Tool output' });
        expect(images).toHaveLength(1);
        expect(images[0]).toHaveAttribute('src', 'data:image/png;base64,AAAA');
    });

    it('does not expand for an empty output', () => {
        render(<ToolCall entry={entry({ output: [] })} />);
        expect(screen.getByRole('button')).toBeDisabled();
    });
});

describe('long-running calls', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('stays quiet for a short call', () => {
        render(<ToolCall entry={entry({ status: 'running' })} />);

        act(() => {
            vi.advanceTimersByTime(1000);
        });

        // A timer on every one-second read turns the transcript into a stopwatch.
        expect(screen.queryByText(/\ds/)).not.toBeInTheDocument();
    });

    it('shows elapsed time once a call has actually been a while', () => {
        render(<ToolCall entry={entry({ status: 'running' })} />);

        act(() => {
            vi.advanceTimersByTime(5000);
        });

        expect(screen.getByText('5s')).toBeInTheDocument();
    });

    it('shows the last line of output while running', () => {
        render(<ToolCall entry={entry({ status: 'running' })} tail="compiling module 12 of 40" />);
        expect(screen.getByText('compiling module 12 of 40')).toBeInTheDocument();
    });

    it('goes back to the target once the call finishes', () => {
        render(
            <ToolCall entry={entry({ status: 'completed', target: 'a.ts' })} tail="stale line" />,
        );

        expect(screen.queryByText('stale line')).not.toBeInTheDocument();
        expect(screen.getByText('a.ts')).toBeInTheDocument();
    });

    it('renders a determinate bar when progress has a total', () => {
        render(
            <ToolCall entry={entry({ status: 'running', progress: { value: 3, total: 10 } })} />,
        );

        expect(screen.getByRole('progressbar')).toBeInTheDocument();
    });

    it('renders no bar when progress has no total to measure against', () => {
        render(<ToolCall entry={entry({ status: 'running', progress: { value: 3 } })} />);
        expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });
});

describe('formatElapsed', () => {
    it('uses seconds below a minute and mm:ss above it', () => {
        expect(formatElapsed(5000)).toBe('5s');
        expect(formatElapsed(59_000)).toBe('59s');
        expect(formatElapsed(64_000)).toBe('1:04');
        expect(formatElapsed(600_000)).toBe('10:00');
    });
});

describe('error taxonomy', () => {
    it('shows an execution failure without dressing it as a breakage', () => {
        const { container } = render(
            <ToolCall
                entry={entry({
                    status: 'failed',
                    error: { scope: 'execution', message: 'Invalid departure date' },
                })}
            />,
        );

        expect(screen.getByText('Invalid departure date')).toBeInTheDocument();
        // The card border is only reddened for a protocol failure.
        expect(container.firstElementChild?.className).not.toMatch(/failed/);
    });

    it('marks a protocol failure as something needing attention', () => {
        const { container } = render(
            <ToolCall
                entry={entry({
                    status: 'failed',
                    error: { scope: 'protocol', message: 'Unknown tool', code: -32602 },
                })}
            />,
        );

        expect(screen.getByText('Unknown tool')).toBeInTheDocument();
        expect(container.firstElementChild?.className).toMatch(/failed/);
    });

    it('renders the two scopes differently', () => {
        const { container: execution } = render(
            <ToolCall entry={entry({ error: { scope: 'execution', message: 'x' } })} />,
        );
        const { container: protocol } = render(
            <ToolCall entry={entry({ error: { scope: 'protocol', message: 'x' } })} />,
        );

        expect(execution.innerHTML).not.toBe(protocol.innerHTML);
    });
});

describe('blocked calls', () => {
    it('says a call is waiting rather than looking finished', () => {
        render(
            <ToolCall
                entry={entry(
                    { status: 'running' },
                    {
                        inputRequests: [
                            { key: 'k', kind: 'form', message: 'Which branch?', schema: {} },
                        ],
                    },
                )}
            />,
        );

        expect(screen.getByText(/waiting for input/i)).toBeInTheDocument();
    });

    const branchRequest: InputRequest = {
        key: 'branch',
        kind: 'form',
        message: 'Which branch?',
        schema: { type: 'object', properties: { branch: { type: 'string', title: 'Branch' } } },
    };

    it('shows the form it is waiting on inside the card, without expanding it', () => {
        const blocked = entry(
            { status: 'running', output: [{ type: 'text', text: 'partial output' }] },
            { inputRequests: [branchRequest] },
        );
        const { container } = render(
            <ToolCall
                entry={blocked}
                input={<InputRequired requests={blocked.inputRequests!} />}
            />,
        );
        const card = container.firstElementChild!;

        expect(screen.getByRole('button', { expanded: false })).toBeInTheDocument();
        expect(card).toContainElement(screen.getByText('Which branch?'));
        expect(card).toContainElement(screen.getByRole('button', { name: 'Submit' }));
        expect(screen.getByText(/waiting for input/i)).toBeInTheDocument();

        // The form is beside the output, not in place of it.
        fireEvent.click(screen.getByRole('button', { expanded: false }));
        expect(screen.getByText('partial output')).toBeInTheDocument();
        expect(screen.getByText('Which branch?')).toBeInTheDocument();
    });

    it('drops the form once nothing is pending', () => {
        const blocked = entry({ status: 'running' }, { inputRequests: [branchRequest] });
        const input = <InputRequired requests={blocked.inputRequests!} />;
        const { rerender } = render(<ToolCall entry={blocked} input={input} />);
        expect(screen.getByText('Which branch?')).toBeInTheDocument();

        rerender(<ToolCall entry={{ ...blocked, inputRequests: undefined }} input={input} />);
        expect(screen.queryByText('Which branch?')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Submit' })).not.toBeInTheDocument();

        rerender(<ToolCall entry={{ ...blocked, inputRequests: [] }} input={input} />);
        expect(screen.queryByText('Which branch?')).not.toBeInTheDocument();
    });
});
