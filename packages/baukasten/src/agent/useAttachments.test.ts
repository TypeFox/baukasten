import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PromptAttachment } from './types';
import { useAttachments } from './useAttachments';

function file(name: string, type: string, size = 100): File {
    const made = new File(['x'.repeat(size)], name, { type });
    // jsdom derives size from the content, which is fine, but being explicit
    // keeps the limit tests readable.
    Object.defineProperty(made, 'size', { value: size });
    return made;
}

let created: string[];
let revoked: string[];

beforeEach(() => {
    created = [];
    revoked = [];

    // jsdom implements neither, and the lifecycle is the whole point of the
    // hook — a preview URL that is never revoked leaks until the tab closes.
    vi.stubGlobal('URL', {
        ...URL,
        createObjectURL: vi.fn((): string => {
            const url = `blob:mock/${created.length}`;
            created.push(url);
            return url;
        }),
        revokeObjectURL: vi.fn((url: string) => revoked.push(url)),
    });
});

afterEach(() => vi.unstubAllGlobals());

describe('adding', () => {
    it('classifies by mime type', () => {
        const { result } = renderHook(() => useAttachments());

        act(() => {
            result.current.add([
                file('shot.png', 'image/png'),
                file('notes.txt', 'text/plain'),
                file('clip.wav', 'audio/wav'),
                file('archive.zip', 'application/zip'),
            ]);
        });

        expect(result.current.attachments.map((a) => a.kind)).toEqual([
            'image',
            'text',
            'audio',
            'file',
        ]);
    });

    it('previews images and nothing else', () => {
        const { result } = renderHook(() => useAttachments());

        act(() => {
            result.current.add([file('a.png', 'image/png'), file('b.zip', 'application/zip')]);
        });

        // Creating an object URL for a 200MB archive buys nothing and costs a
        // revoke somebody has to remember.
        expect(result.current.attachments[0].previewUrl).toBeDefined();
        expect(result.current.attachments[1].previewUrl).toBeUndefined();
    });

    it('names a clipboard file that arrived without one', () => {
        const { result } = renderHook(() => useAttachments());
        act(() => void result.current.add([file('', 'image/png')]));

        expect(result.current.attachments[0].name).toBe('pasted');
    });
});

describe('object URL lifetime', () => {
    it('revokes the preview when an attachment is removed', () => {
        const { result } = renderHook(() => useAttachments());

        act(() => void result.current.add([file('a.png', 'image/png')]));
        const url = result.current.attachments[0].previewUrl!;

        act(() => result.current.remove(result.current.attachments[0].id));

        expect(revoked).toContain(url);
    });

    it('revokes everything on clear', () => {
        const { result } = renderHook(() => useAttachments());

        act(() => {
            result.current.add([file('a.png', 'image/png'), file('b.png', 'image/png')]);
        });
        act(() => result.current.clear());

        expect(revoked).toHaveLength(2);
        expect(result.current.attachments).toHaveLength(0);
    });

    it('revokes everything on unmount', () => {
        const { result, unmount } = renderHook(() => useAttachments());
        act(() => void result.current.add([file('a.png', 'image/png')]));

        unmount();

        // Otherwise every image previewed in a session survives until the tab
        // closes.
        expect(revoked).toEqual(created);
    });
});

describe('limits', () => {
    it('refuses a file the caller rejects, with its reason', () => {
        const onReject = vi.fn();
        const { result } = renderHook(() =>
            useAttachments({
                accept: (f) => (f.size > 50 ? 'Too large.' : null),
                onReject,
            }),
        );

        act(() => void result.current.add([file('big.png', 'image/png', 500)]));

        expect(result.current.attachments).toHaveLength(0);
        expect(onReject).toHaveBeenCalledWith(expect.anything(), 'Too large.');
    });

    it('stops at the maximum, and says so', () => {
        const onReject = vi.fn();
        const { result } = renderHook(() => useAttachments({ max: 2, onReject }));

        act(() => {
            result.current.add([
                file('a.png', 'image/png'),
                file('b.png', 'image/png'),
                file('c.png', 'image/png'),
            ]);
        });

        expect(result.current.attachments).toHaveLength(2);
        expect(onReject).toHaveBeenCalledTimes(1);
    });

    it('does not create a preview for a file it refused', () => {
        const { result } = renderHook(() => useAttachments({ accept: () => 'no' }));
        act(() => void result.current.add([file('a.png', 'image/png')]));

        expect(created).toHaveLength(0);
    });
});

