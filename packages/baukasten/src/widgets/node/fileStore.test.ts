// @vitest-environment node
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { RendererManifest, StoredRenderer } from '../types';
import { createFileRendererStore } from './fileStore';

const temporary = () => mkdtempSync(path.join(tmpdir(), 'baukasten-renderers-'));

function renderer(id: string, updatedAt = '2026-12-01T10:00:00.000Z'): StoredRenderer {
    return {
        manifest: {
            id,
            description: `The ${id} renderer.`,
            kind: 'dom',
            imports: [],
            origin: 'agent',
            updatedAt,
        },
        source: 'export default { render(element: HTMLElement) {} };',
        code: 'export default { render(element) {} };',
    };
}

const stores: { dispose(): void }[] = [];
afterEach(() => {
    for (const store of stores.splice(0)) store.dispose();
});

function storeIn(dir: string, watch = true) {
    const store = createFileRendererStore(dir, { watch });
    stores.push(store);
    return store;
}

describe('createFileRendererStore', () => {
    test('keeps each renderer as manifest.json, index.tsx and index.js', async () => {
        const dir = path.join(temporary(), 'not-yet-made');
        const store = storeIn(dir);
        expect(await store.list()).toEqual([]);

        await store.put(renderer('chart'));
        await store.put(renderer('arch-diagram'));

        expect(readdirSync(path.join(dir, 'chart')).sort()).toEqual([
            'index.js',
            'index.tsx',
            'manifest.json',
        ]);
        expect(await store.get('chart')).toEqual(renderer('chart'));
        expect((await store.list()).map((manifest) => manifest.id)).toEqual([
            'arch-diagram',
            'chart',
        ]);
        // Another store on the same directory sees them: they outlive the process.
        expect(await storeIn(dir, false).get('arch-diagram')).toEqual(renderer('arch-diagram'));
    });

    test('replaces a renderer whole', async () => {
        const store = storeIn(temporary());
        await store.put(renderer('chart'));
        const next = {
            ...renderer('chart', '2026-12-02T10:00:00.000Z'),
            code: 'export default 2;',
        };
        await store.put(next);

        expect(await store.get('chart')).toEqual(next);
        expect(readdirSync(path.join(store.dir, 'chart'))).toHaveLength(3);
    });

    test('refuses an id that is no directory name, and never reads outside', async () => {
        const store = storeIn(temporary());
        await expect(store.put(renderer('../escape'))).rejects.toThrow('is not a renderer id');
        await expect(store.put(renderer('Chart'))).rejects.toThrow('is not a renderer id');
        expect(await store.get('../etc')).toBeUndefined();
        expect(await store.get('missing')).toBeUndefined();
    });

    test('skips what is not a renderer: stray files, a broken manifest, a manifest for another id', async () => {
        const dir = temporary();
        const store = storeIn(dir, false);
        await store.put(renderer('good'));
        writeFileSync(path.join(dir, 'notes.txt'), 'hello');
        mkdirSync(path.join(dir, 'broken'));
        writeFileSync(path.join(dir, 'broken', 'manifest.json'), '{ not json');
        mkdirSync(path.join(dir, 'moved'));
        writeFileSync(
            path.join(dir, 'moved', 'manifest.json'),
            JSON.stringify(renderer('elsewhere').manifest),
        );
        mkdirSync(path.join(dir, 'no-code'));
        writeFileSync(
            path.join(dir, 'no-code', 'manifest.json'),
            JSON.stringify(renderer('no-code').manifest),
        );

        expect((await store.list()).map((manifest) => manifest.id)).toEqual(['good', 'no-code']);
        expect(await store.get('broken')).toBeUndefined();
        expect(await store.get('moved')).toBeUndefined();
        // Listed by its manifest, but there is nothing to run.
        expect(await store.get('no-code')).toBeUndefined();
    });

    test('a save is heard once, and a save by another process through the watcher', async () => {
        const dir = temporary();
        const store = storeIn(dir);
        const heard: string[] = [];
        const stop = store.onDidChange((id) => heard.push(id));

        await store.put(renderer('chart'));
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(heard).toEqual(['chart']);

        // Another process writes the same layout, manifest last.
        const other = storeIn(dir, false);
        await other.put(renderer('chart', '2026-12-03T10:00:00.000Z'));
        await other.put(renderer('table'));
        await expect.poll(() => [...heard].sort()).toEqual(['chart', 'chart', 'table']);

        stop();
        await other.put(renderer('later'));
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(heard).not.toContain('later');
    });

    test('a manifest edited to something invalid is not announced', async () => {
        const dir = temporary();
        const store = storeIn(dir);
        await store.put(renderer('chart'));
        const heard: string[] = [];
        store.onDidChange((id) => heard.push(id));
        await new Promise((resolve) => setTimeout(resolve, 50));

        writeFileSync(path.join(dir, 'chart', 'manifest.json'), '{');
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(heard).toEqual([]);
        const manifest: RendererManifest = {
            ...renderer('chart').manifest,
            updatedAt: '2026-12-09T00:00:00.000Z',
        };
        writeFileSync(path.join(dir, 'chart', 'manifest.json'), JSON.stringify(manifest));
        await expect.poll(() => heard).toEqual(['chart']);
    });
});
