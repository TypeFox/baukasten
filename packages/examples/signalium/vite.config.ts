import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The patch view's webview. Fixed asset names, because the extension writes
// them into the webview's HTML itself (see src/extension/patch-panel.ts).
export default defineConfig({
    root: resolve(__dirname, 'src/patch-view'),
    plugins: [react()],
    build: {
        outDir: resolve(__dirname, 'out/patch-view'),
        emptyOutDir: true,
        rollupOptions: {
            output: {
                entryFileNames: 'assets/[name].js',
                chunkFileNames: 'assets/[name].js',
                assetFileNames: 'assets/[name].[ext]',
            },
        },
        // Source maps would need their own CSP allowance in the webview.
        sourcemap: false,
        // ELK and Langium's AST reflection make one large bundle; a webview
        // loads it from disk, so splitting it would gain nothing.
        chunkSizeWarningLimit: 2500,
    },
});
