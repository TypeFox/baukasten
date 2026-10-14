import * as Tone from 'tone';
import { describe, type GraphDescription } from '../audio/describe.js';
import { AudioEngine } from '../audio/engine.js';
import {
    renderMix,
    renderScreens,
    type MixFigures,
    type OfflineTone,
    type Trace,
} from '../audio/offline.js';
import type { ToneLike } from '../audio/realize.js';
import type { Patch } from '../language/generated/ast.js';

/** What a screen shows: its values, and the seconds they span (0 for a spectrum). */
export interface ScreenTrace {
    readonly values: Trace;
    readonly seconds: number;
}

const OFFLINE_SECONDS = 2;

/**
 * The patch view's sound: one engine playing the last good patch, what each
 * screen shows (live from its analyser while playing, an offline render
 * while stopped), and a way for the view to hear about changes.
 */
export class PatchSound {
    private readonly engine = new AudioEngine(Tone as unknown as ToneLike);
    private description: GraphDescription | undefined;
    private offline: Record<string, Trace> = {};
    private rendering: Promise<void> = Promise.resolve();
    private readonly listeners = new Set<() => void>();
    playing = false;

    /** Compiles `patch` and plays it from here on; while playing, it takes over at the next bar. */
    load(patch: Patch): void {
        this.description = describe(patch);
        this.engine.load(this.description);
        if (!this.playing) this.renderOffline();
        this.emit();
    }

    get loaded(): boolean {
        return this.description !== undefined;
    }

    /** Starts the sound; it must follow a click, which browsers require. */
    async play(): Promise<void> {
        // An offline render borrows Tone's context; let it give it back first.
        await this.rendering;
        await this.engine.play();
        this.playing = true;
        this.emit();
    }

    stop(): void {
        this.engine.stop();
        this.playing = false;
        this.renderOffline();
        this.emit();
    }

    setKnob(name: string, value: number): void {
        this.engine.setKnob(name, value);
    }

    get tempo(): number {
        return Math.round(Tone.getTransport().bpm.value);
    }

    /** Changes the tempo while playing; the file's tempo returns with the next load. */
    setTempo(bpm: number): void {
        Tone.getTransport().bpm.value = bpm;
        this.emit();
    }

    /** Where the transport is: bar, beat and sixteenth, counted from 1. */
    position(): string {
        const [bars, beats, sixteenths] = String(Tone.getTransport().position)
            .split(':')
            .map(Number);
        return `${bars + 1}.${beats + 1}.${Math.floor(sixteenths) + 1}`;
    }

    /** The step a pattern is on, while playing. */
    step(pattern: string): number | undefined {
        if (!this.playing) return undefined;
        const sequence = this.description?.sequences.find((candidate) =>
            candidate.id.startsWith(`${pattern}>`),
        );
        if (!sequence || sequence.events.length === 0) return undefined;
        const perStep = Tone.Time(sequence.subdivision).toTicks();
        return Math.floor(Tone.getTransport().ticks / perStep) % sequence.events.length;
    }

    /** What a screen shows now. */
    trace(name: string): ScreenTrace | undefined {
        const spectrum = this.isSpectrum(name);
        if (!this.playing) {
            const values = this.offline[name];
            return values && { values, seconds: spectrum ? 0 : OFFLINE_SECONDS };
        }
        const analyser = this.engine.graph?.screens.get(name);
        const raw = analyser?.getValue?.() as Float32Array | undefined;
        if (!raw) return undefined;
        if (spectrum) {
            // FFT values are decibels; show −100 dB to 0 dB as 0 to 1.
            return {
                values: Array.from(raw, (db) => Math.min(1, Math.max(0, (db + 100) / 100))),
                seconds: 0,
            };
        }
        return { values: Array.from(raw), seconds: raw.length / Tone.getContext().sampleRate };
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /**
     * Renders `bars` bars of `patch` offline and measures the mix, without
     * touching what plays. Offline renders take turns: each borrows Tone's
     * context for its length.
     */
    measure(patch: Patch, bars: number): Promise<MixFigures> {
        const description = describe(patch);
        const measured = this.rendering.then(() =>
            renderMix(description, Tone as unknown as OfflineTone, bars),
        );
        this.rendering = measured.then(
            () => undefined,
            () => undefined,
        );
        return measured;
    }

    dispose(): void {
        this.engine.dispose();
        this.listeners.clear();
    }

    private isSpectrum(name: string): boolean {
        const id = this.description?.screens[name];
        return !!this.description?.nodes.some(
            (node) => node.id === id && node.kind === 'analyser' && node.tone === 'FFT',
        );
    }

    private renderOffline(): void {
        const description = this.description;
        if (!description) return;
        this.rendering = this.rendering
            .then(() => renderScreens(description, Tone as unknown as OfflineTone, OFFLINE_SECONDS))
            .then((traces) => {
                // A newer patch may have arrived while this one rendered.
                if (description !== this.description) return;
                this.offline = traces;
                this.emit();
            })
            .catch((error: unknown) =>
                console.error('Signalium could not render the screens:', error),
            );
    }

    private emit(): void {
        for (const listener of this.listeners) listener();
    }
}
