/**
 * The facts of the language that the grammar can't express: which settings
 * each voice, effect, knob and lfo has, what each accepts, its range, and
 * whether it is modulatable. The validator, completion, the compiler and the
 * agent's tools all read them from here. See docs/language.md.
 */

/** How a setting's value is given. */
export type SettingType =
    /** A number, a knob, or (if modulatable) an expression. */
    | 'number'
    /** Seconds, or a musical time such as 1/8. */
    | 'time'
    /** A note (C2) or a frequency in Hz. */
    | 'pitch'
    /** One of `words`. */
    | 'word'
    /** `[attack decay sustain release]`. */
    | 'envelope';

export interface SettingSpec {
    readonly name: string;
    readonly type: SettingType;
    /** Inclusive bounds a constant must lie in. */
    readonly range?: readonly [number, number];
    readonly unit?: string;
    /** For `word` settings: what it accepts. */
    readonly words?: readonly string[];
    /**
     * An audio parameter in Tone.js: takes an expression or an lfo, connected
     * as a signal. Otherwise only a constant or a single knob.
     */
    readonly modulatable?: boolean;
    /**
     * Where the value goes in the Tone.js node's options, as a dot path; for
     * a modulatable setting, also the parameter a signal drives. Absent when
     * the value isn't an option: a voice's pitch is what it plays, an lfo's
     * depth scales its output, and a knob's settings shape the knob itself.
     */
    readonly tone?: string;
    readonly description: string;
}

const HZ: readonly [number, number] = [20, 20000];

const pitch: SettingSpec = {
    name: 'pitch',
    type: 'pitch',
    range: HZ,
    unit: 'Hz',
    description: 'The note (or Hz) an x plays; a drum’s tuning',
};
const volume: SettingSpec = {
    name: 'volume',
    tone: 'volume',
    type: 'number',
    range: [-60, 12],
    unit: 'dB',
    modulatable: true,
    description: 'Output level',
};
const wave: SettingSpec = {
    name: 'wave',
    tone: 'oscillator.type',
    type: 'word',
    words: ['sine', 'square', 'saw', 'triangle'],
    description: 'Oscillator shape',
};
const env: SettingSpec = {
    name: 'env',
    tone: 'envelope',
    type: 'envelope',
    description: 'Amplitude envelope: attack, decay, release in seconds; sustain 0–1',
};
const decay: SettingSpec = {
    name: 'decay',
    tone: 'envelope.decay',
    type: 'time',
    range: [0, 10],
    unit: 's',
    description: 'How long a hit rings',
};
const octaves: SettingSpec = {
    name: 'octaves',
    tone: 'octaves',
    type: 'number',
    range: [0, 10],
    description: 'Octaves the pitch (or filter) sweeps',
};
const harmonicity: SettingSpec = {
    name: 'harmonicity',
    tone: 'harmonicity',
    type: 'number',
    range: [0.1, 20],
    modulatable: true,
    description: 'Ratio of modulator to carrier frequency',
};

export const VOICE_KINDS = [
    'synth',
    'mono',
    'fm',
    'am',
    'pluck',
    'membrane',
    'metal',
    'noise',
] as const;
export type VoiceKind = (typeof VOICE_KINDS)[number];

export const VOICES: Record<
    VoiceKind,
    { readonly tone: string; readonly settings: readonly SettingSpec[]; readonly poly: boolean }
