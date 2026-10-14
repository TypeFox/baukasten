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
