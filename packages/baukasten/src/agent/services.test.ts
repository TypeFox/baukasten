/**
 * The pieces an application plugs into a session, each on its own: the
 * session-changes store, the server store, and merging command sources.
 */

import { describe, expect, it, vi } from 'vitest';
import {
    createServerStore,
    createSessionChanges,
    mergeCommandSources,
    type ServerSnapshot,
} from './services';
import { serverId, type CommandItem, type CommandSource, type SessionChange } from './types';

describe('createSessionChanges', () => {
    it('keeps one change per file: the first original, the latest content', () => {
        const store = createSessionChanges();
        store.add({ path: 'a.sig', original: 'one', modified: 'two' });
        store.add({ path: 'a.sig', original: 'two', modified: 'three' });

        expect(store.changes).toEqual([{ path: 'a.sig', original: 'one', modified: 'three' }]);
    });

    it('tells a new listener the list at once, then every change whole', () => {
        const store = createSessionChanges();
        store.add({ path: 'a', original: '', modified: 'x' });
        const heard: (readonly SessionChange[])[] = [];
        const stop = store.subscribe((changes) => heard.push(changes));

        store.add({ path: 'b', original: '', modified: 'y' });
        stop();
        store.add({ path: 'c', original: '', modified: 'z' });

        expect(heard.map((changes) => changes.map(({ path }) => path))).toEqual([
            ['a'],
            ['a', 'b'],
        ]);
    });

    it('shows what the agent reported only for files the application did not record', () => {
        const store = createSessionChanges();
        store.addReported({ path: 'mine', original: 'agent says', modified: 'it wrote' });
        store.addReported({ path: 'theirs', original: '', modified: 'new file' });
        store.add({ path: 'mine', original: 'exact', modified: 'written' });
        // Arrives after the exact record, and changes nothing shown.
        store.addReported({ path: 'mine', original: 'later', modified: 'claim' });

        expect(store.changes).toEqual([
            // The report does not end where the write began, so it is not
            // the same file's history: the application's original stands.
            { path: 'mine', original: 'exact', modified: 'written' },
            { path: 'theirs', original: '', modified: 'new file' },
        ]);
    });

    it('takes an agent’s report as the earlier account only when the write continues it', () => {
        const store = createSessionChanges();
        // The agent wrote the whole file itself, then the application wrote on top.
        store.addReported({ path: 'whole', original: 'v1', modified: 'v2' });
        store.add({ path: 'whole', original: 'v2', modified: 'v3' });
        // The agent's diff showed a snippet; the application wrote the file.
        store.addReported({ path: 'snippet', original: 'tempo 128', modified: 'tempo 124' });
        store.add({
            path: 'snippet',
            original: 'tempo 128\nswing .1\n',
            modified: 'tempo 124\nswing .1\n',
        });

        expect(store.changes).toEqual([
            { path: 'whole', original: 'v1', modified: 'v3' },
            // A revert must restore the file, not the snippet.
            {
                path: 'snippet',
                original: 'tempo 128\nswing .1\n',
                modified: 'tempo 124\nswing .1\n',
            },
        ]);
    });

    it('forgets everything for a new session', () => {
        const store = createSessionChanges();
        store.add({ path: 'a', original: '', modified: 'x' });
        store.addReported({ path: 'b', original: '', modified: 'y' });
        store.clear();

        expect(store.changes).toEqual([]);
    });

    it('reverts only when the application said how', async () => {
        expect(createSessionChanges().revert).toBeUndefined();

        const revert = vi.fn(() => true);
        const store = createSessionChanges({ revert });
        const change = { path: 'a', original: '', modified: 'x' };
        await expect(Promise.resolve(store.revert?.(change))).resolves.toBe(true);
        expect(revert).toHaveBeenCalledWith(change);
    });
});

