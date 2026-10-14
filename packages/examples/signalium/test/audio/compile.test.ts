import { beforeAll, describe as group, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EmptyFileSystem } from 'langium';
import { parseHelper } from 'langium/test';
import * as Tone from 'tone';
import { describe, type GraphDescription, type NodeSpec } from '../../src/audio/describe.js';
import { AudioEngine } from '../../src/audio/engine.js';
import { realize } from '../../src/audio/realize.js';
import type { Patch } from '../../src/language/generated/ast.js';
import { EFFECTS, VOICES } from '../../src/language/model.js';
import { createSignaliumServices } from '../../src/language/signalium-module.js';
import { createFakeTone, FakeParam, type FakeNode } from './fake-tone.js';

let parse: ReturnType<typeof parseHelper<Patch>>;

beforeAll(() => {
    parse = parseHelper<Patch>(createSignaliumServices(EmptyFileSystem).Signalium);
});

/** Compiles a patch that must validate clean. */
async function compile(text: string): Promise<GraphDescription> {
    const document = await parse(text, { validation: true });
    const errors = (document.diagnostics ?? []).filter((diagnostic) => diagnostic.severity === 1);
    expect(errors.map((error) => error.message)).toEqual([]);
    return describe(document.parseResult.value);
}

const sample = (name: string) =>
    compile(readFileSync(join(__dirname, '..', '..', 'samples', `${name}.sig`), 'utf-8'));

const node = (graph: GraphDescription, id: string) =>
    graph.nodes.find((candidate) => candidate.id === id);
const nodeLike = (graph: GraphDescription, prefix: string) =>
    graph.nodes.filter((candidate) => candidate.id.startsWith(prefix));
const into = (graph: GraphDescription, id: string, param?: string) =>
    graph.cables
        .filter((cable) => cable.to === id && cable.param === param)
        .map((cable) => cable.from);

