/**
 * The ACP traffic, as the developer panel's log shows it. Pure, so it is
 * tested without a webview.
 */
import type { ProtocolMessage } from 'baukasten-ui/agent';
import type { AcpTrafficParams } from '../protocol/agent.js';

/** How many messages the log keeps: a long session streams thousands of chunks. */
export const TRAFFIC_LIMIT = 2_000;

interface JsonRpc {
    readonly id?: string | number;
    readonly method?: string;
    readonly params?: unknown;
    readonly result?: unknown;
    readonly error?: { code?: number; message: string };
}

/**
 * Turns raw JSON-RPC traffic into the log's messages, naming each response
 * after the request it answers and timing it.
 */
export function createTrafficReader() {
    const open = new Map<string, { method: string; at: number }>();
    let next = 0;
    return ({ direction, message, at }: AcpTrafficParams): ProtocolMessage => {
        const rpc = message as JsonRpc;
        const id = rpc.id === undefined ? undefined : String(rpc.id);
        // A request's id is only unique per sender, so the key includes who sent it.
        const key = (sender: string) => `${sender}:${id}`;
        if (rpc.method !== undefined) {
            if (id !== undefined) open.set(key(direction), { method: rpc.method, at });
            return {
                id: `m${next++}`,
                direction,
                method: rpc.method,
                requestId: id,
                at,
                payload: rpc.params,
            };
        }
        const request =
            id === undefined
                ? undefined
                : open.get(key(direction === 'incoming' ? 'outgoing' : 'incoming'));
        if (request) open.delete(key(direction === 'incoming' ? 'outgoing' : 'incoming'));
        return {
            id: `m${next++}`,
            direction,
            method: request?.method ?? '(response)',
            requestId: id,
            at,
            durationMs: request ? at - request.at : undefined,
            payload: rpc.result,
            error: rpc.error,
        };
    };
}
