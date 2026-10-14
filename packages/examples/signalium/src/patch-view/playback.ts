import type { SampleWindow } from './flow/to-flow';

/** How the patch is being stepped through time. */
export interface Playback {
    readonly startTime: number;
    readonly endTime: number;
    /** Samples per second used to draw the signals. */
    readonly sampleRate: number;
    /** Seconds of signal per second of real time. */
    readonly speed: number;
    readonly playing: boolean;
    readonly currentTime: number;
    /** Seconds of signal shown around the playhead. */
    readonly windowSize: number;
}

export const DEFAULT_PLAYBACK: Playback = {
    startTime: 0,
    endTime: 10,
    sampleRate: 200,
    speed: 1,
    playing: false,
    currentTime: 0,
    windowSize: 2,
};

/** Applies a change, keeping the playhead inside the range. */
export function updatePlayback(current: Playback, change: Partial<Playback>): Playback {
    const next = { ...current, ...change };
    const currentTime = Math.min(next.endTime, Math.max(next.startTime, next.currentTime));
    return { ...next, currentTime };
}

/** Index of the sample nearest `time`. */
function nearest(times: readonly number[], time: number): number {
    let best = 0;
    for (let index = 1; index < times.length; index++) {
        if (Math.abs(times[index] - time) < Math.abs(times[best] - time)) best = index;
    }
    return best;
}

/**
 * The samples within half a window either side of `time`, with the playhead's
 * index in that slice. Widened to at least 50 samples, so a sparse signal
 * still draws as a line rather than a few dots.
 */
export function windowAt(
    samples: { readonly times: number[]; readonly values: number[] },
    time: number,
    windowSize: number,
): SampleWindow {
    const { times, values } = samples;
    const half = windowSize / 2;
    const current = nearest(times, time);

    let start = times.findIndex((t) => t >= time - half);
    if (start === -1) start = 0;
    let end = times.findIndex((t, index) => index >= start && t > time + half) - 1;
    if (end < 0) end = times.length - 1;

    const MIN_SAMPLES = 50;
    if (end - start < MIN_SAMPLES) {
        start = Math.max(0, current - MIN_SAMPLES / 2);
        end = Math.min(times.length - 1, current + MIN_SAMPLES / 2);
    }

    return {
        times: times.slice(start, end + 1),
        values: values.slice(start, end + 1),
        currentIndex: current - start,
    };
}
