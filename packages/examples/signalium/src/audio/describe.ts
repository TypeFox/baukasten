/**
 * Compiles a validated patch into a description of its Tone.js graph: plain
 * data, with no Tone in it. `realize` builds the description with Tone; tests
 * read it directly. See docs/language.md for what each construct means.
 */
import {
    isBinary,
    isChord,
    isControlRef,
    isEffect,
    isEnvelope,
    isGroup,
    isHit,
    isHold,
    isKnob,
    isLfo,
    isMixEndpoint,
    isNoteLit,
    isNumberLit,
    isOutEndpoint,
    isRefEndpoint,
    isTimeLit,
    isWord,
    type Effect,
    type Expr,
    type Patch,
    type Setting,
    type SettingValue,
    type Stage,
    type Step,
    type TimeLit,
} from '../language/generated/ast.js';
import {
    EFFECTS,
    UNPITCHED_VOICES,
    VOICES,
    portNumber,
    type SettingSpec,
} from '../language/model.js';

/** A Tone time: seconds, or a musical time such as `{ '16n': 3 }`. */
export type ToneTime = number | Readonly<Record<string, number>>;

export type NodeSpec =
    | {
          readonly id: string;
          readonly kind: 'instrument';
          readonly tone: string;
          readonly poly: boolean;
          readonly options: Options;
      }
    | {
          readonly id: string;
          readonly kind: 'effect';
          readonly tone: string;
          readonly options: Options;
          /** Chorus runs an LFO of its own that has to be started. */
          readonly starts: boolean;
      }
    /** A bus, or the sum of the mix. */
    | { readonly id: string; readonly kind: 'gain' }
    /** One input of the mix. */
    | { readonly id: string; readonly kind: 'channel' }
    /** The speakers, behind a limiter. */
    | { readonly id: string; readonly kind: 'out' }
    | { readonly id: string; readonly kind: 'analyser'; readonly tone: 'Waveform' | 'FFT' }
    /** A knob's value. */
    | { readonly id: string; readonly kind: 'signal'; readonly value: number }
    /** An lfo swinging between -1 and 1; a multiply node scales it by its depth. */
    | {
          readonly id: string;
          readonly kind: 'lfo';
          readonly frequency: number;
          readonly type: string;
      }
    /** Add, Subtract or Multiply, with `value` as its second operand unless cabled. */
    | {
          readonly id: string;
          readonly kind: 'math';
          readonly tone: 'Add' | 'Subtract' | 'Multiply';
          readonly value: number;
      };

export type Options = { readonly [key: string]: unknown };

/** A cable; with `param`, it drives that parameter of `to` instead of its input. */
export interface Cable {
    readonly from: string;
    readonly to: string;
    readonly param?: string;
}

/** One step of a sequence, or a rest (`null`), or a step split in parts. */
export type SeqEvent = Trigger | null | readonly SeqEvent[];

export interface Trigger {
    /** A note, a frequency, several (a chord), or nothing for an unpitched voice. */
    readonly notes?: string | number | readonly (string | number)[];
    readonly velocity: number;
    /** How long it sounds, in steps of its sequence. */
    readonly length: number;
}

export interface SequenceSpec {
    readonly id: string;
    readonly instrument: string;
    /** One step, as a Tone subdivision (`16n`, `8t`, `4n.`). */
    readonly subdivision: string;
    readonly events: readonly SeqEvent[];
}

/** A setting a knob sets by value, when it moves: it isn't a signal in Tone. */
export interface Watch {
    readonly knob: string;
    readonly node: string;
    readonly option: string;
}

export interface KnobSpec {
    readonly signal: string;
    readonly min: number;
    readonly max: number;
    readonly value: number;
}

export interface GraphDescription {
    readonly bpm: number;
    readonly swing: number;
    readonly nodes: readonly NodeSpec[];
    readonly cables: readonly Cable[];
    readonly sequences: readonly SequenceSpec[];
    readonly watches: readonly Watch[];
    /** By knob name. */
    readonly knobs: Readonly<Record<string, KnobSpec>>;
    /** Screen name to its analyser's id. */
    readonly screens: Readonly<Record<string, string>>;
}

const HIT_VELOCITY = 0.7;
const DEFAULT_PITCH = 'C3';

/** Seconds of a musical time at a tempo. */
function seconds(time: TimeLit, bpm: number): number {
    const factor = time.modifier === 't' ? 2 / 3 : time.modifier === '.' ? 1.5 : 1;
    return time.count * (4 / time.division) * factor * (60 / bpm);
}

