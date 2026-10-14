import { AstUtils, type AstNode, type ValidationAcceptor, type ValidationChecks } from 'langium';
import * as ast from './generated/ast.js';
import {
    DIVISIONS,
    EFFECTS,
    KNOB_REQUIRED,
    KNOB_SETTINGS,
    LFO_SETTINGS,
    MIX_CHANNELS,
    SWING_RANGE,
    TEMPO_RANGE,
    UNPITCHED_VOICES,
    VOICES,
    portNumber,
    type SettingSpec,
} from './model.js';
import type { SignaliumServices } from './signalium-module.js';
import type { DiagnosticCode } from './validation/error-codes.js';

export function registerValidationChecks(services: SignaliumServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.SignaliumValidator;
    const checks: ValidationChecks<ast.SignaliumAstType> = {
        Patch: validator.checkPatch,
        Tempo: validator.checkTempo,
        Swing: validator.checkSwing,
        Knob: validator.checkKnob,
        Lfo: validator.checkLfo,
        Voice: validator.checkVoice,
        Seq: validator.checkSeq,
        Effect: validator.checkEffect,
        TimeLit: validator.checkTime,
        MixEndpoint: validator.checkMixEndpoint,
        RefEndpoint: validator.checkRefEndpoint,
        Screen: validator.checkScreen,
    };
    registry.register(checks, validator);
}

/** Reports a diagnostic with its code, and whatever data helps fix it. */
function report(
    accept: ValidationAcceptor,
    severity: 'error' | 'warning',
    code: DiagnosticCode,
    message: string,
    node: AstNode,
    extra: { property?: string; data?: Record<string, unknown> } = {},
) {
    accept(severity, message, {
        node,
        property: extra.property as never,
        data: { code, ...extra.data },
    });
}

// ─── Values ─────────────────────────────────────────────────────────────────

/** The patch's tempo, 120 when it sets none. */
function tempoOf(node: AstNode): number {
    const patch = AstUtils.getContainerOfType(node, ast.isPatch);
    return patch?.statements.find(ast.isTempo)?.bpm ?? 120;
}

/** A musical time in seconds at the patch's tempo. */
export function timeSeconds(time: ast.TimeLit, bpm: number): number {
    const beats = time.count * (4 / time.division);
    const factor = time.modifier === 't' ? 2 / 3 : time.modifier === '.' ? 1.5 : 1;
    return beats * factor * (60 / bpm);
}

const NOTE_OFFSETS: Record<string, number> = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 };

/** A note's frequency in Hz (A4 = 440). */
export function noteHz(note: string): number {
    const offset = NOTE_OFFSETS[note[0]] + (note[1] === '#' ? 1 : note[1] === 'b' ? -1 : 0);
    const octave = Number(note[note.length - 1]);
    return 440 * Math.pow(2, (offset + (octave - 4) * 12) / 12);
}

type Interval = readonly [number, number];

/** A setting's constant value, if it has one, in the setting's unit. */
function constantOf(
    spec: SettingSpec | undefined,
    expr: ast.Expr,
    bpm: number,
): number | undefined {
    const range = intervalOf(spec, expr, bpm, new Set());
    return range && range[0] === range[1] && !hasControl(expr) ? range[0] : undefined;
}

function settingNumber(settings: readonly ast.Setting[], name: string): number | undefined {
    const value = settings.find((setting) => setting.name === name)?.value;
    return ast.isNumberLit(value) ? value.value : undefined;
}

/**
 * The values an expression can take, worked out from the knobs' ranges and
 * the lfos' depths; undefined when a part of it is unknown.
 */
