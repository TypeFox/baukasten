/**
 * Both ends of a relay channel in one process, for tests and stories.
 *
 * A relay exists because its two halves live apart, and what makes that hard
 * is what a real transport does to a message: it copies it, losing anything
 * that is not data, and delivers it later. So does this. Each message is
 * checked to be plain JSON data — a `File`, a function, a `Date` or a class
 * instance makes `send` throw, naming where it was — then copied through JSON
 * and delivered on a later microtask, in order. A test that passes over it
 * has proved its messages would survive postMessage.
 *
 * An end with no listener drops what is sent to it, as a webview that has not
 * loaded yet would.
 */

import type { AgentRelayChannel, AgentRelayMessage } from '../relay';

export interface ChannelPair {
    /** The host's end: what it sends reaches every view. */
    readonly host: AgentRelayChannel;
    /** The first view's end. */
    readonly view: AgentRelayChannel;
    /** Another view's end on the same host, as a second panel's would be. */
    addView(): AgentRelayChannel;
    /**
     * Puts something on the channel as if the application's own traffic had,
     * to the host (`'host'`) or to every view (`'views'`) — unchecked, since
     * foreign traffic is anything at all.
     */
    inject(to: 'host' | 'views', message: unknown): void;
    /** Every message sent, in order, as delivered. */
    readonly log: readonly { readonly from: 'host' | 'view'; readonly message: unknown }[];
}

/** Throws unless `value` is what JSON carries unchanged. */
function assertPlain(value: unknown, path: string): void {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
    if (typeof value === 'number') {
        if (Number.isFinite(value)) return;
        throw new Error(`${path} is ${value}, which JSON cannot carry.`);
    }
    if (Array.isArray(value)) {
        value.forEach((item, at) => {
            if (item === undefined) throw new Error(`${path}[${at}] is undefined.`);
            assertPlain(item, `${path}[${at}]`);
        });
        return;
    }
    if (typeof value === 'object') {
        const proto = Object.getPrototypeOf(value);
        if (proto !== Object.prototype && proto !== null) {
            const name = (value as object).constructor?.name ?? 'an object';
            throw new Error(`${path} is a ${name}, not plain data.`);
        }
        for (const [key, item] of Object.entries(value)) {
            // JSON drops an undefined property, which an optional field means anyway.
            if (item !== undefined) assertPlain(item, `${path}.${key}`);
        }
        return;
    }
    throw new Error(`${path} is a ${typeof value}, not plain data.`);
}

type Listener = (message: unknown) => void;

export function createChannelPair(): ChannelPair {
    const hostListeners = new Set<Listener>();
    const views: Set<Listener>[] = [];
    const log: { from: 'host' | 'view'; message: unknown }[] = [];

    // Copied once at sending, as a transport would, and parsed per listener
    // so no two of them share an object.
    const deliver = (to: readonly Set<Listener>[], message: unknown) => {
        const copy = JSON.stringify(message);
        queueMicrotask(() => {
            for (const listeners of to) {
                for (const listener of [...listeners]) listener(JSON.parse(copy));
            }
        });
    };

    const end = (listeners: Set<Listener>, send: (message: unknown) => void) => ({
        send(message: AgentRelayMessage) {
            assertPlain(message, 'message');
            send(message);
        },
        onMessage(listener: Listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
    });

    const host = end(hostListeners, (message) => {
        log.push({ from: 'host', message });
        deliver(views, message);
    });

    const addView = () => {
        const listeners = new Set<Listener>();
        views.push(listeners);
        return end(listeners, (message) => {
            log.push({ from: 'view', message });
            deliver([hostListeners], message);
        });
    };

    const view = addView();

    return {
        host,
        view,
        addView,
        inject(to, message) {
            queueMicrotask(() => {
                for (const listeners of to === 'host' ? [hostListeners] : views) {
                    for (const listener of [...listeners]) listener(message);
                }
            });
        },
        log,
    };
}
