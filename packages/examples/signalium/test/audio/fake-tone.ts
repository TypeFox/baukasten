/**
 * A stand-in for Tone.js that records what it is asked to build, connect,
 * schedule and play, so the compiler can be tested without Web Audio.
 */
import type { SeqEvent, Trigger } from '../../src/audio/describe.js';
import type { ToneLike, ToneNode, TransportLike } from '../../src/audio/realize.js';

export class FakeParam {
    readonly drivenBy: FakeNode[] = [];
    constructor(
        readonly owner: FakeNode,
        readonly name: string,
    ) {}
}

export class FakeNode implements ToneNode {
    [key: string]: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    readonly connections: unknown[] = [];
    readonly sets: unknown[] = [];
    readonly triggers: unknown[][] = [];
    disposed = false;
    started = false;
    value: unknown;

    constructor(
        readonly className: string,
        readonly args: unknown[],
    ) {
        if (className === 'Signal') this.value = args[0];
        // Any other property is a parameter, made on first use.
        return new Proxy(this, {
            get(target, key, receiver) {
                if (
                    typeof key === 'string' &&
                    !(key in target) &&
                    /^[a-zA-Z]+$/.test(key) &&
                    key !== 'then'
                ) {
                    target[key] = new FakeParam(target, key);
                }
                return Reflect.get(target, key, receiver);
            },
        });
    }

    connect(destination: unknown) {
        this.connections.push(destination);
        if (destination instanceof FakeParam) destination.drivenBy.push(this);
        return destination;
    }
    dispose() {
        this.disposed = true;
    }
    set(options: unknown) {
        this.sets.push(options);
    }
    start() {
        this.started = true;
    }
    triggerAttackRelease(...args: unknown[]) {
        this.triggers.push(args);
    }
}

export class FakeSequence {
    readonly starts: unknown[] = [];
    readonly stops: unknown[] = [];
    disposed = false;
    constructor(
        readonly callback: (time: number, event: Trigger) => void,
        readonly events: SeqEvent[],
        readonly subdivision: string,
    ) {}
    start(time?: number | string) {
        this.starts.push(time);
    }
    stop(time?: number | string) {
        this.stops.push(time);
    }
    dispose() {
        this.disposed = true;
    }
}

export interface FakeTone extends ToneLike {
    readonly built: FakeNode[];
    readonly sequences: FakeSequence[];
    readonly transport: TransportLike & {
        scheduled: { callback: (time: number) => void; time: number | string }[];
        stops: number;
    };
    readonly destination: FakeNode;
}

const SUBDIVISIONS: Record<string, number> = { n: 1, t: 2 / 3, 'n.': 1.5 };

export function createFakeTone(): FakeTone {
    const built: FakeNode[] = [];
    const sequences: FakeSequence[] = [];
    const destination = new FakeNode('Destination', []);
    const transport: FakeTone['transport'] = {
        state: 'stopped',
        bpm: { value: 120 },
        swing: 0,
        swingSubdivision: '8n',
        seconds: 0,
        scheduled: [],
        stops: 0,
        start() {
            this.state = 'started';
        },
        stop() {
            this.state = 'stopped';
            this.stops++;
        },
        scheduleOnce(callback, time) {
            this.scheduled.push({ callback, time });
        },
    };

    const base = {
        built,
        sequences,
        transport,
        destination,
        start: async () => {},
        getTransport: () => transport,
        getDestination: () => destination,
        Time: (value: unknown) => ({
            toSeconds() {
                const match = /^(\d+)(n\.|n|t|m)$/.exec(String(value));
                if (!match) throw new Error(`fake Time can't read ${String(value)}`);
                const beat = 60 / transport.bpm.value;
                if (match[2] === 'm') return Number(match[1]) * 4 * beat;
                return (4 / Number(match[1])) * beat * SUBDIVISIONS[match[2]];
            },
        }),
        Sequence: class extends FakeSequence {
            constructor(...args: ConstructorParameters<typeof FakeSequence>) {
                super(...args);
                sequences.push(this);
            }
        },
    };

    // Every other name is a node class that records its construction.
    return new Proxy(base, {
        get(target, key) {
            if (key in target) return target[key as keyof typeof target];
            const className = String(key);
            return class {
                constructor(...args: unknown[]) {
                    const node = new FakeNode(className, args);
                    built.push(node);
                    return node;
                }
            };
        },
    }) as unknown as FakeTone;
}
