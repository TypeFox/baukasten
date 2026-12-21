import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import { playwright } from '@vitest/browser-playwright';

/**
 * The tests that need a real browser: layout, the order text is drawn in, and
 * when focus moves. jsdom has none of these, so a test of them there passes
 * whatever the component does.
 *
 * Everything else belongs in the jsdom suite (`vitest.config.ts`), which is
 * faster and needs nothing installed. This one needs Chromium once:
 * `npx playwright install chromium-headless-shell`.
 */
export default defineConfig({
    plugins: [react(), vanillaExtractPlugin()],
    // Bundled before the first test: a dependency Vite only finds during the run
    // is bundled then, and the page reloads under the test.
    optimizeDeps: {
        include: [
            'react',
            'react-dom',
            'react-dom/client',
            'react/jsx-runtime',
            'react/jsx-dev-runtime',
            '@floating-ui/react',
            '@tanstack/react-virtual',
            '@testing-library/jest-dom/vitest',
            '@testing-library/react',
            '@vanilla-extract/recipes/createRuntimeFn',
            'clsx',
        ],
    },
    test: {
        include: ['src/**/*.browser.test.{ts,tsx}'],
        setupFiles: './vitest.browser.setup.ts',
        // Serves the widget runtime and its libraries from a second origin.
        globalSetup: './vitest.browser.global.ts',
        browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
            viewport: { width: 1000, height: 800 },
        },
    },
});