function intervalOf(
    spec: SettingSpec | undefined,
    expr: ast.Expr,
    bpm: number,
    seen: Set<AstNode>,
): Interval | undefined {
    if (ast.isNumberLit(expr)) return [expr.value, expr.value];
    if (ast.isNoteLit(expr)) {
        const hz = noteHz(expr.note);
        return [hz, hz];
    }
    if (ast.isTimeLit(expr)) {
        const seconds = timeSeconds(expr, bpm);
        const value = spec?.unit === 'Hz' ? 1 / seconds : seconds;
        return [value, value];
    }
    if (ast.isControlRef(expr)) {
        const control = expr.control.ref;
        if (!control || seen.has(control)) return undefined;
        if (ast.isKnob(control)) {
            const min = settingNumber(control.settings, 'min');
            const max = settingNumber(control.settings, 'max');
            return min === undefined || max === undefined ? undefined : [min, max];
        }
        const depth = control.settings.find((setting) => setting.name === 'depth')?.value;
        if (!depth || !isExpr(depth)) return undefined;
        const range = intervalOf(undefined, depth, bpm, new Set([...seen, control]));
        if (!range) return undefined;
        const reach = Math.max(Math.abs(range[0]), Math.abs(range[1]));
        return [-reach, reach];
    }
    if (ast.isBinary(expr)) {
        const left = intervalOf(spec, expr.left, bpm, seen);
        const right = intervalOf(spec, expr.right, bpm, seen);
        if (!left || !right) return undefined;
        if (expr.op === '+') return [left[0] + right[0], left[1] + right[1]];
        if (expr.op === '-') return [left[0] - right[1], left[1] - right[0]];
        const products = [
            left[0] * right[0],
            left[0] * right[1],
            left[1] * right[0],
            left[1] * right[1],
        ];
        return [Math.min(...products), Math.max(...products)];
    }
    return undefined;
}

function isExpr(value: ast.SettingValue): value is ast.Expr {
    return !ast.isEnvelope(value) && !ast.isWord(value);
}

function hasControl(expr: ast.Expr | undefined): boolean {
    return !!expr && AstUtils.streamAst(expr).some(ast.isControlRef);
}

const format = (value: number) => String(Math.round(value * 1000) / 1000);

// ─── Cables ─────────────────────────────────────────────────────────────────

/** What travels out of (or into) a chain stage. */
type StageKind = 'pattern' | 'voice' | 'audio' | 'control' | 'out' | 'unknown';

function kindOf(stage: ast.Stage): StageKind {
    if (ast.isEffect(stage) || ast.isMixEndpoint(stage)) return 'audio';
    if (ast.isOutEndpoint(stage)) return 'out';
    const target = stage.target.ref;
    if (!target) return 'unknown';
    if (ast.isSeq(target)) return 'pattern';
    if (ast.isVoice(target)) return 'voice';
    if (ast.isKnob(target) || ast.isLfo(target)) return 'control';
    return 'audio';
}

function stageName(stage: ast.Stage): string {
    if (ast.isEffect(stage)) return stage.kind;
    if (ast.isMixEndpoint(stage))
        return stage.port === undefined ? 'mix' : `mix.${portNumber(stage.port)}`;
    if (ast.isOutEndpoint(stage)) return 'out';
    return stage.target.$refText;
}

/** A node of the audio graph: a declaration, an inline effect, mix or out. */
function graphNode(stage: ast.Stage): AstNode | 'mix' | 'out' | undefined {
    if (ast.isEffect(stage)) return stage;
    if (ast.isMixEndpoint(stage)) return 'mix';
    if (ast.isOutEndpoint(stage)) return 'out';
    return stage.target.ref;
}

function delays(node: AstNode | 'mix' | 'out'): boolean {
    if (typeof node === 'string') return false;
    const effect = ast.isFx(node) ? node.effect : ast.isEffect(node) ? node : undefined;
    return !!effect && !!EFFECTS[effect.kind].delays;
}

function hasNotes(steps: readonly ast.Step[]): boolean {
    return steps.some((step) => ast.isChord(step) || (ast.isGroup(step) && hasNotes(step.steps)));
}

function hasChord(steps: readonly ast.Step[]): boolean {
    return steps.some(
        (step) =>
            (ast.isChord(step) && step.notes.length > 1) ||
            (ast.isGroup(step) && hasChord(step.steps)),
    );
}

function plays(steps: readonly ast.Step[]): boolean {
    return steps.some(
        (step) => ast.isHit(step) || ast.isChord(step) || (ast.isGroup(step) && plays(step.steps)),
    );
}

export class SignaliumValidator {
    // ─── Settings ───────────────────────────────────────────────────────────

