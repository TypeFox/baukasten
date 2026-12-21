/**
 * Renderers kept as files, so they outlive the agent and can be reviewed and
 * committed like any other source:
 *
 * ```
 * <dir>/<id>/manifest.json
 * <dir>/<id>/index.tsx      what its author wrote
 * <dir>/<id>/index.js       what the frame runs
 * ```
 *
 * Each file is replaced whole, by a rename, and the manifest last: a new
 * manifest is a new revision. Another process that writes the same layout,
 * manifest last, is heard through a watcher.
 */

import { randomBytes } from 'node:crypto';
import { watch, type FSWatcher } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { RENDERER_ID, type RendererStore } from '../store';
import type { RendererManifest, StoredRenderer } from '../types';

const MANIFEST = 'manifest.json';
const SOURCE = 'index.tsx';
const CODE = 'index.js';

export interface FileRendererStoreOptions {
    /** Listens for changes other processes make. Defaults to true. */
    readonly watch?: boolean;
}

function isManifest(value: unknown, id: string): value is RendererManifest {
    const manifest = value as Partial<RendererManifest> | null;
    return (
        typeof manifest === 'object' &&
        manifest !== null &&
        manifest.id === id &&
        typeof manifest.description === 'string' &&
        (manifest.kind === 'dom' || manifest.kind === 'react') &&
        Array.isArray(manifest.imports) &&
        typeof manifest.updatedAt === 'string'
    );
}

async function readManifest(dir: string, id: string): Promise<RendererManifest | undefined> {
    try {
        const manifest: unknown = JSON.parse(await readFile(path.join(dir, id, MANIFEST), 'utf8'));
        return isManifest(manifest, id) ? manifest : undefined;
    } catch {
        return undefined;
    }
}

/** Replaces `file` whole: no reader ever sees it half written. */
async function replace(file: string, text: string): Promise<void> {
    const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    try {
        await writeFile(temporary, text, 'utf8');
        await rename(temporary, file);
    } catch (error) {
        await rm(temporary, { force: true });
        throw error;
    }
}

/** A store in `dir`, which is made on the first save. */
export function createFileRendererStore(
    dir: string,
    options: FileRendererStoreOptions = {},
): RendererStore & { readonly dir: string; dispose(): void } {
    const root = path.resolve(dir);
    const listeners = new Set<(id: string) => void>();
    const emit = (id: string) => {
        for (const listener of [...listeners]) listener(id);
    };

    // The last revision each renderer was announced at, so a save is heard once.
    const announced = new Map<string, string>();
    const announce = (manifest: RendererManifest) => {
        if (announced.get(manifest.id) === manifest.updatedAt) return;
        announced.set(manifest.id, manifest.updatedAt);
        emit(manifest.id);
    };

    let watcher: FSWatcher | undefined;
    let starting = false;
    const pending = new Map<string, ReturnType<typeof setTimeout>>();
    const startWatching = async () => {
        if (watcher || starting || options.watch === false) return;
        starting = true;
        try {
            await mkdir(root, { recursive: true });
            if (listeners.size === 0) return;
            watcher = watch(root, { recursive: true }, (_event, name) => {
                if (!name) return;
                const [id, file] = name.split(path.sep);
                if (file !== MANIFEST || !RENDERER_ID.test(id)) return;
                // Coalesced: an editor's save is several events.
                clearTimeout(pending.get(id));
                pending.set(
                    id,
                    setTimeout(() => {
                        pending.delete(id);
                        void readManifest(root, id).then(
                            (manifest) => manifest && announce(manifest),
                        );
                    }, 50),
                );
            });
            watcher.on('error', () => stopWatching());
        } catch {
            // Without a watcher, only this process's saves are heard.
        } finally {
            starting = false;
        }
    };
    const stopWatching = () => {
        watcher?.close();
        watcher = undefined;
        for (const timer of pending.values()) clearTimeout(timer);
        pending.clear();
    };

    return {
        dir: root,

        async list() {
            let names: string[];
            try {
                names = await readdir(root);
            } catch {
                return [];
            }
            const manifests = await Promise.all(
                names.filter((name) => RENDERER_ID.test(name)).map((id) => readManifest(root, id)),
            );
            return manifests
                .filter((manifest): manifest is RendererManifest => manifest !== undefined)
                .sort((a, b) => a.id.localeCompare(b.id));
        },

        async get(id) {
            if (!RENDERER_ID.test(id)) return undefined;
            const manifest = await readManifest(root, id);
            if (!manifest) return undefined;
            try {
                const [source, code] = await Promise.all([
                    readFile(path.join(root, id, SOURCE), 'utf8'),
                    readFile(path.join(root, id, CODE), 'utf8'),
                ]);
                return { manifest, source, code } satisfies StoredRenderer;
            } catch {
                return undefined;
            }
        },

        async put({ manifest, source, code }) {
            if (!RENDERER_ID.test(manifest.id)) {
                throw new Error(
                    `"${manifest.id}" is not a renderer id: lower-case words joined by dashes.`,
                );
            }
            const folder = path.join(root, manifest.id);
            await mkdir(folder, { recursive: true });
            await replace(path.join(folder, SOURCE), source);
            await replace(path.join(folder, CODE), code);
            await replace(path.join(folder, MANIFEST), `${JSON.stringify(manifest, null, 4)}\n`);
            announce(manifest);
        },

        onDidChange(listener) {
            listeners.add(listener);
            void startWatching();
            return () => {
                listeners.delete(listener);
                if (listeners.size === 0) stopWatching();
            };
        },

        dispose() {
            listeners.clear();
            stopWatching();
        },
    };
}