describe('createServerStore', () => {
    const snapshot: ServerSnapshot = {
        servers: [{ id: serverId('tools'), name: 'Tools' }],
        enabled: { tools: ['read'] },
    };

    it('reports its snapshot to every listener, current first', () => {
        const store = createServerStore();
        const heard: ServerSnapshot[] = [];
        store.subscribe((next) => heard.push(next));
        store.set(snapshot);

        expect(heard).toEqual([{ servers: [] }, snapshot]);
        expect(store.snapshot).toBe(snapshot);
    });

    it('offers the actions it was given, and only those', () => {
        const refresh = vi.fn();
        const store = createServerStore(snapshot, { refresh });

        store.refresh?.(serverId('tools'));
        expect(refresh).toHaveBeenCalledWith('tools');
        expect(store.setEnabledTools).toBeUndefined();
        expect(store.readResource).toBeUndefined();
    });
});

describe('mergeCommandSources', () => {
    const item = (name: string, group?: string): CommandItem => ({ name, label: name, group });

    function source(
        items: readonly CommandItem[],
        extra: Partial<CommandSource> & { pages?: Record<string, readonly CommandItem[]> } = {},
    ): CommandSource {
        return {
            async search({ query, cursor }) {
                if (cursor !== undefined) return { items: extra.pages?.[cursor] ?? [] };
                return {
                    items: items.filter(({ name }) => name.includes(query)),
                    ...(extra.pages ? { nextCursor: Object.keys(extra.pages)[0] } : {}),
                };
            },
            ...(extra.completeArgument ? { completeArgument: extra.completeArgument } : {}),
        };
    }

    it('lists every source’s matches, in the order the sources were given', async () => {
        const merged = mergeCommandSources([
            source([item('review'), item('test')]),
            source([item('preset', 'App'), item('retest', 'App')]),
        ]);

        const { items } = await merged.search({ query: 'test' });
        expect(items.map(({ name }) => name)).toEqual(['test', 'retest']);
    });

    it('keeps the others when one source fails, and fails only when all do', async () => {
        const broken: CommandSource = { search: () => Promise.reject(new Error('down')) };
        const merged = mergeCommandSources([source([item('review')]), broken]);

        await expect(merged.search({ query: '' })).resolves.toMatchObject({
            items: [{ name: 'review' }],
        });
        await expect(mergeCommandSources([broken]).search({ query: '' })).rejects.toThrow('down');
    });

    it('follows each source’s own pages', async () => {
        const merged = mergeCommandSources([
            source([item('first')]),
            source([item('app-1')], { pages: { p2: [item('app-2')] } }),
        ]);

        const page1 = await merged.search({ query: '' });
        expect(page1.items.map(({ name }) => name)).toEqual(['first', 'app-1']);
        expect(page1.nextCursor).toBeDefined();

        const page2 = await merged.search({ query: '', cursor: page1.nextCursor });
        expect(page2.items.map(({ name }) => name)).toEqual(['app-2']);
        expect(page2.nextCursor).toBeUndefined();
    });

    it('caches no longer than its shortest-lived part allows', async () => {
        const fresh: CommandSource = { search: async () => ({ items: [], ttlMs: 0 }) };
        const cached: CommandSource = { search: async () => ({ items: [], ttlMs: 60_000 }) };

        await expect(
            mergeCommandSources([cached, fresh]).search({ query: '' }),
        ).resolves.toMatchObject({ ttlMs: 0 });
    });

    it('completes an argument with the source that listed the command', async () => {
        const first = vi.fn(async () => ['from first']);
        const second = vi.fn(async () => ['from second']);
        const merged = mergeCommandSources([
            source([item('deploy')], { completeArgument: first }),
            source([item('preset')], { completeArgument: second }),
        ]);
        await merged.search({ query: '' });

        await expect(merged.completeArgument?.('preset', 'name', 'ki')).resolves.toEqual([
            'from second',
        ]);
        expect(first).not.toHaveBeenCalled();
    });

    it('completes nothing when no source can', async () => {
        const merged = mergeCommandSources([source([item('review')])]);
        await merged.search({ query: '' });

        await expect(merged.completeArgument?.('review', 'what', '')).resolves.toEqual([]);
    });
});