    /** Checks a block of settings against what its owner accepts. */
    private checkSettings(
        settings: readonly ast.Setting[],
        specs: readonly SettingSpec[],
        owner: string,
        accept: ValidationAcceptor,
    ) {
        const seen = new Set<string>();
        for (const setting of settings) {
            if (seen.has(setting.name)) {
                report(
                    accept,
                    'error',
                    'duplicate-name',
                    `'${setting.name}' is set twice.`,
                    setting,
                    {
                        property: 'name',
                    },
                );
            }
            seen.add(setting.name);
            const spec = specs.find((candidate) => candidate.name === setting.name);
            if (!spec) {
                report(
                    accept,
                    'error',
                    'unknown-setting',
                    `${owner} has no '${setting.name}'.`,
                    setting,
                    {
                        property: 'name',
                        data: { accepted: specs.map((candidate) => candidate.name) },
                    },
                );
                continue;
            }
            this.checkValue(spec, setting.value, owner, setting, accept);
        }
    }

    /** Checks one value against its setting: kind, modulation and range. */
    private checkValue(
        spec: SettingSpec,
        value: ast.SettingValue,
        owner: string,
        node: AstNode,
        accept: ValidationAcceptor,
    ) {
        if (!value) return;
        if (spec.type === 'envelope') {
            if (!ast.isEnvelope(value)) {
                report(
                    accept,
                    'error',
                    'unknown-setting',
                    `'${spec.name}' takes [attack decay sustain release].`,
                    node,
                );
                return;
            }
            for (const [part, max] of [
                ['attack', Infinity],
                ['decay', Infinity],
                ['sustain', 1],
                ['release', Infinity],
            ] as const) {
                const number = value[part];
                if (number < 0 || number > max) {
                    report(
                        accept,
                        'error',
                        'out-of-range',
                        `The envelope's ${part} must be ${max === 1 ? '0 to 1' : '0 or more seconds'}; ${format(number)} isn't.`,
                        value,
                        { property: part, data: { range: [0, max === Infinity ? null : max] } },
                    );
                }
            }
            return;
        }
        if (spec.type === 'word') {
            if (!ast.isWord(value) || !spec.words?.includes(value.value)) {
                const given = ast.isWord(value)
                    ? `'${value.value}' isn't a ${spec.name}`
                    : `'${spec.name}' takes a word`;
                report(
                    accept,
                    'error',
                    'unknown-setting',
                    `${given}; use ${spec.words?.join(', ')}.`,
                    node,
                    {
                        data: { accepted: spec.words },
                    },
                );
            }
            return;
        }
        if (!isExpr(value)) {
            report(
                accept,
                'error',
                'unknown-setting',
                `'${spec.name}' takes a number, not ${ast.isWord(value) ? `'${value.value}'` : 'an envelope'}.`,
                node,
            );
            return;
        }
        this.checkExpr(spec, value, owner, accept);
    }

    private checkExpr(
        spec: SettingSpec,
        expr: ast.Expr | undefined,
        owner: string,
        accept: ValidationAcceptor,
    ) {
        // A parse error can leave the value out; the parser has reported it.
        if (!expr) return;
        const single = ast.isControlRef(expr) && ast.isKnob(expr.control.ref);
        if (hasControl(expr) && !single && !spec.modulatable) {
            report(
                accept,
                'error',
                'not-modulatable',
                `${owner} ${spec.name} takes a number or one knob, not ${ast.isControlRef(expr) ? 'an lfo' : 'an expression'}.`,
                expr,
            );
            return;
        }
        if (ast.isNoteLit(expr) && spec.type !== 'pitch') {
            report(
                accept,
                'error',
                'unknown-setting',
                `'${spec.name}' takes a number, not a note.`,
                expr,
            );
            return;
        }
        if (!spec.range || ast.isNoteLit(expr)) return;
        const bpm = tempoOf(expr);
        const [min, max] = spec.range;
        const unit = spec.unit ? ` ${spec.unit}` : '';
        const constant = constantOf(spec, expr, bpm);
        if (constant !== undefined) {
            if (constant < min || constant > max) {
                report(
                    accept,
                    'error',
                    'out-of-range',
                    `${owner} ${spec.name} must be ${format(min)} to ${format(max)}${unit}; ${format(constant)} is too ${constant < min ? 'low' : 'high'}.`,
                    expr,
                    { data: { range: spec.range, value: constant } },
                );
            }
            return;
        }
        const reach = intervalOf(spec, expr, bpm, new Set());
        if (reach && (reach[0] < min || reach[1] > max)) {
            report(
                accept,
                'warning',
                'range-may-exceed',
                `${expr.$cstNode?.text ?? 'This'} can reach ${format(reach[0])} to ${format(reach[1])}${unit}; ${owner} ${spec.name} is clamped to ${format(min)}–${format(max)}.`,
                expr,
                { data: { range: spec.range, reach } },
            );
        }
    }

