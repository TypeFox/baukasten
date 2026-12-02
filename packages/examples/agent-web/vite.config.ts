import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
    plugins: [react()],
    server: {
        port: 3100,
        // The page's socket, passed on to server.mjs.
        proxy: { '/agent': { target: 'ws://127.0.0.1:3101', ws: true } },
    },
});
