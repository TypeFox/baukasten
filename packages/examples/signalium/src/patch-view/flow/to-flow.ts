import type { Edge, Node } from '@xyflow/react';
import { Position } from '@xyflow/react';
import {
    isBinary,
    isChord,
    isControlRef,
    isEffect,
    isEnvelope,
    isGroup,
    isHit,
    isHold,
    isMixEndpoint,
    isNoteLit,
    isNumberLit,
    isOutEndpoint,
    isRefEndpoint,
    isSeq,
    isTimeLit,
    isWord,
    type Effect,
    type Expr,
    type Patch,
    type Setting,
    type SettingValue,
    type Stage,
    type Step,
} from '../../language/generated/ast.js';
import { EFFECTS } from '../../language/model.js';

/** What a sample window looks like on a node that draws a signal. */
export interface SampleWindow {
    readonly times: number[];
    readonly values: number[];
    /** Index of the sample at the playhead, within this window. */
    readonly currentIndex?: number;
}

/** What a module node shows: its kind, its settings, and its sockets. */
export interface ModuleData extends Record<string, unknown> {
    readonly name: string;
    readonly kind: 'pattern' | 'voice' | 'effect' | 'bus' | 'mix' | 'out' | 'lfo';
    /** The kind within the kind: `membrane`, `filter lowpass`, … */
    readonly detail?: string;
    /** Settings as label and value, in the order written. */
    readonly facts: readonly (readonly [string, string])[];
    /** Input sockets, by id; `in` for a single one. */
    readonly inputs: readonly string[];
    readonly output: boolean;
    /** Whether a knob or lfo sets one of its settings. */
    readonly modulated: boolean;
    /** For a pattern: one cell per step. */
    readonly steps?: readonly StepCell[];
}

/** One step of a pattern, as drawn. */
export type StepCell = 'hit' | 'accent' | 'rest' | 'hold' | 'note' | 'chord' | 'group';

export interface KnobData extends Record<string, unknown> {
    readonly name: string;
    readonly min: number;
    readonly max: number;
    readonly default: number;
    readonly value?: number;
    readonly onChange?: (id: string, value: number) => void;
}

export interface ScreenData extends Record<string, unknown> {
    readonly name: string;
    readonly spectrum: boolean;
    readonly samples?: SampleWindow;
}

export type ModuleNode = Node<ModuleData, 'module'>;
export type KnobNode = Node<KnobData, 'knob'>;
export type ScreenNode = Node<ScreenData, 'screen'>;
export type PatchNode = ModuleNode | KnobNode | ScreenNode;

export interface PatchFlow {
    readonly nodes: PatchNode[];
    readonly edges: Edge[];
    /** Where each node's module is written, by node id (0-based). */
    readonly positions?: Readonly<Record<string, SourcePosition>>;
}

/** A place in the source text. */
export interface SourcePosition {
    readonly line: number;
    readonly character: number;
}

/** Where an AST node starts, from the text regions the language server sends. */
function startOf(node: unknown): SourcePosition | undefined {
    return (node as { $textRegion?: { range?: { start: SourcePosition } } } | undefined)
        ?.$textRegion?.range?.start;
}

/** The size each kind of node is laid out at; the cards are drawn to fit. */
export const NODE_SIZES = {
    module: { width: 220, height: 150 },
    knob: { width: 220, height: 110 },
    screen: { width: 300, height: 200 },
} as const;

/** Socket ids. */
export const OUTPUT = 'out';
export const INPUT = 'in';
/** Where a knob or lfo's cable arrives: the top of a module. */
export const MODULATION = 'mod';

function base<T extends PatchNode['type']>(type: T, id: string) {
    return {
        id,
        type,
        // ELK places every node; this is only where it starts.
        position: { x: 0, y: 0 },
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        draggable: true,
        ...NODE_SIZES[type],
    };
}

/** An expression as written, for a node's facts. */
function exprText(expr: Expr): string {
    if (isNumberLit(expr)) return String(expr.value);
    if (isNoteLit(expr)) return expr.note;
    if (isTimeLit(expr)) return `${expr.count}/${expr.division}${expr.modifier ?? ''}`;
    // The view gets a serialized AST: a reference carries its target, not its text.
    if (isControlRef(expr)) return expr.control.ref?.name ?? expr.control.$refText ?? '?';
    if (isBinary(expr)) return `${exprText(expr.left)} ${expr.op} ${exprText(expr.right)}`;
    return '?';
}