    // ─── Declarations ───────────────────────────────────────────────────────

    checkTempo = (tempo: ast.Tempo, accept: ValidationAcceptor) => {
        const [min, max] = TEMPO_RANGE;
        if (tempo.bpm < min || tempo.bpm > max) {
            report(
                accept,
                'error',
                'out-of-range',
                `The tempo must be ${min} to ${max} bpm.`,
                tempo,
                {
                    property: 'bpm',
                    data: { range: TEMPO_RANGE },
                },
            );
        }
    };

    checkSwing = (swing: ast.Swing, accept: ValidationAcceptor) => {
        if (swing.amount < SWING_RANGE[0] || swing.amount > SWING_RANGE[1]) {
            report(accept, 'error', 'out-of-range', 'Swing must be 0 to 1.', swing, {
                property: 'amount',
                data: { range: SWING_RANGE },
            });
        }
    };

    checkKnob = (knob: ast.Knob, accept: ValidationAcceptor) => {
        this.checkSettings(knob.settings, KNOB_SETTINGS, `The knob '${knob.name}'`, accept);
        for (const name of KNOB_REQUIRED) {
            if (!knob.settings.some((setting) => setting.name === name)) {
                report(
                    accept,
                    'error',
                    'missing-setting',
                    `The knob '${knob.name}' needs a ${name}.`,
                    knob,
                    {
                        property: 'name',
                    },
                );
            }
        }
        for (const setting of knob.settings) {
            if (isExpr(setting.value) && hasControl(setting.value)) {
                report(
                    accept,
                    'error',
                    'not-modulatable',
                    `A knob's ${setting.name} takes a number.`,
                    setting.value,
                );
            }
        }
        const min = settingNumber(knob.settings, 'min');
        const max = settingNumber(knob.settings, 'max');
        const fallback = settingNumber(knob.settings, 'default');
        if (min !== undefined && max !== undefined && min >= max) {
            report(
                accept,
                'error',
                'out-of-range',
                `The knob '${knob.name}' needs min below max.`,
                knob,
                {
                    property: 'name',
                },
            );
        } else if (
            min !== undefined &&
            max !== undefined &&
            fallback !== undefined &&
            (fallback < min || fallback > max)
        ) {
            const setting = knob.settings.find((candidate) => candidate.name === 'default')!;
            report(
                accept,
                'error',
                'out-of-range',
                `The default must be between ${format(min)} and ${format(max)}.`,
                setting.value,
                {
                    data: { range: [min, max], value: fallback },
                },
            );
        }
    };

    checkLfo = (lfo: ast.Lfo, accept: ValidationAcceptor) => {
        this.checkSettings(lfo.settings, LFO_SETTINGS, `The lfo '${lfo.name}'`, accept);
    };

    checkVoice = (voice: ast.Voice, accept: ValidationAcceptor) => {
        const spec = VOICES[voice.kind];
        // A kind that didn't parse: the parser has already said so.
        if (!spec) return;
        if (voice.poly && !spec.poly) {
            report(
                accept,
                'error',
                'poly-not-supported',
                `A ${voice.kind} voice can't be poly.`,
                voice,
                {
                    property: 'poly',
                },
            );
        }
        this.checkSettings(voice.settings, spec.settings, `A ${voice.kind} voice`, accept);
    };

    checkSeq = (seq: ast.Seq, accept: ValidationAcceptor) => {
        if (!plays(seq.steps)) {
            report(accept, 'error', 'empty-seq', `'${seq.name}' never plays.`, seq, {
                property: 'name',
            });
        }
    };

