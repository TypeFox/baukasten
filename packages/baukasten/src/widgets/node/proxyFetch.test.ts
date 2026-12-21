// @vitest-environment node
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { WidgetValidationError } from '../schema';
import { createMockWidgetHub } from '../testing';
import type { WidgetId } from '../types';
import { proxyFetchAction, type ProxyFetchOptions, type ProxyFetchResult } from './proxyFetch';

/** What the server last received. */
let received: { url: string; method: string; headers: IncomingHttpHeaders; body: string }[] = [];
let server: Server;
let base: string;

beforeAll(async () => {
    server = createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
            const url = request.url ?? '/';
            received.push({
                url,
                method: request.method ?? 'GET',
                headers: request.headers,
                body: Buffer.concat(chunks).toString(),
            });
            if (url === '/api/items') {
                response.writeHead(200, {
                    'content-type': 'application/json; charset=utf-8',
                    'set-cookie': 'session=secret',
                    'x-total': '2',
                });
                response.end(JSON.stringify([{ id: 1 }, { id: 2 }]));
            } else if (url === '/api/text') {
                response.writeHead(200, { 'content-type': 'text/plain' });
                response.end('plain words');
            } else if (url === '/api/image') {
                response.writeHead(200, { 'content-type': 'image/png' });
                response.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
            } else if (url === '/api/big') {
                // Streamed: no length up front.
                response.writeHead(200, { 'content-type': 'text/plain' });
                response.write('x'.repeat(1000));
                response.end('x'.repeat(1000));
            } else if (url === '/api/big-declared') {
                response.writeHead(200, { 'content-type': 'text/plain', 'content-length': '2000' });
                response.end('x'.repeat(2000));
            } else if (url === '/api/moved') {
                response.writeHead(302, { location: '/api/items' });
                response.end();
            } else if (url === '/api/escape') {
                response.writeHead(302, { location: '/private/keys' });
                response.end();
            } else if (url === '/api/created') {
                response.writeHead(303, { location: '/api/items' });
                response.end();
            } else if (url === '/api/loop') {
                response.writeHead(302, { location: '/api/loop' });
                response.end();
            } else if (url === '/api/echo') {
                response.writeHead(201, { 'content-type': 'application/json' });
                response.end(JSON.stringify({ got: Buffer.concat(chunks).toString() }));
            } else {
                response.writeHead(404);
                response.end();
            }
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
});

const context = { widgetId: 'w' as WidgetId, rendererId: 'r' };

function fetcher(options: Partial<ProxyFetchOptions> = {}) {
    const action = proxyFetchAction({ allow: [`${base}/api/`], ...options });
    received = [];
    return (args: unknown) => action.run(args, context) as Promise<ProxyFetchResult>;
}

