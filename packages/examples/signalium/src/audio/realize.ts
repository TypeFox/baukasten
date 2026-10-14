/**
 * Builds a graph description with Tone.js. Tone is passed in, typed only by
 * what this uses: the webview passes the real module, tests a recording fake,
 * and an offline render passes Tone running on an OfflineContext.
 */
import type { GraphDescription, NodeSpec, Options, SeqEvent, Trigger } from './describe.js';

/* eslint-disable @typescript-eslint/no-explicit-any -- Tone's constructors take varied option shapes. */
type Constructor = new (...args: any[]) => ToneNode;

/** What this uses of a Tone node. */
export interface ToneNode {
    connect(destination: unknown): unknown;
    dispose(): unknown;
    set?(options: Options): unknown;
    start?(time?: unknown): unknown;
    triggerAttackRelease?(...args: any[]): unknown;
    [key: string]: any;
}

export interface SequenceLike {
    start(time?: number | string): unknown;
    stop(time?: number | string): unknown;
    dispose(): unknown;
}

export interface TransportLike {
    state: string;
    bpm: { value: number };
    swing: number;
    swingSubdivision: string;
    /** Where the transport is, in seconds. */
    seconds: number;
    start(): unknown;
    stop(): unknown;
    scheduleOnce(callback: (time: number) => void, time: number | string): unknown;
}

/** What this uses of the Tone.js module. */
export interface ToneLike {
    start(): Promise<void>;
    getTransport(): TransportLike;
    getDestination(): unknown;
    Time(value: unknown): { toSeconds(): number };
    Sequence: new (
        callback: (time: number, event: Trigger) => void,
        events: SeqEvent[],
        subdivision: string,
    ) => SequenceLike;
    PolySynth: Constructor;
    Gain: Constructor;
    Channel: Constructor;
    Limiter: Constructor;
    Signal: Constructor;
    LFO: Constructor;
    [className: string]: unknown;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** A built graph: its nodes and sequences, and what the view drives and reads. */
export interface Realized {
    readonly nodes: ReadonlyMap<string, ToneNode>;
    readonly sequences: readonly SequenceLike[];
    /** The analyser of each screen, by screen name. */
    readonly screens: ReadonlyMap<string, ToneNode>;
    /** Sets a knob: its signal, and the settings it sets by value. */
    setKnob(name: string, value: number): void;
    startSequences(time: number): void;
    stopSequences(time: number): void;
    dispose(): void;
}

function construct(tone: ToneLike, className: string, ...args: unknown[]): ToneNode {
    const create = tone[className] as Constructor | undefined;
    if (typeof create !== 'function') throw new Error(`Tone.js has no ${className}.`);
    return new create(...args);
}

function build(tone: ToneLike, spec: NodeSpec): ToneNode {
    switch (spec.kind) {
        case 'instrument':
            return spec.poly
                ? new tone.PolySynth(tone[spec.tone] as Constructor, spec.options)
                : construct(tone, spec.tone, spec.options);
        case 'effect': {
            const node = construct(tone, spec.tone, spec.options);
            if (spec.starts) node.start?.();
            return node;
        }
        case 'gain':
            return new tone.Gain();
        case 'channel':
            return new tone.Channel();
        case 'out': {
            // A mistake in a patch shouldn't be painfully loud.
            const limiter = new tone.Limiter(-1);
            limiter.connect(tone.getDestination());
            return limiter;
        }
        case 'analyser':
            return spec.tone === 'FFT'
                ? construct(tone, 'FFT', 256)
                : construct(tone, 'Waveform', 1024);
        case 'signal':
            return new tone.Signal(spec.value);
        case 'lfo': {
            const lfo = new tone.LFO({
                frequency: spec.frequency,
                type: spec.type,
                min: -1,
                max: 1,
            });
            lfo.start?.();
            return lfo;
        }
        case 'math':
            return construct(tone, spec.tone, spec.value);
    }
}

/** The parameter a dot path names on a node, if it has one. */
function paramOf(node: ToneNode, path: string): unknown {
    return path
        .split('.')
        .reduce<unknown>(
            (current, key) => (current as Record<string, unknown> | undefined)?.[key],
            node,
        );
}

function optionAt(path: string, value: unknown): Options {
    const [head, ...rest] = path.split('.');
    return { [head]: rest.length ? optionAt(rest.join('.'), value) : value };
}

export function realize(description: GraphDescription, tone: ToneLike): Realized {
    const nodes = new Map<string, ToneNode>();
    for (const spec of description.nodes) nodes.set(spec.id, build(tone, spec));

    for (const cable of description.cables) {
        const from = nodes.get(cable.from);
        const to = nodes.get(cable.to);
        if (!from || !to) continue;
        if (!cable.param) {
            from.connect(to);
            continue;
        }
        const param = paramOf(to, cable.param);
        if (param) {
            from.connect(param);
        } else {
            // A PolySynth, for one, keeps its voices' parameters to itself.
            console.warn(`Signalium: ${cable.to} has no ${cable.param} to modulate.`);
        }
    }

    const sequences = description.sequences.map((spec) => {
        const instrument = nodes.get(spec.instrument);
        const step = tone.Time(spec.subdivision).toSeconds();
        return new tone.Sequence(
            (time, event) => {
                if (!instrument?.triggerAttackRelease) return;
                const duration = step * event.length;
                if (event.notes === undefined) {
                    // An unpitched voice (noise) takes no note.
                    instrument.triggerAttackRelease(duration, time, event.velocity);
                } else {
                    instrument.triggerAttackRelease(event.notes, duration, time, event.velocity);
                }
            },
            [...spec.events],
            spec.subdivision,
        );
    });

    const screens = new Map<string, ToneNode>();
    for (const [name, id] of Object.entries(description.screens)) {
        const analyser = nodes.get(id);
        if (analyser) screens.set(name, analyser);
    }

    return {
        nodes,
        sequences,
        screens,
        setKnob(name, value) {
            const knob = description.knobs[name];
            if (!knob) return;
            const signal = nodes.get(knob.signal);
            if (signal) signal.value = value;
            for (const watch of description.watches) {
                if (watch.knob === name)
                    nodes.get(watch.node)?.set?.(optionAt(watch.option, value));
            }
        },
        startSequences(time) {
            for (const sequence of sequences) sequence.start(time);
        },
        stopSequences(time) {
            for (const sequence of sequences) sequence.stop(time);
        },
        dispose() {
            for (const sequence of sequences) sequence.dispose();
            for (const node of nodes.values()) node.dispose();
        },
    };
}
