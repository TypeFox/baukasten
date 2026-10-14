import { describe, expect, test } from 'vitest';
import { measure } from '../../src/audio/offline.js';

const RATE = 44_100;

const sine = (hz: number, amplitude: number, seconds = 1) =>
    Float32Array.from(
        { length: RATE * seconds },
        (_, index) => amplitude * Math.sin((2 * Math.PI * hz * index) / RATE),
    );

describe('measure', () => {
    test('gives the level and peak of a sine', () => {
        const figures = measure(sine(440, 0.5), RATE);
        expect(figures.peak).toBeCloseTo(0.5, 2);
        expect(figures.rms).toBeCloseTo(0.5 / Math.SQRT2, 2);
        expect(figures.clippedSamples).toBe(0);
    });

    test('puts a bass tone in the low band and a hiss-high tone in the high band', () => {
        const bass = measure(sine(60, 0.5), RATE).bands;
        expect(bass.low).toBeGreaterThan(bass.mid);
        expect(bass.low).toBeGreaterThan(bass.high);

        const high = measure(sine(12_000, 0.5), RATE).bands;
        expect(high.high).toBeGreaterThan(high.mid);
        expect(high.high).toBeGreaterThan(high.low);
    });

    test('counts samples at or over full scale', () => {
        expect(measure(sine(100, 1.5), RATE).clippedSamples).toBeGreaterThan(0);
    });

    test('reports silence at the floor, not as minus infinity', () => {
        const figures = measure(new Float32Array(1024), RATE);
        expect(figures.rms).toBe(0);
        expect(figures.bands).toEqual({ low: -120, mid: -120, high: -120 });
    });
});