> = {
    synth: { tone: 'Synth', poly: true, settings: [pitch, volume, wave, env] },
    mono: {
        tone: 'MonoSynth',
        poly: true,
        settings: [
            pitch,
            volume,
            wave,
            env,
            {
                name: 'glide',
                tone: 'portamento',
                type: 'time',
                range: [0, 2],
                unit: 's',
                description: 'Portamento between notes',
            },
            {
                name: 'cutoff',
                tone: 'filterEnvelope.baseFrequency',
                type: 'number',
                range: HZ,
                unit: 'Hz',
                description: 'Filter envelope base frequency',
            },
            {
                name: 'sweep',
                tone: 'filterEnvelope.octaves',
                type: 'number',
                range: [0, 10],
                description: 'Octaves the filter envelope sweeps',
            },
        ],
    },
    fm: {
        tone: 'FMSynth',
        poly: true,
        settings: [
            pitch,
            volume,
            harmonicity,
            {
                name: 'index',
                tone: 'modulationIndex',
                type: 'number',
                range: [0, 100],
                modulatable: true,
                description: 'Modulation index',
            },
            env,
        ],
    },
    am: { tone: 'AMSynth', poly: true, settings: [pitch, volume, harmonicity, env] },
    pluck: {
        tone: 'PluckSynth',
        poly: false,
        settings: [
            pitch,
            volume,
            {
                name: 'damp',
                tone: 'dampening',
                type: 'number',
                range: HZ,
                unit: 'Hz',
                description: 'Dampening frequency',
            },
            {
                name: 'resonance',
                tone: 'resonance',
                type: 'number',
                range: [0, 1],
                description: 'How long the string rings',
            },
        ],
    },
    membrane: {
        tone: 'MembraneSynth',
        poly: true,
        settings: [
            pitch,
            volume,
            decay,
            {
                name: 'sweep',
                tone: 'pitchDecay',
                type: 'time',
                range: [0, 1],
                unit: 's',
                description: 'Pitch drop time',
            },
            octaves,
        ],
    },
    metal: {
        tone: 'MetalSynth',
        poly: false,
        settings: [
            pitch,
            volume,
            decay,
            harmonicity,
            {
                name: 'resonance',
                tone: 'resonance',
                type: 'number',
                range: HZ,
                unit: 'Hz',
                description: 'Resonance frequency',
            },
            octaves,
        ],
    },
    noise: {
        tone: 'NoiseSynth',
        poly: false,
        settings: [
            volume,
            {
                name: 'color',
                tone: 'noise.type',
                type: 'word',
                words: ['white', 'pink', 'brown'],
                description: 'Noise colour',
            },
            decay,
        ],
    },
};

/** Voices without pitch: notes played on them sound as plain hits. */
export const UNPITCHED_VOICES: readonly VoiceKind[] = ['noise'];

const wet: SettingSpec = {
    name: 'wet',
    tone: 'wet',
    type: 'number',
    range: [0, 1],
    modulatable: true,
    description: 'Wet/dry mix',
};
const feedback: SettingSpec = {
    name: 'feedback',
    tone: 'feedback',
    type: 'number',
    range: [0, 0.95],
    modulatable: true,
    description: 'How much is fed back; 1 and above runs away',
};
const delayTime: SettingSpec = {
    name: 'time',
    tone: 'delayTime',
    type: 'time',
    range: [0, 4],
    unit: 's',
    modulatable: true,
    description: 'Delay time',
};

export const EFFECT_KINDS = [
    'filter',
    'delay',
    'pingpong',
    'reverb',
    'distort',
    'crush',
    'chorus',
    'comb',
    'gain',
    'pan',
] as const;
export type EffectKind = (typeof EFFECT_KINDS)[number];

export interface EffectSpec {
    readonly tone: string;
    /** In positional order; `wet`, when present, is last and named by convention. */
    readonly args: readonly SettingSpec[];
    /** Breaks a feedback loop: a cycle through it is allowed. */
    readonly delays?: boolean;
    readonly description: string;
}

