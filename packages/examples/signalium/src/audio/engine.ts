import type { GraphDescription } from './describe.js';
import { realize, type Realized, type ToneLike } from './realize.js';

/**
 * Plays one patch at a time and swaps in a recompiled one without stopping:
 * while the transport runs, the new graph's sequences start, and the old
 * one's stop, at the next bar; the old graph is disposed a bar after that,
 * so its last notes and tails can finish.
 */
export class AudioEngine {
    private current: Realized | undefined;
    private readonly knobValues = new Map<string, number>();

    constructor(private readonly tone: ToneLike) {}

    get graph(): Realized | undefined {
        return this.current;
    }

    get playing(): boolean {
        return this.tone.getTransport().state === 'started';
    }

    /** Builds `description` and makes it the patch that plays. */
    load(description: GraphDescription): Realized {
        const transport = this.tone.getTransport();
        transport.bpm.value = description.bpm;
        transport.swing = description.swing;
        transport.swingSubdivision = '16n';

        const next = realize(description, this.tone);
        // Knobs the listener has turned keep their place across an edit.
        for (const [name, value] of this.knobValues) next.setKnob(name, value);
        const previous = this.current;
        this.current = next;

        if (transport.state === 'started') {
            const bar = this.tone.Time('1m').toSeconds();
            const swap = Math.ceil(transport.seconds / bar + 1e-6) * bar;
            next.startSequences(swap);
            if (previous) {
                previous.stopSequences(swap);
                transport.scheduleOnce(() => previous.dispose(), swap + bar);
            }
        } else {
            previous?.dispose();
            next.startSequences(0);
        }
        return next;
    }

    /** Starts the audio (after a click: browsers require one) and the transport. */
    async play(): Promise<void> {
        await this.tone.start();
        this.tone.getTransport().start();
    }

    stop(): void {
        this.tone.getTransport().stop();
    }

    setKnob(name: string, value: number): void {
        this.knobValues.set(name, value);
        this.current?.setKnob(name, value);
    }

    dispose(): void {
        this.stop();
        this.current?.dispose();
        this.current = undefined;
    }
}