function valueText(value: SettingValue | undefined): string {
    if (!value) return '?';
    if (isEnvelope(value))
        return `[${value.attack} ${value.decay} ${value.sustain} ${value.release}]`;
    if (isWord(value)) return value.value;
    return exprText(value);
}

const facts = (settings: readonly Setting[]) =>
    settings.map((setting) => [setting.name, valueText(setting.value)] as const);

/** An effect's arguments by name, positional ones named from the model. */
function effectFacts(effect: Effect) {
    const specs = EFFECTS[effect.kind].args;
    return effect.args.map(
        (arg, index) =>
            [arg.name ?? specs[index]?.name ?? `#${index + 1}`, exprText(arg.value)] as const,
    );
}

function cell(step: Step): StepCell {
    if (isHit(step)) return step.accent ? 'accent' : 'hit';
    if (isHold(step)) return 'hold';
    if (isChord(step)) return step.notes.length > 1 ? 'chord' : 'note';
    if (isGroup(step)) return 'group';
    return 'rest';
}

/** The controls an expression or setting list refers to, by name. */
function controlsIn(values: readonly (SettingValue | undefined)[]): string[] {
    const names = new Set<string>();
    const visit = (value: SettingValue | undefined) => {
        if (!value || isEnvelope(value) || isWord(value)) return;
        if (isControlRef(value) && value.control.ref) names.add(value.control.ref.name);
        if (isBinary(value)) {
            visit(value.left);
            visit(value.right);
        }
    };
    values.forEach(visit);
    return [...names];
}