group('describe', () => {
    test('every cable, sequence and screen of every sample names a node that exists', async () => {
        for (const name of ['techno', 'ambient', 'groovebox']) {
            const graph = await sample(name);
            const ids = new Set(graph.nodes.map((candidate) => candidate.id));
            for (const cable of graph.cables) {
                expect(ids.has(cable.from), `${name}: ${cable.from}`).toBe(true);
                expect(ids.has(cable.to), `${name}: ${cable.to}`).toBe(true);
            }
            for (const sequence of graph.sequences) expect(ids.has(sequence.instrument)).toBe(true);
            for (const id of Object.values(graph.screens)) expect(ids.has(id)).toBe(true);
        }
    });

    test('techno: transport, voices, the mix and the effects chain', async () => {
        const graph = await sample('techno');
        expect(graph.bpm).toBe(128);
        expect(graph.swing).toBe(0.1);
        expect(node(graph, 'voice:kickDrum')).toMatchObject({
            tone: 'MembraneSynth',
            options: { envelope: { decay: 0.4 } },
        });
        expect(node(graph, 'voice:acid')).toMatchObject({
            tone: 'MonoSynth',
            options: { oscillator: { type: 'sawtooth' }, portamento: 0.03 },
        });
        // Four channels summed into mix, then delay → reverb → out.
        expect(into(graph, 'mix').sort()).toEqual(['mix.1', 'mix.2', 'mix.3', 'mix.4']);
        const [delay] = nodeLike(graph, 'delay#');
        const [reverb] = nodeLike(graph, 'reverb#');
        expect(into(graph, delay.id)).toEqual(['mix']);
        expect(into(graph, reverb.id)).toEqual([delay.id]);
        expect(into(graph, 'out')).toEqual([reverb.id]);
        expect(delay).toMatchObject({ options: { delayTime: { '16n': 3 }, feedback: 0.35 } });
        expect(graph.screens).toEqual({ main: 'screen:main', bassline: 'screen:bassline' });
        expect(into(graph, 'screen:bassline')).toEqual(['voice:acid']);
        expect(node(graph, 'screen:bassline')).toMatchObject({ tone: 'FFT' });
    });

    test('techno: modulation drives parameters; a knob on a plain setting is watched', async () => {
        const graph = await sample('techno');
        const lowpass = nodeLike(graph, 'filter#').find(
            (candidate) =>
                (candidate as Extract<NodeSpec, { kind: 'effect' }>).options.type === 'lowpass',
        )!;
        // cutoff + wobble: an Add of the knob and the lfo, into the frequency.
        const [sum] = into(graph, lowpass.id, 'frequency');
        expect(node(graph, sum)).toMatchObject({ kind: 'math', tone: 'Add' });
        expect(into(graph, sum)).toEqual(['knob:cutoff']);
        expect(into(graph, sum, 'addend')).toEqual(['lfo:wobble:depth']);
        // The lfo swings ±600 at 1/8 of 128 bpm.
        expect(node(graph, 'lfo:wobble')).toMatchObject({ kind: 'lfo', type: 'sine' });
        expect((node(graph, 'lfo:wobble') as { frequency: number }).frequency).toBeCloseTo(
            128 / 30,
        );
        expect(node(graph, 'lfo:wobble:depth')).toMatchObject({ tone: 'Multiply', value: 600 });
        // wet: space is a parameter; distort(drive) is not, so the knob sets it.
        const [delay] = nodeLike(graph, 'delay#');
        expect(into(graph, delay.id, 'wet')).toEqual(['knob:space']);
        const [distort] = nodeLike(graph, 'distort#');
        expect(graph.watches).toContainEqual({
            knob: 'drive',
            node: distort.id,
            option: 'distortion',
        });
        expect(distort).toMatchObject({ options: { distortion: 0.3 } });
        expect(graph.knobs.cutoff).toEqual({
            signal: 'knob:cutoff',
            min: 700,
            max: 4000,
            value: 1200,
        });
    });

    test('techno: sequences carry pitch, accents, holds and split steps', async () => {
        const graph = await sample('techno');
        const kick = graph.sequences.find((sequence) => sequence.id === 'kick>kickDrum')!;
        expect(kick.subdivision).toBe('16n');
        expect(kick.events).toHaveLength(16);
        expect(kick.events[0]).toEqual({ notes: 45, velocity: 1, length: 1 });
        expect(kick.events[1]).toBeNull();
        expect(kick.events[4]).toEqual({ notes: 45, velocity: 0.7, length: 1 });

        const bass = graph.sequences.find((sequence) => sequence.id === 'bass>acid')!;
        expect(bass.subdivision).toBe('8n');
        // G1 _ : the hold lengthens G1 to two steps.
        expect(bass.events.slice(-2)).toEqual([{ notes: 'G1', velocity: 0.7, length: 2 }, null]);

        const hats = graph.sequences.find((sequence) => sequence.id === 'hats>hat')!;
        // (x x): one step split in two halves.
        expect(hats.events[14]).toEqual([
            { notes: 300, velocity: 0.7, length: 0.5 },
            { notes: 300, velocity: 0.7, length: 0.5 },
        ]);
    });

    test('ambient: chords on a poly voice, a fx shared by two chains, an lfo on pan', async () => {
        const graph = await sample('ambient');
        expect(node(graph, 'voice:pad')).toMatchObject({ tone: 'Synth', poly: true });
        const chords = graph.sequences.find((sequence) => sequence.id === 'chords>pad')!;
        expect(chords.subdivision).toBe('2n');
        expect(chords.events[0]).toEqual({
            notes: ['C3', 'Eb3', 'G3', 'Bb3'],
            velocity: 0.7,
            length: 4,
        });
        // Two chains end in hall; reverb decay is set by the tail knob.
        expect(into(graph, 'fx:hall')).toHaveLength(2);
        expect(graph.watches).toContainEqual({ knob: 'tail', node: 'fx:hall', option: 'decay' });
        const [pan] = nodeLike(graph, 'pan#');
        expect(into(graph, pan.id, 'pan')).toEqual(['lfo:drift:depth']);
        expect(node(graph, 'lfo:drift')).toMatchObject({ frequency: 0.13, type: 'triangle' });
    });

    test('groovebox: a bus, unpitched hits, and a knob on crush bits', async () => {
        const graph = await sample('groovebox');
        expect(node(graph, 'bus:drums')).toEqual({ id: 'bus:drums', kind: 'gain' });
        expect(into(graph, 'bus:drums')).toHaveLength(5);
        const snare = graph.sequences.find((sequence) => sequence.id === 'snare>sd')!;
        expect(snare.events[4]).toEqual({ notes: undefined, velocity: 1, length: 1 });
        const [crush] = nodeLike(graph, 'crush#');
        expect(graph.watches).toContainEqual({ knob: 'crunch', node: crush.id, option: 'bits' });
        const tom = graph.sequences.find((sequence) => sequence.id === 'tom>lt')!;
        expect(tom.events.slice(-3)).toEqual([
            { notes: 'G2', velocity: 0.7, length: 1 },
            { notes: 'E2', velocity: 0.7, length: 1 },
            { notes: 'C2', velocity: 0.7, length: 1 },
        ]);
    });

    test('operators: constants fold; minus, times and constant-minus-signal build nodes', async () => {
        const graph = await compile(`
            knob k { min 100 max 900 }
            seq s [x]
            voice v : synth
            s >> v >> filter lowpass(500 + 500) >> filter highpass(k - 50) >> filter bandpass(k * 2) >> filter notch(5000 - k) >> out
        `);
        const filters = nodeLike(graph, 'filter#') as Extract<NodeSpec, { kind: 'effect' }>[];
        expect(filters[0].options).toMatchObject({ frequency: 1000 });

        const [minus] = into(graph, filters[1].id, 'frequency');
        expect(node(graph, minus)).toMatchObject({ tone: 'Subtract', value: 50 });
        const [times] = into(graph, filters[2].id, 'frequency');
        expect(node(graph, times)).toMatchObject({ tone: 'Multiply', value: 2 });
        // 5000 - k: k negated, then 5000 added.
        const [plus] = into(graph, filters[3].id, 'frequency');
        expect(node(graph, plus)).toMatchObject({ tone: 'Add', value: 5000 });
        const [negated] = into(graph, plus);
        expect(node(graph, negated)).toMatchObject({ tone: 'Multiply', value: -1 });
        expect(into(graph, negated)).toEqual(['knob:k']);
    });

    test('times: note lengths, triplets and dotted values', async () => {
        const graph = await compile(`
            seq s [x .] every 1/8t
            seq d [x .] every 1/4.
            voice v : synth
            s >> v >> delay(1/8.) >> pingpong(3/16) >> out
            d >> v
        `);
        expect(graph.sequences.map((sequence) => sequence.subdivision)).toEqual(['8t', '4n.']);
        expect(nodeLike(graph, 'delay#')[0]).toMatchObject({
            options: { delayTime: { '8n.': 1 } },
        });
        expect(nodeLike(graph, 'pingpong#')[0]).toMatchObject({
            options: { delayTime: { '16n': 3 } },
        });
    });

    test('every voice and effect kind compiles to a class Tone.js has', async () => {
        const tones = [
            ...Object.values(VOICES).map((voice) => voice.tone),
            ...Object.values(EFFECTS).map((effect) => effect.tone),
            ...[
                'PolySynth',
                'Gain',
                'Channel',
                'Limiter',
                'Waveform',
                'FFT',
                'Signal',
                'LFO',
                'Add',
                'Subtract',
                'Multiply',
                'Sequence',
            ],
        ];
        for (const name of tones)
            expect(typeof (Tone as unknown as Record<string, unknown>)[name], name).toBe(
                'function',
            );

        const graph = await compile(`
            seq s [x]
            ${Object.keys(VOICES)
                .map((kind) => `voice ${kind}Voice : ${kind}\ns >> ${kind}Voice >> mix.1`)
                .join('\n')}
            mix >> filter lowpass(800) >> delay(1/8) >> pingpong(1/8) >> reverb(2) >> distort(.4) >> crush(8) >> chorus(1, .5) >> comb(.01, .5) >> gain(-3) >> pan(.2) >> out
        `);
        const classes = new Set(
            graph.nodes.map((spec) => ('tone' in spec ? spec.tone : spec.kind)),
        );
        for (const voice of Object.values(VOICES)) expect(classes).toContain(voice.tone);
        for (const effect of Object.values(EFFECTS)) expect(classes).toContain(effect.tone);
    });
});

