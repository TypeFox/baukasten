/**
 * One end of a JSON-RPC conversation over `postMessage`: the frame's to its
 * parent, or the view's to one frame.
 *
 * Requests are matched to responses by id; a handler's throw becomes the
 * response's error. Messages from anyone but the peer never reach this:
 * the caller's `onMessage` filters by `event.source` before handing them on.
 */

import {
    JSON_RPC_INTERNAL_ERROR,
    JSON_RPC_METHOD_NOT_FOUND,
    type JsonRpcError,
    type JsonRpcMessage,
} from './mcpApps';

export interface RpcTransport {
    /** Posts one message. `transfer` is for objects posted by transfer rather than copy. */
    send(message: JsonRpcMessage): void;
    /** Hears messages from the peer, until the returned function is called. */
    onMessage(listener: (message: unknown) => void): () => void;
}

/** A failure with a JSON-RPC code, for a handler to throw. */
export class RpcError extends Error {
    constructor(
        readonly code: number,
        message: string,
        readonly data?: unknown,
    ) {
        super(message);
        this.name = 'RpcError';
    }
}

export type RpcHandler = (params: unknown) => unknown;

export interface RpcPeer {
    request<T = unknown>(method: string, params?: unknown): Promise<T>;
    notify(method: string, params?: unknown): void;
    /** Handles requests and notifications of one method. One handler per method. */
    handle(method: string, handler: RpcHandler): void;
    /** Rejects every request still waiting, and stops listening. */
    dispose(reason?: string): void;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

export function createRpcPeer(transport: RpcTransport): RpcPeer {
    const handlers = new Map<string, RpcHandler>();
    const waiting = new Map<
        string | number,
        { resolve(value: unknown): void; reject(error: Error): void }
    >();
    let nextId = 1;
    let disposed = false;

    const respond = (
        id: string | number,
        outcome: { result: unknown } | { error: JsonRpcError },
    ) => {
        if (!disposed) transport.send({ jsonrpc: '2.0', id, ...outcome } as JsonRpcMessage);
    };

    const stop = transport.onMessage((message) => {
        if (disposed || !isObject(message) || message.jsonrpc !== '2.0') return;
        const { id, method } = message;
        if (typeof method === 'string') {
            const handler = handlers.get(method);
            const isRequest = typeof id === 'string' || typeof id === 'number';
            if (!handler) {
                if (isRequest) {
                    respond(id, {
                        error: {
                            code: JSON_RPC_METHOD_NOT_FOUND,
                            message: `Method not found: ${method}`,
                        },
                    });
                }
                return;
            }
            new Promise((resolve) => resolve(handler(message.params))).then(
                (result) => {
                    if (isRequest) respond(id, { result: result ?? {} });
                },
                (error: unknown) => {
                    if (!isRequest) return;
                    respond(id, {
                        error: {
                            code: error instanceof RpcError ? error.code : JSON_RPC_INTERNAL_ERROR,
                            message: error instanceof Error ? error.message : String(error),
                            ...(error instanceof RpcError && error.data !== undefined
                                ? { data: error.data }
                                : {}),
                        },
                    });
                },
            );
            return;
        }
        if (typeof id !== 'string' && typeof id !== 'number') return;
        const pending = waiting.get(id);
        if (!pending) return;
        waiting.delete(id);
        if (isObject(message.error)) {
            pending.reject(
                new RpcError(
                    Number(message.error.code),
                    String(message.error.message),
                    message.error.data,
                ),
            );
        } else {
            pending.resolve(message.result);
        }
    });

    return {
        request<T>(method: string, params?: unknown) {
            if (disposed) return Promise.reject(new Error('The connection is closed.'));
            const id = nextId++;
            return new Promise<T>((resolve, reject) => {
                waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
                transport.send({
                    jsonrpc: '2.0',
                    id,
                    method,
                    ...(params !== undefined ? { params } : {}),
                });
            });
        },
        notify(method, params) {
            if (!disposed)
                transport.send({
                    jsonrpc: '2.0',
                    method,
                    ...(params !== undefined ? { params } : {}),
                });
        },
        handle(method, handler) {
            handlers.set(method, handler);
        },
        dispose(reason = 'The connection is closed.') {
            if (disposed) return;
            disposed = true;
            stop();
            const all = [...waiting.values()];
            waiting.clear();
            for (const { reject } of all) reject(new Error(reason));
        },
    };
}