    checkEffect = (effect: ast.Effect, accept: ValidationAcceptor) => {
        const spec = EFFECTS[effect.kind];
        if (!spec) return;
        const owner = `The ${effect.kind}`;
        if (effect.kind === 'filter' && !effect.filter) {
            report(
                accept,
                'error',
                'unknown-setting',
                'Say which filter: lowpass, highpass, bandpass or notch.',
                effect,
                {
                    property: 'kind',
                },
            );
        }
        if (effect.kind !== 'filter' && effect.filter) {
            report(
                accept,
                'error',
                'unknown-setting',
                `A ${effect.kind} has no filter type.`,
                effect,
                {
                    property: 'filter',
                },
            );
        }
        const given = new Set<string>();
        effect.args.forEach((arg, index) => {
            const argSpec = arg.name
                ? spec.args.find((candidate) => candidate.name === arg.name)
                : spec.args[index];
            if (!argSpec) {
                const accepted = spec.args.map((candidate) => candidate.name);
                report(
                    accept,
                    'error',
                    'unknown-setting',
                    arg.name
                        ? `${owner} has no '${arg.name}'; it takes ${accepted.join(', ')}.`
                        : `${owner} takes ${accepted.length} argument${accepted.length === 1 ? '' : 's'}: ${accepted.join(', ')}.`,
                    arg,
                    { data: { accepted } },
                );
                return;
            }
            if (given.has(argSpec.name)) {
                report(accept, 'error', 'duplicate-name', `'${argSpec.name}' is given twice.`, arg);
            }
            given.add(argSpec.name);
            this.checkExpr(argSpec, arg.value, owner, accept);
        });
    };

    checkTime = (time: ast.TimeLit, accept: ValidationAcceptor) => {
        if (time.count === 0 || !(DIVISIONS as readonly number[]).includes(time.division)) {
            report(
                accept,
                'error',
                'bad-time',
                `${time.count}/${time.division} isn't a note length; use 1/1 to 1/64${time.division === 3 || time.division === 6 || time.division === 12 ? ', and 1/4t for triplets' : ''}.`,
                time,
            );
        }
    };

    checkMixEndpoint = (endpoint: ast.MixEndpoint, accept: ValidationAcceptor) => {
        const channel = endpoint.port === undefined ? undefined : portNumber(endpoint.port);
        if (
            channel !== undefined &&
            (!Number.isInteger(channel) || channel < 1 || channel > MIX_CHANNELS)
        ) {
            report(
                accept,
                'error',
                'unknown-port',
                `mix has inputs 1 to ${MIX_CHANNELS}; there is no mix.${channel}.`,
                endpoint,
                { property: 'port', data: { ports: MIX_CHANNELS } },
            );
        }
    };

    checkRefEndpoint = (endpoint: ast.RefEndpoint, accept: ValidationAcceptor) => {
        if (endpoint.port !== undefined && endpoint.target.ref) {
            report(
                accept,
                'error',
                'unknown-port',
                `'${endpoint.target.$refText}' has no numbered inputs; only mix does.`,
                endpoint,
                { property: 'port' },
            );
        }
    };

    checkScreen = (screen: ast.Screen, accept: ValidationAcceptor) => {
        const kind = kindOf(screen.target);
        if (kind === 'pattern') {
            report(
                accept,
                'error',
                'pattern-into-audio',
                `A screen shows sound; '${stageName(screen.target)}' is a pattern.`,
                screen.target,
            );
        } else if (kind === 'control') {
            report(
                accept,
                'error',
                'control-on-cable',
                `A screen shows sound; '${stageName(screen.target)}' is a control.`,
                screen.target,
            );
        }
    };

    // ─── The whole patch ────────────────────────────────────────────────────

    checkPatch = (patch: ast.Patch, accept: ValidationAcceptor) => {
        this.checkNames(patch, accept);
        for (const type of [ast.isTempo, ast.isSwing] as const) {
            patch.statements
                .filter(type)
                .slice(1)
                .forEach((statement) =>
                    report(
                        accept,
                        'error',
                        'tempo-twice',
                        `The ${statement.$type.toLowerCase()} is already set.`,
                        statement,
                    ),
                );
        }
        for (const chain of patch.statements.filter(ast.isChain)) this.checkChain(chain, accept);
        this.checkGraph(patch, accept);
    };

