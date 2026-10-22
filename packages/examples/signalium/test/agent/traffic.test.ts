import { describe, expect, test } from 'vitest';
import { createTrafficReader } from '../../src/chat-view/traffic.js';

describe('the developer log’s traffic reader', () => {
    test('names a response after its request, and times it', () => {
        const read = createTrafficReader();
        const request = read({
            direction: 'outgoing',
            message: { jsonrpc: '2.0', id: 1, method: 'session/new', params: { cwd: '/w' } },
            at: 1_000,
        });
        const response = read({
            direction: 'incoming',
            message: { jsonrpc: '2.0', id: 1, result: { sessionId: 's' } },
            at: 1_250,
        });
        expect(request).toMatchObject({
            direction: 'outgoing',
            method: 'session/new',
            requestId: '1',
        });
        expect(response).toMatchObject({
            direction: 'incoming',
            method: 'session/new',
            requestId: '1',
            durationMs: 250,
            payload: { sessionId: 's' },
        });
        expect(request.id).not.toBe(response.id);
    });

    test('keeps the two sides’ request ids apart', () => {
        const read = createTrafficReader();
        read({ direction: 'outgoing', message: { id: 0, method: 'session/prompt' }, at: 0 });
        read({
            direction: 'incoming',
            message: { id: 0, method: 'session/request_permission' },
            at: 1,
        });
        // The client answers the agent's request 0: not the prompt.
        expect(
            read({ direction: 'outgoing', message: { id: 0, result: {} }, at: 5 }),
        ).toMatchObject({
            method: 'session/request_permission',
            durationMs: 4,
        });
        expect(
            read({
                direction: 'incoming',
                message: { id: 0, error: { code: -1, message: 'no' } },
                at: 9,
            }),
        ).toMatchObject({ method: 'session/prompt', error: { message: 'no' } });
    });

    test('shows notifications with no request id', () => {
        const read = createTrafficReader();
        expect(
            read({
                direction: 'incoming',
                message: { method: 'session/update', params: {} },
                at: 0,
            }),
        ).toMatchObject({ method: 'session/update', requestId: undefined });
    });
});