export const EFFECTS: Record<EffectKind, EffectSpec> = {
    filter: {
        tone: 'Filter',
        description: 'A lowpass, highpass, bandpass or notch filter',
        args: [
            {
                name: 'freq',
                tone: 'frequency',
                type: 'number',
                range: HZ,
                unit: 'Hz',
                modulatable: true,
                description: 'Cutoff frequency',
            },
            {
                name: 'q',
                tone: 'Q',
                type: 'number',
                range: [0.1, 30],
                modulatable: true,
                description: 'Resonance',
            },
        ],
    },
    delay: {
        tone: 'FeedbackDelay',
        delays: true,
        description: 'An echo',
        args: [delayTime, feedback, wet],
    },
    pingpong: {
        tone: 'PingPongDelay',
        delays: true,
        description: 'An echo bouncing left and right',
        args: [delayTime, feedback, wet],
    },
    reverb: {
        tone: 'Reverb',
        description: 'A room',
        args: [
            {
                name: 'decay',
                tone: 'decay',
                type: 'time',
                range: [0.1, 30],
                unit: 's',
                description: 'Reverb tail',
            },
            wet,
        ],
    },
    distort: {
        tone: 'Distortion',
        description: 'Waveshaping distortion',
        args: [
            {
                name: 'amount',
                type: 'number',
                range: [0, 1],
                tone: 'distortion',
                description: 'Drive',
            },
            wet,
        ],
    },
    crush: {
        tone: 'BitCrusher',
        description: 'Lowers the bit depth (an AudioWorklet)',
        args: [
            {
                name: 'bits',
                type: 'number',
                range: [1, 16],
                tone: 'bits',
                description: 'Bit depth',
            },
            wet,
        ],
    },
    chorus: {
        tone: 'Chorus',
        description: 'A shimmering doubled voice',
        args: [
            {
                name: 'rate',
                tone: 'frequency',
                type: 'number',
                range: [0.01, 20],
                unit: 'Hz',
                modulatable: true,
                description: 'Modulation rate',
            },
            {
                name: 'depth',
                type: 'number',
                range: [0, 1],
                tone: 'depth',
                description: 'Modulation depth',
            },
            wet,
        ],
    },
    comb: {
        tone: 'FeedbackCombFilter',
        delays: true,
        description: 'A resonant comb filter (an AudioWorklet)',
        args: [
            { ...delayTime, range: [0, 1] },
            { ...feedback, name: 'resonance', tone: 'resonance' },
        ],
    },
    gain: {
        tone: 'Volume',
        description: 'Changes the level',
        args: [
            {
                name: 'db',
                tone: 'volume',
                type: 'number',
                range: [-60, 12],
                unit: 'dB',
                modulatable: true,
                description: 'Gain',
            },
        ],
    },
    pan: {
        tone: 'Panner',
        description: 'Places the sound left or right',
        args: [
            {
                name: 'position',
                tone: 'pan',
                type: 'number',
                range: [-1, 1],
                modulatable: true,
                description: '-1 left, 1 right',
            },
        ],
    },
};

export const KNOB_SETTINGS: readonly SettingSpec[] = [
    { name: 'min', type: 'number', description: 'Lowest value' },
    { name: 'max', type: 'number', description: 'Highest value' },
    { name: 'default', type: 'number', description: 'Value at the start' },
    {
        name: 'curve',
        type: 'word',
        words: ['lin', 'log'],
        description: 'Slider response; log for frequencies',
    },
];

export const LFO_SETTINGS: readonly SettingSpec[] = [
    {
        name: 'rate',
        tone: 'frequency',
        type: 'time',
        range: [0.01, 50],
        unit: 'Hz',
        modulatable: true,
        description: 'Hz, or a musical time synced to the tempo',
    },
    {
        name: 'depth',
        type: 'number',
        range: [0, 20000],
        modulatable: true,
        description: 'Swings between -depth and +depth',
    },
    {
        name: 'shape',
        tone: 'type',
        type: 'word',
        words: ['sine', 'triangle', 'square', 'saw'],
        description: 'Waveform',
    },
];

/** Settings every knob must give. */
export const KNOB_REQUIRED = ['min', 'max'] as const;

export const TEMPO_RANGE: readonly [number, number] = [20, 300];
export const SWING_RANGE: readonly [number, number] = [0, 1];
export const MIX_CHANNELS = 8;

/**
 * The input a port names: `.3` → 3. The parser hands the port over as the
 * decimal it lexed (`0.3`), so the digits after the point are the input.
 */
export function portNumber(port: string | number): number {
    return Number(String(port).replace(/^0?\./, ''));
}
/** Note lengths `n/d` may use. */
export const DIVISIONS = [1, 2, 4, 8, 16, 32, 64] as const;