describe('paste and drop', () => {
    it('reports that it consumed a pasted file', () => {
        const { result } = renderHook(() => useAttachments());
        let consumed = false;

        act(() => {
            consumed = result.current.handlePaste({
                clipboardData: { files: [file('a.png', 'image/png')] },
            } as never);
        });

        // A pasted image also carries a text fallback; the caller needs to know
        // not to insert it as well.
        expect(consumed).toBe(true);
        expect(result.current.attachments).toHaveLength(1);
    });

    it('leaves a text-only paste alone', () => {
        const { result } = renderHook(() => useAttachments());
        let consumed = true;

        act(() => {
            consumed = result.current.handlePaste({ clipboardData: { files: [] } } as never);
        });

        expect(consumed).toBe(false);
    });

    it('reports that it consumed a drop', () => {
        const { result } = renderHook(() => useAttachments());
        let consumed = false;

        act(() => {
            consumed = result.current.handleDrop({
                dataTransfer: { files: [file('a.png', 'image/png')] },
            } as never);
        });

        expect(consumed).toBe(true);
    });

    it('ignores a drag carrying no files', () => {
        const { result } = renderHook(() => useAttachments());
        let consumed = true;

        act(() => {
            consumed = result.current.handleDrop({ dataTransfer: { files: [] } } as never);
        });

        expect(consumed).toBe(false);
    });
});

describe('attaching host-built attachments', () => {
    it('keeps every field, assigns a fresh id and returns what it accepted', () => {
        const { result } = renderHook(() => useAttachments());

        let returned: readonly PromptAttachment[] = [];
        act(() => {
            returned = result.current.attach([
                {
                    kind: 'text',
                    name: 'counter.sig',
                    mimeType: 'text/x-signalium',
                    size: 42,
                    previewUrl: 'blob:host/1',
                    data: { uri: 'signalium://presets/counter' },
                },
                { kind: 'file', name: 'selection', data: { lines: [3, 9] } },
            ]);
        });

        expect(returned).toHaveLength(2);
        expect(result.current.attachments).toEqual(returned);
        const [first, second] = result.current.attachments;
        expect(first).toMatchObject({
            kind: 'text',
            name: 'counter.sig',
            mimeType: 'text/x-signalium',
            size: 42,
            previewUrl: 'blob:host/1',
            data: { uri: 'signalium://presets/counter' },
        });
        expect(first.file).toBeUndefined();
        expect(second.data).toEqual({ lines: [3, 9] });
        expect(first.id).not.toBe(second.id);
        expect(created).toEqual([]);
    });

    it('assigns its own id even when the caller passes one', () => {
        const { result } = renderHook(() => useAttachments());

        act(() => {
            result.current.add([file('a.txt', 'text/plain')]);
            result.current.attach([
                { id: 'att0', kind: 'text', name: 'b' } as unknown as Omit<PromptAttachment, 'id'>,
            ]);
        });

        const ids = result.current.attachments.map((a) => a.id);
        expect(new Set(ids).size).toBe(2);
    });

    it('shares max with added files and reports the refused attachment', () => {
        const onReject = vi.fn();
        const { result } = renderHook(() => useAttachments({ max: 2, onReject }));

        act(() => {
            result.current.add([file('a.txt', 'text/plain')]);
        });
        let returned: readonly PromptAttachment[] = [];
        act(() => {
            returned = result.current.attach([
                { kind: 'text', name: 'b' },
                { kind: 'text', name: 'c', data: 'c' },
            ]);
        });

        expect(returned.map((a) => a.name)).toEqual(['b']);
        expect(result.current.attachments).toHaveLength(2);
        expect(onReject).toHaveBeenCalledTimes(1);
        expect(onReject).toHaveBeenCalledWith(
            { kind: 'text', name: 'c', data: 'c' },
            'At most 2 attachments.',
        );
    });

    it('does not consult accept', () => {
        const accept = vi.fn(() => 'never');
        const { result } = renderHook(() => useAttachments({ accept }));

        act(() => {
            result.current.attach([{ kind: 'text', name: 'b' }]);
        });

        expect(accept).not.toHaveBeenCalled();
        expect(result.current.attachments).toHaveLength(1);
    });

    it('can be removed, and never has its preview URL revoked', () => {
        const { result, unmount } = renderHook(() => useAttachments());

        act(() => {
            result.current.attach([
                { kind: 'image', name: 'one', previewUrl: 'blob:host/1' },
                { kind: 'image', name: 'two', previewUrl: 'blob:host/2' },
                { kind: 'image', name: 'three', previewUrl: 'blob:host/3' },
            ]);
        });
        const [one] = result.current.attachments;

        act(() => result.current.remove(one.id));
        expect(result.current.attachments.map((a) => a.name)).toEqual(['two', 'three']);

        act(() => result.current.clear());
        expect(result.current.attachments).toEqual([]);

        act(() => {
            result.current.attach([{ kind: 'image', name: 'four', previewUrl: 'blob:host/4' }]);
        });
        unmount();

        expect(revoked).toEqual([]);
    });
});