    private checkNames(patch: ast.Patch, accept: ValidationAcceptor) {
        const names = new Map<string, AstNode>();
        for (const statement of patch.statements) {
            if (!('name' in statement) || typeof statement.name !== 'string') continue;
            const first = names.get(statement.name);
            if (first) {
                const line = (first.$cstNode?.range.start.line ?? 0) + 1;
                report(
                    accept,
                    'error',
                    'duplicate-name',
                    `'${statement.name}' is already a ${first.$type.toLowerCase()} (line ${line}).`,
                    statement,
                    {
                        property: 'name',
                    },
                );
            } else {
                names.set(statement.name, statement);
            }
        }
    }

    private checkChain(chain: ast.Chain, accept: ValidationAcceptor) {
        const stages: ast.Stage[] = [chain.source, ...chain.stages];
        stages.forEach((stage, index) => {
            const kind = kindOf(stage);
            if (kind === 'control') {
                report(
                    accept,
                    'error',
                    'control-on-cable',
                    `'${stageName(stage)}' is a ${ast.isRefEndpoint(stage) && ast.isKnob(stage.target.ref) ? 'knob' : 'lfo'}: use it in a setting, e.g. filter lowpass(${stageName(stage)}).`,
                    stage,
                );
            }
            if (ast.isMixEndpoint(stage) && stage.port === undefined && index > 0) {
                report(
                    accept,
                    'error',
                    'unknown-port',
                    `Cable into one of mix's inputs: mix.1 to mix.${MIX_CHANNELS}.`,
                    stage,
                    {
                        data: { ports: MIX_CHANNELS },
                    },
                );
            }
            if (ast.isMixEndpoint(stage) && stage.port !== undefined && index === 0) {
                report(
                    accept,
                    'error',
                    'unknown-port',
                    `${stageName(stage)} is an input; to take the mix's sum, start the chain with mix.`,
                    stage,
                );
            }
            if (kind === 'pattern' && index > 0) {
                report(
                    accept,
                    'error',
                    'pattern-into-audio',
                    `'${stageName(stage)}' is a pattern; a pattern can only start a chain.`,
                    stage,
                );
            }
            if (index === 0) return;
            const previous = stages[index - 1];
            const before = kindOf(previous);
            if (before === 'out') {
                report(accept, 'error', 'after-out', 'Nothing can follow out.', stage);
            } else if (
                before === 'pattern' &&
                kind !== 'voice' &&
                kind !== 'unknown' &&
                kind !== 'control' &&
                kind !== 'pattern'
            ) {
                report(
                    accept,
                    'error',
                    'pattern-into-audio',
                    `A pattern can't patch into ${ast.isEffect(stage) ? 'an effect' : `'${stageName(stage)}'`}: put a voice between '${stageName(previous)}' and ${stageName(stage)}.`,
                    stage,
                );
            } else if ((before === 'audio' || before === 'voice') && kind === 'voice') {
                report(
                    accept,
                    'error',
                    'audio-into-voice',
                    `'${stageName(stage)}' is a voice; it plays patterns and can't take audio.`,
                    stage,
                );
            }
            if (
                before === 'pattern' &&
                kind === 'voice' &&
                ast.isRefEndpoint(previous) &&
                ast.isRefEndpoint(stage)
            ) {
                const seq = previous.target.ref as ast.Seq;
                const voice = stage.target.ref as ast.Voice;
                if (hasChord(seq.steps) && !voice.poly) {
                    report(
                        accept,
                        'error',
                        'chord-needs-poly',
                        `'${voice.name}' plays one note at a time; make it 'poly ${voice.kind}' or remove the chords from '${seq.name}'.`,
                        stage,
                    );
                }
                if (hasNotes(seq.steps) && UNPITCHED_VOICES.includes(voice.kind)) {
                    report(
                        accept,
                        'warning',
                        'pitch-ignored',
                        `A ${voice.kind} voice has no pitch; the notes of '${seq.name}' play as hits.`,
                        stage,
                    );
                }
            }
        });
    }