/** A musical time as Tone writes it: `16n`, `8t`, `4n.`. */
export function subdivision(time: TimeLit): string {
    const suffix = time.modifier === 't' ? 't' : time.modifier === '.' ? 'n.' : 'n';
    return `${time.division}${suffix}`;
}

function toneTime(time: TimeLit): ToneTime {
    return { [subdivision(time)]: time.count };
}

/** The A4 = 440 frequency of a note such as `Eb3`. */
function noteHz(note: string): number {
    const steps: Record<string, number> = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 };
    const offset = steps[note[0]] + (note[1] === '#' ? 1 : note[1] === 'b' ? -1 : 0);
    return 440 * Math.pow(2, (offset + (Number(note[note.length - 1]) - 4) * 12) / 12);
}

/** Sets `value` at a dot path in a fresh copy of `options`. */
function withOption(options: Options, path: string, value: unknown): Options {
    const [head, ...rest] = path.split('.');
    if (rest.length === 0) return { ...options, [head]: value };
    const inner = (options[head] as Options | undefined) ?? {};
    return { ...options, [head]: withOption(inner, rest.join('.'), value) };
}

/** Tone's names for the language's words. */
const WORDS: Record<string, string> = { saw: 'sawtooth' };

export function describe(patch: Patch): GraphDescription {
    const bpm = patch.statements.find((statement) => statement.$type === 'Tempo')?.bpm ?? 120;
    const swing = patch.statements.find((statement) => statement.$type === 'Swing')?.amount ?? 0;
    const nodes: NodeSpec[] = [];
    const cables: Cable[] = [];
    const sequences: SequenceSpec[] = [];
    const watches: Watch[] = [];
    const knobs: Record<string, KnobSpec> = {};
    const screens: Record<string, string> = {};
    const ids = new Set<string>();
    let counter = 0;

    const add = (node: NodeSpec) => {
        if (ids.has(node.id)) return;
        ids.add(node.id);
        nodes.push(node);
    };
    const fresh = (prefix: string) => `${prefix}#${++counter}`;

    // ── Controls ──

    for (const statement of patch.statements) {
        if (isKnob(statement)) {
            const number = (name: string) => {
                const value = statement.settings.find((setting) => setting.name === name)?.value;
                return value && isNumberLit(value) ? value.value : undefined;
            };
            const min = number('min') ?? 0;
            const max = number('max') ?? 1;
            const value = number('default') ?? min;
            const signal = `knob:${statement.name}`;
            add({ id: signal, kind: 'signal', value });
            knobs[statement.name] = { signal, min, max, value };
        }
    }

    /** A constant, or the id of the node whose output is the expression's value. */
    type Compiled = { readonly constant: number } | { readonly node: string };

    const compile = (expr: Expr, unit?: string): Compiled => {
        if (isNumberLit(expr)) return { constant: expr.value };
        if (isNoteLit(expr)) return { constant: noteHz(expr.note) };
        if (isTimeLit(expr)) {
            const time = seconds(expr, bpm);
            return { constant: unit === 'Hz' ? 1 / time : time };
        }
        if (isControlRef(expr)) {
            const control = expr.control.ref;
            if (isKnob(control)) return { node: `knob:${control.name}` };
            if (isLfo(control)) return { node: lfo(control.name, control.settings) };
            return { constant: 0 };
        }
        if (isBinary(expr)) {
            let left = compile(expr.left, unit);
            let right = compile(expr.right, unit);
            if ('constant' in left && 'constant' in right) {
                const [a, b] = [left.constant, right.constant];
                return { constant: expr.op === '+' ? a + b : expr.op === '-' ? a - b : a * b };
            }
            if ('constant' in left) {
                if (expr.op === '-') {
                    // constant - node: negate the node, then add the constant.
                    const negated = math('Multiply', -1, (right as { node: string }).node);
                    return { node: math('Add', left.constant, negated) };
                }
                [left, right] = [right, left];
            }
            const tone = expr.op === '+' ? 'Add' : expr.op === '-' ? 'Subtract' : 'Multiply';
            const id = math(
                tone,
                'constant' in right ? right.constant : 0,
                (left as { node: string }).node,
            );
            if ('node' in right) cables.push({ from: right.node, to: id, param: SECOND[tone] });
            return { node: id };
        }
        return { constant: 0 };
    };

    const SECOND = { Add: 'addend', Subtract: 'subtrahend', Multiply: 'factor' } as const;

    function math(tone: 'Add' | 'Subtract' | 'Multiply', value: number, input: string): string {
        const id = fresh(tone.toLowerCase());
        add({ id, kind: 'math', tone, value });
        cables.push({ from: input, to: id });
        return id;
    }

    /** An lfo's output, scaled by its depth; built once per lfo. */
    function lfo(name: string, settings: readonly Setting[]): string {
        const out = `lfo:${name}:depth`;
        if (ids.has(out)) return out;
        const value = (setting: string) =>
            settings.find((candidate) => candidate.name === setting)?.value;
        const rate = value('rate');
        const shape = value('shape');
        const frequency =
            rate && !isEnvelope(rate) && !isWord(rate) ? compile(rate, 'Hz') : { constant: 1 };
        const source = `lfo:${name}`;
        add({
            id: source,
            kind: 'lfo',
            frequency: 'constant' in frequency ? frequency.constant : 1,
            type: shape && isWord(shape) ? (WORDS[shape.value] ?? shape.value) : 'sine',
        });
        const depth = value('depth');
        const scaled =
            depth && !isEnvelope(depth) && !isWord(depth) ? compile(depth) : { constant: 1 };
        ids.add(out);
        nodes.push({
            id: out,
            kind: 'math',
            tone: 'Multiply',
            value: 'constant' in scaled ? scaled.constant : 0,
        });
        cables.push({ from: source, to: out });
        if ('node' in scaled) cables.push({ from: scaled.node, to: out, param: 'factor' });
        return out;
    }

    /**
     * The options for a node's settings, wiring modulated ones as cables to
     * its parameters and knob-set ones as watches.
     */
    function options(
        id: string,
        values: readonly (readonly [SettingSpec | undefined, SettingValue | undefined])[],
    ) {
        let result: Options = {};
        for (const [spec, value] of values) {
            if (!spec?.tone || !value) continue;
            if (isEnvelope(value)) {
                result = withOption(result, spec.tone, {
                    attack: value.attack,
                    decay: value.decay,
                    sustain: value.sustain,
                    release: value.release,
                });
            } else if (isWord(value)) {
                result = withOption(result, spec.tone, WORDS[value.value] ?? value.value);
            } else if (isTimeLit(value) && spec.type === 'time' && spec.unit !== 'Hz') {
                result = withOption(result, spec.tone, toneTime(value));
            } else {
                const compiled = compile(value, spec.unit);
                if ('constant' in compiled) {
                    result = withOption(result, spec.tone, compiled.constant);
                } else if (spec.modulatable) {
                    cables.push({ from: compiled.node, to: id, param: spec.tone });
                } else if (isControlRef(value) && isKnob(value.control.ref)) {
                    const knob = knobs[value.control.ref.name];
                    result = withOption(result, spec.tone, knob?.value ?? 0);
                    watches.push({ knob: value.control.ref.name, node: id, option: spec.tone });
                }
            }
        }
        return result;
    }

    function effect(id: string, node: Effect) {
        const spec = EFFECTS[node.kind];
        const values = node.args.map(
            (arg, index) =>
                [
                    arg.name
                        ? spec.args.find((candidate) => candidate.name === arg.name)
                        : spec.args[index],
                    arg.value,
                ] as const,
        );
        let effectOptions = options(id, values);
        if (node.filter) effectOptions = { ...effectOptions, type: node.filter };
        add({
            id,
            kind: 'effect',
            tone: spec.tone,
            options: effectOptions,
            starts: node.kind === 'chorus',
        });
    }

    // ── Modules ──

    const pitches = new Map<string, string | number>();
    for (const statement of patch.statements) {
        if (statement.$type === 'Voice') {
            const spec = VOICES[statement.kind];
            const id = `voice:${statement.name}`;
            const values = statement.settings.map(
                (setting) =>
                    [
                        spec.settings.find((candidate) => candidate.name === setting.name),
                        setting.value,
                    ] as const,
            );
            add({
                id,
                kind: 'instrument',
                tone: spec.tone,
                poly: statement.poly,
                options: options(id, values),
            });
            const pitch = statement.settings.find((setting) => setting.name === 'pitch')?.value;
            pitches.set(
                statement.name,
                pitch && isNoteLit(pitch)
                    ? pitch.note
                    : pitch && isNumberLit(pitch)
                      ? pitch.value
                      : DEFAULT_PITCH,
            );
        } else if (statement.$type === 'Fx') {
            effect(`fx:${statement.name}`, statement.effect);
        } else if (statement.$type === 'Bus') {
            add({ id: `bus:${statement.name}`, kind: 'gain' });
        } else if (statement.$type === 'Lfo') {
            lfo(statement.name, statement.settings);
        }
    }

    // ── Cables ──

    /** The node a stage is: its id, or the seq it names. */
    const endpoint = (
        stage: Stage,
        asSource: boolean,
    ): { node: string } | { seq: string } | undefined => {
        if (isEffect(stage)) {
            const id = fresh(stage.kind);
            effect(id, stage);
            return { node: id };
        }
        if (isMixEndpoint(stage)) {
            add({ id: 'mix', kind: 'gain' });
            if (asSource || stage.port === undefined) return { node: 'mix' };
            const channel = `mix.${portNumber(stage.port)}`;
            add({ id: channel, kind: 'channel' });
            if (!cables.some((cable) => cable.from === channel && cable.to === 'mix')) {
                cables.push({ from: channel, to: 'mix' });
            }
            return { node: channel };
        }
        if (isOutEndpoint(stage)) {
            add({ id: 'out', kind: 'out' });
            return { node: 'out' };
        }
        if (!isRefEndpoint(stage) || !stage.target.ref) return undefined;
        const target = stage.target.ref;
        switch (target.$type) {
            case 'Seq':
                return { seq: target.name };
            case 'Voice':
                return { node: `voice:${target.name}` };
            case 'Fx':
                return { node: `fx:${target.name}` };
            case 'Bus':
                return { node: `bus:${target.name}` };
        }
        return undefined;
    };

    for (const statement of patch.statements) {
        if (statement.$type === 'Chain') {
            const stages = [statement.source, ...statement.stages];
            const ends = stages.map((stage, index) => endpoint(stage, index === 0));
            for (let index = 1; index < ends.length; index++) {
                const from = ends[index - 1];
                const to = ends[index];
                if (!from || !to || 'seq' in to) continue;
                if ('seq' in from) {
                    const seq = patch.statements.find(
                        (candidate) => candidate.$type === 'Seq' && candidate.name === from.seq,
                    );
                    const voice = to.node.replace(/^voice:/, '');
                    const declaration = patch.statements.find(
                        (candidate) => candidate.$type === 'Voice' && candidate.name === voice,
                    );
                    if (seq?.$type !== 'Seq' || declaration?.$type !== 'Voice') continue;
                    const unpitched = UNPITCHED_VOICES.includes(declaration.kind);
                    sequences.push({
                        id: `${seq.name}>${voice}`,
                        instrument: to.node,
                        subdivision: seq.every ? subdivision(seq.every) : '16n',
                        events: events(seq.steps, unpitched ? undefined : pitches.get(voice), 1),
                    });
                } else {
                    cables.push({ from: from.node, to: to.node });
                }
            }
        } else if (statement.$type === 'Screen') {
            const from = endpoint(statement.target, true);
            if (!from || 'seq' in from) continue;
            const id = `screen:${statement.name}`;
            add({ id, kind: 'analyser', tone: statement.kind === 'spectrum' ? 'FFT' : 'Waveform' });
            cables.push({ from: from.node, to: id });
            screens[statement.name] = id;
        }
    }

    return { bpm, swing, nodes, cables, sequences, watches, knobs, screens };
}

/**
 * A pattern's steps as sequence events. `scale` is a step's share of its
 * sequence's step: 1 at the top, 1/n inside a step split in n.
 */
function events(
    steps: readonly Step[],
    pitch: string | number | undefined,
    scale: number,
): SeqEvent[] {
    const result: SeqEvent[] = [];
    let last: { notes?: Trigger['notes']; velocity: number; length: number } | undefined;
    for (const step of steps) {
        if (isHit(step)) {
            last = { notes: pitch, velocity: step.accent ? 1 : HIT_VELOCITY, length: scale };
            result.push(last);
        } else if (isChord(step)) {
            const notes =
                pitch === undefined
                    ? undefined
                    : step.notes.length === 1
                      ? step.notes[0]
                      : step.notes;
            last = { notes, velocity: HIT_VELOCITY, length: scale };
            result.push(last);
        } else if (isHold(step)) {
            if (last) last.length += scale;
            result.push(null);
        } else if (isGroup(step)) {
            result.push(events(step.steps, pitch, scale / step.steps.length));
            last = undefined;
        } else {
            last = undefined;
            result.push(null);
        }
    }
    return result;
}
