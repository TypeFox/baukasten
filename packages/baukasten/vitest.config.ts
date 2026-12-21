import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import { resolve } from 'path';

export default defineConfig({
    plugins: [react(), vanillaExtractPlugin()],
    test: {
        globals: true,
        environment: 'jsdom',
        setupFiles: './src/test-setup.ts',
        css: true,
        // Run in Chromium instead, by vitest.browser.config.ts.
        exclude: [...configDefaults.exclude, '**/*.browser.test.{ts,tsx}'],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            exclude: [
                'node_modules/',
                'src/test-setup.ts',
                '**/*.stories.tsx',
                '**/*.d.ts',
                'dist/',
                'storybook-static/',
            ],
        },
    },
    resolve: {
        alias: {
            '@': resolve(import.meta.dirname, './src'),
        },
    },
});