/** A patch as React Flow nodes and edges, before layout. */
export function toFlow(patch: Patch): PatchFlow {
    const nodes: PatchNode[] = [];
    const edges: Edge[] = [];
    const ids = new Set<string>();
    const mixInputs = new Set<string>();
    let usesMix = false;
    let usesOut = false;
    /** A screen on out needs a socket to tap from. */
    let outTapped = false;
    let inlineCount = 0;

    const positions: Record<string, SourcePosition> = {};
    for (const statement of patch.statements) {
        const at = startOf(statement);
        if (at && 'name' in statement && typeof statement.name === 'string') {
            positions[statement.name] = at;
        }
    }

    const add = (node: PatchNode) => {
        nodes.push(node);
        ids.add(node.id);
    };
    const modulate = (target: string, values: readonly (SettingValue | undefined)[]) => {
        for (const control of controlsIn(values)) {
            edges.push({
                id: `m:${control}->${target}`,
                source: control,
                target,
                sourceHandle: OUTPUT,
                targetHandle: MODULATION,
                type: 'smoothstep',
                className: 'patch-edge-modulation',
            });
        }
    };

    for (const statement of patch.statements) {
        switch (statement.$type) {
            case 'Seq':
                add({
                    ...base('module', statement.name),
                    data: {
                        name: statement.name,
                        kind: 'pattern',
                        detail: statement.every ? `every ${exprText(statement.every)}` : undefined,
                        facts: [],
                        inputs: [],
                        output: true,
                        modulated: false,
                        steps: statement.steps.map(cell),
                    },
                });
                break;
            case 'Voice':
                add({
                    ...base('module', statement.name),
                    data: {
                        name: statement.name,
                        kind: 'voice',
                        detail: `${statement.poly ? 'poly ' : ''}${statement.kind}`,
                        facts: facts(statement.settings),
                        inputs: [INPUT],
                        output: true,
                        modulated:
                            controlsIn(statement.settings.map((setting) => setting.value)).length >
                            0,
                    },
                });
                break;
            case 'Fx':
                add({
                    ...base('module', statement.name),
                    data: {
                        name: statement.name,
                        kind: 'effect',
                        detail: [statement.effect.kind, statement.effect.filter]
                            .filter(Boolean)
                            .join(' '),
                        facts: effectFacts(statement.effect),
                        inputs: [INPUT],
                        output: true,
                        modulated:
                            controlsIn(statement.effect.args.map((arg) => arg.value)).length > 0,
                    },
                });
                break;
            case 'Bus':
                add({
                    ...base('module', statement.name),
                    data: {
                        name: statement.name,
                        kind: 'bus',
                        facts: [],
                        inputs: [INPUT],
                        output: true,
                        modulated: false,
                    },
                });
                break;
            case 'Knob': {
                const number = (name: string) => {
                    const value = statement.settings.find(
                        (setting) => setting.name === name,
                    )?.value;
                    return value && isNumberLit(value) ? value.value : undefined;
                };
                const min = number('min') ?? 0;
                const max = number('max') ?? 1;
                add({
                    ...base('knob', statement.name),
                    data: { name: statement.name, min, max, default: number('default') ?? min },
                });
                break;
            }
            case 'Lfo':
                add({
                    ...base('module', statement.name),
                    data: {
                        name: statement.name,
                        kind: 'lfo',
                        facts: facts(statement.settings),
                        inputs: [],
                        output: true,
                        modulated:
                            controlsIn(statement.settings.map((setting) => setting.value)).length >
                            0,
                    },
                });
                break;
        }
    }

    // Modulation by knobs and lfos, once every node exists.
    for (const statement of patch.statements) {
        if (statement.$type === 'Voice' || statement.$type === 'Lfo') {
            modulate(
                statement.name,
                statement.settings.map((setting) => setting.value),
            );
        } else if (statement.$type === 'Fx') {
            modulate(
                statement.name,
                statement.effect.args.map((arg) => arg.value),
            );
        }
    }

    /** The node and socket a stage is, adding inline effects as they come. */
    const endpoint = (stage: Stage): { node: string; socket: string } | undefined => {
        if (isEffect(stage)) {
            const id = `${stage.kind}#${++inlineCount}`;
            add({
                ...base('module', id),
                data: {
                    name: stage.kind,
                    kind: 'effect',
                    detail: stage.filter,
                    facts: effectFacts(stage),
                    inputs: [INPUT],
                    output: true,
                    modulated: controlsIn(stage.args.map((arg) => arg.value)).length > 0,
                },
            });
            modulate(
                id,
                stage.args.map((arg) => arg.value),
            );
            const at = startOf(stage);
            if (at) positions[id] = at;
            return { node: id, socket: INPUT };
        }
        if (isMixEndpoint(stage)) {
            usesMix = true;
            // mix and out are revealed where they're first cabled.
            const at = startOf(stage);
            if (at) positions.mix ??= at;
            if (stage.port === undefined) return { node: 'mix', socket: INPUT };
            const input = String(stage.port).replace(/^0?\./, '');
            mixInputs.add(input);
            return { node: 'mix', socket: input };
        }
        if (isOutEndpoint(stage)) {
            usesOut = true;
            const at = startOf(stage);
            if (at) positions.out ??= at;
            return { node: 'out', socket: INPUT };
        }
        if (isRefEndpoint(stage) && stage.target.ref && ids.has(stage.target.ref.name)) {
            return { node: stage.target.ref.name, socket: INPUT };
        }
        return undefined;
    };

    patch.statements.forEach((statement, index) => {
        if (statement.$type === 'Chain') {
            const stages = [statement.source, ...statement.stages];
            const ends = stages.map(endpoint);
            ends.slice(1).forEach((to, offset) => {
                const from = ends[offset];
                // A cable to something that doesn't resolve is an error the
                // editor already shows; drawing half of it would only add noise.
                if (!from || !to) return;
                const source = stages[offset];
                const notes = isRefEndpoint(source) && isSeq(source.target.ref);
                edges.push({
                    id: `c${index}.${offset}`,
                    source: from.node,
                    target: to.node,
                    sourceHandle: OUTPUT,
                    targetHandle: to.socket,
                    type: 'smoothstep',
                    className: notes ? 'patch-edge-notes' : 'patch-edge-audio',
                });
            });
        } else if (statement.$type === 'Screen') {
            add({
                ...base('screen', statement.name),
                data: { name: statement.name, spectrum: statement.kind === 'spectrum' },
            });
            const from = endpoint(statement.target);
            if (from?.node === 'out') outTapped = true;
            if (from) {
                edges.push({
                    id: `s:${statement.name}`,
                    source: from.node,
                    target: statement.name,
                    sourceHandle: OUTPUT,
                    targetHandle: INPUT,
                    type: 'smoothstep',
                    className: 'patch-edge-screen',
                });
            }
        }
    });

    if (usesMix) {
        const inputs = [...mixInputs].sort((a, b) => Number(a) - Number(b));
        add({
            ...base('module', 'mix'),
            data: { name: 'mix', kind: 'mix', facts: [], inputs, output: true, modulated: false },
        });
    }
    if (usesOut) {
        add({
            ...base('module', 'out'),
            data: {
                name: 'out',
                kind: 'out',
                facts: [],
                inputs: [INPUT],
                output: outTapped,
                modulated: false,
            },
        });
    }

    return { nodes, edges, positions };
}
