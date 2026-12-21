import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import dts from 'unplugin-dts/vite';
import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import { resolve } from 'path';

/**
 * Vite plugin that wraps all generated CSS in @layer baukasten { ... }
 * This ensures the component library CSS has lower specificity than consumer styles,
 * making it easier to override without !important or complex selectors.
 * Note: This handles only the CSS generates from vanilla-extract!
 */
function wrapInLayer(): Plugin {
    return {
        name: 'wrap-css-in-layer',
        enforce: 'post',
        generateBundle(_, bundle) {
            for (const asset of Object.values(bundle)) {
                if (asset.type === 'asset' && asset.fileName.endsWith('.css')) {
                    asset.source = `@layer baukasten {\n${asset.source}\n}`;
                }
            }
        },
    };
}

export default defineConfig({
    plugins: [
        react({
            jsxRuntime: 'automatic',
        }),
        vanillaExtractPlugin(),
        wrapInLayer(),
        dts({
            insertTypesEntry: true,
            exclude: ['**/*.stories.tsx', '**/*.test.tsx', '**/*.test.ts'],
            bundleTypes: true,
        }),
    ],
    build: {
        lib: {
            entry: {
                index: resolve(import.meta.dirname, 'src/index.ts'),
                core: resolve(import.meta.dirname, 'src/core.ts'),
                extra: resolve(import.meta.dirname, 'src/extra.ts'),
                agent: resolve(import.meta.dirname, 'src/agent/index.ts'),
                // The agent's session layer alone, for a Node host beside the agent: no
                // React, no components, no CSS — `scripts/check-session-entry.ts` holds it
                // to that after every build.
                'agent-session': resolve(import.meta.dirname, 'src/agent/session.ts'),
                'agent-mcp': resolve(import.meta.dirname, 'src/agent/mcp/index.ts'),
                'agent-acp': resolve(import.meta.dirname, 'src/agent/acp/index.ts'),
                // Node only: spawns the agent's process and speaks ACP through the SDK, both
                // left external. `scripts/check-node-imports.ts` holds every other entry to
                // importing neither.
                'agent-acp-node': resolve(import.meta.dirname, 'src/agent/acp/node/index.ts'),
                'agent-testing': resolve(import.meta.dirname, 'src/agent/testing/index.ts'),
                // The widgets' view: frames, their provider, the transcript's renderer.
                widgets: resolve(import.meta.dirname, 'src/widgets/index.ts'),
                // The widgets' hub, stores, relay and tools: no React, no CSS, no Node —
                // `scripts/check-session-entry.ts` holds it to that, as it does the agent's
                // session entry.
                'widgets-hub': resolve(import.meta.dirname, 'src/widgets/hub.ts'),
                // Node only: serves the widget runtime and the application's libraries.
                // `scripts/check-node-imports.ts` allows it the builtins and nothing else.
                'widgets-node': resolve(import.meta.dirname, 'src/widgets/node/index.ts'),
                /**
                 * DataTable is the only code that touches @tanstack/react-table, and is
                 * deliberately NOT re-exported from `extra` or the root barrel: Rollup
                 * resolves re-exported modules whether or not their exports are used, so
                 * a single re-export would force every consumer of those barrels to
                 * install the package.  Keeping it to its own entry is what makes the
                 * peer dependency genuinely optional.
                 */
                'data-table': resolve(import.meta.dirname, 'src/components/DataTable/index.ts'),
            },
            name: 'Baukasten',
            formats: ['es', 'cjs'],
            // `.cjs`, not `.js`: package.json sets "type": "module", so Node parses any
            // `.js` file in this package as ESM.  Naming the CommonJS build `.js` made
            // every require() of the package die with "exports is not defined" on its
            // first statement.  Vite names the shared chunks `.cjs` itself — only these
            // entry files go through this callback, which is why the build looked right.
            fileName: (format, entryName) => `${entryName}.${format === 'es' ? 'mjs' : 'cjs'}`,
            cssFileName: 'baukasten-base',
        },
        rollupOptions: {
            external: [
                'react',
                'react-dom',
                'react/jsx-runtime',
                'react/jsx-dev-runtime',
                '@tanstack/react-table',
                '@tanstack/react-virtual',
                // Only `agent-acp-node` imports these. Without them listed, a browser build
                // would swap the builtins for empty shims and inline the SDK.
                /^node:/,
                /^@agentclientprotocol\/sdk(\/|$)/,
                // Only `widgets-node` loads this one, for tools over HTTP.
                /^@modelcontextprotocol\/sdk(\/|$)/,
                // The widgets' hub: the schema validator is a dependency, sucrase an
                // optional peer loaded on the first save.
                /^@cfworker\/json-schema(\/|$)/,
                /^sucrase(\/|$)/,
            ],
            output: {
                globals: {
                    react: 'React',
                    'react-dom': 'ReactDOM',
                    'react/jsx-runtime': 'ReactJSXRuntime',
                    'react/jsx-dev-runtime': 'ReactJSXDevRuntime',
                },
                banner: '"use client";',
                preserveModules: false,
            },
        },
    },
});
