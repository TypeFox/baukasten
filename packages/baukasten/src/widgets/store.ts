/**
 * Where renderers are kept.
 *
 * The application supplies the store, so renderers outlive a session and can
 * be reviewed like any other file: memory in a browser, a directory in Node
 * (`createFileRendererStore` in `baukasten-ui/widgets/node`). A store only
 * keeps: the hub transpiles and checks a renderer before it puts it.
 */

import type { RendererManifest, StoredRenderer } from './types';

export interface RendererStore {
    list(): Promise<readonly RendererManifest[]>;
    get(id: string): Promise<StoredRenderer | undefined>;
    /** Saves or replaces one. Throws when this store does not take it, such as an app renderer's id. */
    put(renderer: StoredRenderer): Promise<void>;
    /** Hears the id of every renderer saved or replaced, until the returned function is called. */
    onDidChange(listener: (id: string) => void): () => void;
}

/** A renderer id: lower-case words joined by dashes, as a directory name would be. */
export const RENDERER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface MemoryRendererStoreOptions {
    /** What it holds from the start: the application's renderers, already transpiled. */
    readonly renderers?: readonly StoredRenderer[];
    /** Refuses `put`, for the application's own renderers. */
    readonly readOnly?: boolean;
}

/** A store in memory: for a browser, a test, or the application's own renderers. */
export function createMemoryRendererStore(options: MemoryRendererStoreOptions = {}): RendererStore {
    const renderers = new Map<string, StoredRenderer>();
    for (const renderer of options.renderers ?? []) renderers.set(renderer.manifest.id, renderer);
    const listeners = new Set<(id: string) => void>();

    return {
        list: async () => [...renderers.values()].map((renderer) => renderer.manifest),
        get: async (id) => renderers.get(id),
        async put(renderer) {
            if (options.readOnly) {
                throw new Error(
                    `The renderer "${renderer.manifest.id}" belongs to the application.`,
                );
            }
            renderers.set(renderer.manifest.id, renderer);
            for (const listener of [...listeners]) listener(renderer.manifest.id);
        },
        onDidChange(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
    };
}

/**
 * The application's renderers and the agent's as one store. The
 * application's come first and are read-only: an agent's renderer with the
 * same id is refused, so it can never replace one the application ships.
 * Each manifest says whose it is in `origin`.
 */
export function combineRendererStores(app: RendererStore, agent: RendererStore): RendererStore {
    const mark = (renderer: StoredRenderer, origin: 'app' | 'agent'): StoredRenderer =>
        renderer.manifest.origin === origin
            ? renderer
            : { ...renderer, manifest: { ...renderer.manifest, origin } };

    return {
        async list() {
            const [own, agents] = await Promise.all([app.list(), agent.list()]);
            const taken = new Set(own.map((manifest) => manifest.id));
            return [
                ...own.map((manifest) => ({ ...manifest, origin: 'app' as const })),
                ...agents
                    .filter((manifest) => !taken.has(manifest.id))
                    .map((manifest) => ({ ...manifest, origin: 'agent' as const })),
            ];
        },
        async get(id) {
            const own = await app.get(id);
            if (own) return mark(own, 'app');
            const agents = await agent.get(id);
            return agents && mark(agents, 'agent');
        },
        async put(renderer) {
            if (await app.get(renderer.manifest.id)) {
                throw new Error(
                    `The renderer "${renderer.manifest.id}" belongs to the application and can't be replaced. Save yours under another id.`,
                );
            }
            await agent.put(mark(renderer, 'agent'));
        },
        onDidChange(listener) {
            const stopApp = app.onDidChange(listener);
            const stopAgent = agent.onDidChange(listener);
            return () => {
                stopApp();
                stopAgent();
            };
        },
    };
}
