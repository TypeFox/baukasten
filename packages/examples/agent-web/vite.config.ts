import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Where server.mjs listens: it reads the same PORT.
const SERVER_PORT = Number(process.env.PORT ?? 3101);

export default defineConfig({
    plugins: [react()],
    server: {
        port: 3100,
        // The page's socket, passed on to server.mjs.
        proxy: { '/agent': { target: `ws://127.0.0.1:${SERVER_PORT}`, ws: true } },
    },
});
