import type { RequestPermissionRequest } from '@agentclientprotocol/sdk';
import { describe, expect, test } from 'vitest';
import {
    allows,
    applyEdit,
    editsIn,
    invalidEditMessage,
    wasReviewed,
} from '../../src/extension/edit-review.js';

const request: RequestPermissionRequest = {
    sessionId: 's',
    toolCall: {
        toolCallId: 'call-1',
        title: 'Edit techno.sig',
        kind: 'edit',
        content: [
            {
                type: 'diff',
                path: '/w/techno.sig',
                oldText: 'hat >> mix.2',
                newText: 'hat >> verb >> mix.2',
            },
            { type: 'content', content: { type: 'text', text: 'not a diff' } },
        ],
    },
    options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'always', name: 'Always', kind: 'allow_always' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
    ],
};

const current = 'tempo 120\nhats >> hat >> mix.2\n';

describe('edit review', () => {
    test('reads the diffs off a permission request', () => {
        expect(editsIn(request)).toEqual([
            { path: '/w/techno.sig', oldText: 'hat >> mix.2', newText: 'hat >> verb >> mix.2' },
        ]);
    });

    test('knows which options allow', () => {
        expect(allows(request, 'yes')).toBe(true);
        expect(allows(request, 'always')).toBe(true);
        expect(allows(request, 'no')).toBe(false);
        expect(allows(request, 'unknown')).toBe(false);
    });

    test('takes a write as reviewed only when it is the change shown', () => {
        const reviewed = editsIn(request);
        expect(
            wasReviewed(
                '/w/techno.sig',
                current,
                'tempo 120\nhats >> hat >> verb >> mix.2\n',
                reviewed,
            ),
        ).toBe(true);
        // Something else in the same file.
        expect(
            wasReviewed('/w/techno.sig', current, 'tempo 90\nhats >> hat >> mix.2\n', reviewed),
        ).toBe(false);
        // The same change to another file.
        expect(
            wasReviewed(
                '/w/other.sig',
                current,
                'tempo 120\nhats >> hat >> verb >> mix.2\n',
                reviewed,
            ),
        ).toBe(false);
    });

    test('takes a whole-file write as reviewed when the content is what was shown', () => {
        const whole = [{ path: '/w/new.sig', oldText: '', newText: 'tempo 90\n' }];
        expect(wasReviewed('/w/new.sig', '', 'tempo 90\n', whole)).toBe(true);
        expect(wasReviewed('/w/new.sig', '', 'tempo 91\n', whole)).toBe(false);
    });

    test('applies a snippet once, a whole file as is, and nothing when the snippet is gone', () => {
        const [edit] = editsIn(request);
        expect(applyEdit(current, edit)).toBe('tempo 120\nhats >> hat >> verb >> mix.2\n');
        expect(applyEdit('tempo 90\n', edit)).toBeUndefined();
        expect(applyEdit(current, { path: '/w/n.sig', oldText: '', newText: 'x' })).toBe('x');
    });

    test("words an invalid edit for the agent with Langium's problems", () => {
        expect(invalidEditMessage('/w/t.sig', ['2:9 [unknown-name] No voice x.'])).toBe(
            'Not written: /w/t.sig would not be a valid Signalium patch.\n  2:9 [unknown-name] No voice x.\nFix these and write the file again; the validate tool explains each code.',
        );
    });
});
