import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GlobalStyles } from '../../../styles';
import { defaultRenderers } from '../defaultRenderers';
import type { TranscriptEntry } from '../../types';
import { Transcript } from './Transcript';

const renderers = defaultRenderers();

function messages(count: number): readonly TranscriptEntry[] {
    return Array.from({ length: count }, (_, index) => ({
        id: `m${index}`,
        kind: 'message' as const,
        role: 'agent' as const,
        text: `entry ${index}`,
        streaming: false,
    }));
}

/** A transcript in a panel of a fixed height, as an application gives it. */
function Panel({ count }: { count: number }) {
    return (
        <div style={{ height: 400, display: 'flex' }}>
            <GlobalStyles />
            <Transcript entries={messages(count)} renderers={renderers} />
        </div>
    );
}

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
