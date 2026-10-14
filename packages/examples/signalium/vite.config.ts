import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The extension's webviews, one page each. The extension serves the built
// pages itself (src/extension/webview-html.ts), rewriting their asset URLs
// and adding a nonce, so asset names don't need to be predictable.
export default defineConfig({
    root: resolve(__dirname, 'src'),
    plugins: [react()],
    build: {
        outDir: resolve(__dirname, 'out/webview'),
        emptyOutDir: true,
        rollupOptions: {
            input: {
                'patch-view': resolve(__dirname, 'src/patch-view/index.html'),
                'chat-view': resolve(__dirname, 'src/chat-view/index.html'),
            },
        },
        // Source maps would need their own CSP allowance in the webview.
        sourcemap: false,
        // ELK and Langium's AST reflection make one large bundle; a webview
        // loads it from disk, so splitting it would gain nothing.
        chunkSizeWarningLimit: 2500,
    },
});
