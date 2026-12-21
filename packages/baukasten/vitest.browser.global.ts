/**
 * What the widget browser tests need from Node: the runtime page and the
 * libraries, served from a second origin as an application would.
 *
 * The tests run on `localhost`; the runtime is served on `127.0.0.1`, a
 * different origin, under the base CSP, beside ES module builds of React and
 * a few test libraries. Two small APIs answer any origin: one the tests let a
 * widget reach, and one they don't.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import type { TestProject } from 'vitest/node';
import { buildWidgetRuntime } from './scripts/build-widget-runtime';
import { buildWidgetLibraries, libraryFile, REACT_LIBRARIES } from './scripts/widget-libraries';
import { serveWidgetRuntime } from './src/widgets/node/serveRuntime';
import type { WidgetTestServer } from './src/widgets/runtime.browser.context';

async function api(): Promise<{ server: Server; origin: string }> {
    const server = createServer((_request, response) => {
        response.writeHead(200, {
            'access-control-allow-origin': '*',
            'content-type': 'text/plain',
        });
        response.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

export default async function setup(project: TestProject) {
    const dir = mkdtempSync(join(tmpdir(), 'baukasten-widget-libs-'));
    const built = await buildWidgetLibraries(REACT_LIBRARIES, dir, import.meta.dirname);
    writeFileSync(
        join(dir, 'greet-url.mjs'),
        'export const greet = (name) => `Hello ${name}, by URL`;',
    );
    // About 1.5 MB, to measure what booting a widget with large libraries costs.
    writeFileSync(
        join(dir, 'big.mjs'),
        `export const size = ${JSON.stringify('x'.repeat(1_500_000))}.length;`,
    );

    const [allowed, blocked] = await Promise.all([api(), api()]);
    const runtime = await serveWidgetRuntime({
        runtimeHtml: await buildWidgetRuntime(),
        directories: { '/libs/': dir },
        connectSrc: ['http://127.0.0.1:*'],
        resourceSrc: ['http://127.0.0.1:*'],
    });

    const libraries: Record<string, string> = {
        'greet-url': `${runtime.origin}/libs/greet-url.mjs`,
        big: `${runtime.origin}/libs/big.mjs`,
    };
    for (const specifier of Object.keys(built)) {
        libraries[specifier] = `${runtime.origin}/libs/${libraryFile(specifier)}`;
    }

    project.provide('widgetServer', {
        runtimeUrl: runtime.url,
        runtimeOrigin: runtime.origin,
        libraries,
        allowedApi: `${allowed.origin}/api`,
        blockedApi: `${blocked.origin}/api`,
    } satisfies WidgetTestServer);

    return async () => {
        await runtime.close();
        allowed.server.close();
        blocked.server.close();
        rmSync(dir, { recursive: true, force: true });
    };
}
