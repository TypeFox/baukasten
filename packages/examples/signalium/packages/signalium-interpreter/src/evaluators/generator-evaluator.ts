import { SignalGenerator } from '../../../../src/language/generated/ast.js';
import { SignalNode, SignalSamples } from '../types.js';

/**
 * Implementation of a signal generator node
 */
export class SignalGeneratorNode implements SignalNode {
    public name: string;
    public type: 'generator';
    public element: SignalGenerator;
    private frequency: number;
    private amplitude: number;
    private generatorType: string;

    constructor(generator: SignalGenerator) {
        this.name = generator.name;
        this.type = 'generator';
        this.element = generator;
        this.generatorType = generator.type;
        this.frequency = generator.freq ?? 0;
        this.amplitude = generator.amp ?? 0;
    }

    /**
     * Get the signal value at the specified time
     * interestingly vibe coding generated new
     */
    getValue(time: number): number {
        switch (this.generatorType) {
            case 'sine':
                return this.sine(time);
            case 'square':
                return this.square(time);
            case 'constant':
                return this.constant();
            case 'sawtooth':
                return this.sawtooth(time);
            case 'triangle':
                return this.triangle(time);
            case 'noise':
                return this.noise();
            default:
                return 0;
        }
    }

    /**
     * Get signal samples over a time range
     */
    getSamples(startTime: number, endTime: number, sampleCount: number): SignalSamples {
        const times: number[] = [];
        const values: number[] = [];

        const step = (endTime - startTime) / (sampleCount - 1);

        for (let i = 0; i < sampleCount; i++) {
            const time = startTime + i * step;
            times.push(time);
            values.push(this.getValue(time));
        }

        return { times, values };
    }

    /**
     * Sine wave generator
     */
    private sine(time: number): number {
        return this.amplitude * Math.sin(2 * Math.PI * this.frequency * time);
    }

    /**
     * Square wave generator
     */
    private square(time: number): number {
        if (this.frequency === 0) return 0;

        const period = 1 / this.frequency;
        const t = time % period;
        const halfPeriod = period / 2;

        // Produce a clean step with exact high/low values
        return t < halfPeriod ? this.amplitude : -this.amplitude;
    }

    /**
     * Constant signal generator
     */
    private constant(): number {
        return this.amplitude;
    }

    /**
     * Sawtooth wave generator
     */
    private sawtooth(time: number): number {
        if (this.frequency === 0) return 0;

        const period = 1 / this.frequency;
        const t = time % period;
        // Normalize to [-1, 1]
        return this.amplitude * (2 * (t / period) - 1);
    }

    /**
     * Triangle wave generator
     */
    private triangle(time: number): number {
        if (this.frequency === 0) return 0;

        const period = 1 / this.frequency;
        const t = time % period;
        const normalized = t / period;

        // Triangle wave formula
        return this.amplitude * (2 * Math.abs(2 * normalized - 1) - 1);
    }

    /**
     * Noise generator
     */
    private noise(): number {
        return this.amplitude * (2 * Math.random() - 1);
    }
}
