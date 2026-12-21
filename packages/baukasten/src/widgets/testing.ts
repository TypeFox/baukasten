/**
 * A hub for stories, tests and demos: renderers given as JavaScript, kept
 * in memory, with every request allowed unless told otherwise.
 */

import { createWidgetHub, type CreateWidgetHubOptions, type WidgetHub } from './createWidgetHub';
import { createMemoryRendererStore } from './store';
import { readImports } from './transpile';
import type { RendererManifest, StoredRenderer } from './types';

/** A renderer for the mock hub: its code is JavaScript, used as it is. */
export interface MockRenderer extends Partial<Omit<RendererManifest, 'id' | 'kind'>> {
    readonly id: string;
    readonly kind: RendererManifest['kind'];
    readonly code: string;
}

export interface MockWidgetHubOptions extends Partial<Omit<CreateWidgetHubOptions, 'store'>> {
    readonly renderers?: readonly MockRenderer[];
}

/** A stored renderer from JavaScript, for a store an application seeds itself. */
export function mockRenderer(renderer: MockRenderer): StoredRenderer {
    const { code, ...manifest } = renderer;
    return {
        manifest: {
            description: manifest.description ?? manifest.id,
            imports: manifest.imports ?? readImports(code),
            origin: manifest.origin ?? 'app',
            updatedAt: manifest.updatedAt ?? new Date(0).toISOString(),
            ...manifest,
        },
        source: code,
        code,
    };
}

export function createMockWidgetHub(options: MockWidgetHubOptions = {}): WidgetHub {
    const { renderers = [], ...rest } = options;
    return createWidgetHub({
        approve: async () => 'allow',
        // JavaScript needs no transpiling: what is saved is what runs.
        transpile: (source) => source,
        ...rest,
        store: createMemoryRendererStore({ renderers: renderers.map(mockRenderer) }),
    });
}