    /** Cycles, sound that never reaches out, and declarations nothing uses. */
    private checkGraph(patch: ast.Patch, accept: ValidationAcceptor) {
        type Node = AstNode | 'mix' | 'out';
        const edges = new Map<Node, Set<Node>>();
        const edgeChains = new Map<Node, Map<Node, ast.Chain>>();
        for (const chain of patch.statements.filter(ast.isChain)) {
            const stages: ast.Stage[] = [chain.source, ...chain.stages];
            for (let index = 1; index < stages.length; index++) {
                const from = graphNode(stages[index - 1]);
                const to = graphNode(stages[index]);
                const fromKind = kindOf(stages[index - 1]);
                if (!from || !to || fromKind === 'pattern' || fromKind === 'control') continue;
                if (!edges.has(from)) edges.set(from, new Set());
                edges.get(from)!.add(to);
                if (!edgeChains.has(from)) edgeChains.set(from, new Map());
                edgeChains.get(from)!.set(to, chain);
            }
        }

        // A loop is fine only through something that delays.
        const reported = new Set<ast.Chain>();
        const visiting = new Set<Node>();
        const done = new Set<Node>();
        const walk = (node: Node, path: Node[]) => {
            if (delays(node)) return;
            visiting.add(node);
            for (const next of edges.get(node) ?? []) {
                if (visiting.has(next)) {
                    const chain = edgeChains.get(node)!.get(next)!;
                    if (!reported.has(chain)) {
                        reported.add(chain);
                        const loop = [...path.slice(path.indexOf(next)), node, next]
                            .map(nameOf)
                            .join(' → ');
                        report(
                            accept,
                            'error',
                            'cycle-without-delay',
                            `${loop} forms a loop with no delay; Web Audio would mute it. Put a delay, pingpong or comb in the loop.`,
                            chain,
                        );
                    }
                } else if (!done.has(next)) {
                    walk(next, [...path, node]);
                }
            }
            visiting.delete(node);
            done.add(node);
        };
        for (const node of edges.keys()) if (!done.has(node)) walk(node, []);

        // What reaches out.
        const heard = new Set<Node>(['out']);
        let grew = true;
        while (grew) {
            grew = false;
            for (const [from, targets] of edges) {
                if (!heard.has(from) && [...targets].some((target) => heard.has(target))) {
                    heard.add(from);
                    grew = true;
                }
            }
        }
        for (const statement of patch.statements) {
            if (
                (ast.isVoice(statement) || ast.isFx(statement) || ast.isBus(statement)) &&
                edges.has(statement) &&
                !heard.has(statement)
            ) {
                report(
                    accept,
                    'warning',
                    'silent',
                    `'${statement.name}' never reaches out, so it can't be heard.`,
                    statement,
                    {
                        property: 'name',
                    },
                );
            }
        }
        const voicesPlayed = new Set<AstNode>();
        for (const chain of patch.statements.filter(ast.isChain)) {
            const stages: ast.Stage[] = [chain.source, ...chain.stages];
            stages.forEach((stage, index) => {
                if (
                    index > 0 &&
                    kindOf(stages[index - 1]) === 'pattern' &&
                    ast.isRefEndpoint(stage) &&
                    stage.target.ref
                ) {
                    voicesPlayed.add(stage.target.ref);
                }
            });
        }
        for (const statement of patch.statements) {
            if (ast.isVoice(statement) && !voicesPlayed.has(statement) && !edges.has(statement)) {
                report(
                    accept,
                    'warning',
                    'unused',
                    `The voice '${statement.name}' isn't played or cabled.`,
                    statement,
                    { property: 'name' },
                );
            }
        }

        // Seqs, knobs and lfos nothing refers to.
        const used = new Set<AstNode>();
        for (const node of AstUtils.streamAst(patch)) {
            if (ast.isRefEndpoint(node) && node.target.ref) used.add(node.target.ref);
            if (ast.isControlRef(node) && node.control.ref) used.add(node.control.ref);
        }
        for (const statement of patch.statements) {
            if (
                (ast.isSeq(statement) || ast.isKnob(statement) || ast.isLfo(statement)) &&
                !used.has(statement)
            ) {
                const what = ast.isSeq(statement)
                    ? 'pattern'
                    : ast.isKnob(statement)
                      ? 'knob'
                      : 'lfo';
                report(
                    accept,
                    'warning',
                    'unused',
                    `The ${what} '${statement.name}' isn't used.`,
                    statement,
                    { property: 'name' },
                );
            }
        }

        function nameOf(node: Node): string {
            if (typeof node === 'string') return node;
            if (ast.isEffect(node)) return node.kind;
            return (node as { name?: string }).name ?? node.$type;
        }
    }
}