group('realize', () => {
    test('builds each node with its class and options, and wires inputs and parameters', async () => {
        const tone = createFakeTone();
        const graph = await sample('techno');
        const realized = realize(graph, tone);

        const built = (id: string) => realized.nodes.get(id) as FakeNode;
        expect(built('voice:acid').className).toBe('MonoSynth');
        expect(built('voice:acid').args[0]).toMatchObject({ portamento: 0.03 });
        expect(built('out').className).toBe('Limiter');
        expect(built('out').connections).toContain(tone.destination);
        expect(built('lfo:wobble').started).toBe(true);
        // The sum's output drives the lowpass filter's frequency parameter.
        const lowpass = [...realized.nodes.entries()].find(
            ([id, built]) =>
                id.startsWith('filter#') &&
                ((built as FakeNode).args[0] as { type?: string } | undefined)?.type === 'lowpass',
        )![1] as FakeNode;
        const frequency = lowpass.frequency as FakeParam;
        expect(frequency).toBeInstanceOf(FakeParam);
        expect(frequency.drivenBy.map((driver) => driver.className)).toEqual(['Add']);
        expect([...realized.screens.keys()]).toEqual(['main', 'bassline']);
    });

    test('sequences trigger their voice for each step, unpitched ones without a note', async () => {
        const tone = createFakeTone();
        tone.transport.bpm.value = 120;
        const realized = realize(await sample('groovebox'), tone);
        const kick = tone.sequences.find(
            (sequence) => sequence.events[0] && 'velocity' in (sequence.events[0] as object),
        )!;
        kick.callback(0.5, kick.events[0] as never);
        const bd = realized.nodes.get('voice:bd') as FakeNode;
        // 16n at 120 bpm is 0.125 s.
        expect(bd.triggers).toEqual([['C1', 0.125, 0.5, 1]]);

        const snare = tone.sequences[1];
        snare.callback(1, { velocity: 1, length: 1 });
        expect((realized.nodes.get('voice:sd') as FakeNode).triggers).toEqual([[0.125, 1, 1]]);
    });

    test('a knob sets its signal and the settings it sets by value', async () => {
        const tone = createFakeTone();
        const realized = realize(await sample('techno'), tone);
        realized.setKnob('cutoff', 2000);
        realized.setKnob('drive', 0.8);
        expect((realized.nodes.get('knob:cutoff') as FakeNode).value).toBe(2000);
        const distort = [...realized.nodes.entries()].find(([id]) =>
            id.startsWith('distort#'),
        )![1] as FakeNode;
        expect(distort.sets).toEqual([{ distortion: 0.8 }]);
    });
});