describe('proxyFetchAction', () => {
    test('fetches with the application’s headers, and parses JSON', async () => {
        const run = fetcher({ headers: { Authorization: 'Bearer app-token' } });
        const result = await run({
            url: `${base}/api/items`,
            headers: { accept: 'application/json' },
        });

        expect(result).toMatchObject({
            status: 200,
            json: [{ id: 1 }, { id: 2 }],
            headers: { 'x-total': '2', 'content-type': 'application/json; charset=utf-8' },
        });
        expect(result.headers['set-cookie']).toBeUndefined();
        expect(received[0].headers).toMatchObject({
            authorization: 'Bearer app-token',
            accept: 'application/json',
        });
    });

    test('returns text as text and anything else in base64', async () => {
        const run = fetcher();
        expect(await run({ url: `${base}/api/text` })).toMatchObject({ text: 'plain words' });
        expect(await run({ url: `${base}/api/image` })).toMatchObject({ base64: 'iVBORw==' });
    });

    test('goes only where it is allowed, by origin and path', async () => {
        const run = fetcher();
        await expect(run({ url: `${base}/private/keys` })).rejects.toThrow('may not go to');
        await expect(run({ url: `${base}/apiary` })).rejects.toThrow('may not go to');
        await expect(run({ url: `${base}/api/../private/keys` })).rejects.toThrow('may not go to');
        await expect(run({ url: `${base}/api/%2e%2e/private/keys` })).rejects.toThrow(
            'may not go to',
        );
        await expect(run({ url: `http://localhost:1/api/items` })).rejects.toThrow('may not go to');
        await expect(run({ url: 'file:///etc/passwd' })).rejects.toThrow('may not go to');
        await expect(run({ url: '/api/items' })).rejects.toThrow('Not an absolute URL');
        expect(received).toEqual([]);
    });

    test('an origin allows all of it', async () => {
        const run = fetcher({ allow: [base] });
        expect(await run({ url: `${base}/api/text` })).toMatchObject({ status: 200 });
        expect(await run({ url: `${base}/elsewhere` })).toMatchObject({ status: 404 });
    });

    test('follows a redirect only where it is allowed, asking for the headers again', async () => {
        const asked: string[] = [];
        const run = fetcher({
            headers: (url) => {
                asked.push(url.pathname);
                return { Authorization: 'Bearer app-token' };
            },
        });

        expect(await run({ url: `${base}/api/moved` })).toMatchObject({
            status: 200,
            json: [{ id: 1 }, { id: 2 }],
        });
        expect(asked).toEqual(['/api/moved', '/api/items']);
        await expect(run({ url: `${base}/api/escape` })).rejects.toThrow(
            `may not go to ${base}/private/keys`,
        );
        await expect(run({ url: `${base}/api/loop` })).rejects.toThrow('More than 5 redirects');
    });

    test('a widget may not set credentials or connection headers', async () => {
        const run = fetcher({ headers: { Authorization: 'Bearer app-token' } });
        for (const header of ['Authorization', 'cookie', 'Host', 'proxy-authorization']) {
            await expect(
                run({ url: `${base}/api/items`, headers: { [header]: 'x' } }),
            ).rejects.toThrow(`may not set the ${header} header`);
        }
    });

    test('sends only the methods allowed, and a body only with them', async () => {
        await expect(
            fetcher()({ url: `${base}/api/echo`, method: 'POST', body: 'hi' }),
        ).rejects.toThrow('does not send POST');
        const run = fetcher({ methods: ['GET', 'POST'] });
        expect(await run({ url: `${base}/api/echo`, method: 'post', body: 'hi' })).toMatchObject({
            status: 201,
            json: { got: 'hi' },
        });
        await expect(run({ url: `${base}/api/items`, body: 'x' })).rejects.toThrow(
            'A GET has no body',
        );
        // A 303 goes on as a GET, without the body.
        expect(await run({ url: `${base}/api/created`, method: 'POST', body: 'x' })).toMatchObject({
            status: 200,
        });
        expect(received[received.length - 1]).toMatchObject({
            method: 'GET',
            url: '/api/items',
            body: '',
        });
    });

    test('refuses a body over the limit, declared or streamed', async () => {
        const run = fetcher({ maxBytes: 1000 });
        await expect(run({ url: `${base}/api/big-declared` })).rejects.toThrow(
            'The response is 2000 bytes; at most 1000 are returned.',
        );
        await expect(run({ url: `${base}/api/big` })).rejects.toThrow(
            'The response is over 1000 bytes',
        );
    });

    test('refuses an allow entry that is not http, or has a query', () => {
        expect(() => proxyFetchAction({ allow: ['ftp://example.com'] })).toThrow(
            'only http and https',
        );
        expect(() => proxyFetchAction({ allow: ['https://example.com/?key=1'] })).toThrow(
            'without a query',
        );
    });

    test('in a hub: arguments are checked against its schema, and the result comes back', async () => {
        const hub = createMockWidgetHub({
            renderers: [{ id: 'list', kind: 'dom', code: 'export default { render() {} };' }],
            actions: [proxyFetchAction({ allow: [`${base}/api/`] })],
        });
        const shown = hub.show({ renderer: 'list', data: null });
        await new Promise((resolve) => setTimeout(resolve, 0));
        const id = hub.state.widgets[0].id;
        hub.report(id, { type: 'rendered' });
        await shown;

        await expect(hub.invokeAction(id, 'fetch', { url: 42 })).rejects.toThrow(
            WidgetValidationError,
        );
        await expect(
            hub.invokeAction(id, 'fetch', { url: `${base}/api/text` }),
        ).resolves.toMatchObject({
            where: 'hub',
            result: { status: 200, text: 'plain words' },
        });
        expect(hub.state.actions.map((action) => action.name)).toEqual(['fetch']);
    });
});
