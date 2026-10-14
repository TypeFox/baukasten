import type { GraphDescription } from './describe.js';
import { realize, type ToneLike } from './realize.js';

/** What a screen shows: values at evenly spaced points, -1..1 for a scope, 0..1 for a spectrum. */
export type Trace = readonly number[];

/** What Tone.Offline needs on top of what realize uses. */
export interface OfflineTone extends ToneLike {
    Offline(
        callback: (context: {
            transport: { start(time?: number): unknown };
        }) => Promise<void> | void,
        duration: number,
    ): Promise<{ get(): AudioBuffer | undefined }>;
}

const POINTS = 512;
const SPECTRUM_BINS = 128;
const SPECTRUM_WINDOW = 1024;

/**
 * Renders what each screen would show, for when nothing is playing: the
 * patch is rendered offline for `seconds`, once per screen, with only that
 * screen's source going out.
 */
export async function renderScreens(
    description: GraphDescription,
    tone: OfflineTone,
    seconds = 2,
): Promise<Record<string, Trace>> {
    const traces: Record<string, Trace> = {};
    for (const [name, analyser] of Object.entries(description.screens)) {
        const source = description.cables.find((cable) => cable.to === analyser)?.from;
        if (!source) continue;
        const soloed: GraphDescription = {
            ...description,
            nodes: [
                ...description.nodes,
                ...(description.nodes.some((node) => node.id === 'out')
                    ? []
                    : [{ id: 'out', kind: 'out' as const }]),
            ],
            cables:
                source === 'out'
                    ? description.cables
                    : [
                          ...description.cables.filter((cable) => cable.to !== 'out'),
                          { from: source, to: 'out' },
                      ],
        };
        const buffer = await tone.Offline(({ transport }) => {
            transport.start(0);
            realize(soloed, tone).startSequences(0);
        }, seconds);
        const samples = buffer.get()?.getChannelData(0);
        if (!samples) continue;
        const spectrum = description.nodes.some(
            (node) => node.id === analyser && node.kind === 'analyser' && node.tone === 'FFT',
        );
        traces[name] = spectrum ? magnitudes(samples) : downsample(samples);
    }
    return traces;
}

/** What a render of the mix measured. Levels are linear (0..1) unless named in dB. */
export interface MixFigures {
    readonly seconds: number;
    readonly bars: number;
    readonly rms: number;
    readonly peak: number;
    /** Samples at or over full scale: clipping. */
    readonly clippedSamples: number;
    /** RMS in dB of the low (< 250 Hz), mid and high (> 4 kHz) bands. */
    readonly bands: { readonly low: number; readonly mid: number; readonly high: number };
}

const LOW_EDGE_HZ = 250;
const HIGH_EDGE_HZ = 4_000;
/** The level reported for silence, instead of −∞. */
const FLOOR_DB = -120;

/** Renders `bars` bars of the whole mix offline and measures it. */
export async function renderMix(
    description: GraphDescription,
    tone: OfflineTone,
    bars: number,
): Promise<MixFigures> {
    // Four beats to the bar.
    const seconds = (bars * 4 * 60) / description.bpm;
    const buffer = await tone.Offline(({ transport }) => {
        transport.start(0);
        realize(description, tone).startSequences(0);
    }, seconds);
    const rendered = buffer.get();
    const samples = rendered?.getChannelData(0) ?? new Float32Array(0);
    return { seconds, bars, ...measure(samples, rendered?.sampleRate ?? 44_100) };
}

/** Level, peak, clipping and the three bands' levels of one channel. */
export function measure(
    samples: Float32Array,
    sampleRate: number,
): Pick<MixFigures, 'rms' | 'peak' | 'clippedSamples' | 'bands'> {
    // One-pole low-passes split the signal: below 250 Hz, above 4 kHz, the rest.
    const coefficient = (hz: number) => 1 - Math.exp((-2 * Math.PI * hz) / sampleRate);
    const lowA = coefficient(LOW_EDGE_HZ);
    const highA = coefficient(HIGH_EDGE_HZ);
    let lowState = 0;
    let highState = 0;
    let sum = 0;
    let lowSum = 0;
    let midSum = 0;
    let highSum = 0;
    let peak = 0;
    let clippedSamples = 0;
    for (const sample of samples) {
        lowState += lowA * (sample - lowState);
        highState += highA * (sample - highState);
        const low = lowState;
        const high = sample - highState;
        const mid = sample - low - high;
        sum += sample * sample;
        lowSum += low * low;
        midSum += mid * mid;
        highSum += high * high;
        peak = Math.max(peak, Math.abs(sample));
        if (Math.abs(sample) >= 1) clippedSamples++;
    }
    const count = Math.max(1, samples.length);
    const db = (energy: number) => {
        const rms = Math.sqrt(energy / count);
        return rms > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(rms)) : FLOOR_DB;
    };
    return {
        rms: Math.sqrt(sum / count),
        peak,
        clippedSamples,
        bands: { low: db(lowSum), mid: db(midSum), high: db(highSum) },
    };
}

/** The peak of each of POINTS stretches, sign kept, so short hits still show. */
function downsample(samples: Float32Array): Trace {
    const size = Math.max(1, Math.floor(samples.length / POINTS));
    const trace: number[] = [];
    for (let start = 0; start + size <= samples.length && trace.length < POINTS; start += size) {
        let peak = 0;
        for (let index = start; index < start + size; index++) {
            if (Math.abs(samples[index]) > Math.abs(peak)) peak = samples[index];
        }
        trace.push(peak);
    }
    return trace;
}

/** The magnitude spectrum of the loudest window, as 0..1 per band (−100 dB to 0 dB). */
function magnitudes(samples: Float32Array): Trace {
    let loudest = 0;
    let best = 0;
    for (let start = 0; start + SPECTRUM_WINDOW <= samples.length; start += SPECTRUM_WINDOW) {
        let energy = 0;
        for (let index = start; index < start + SPECTRUM_WINDOW; index++)
            energy += samples[index] ** 2;
        if (energy > best) {
            best = energy;
            loudest = start;
        }
    }
    const trace: number[] = [];
    for (let bin = 0; bin < SPECTRUM_BINS; bin++) {
        let re = 0;
        let im = 0;
        for (let n = 0; n < SPECTRUM_WINDOW; n++) {
            // A Hann window keeps one loud band from smearing into the rest.
            const value =
                samples[loudest + n] *
                (0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (SPECTRUM_WINDOW - 1)));
            const angle = (2 * Math.PI * bin * n) / SPECTRUM_WINDOW;
            re += value * Math.cos(angle);
            im -= value * Math.sin(angle);
        }
        const db = 20 * Math.log10(Math.sqrt(re * re + im * im) / (SPECTRUM_WINDOW / 4) + 1e-12);
        trace.push(Math.min(1, Math.max(0, (db + 100) / 100)));
    }
    return trace;
}