group('the engine', () => {
    test('starts a first patch at the top when stopped', async () => {
        const tone = createFakeTone();
        const engine = new AudioEngine(tone);
        engine.load(await sample('techno'));
        expect(tone.transport.bpm.value).toBe(128);
        expect(tone.transport.swingSubdivision).toBe('16n');
        expect(tone.sequences.every((sequence) => sequence.starts[0] === 0)).toBe(true);
    });

    test('swaps a recompiled patch at the next bar without stopping the transport', async () => {
        const tone = createFakeTone();
        const engine = new AudioEngine(tone);
        const first = engine.load(await sample('techno'));
        const firstSequences = [...tone.sequences];
        await engine.play();
        engine.setKnob('cutoff', 3000);
        tone.transport.seconds = 3.1;

        const second = engine.load(await sample('techno'));
        // 128 bpm: a bar is 1.875 s, so the next bar starts at 3.75 s.
        const added = tone.sequences.slice(firstSequences.length);
        expect(added.every((sequence) => sequence.starts[0] === 3.75)).toBe(true);
        expect(firstSequences.every((sequence) => sequence.stops[0] === 3.75)).toBe(true);
        expect(tone.transport.stops).toBe(0);
        expect(tone.transport.state).toBe('started');
        // The turned knob keeps its value in the new graph.
        expect((second.nodes.get('knob:cutoff') as FakeNode).value).toBe(3000);

        // The old graph goes a bar after the swap, once its tails have rung.
        expect(tone.transport.scheduled).toHaveLength(1);
        expect(tone.transport.scheduled[0].time).toBeCloseTo(5.625);
        expect((first.nodes.get('voice:acid') as FakeNode).disposed).toBe(false);
        tone.transport.scheduled[0].callback(5.625);
        expect((first.nodes.get('voice:acid') as FakeNode).disposed).toBe(true);
        expect((second.nodes.get('voice:acid') as FakeNode).disposed).toBe(false);
    });
});
