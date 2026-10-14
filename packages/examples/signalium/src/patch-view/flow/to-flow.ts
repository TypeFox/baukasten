import type { Edge, Node } from '@xyflow/react';
import { Position } from '@xyflow/react';
import {
    isControl,
    isHarmonicObject,
    isLink,
    isProcessor,
    isScreen,
    isSignalGenerator,
    type Link,
    type Patch,
} from '../../language/generated/ast.js';

/** What a sample window looks like on a node that draws a signal. */
export interface SampleWindow {
    readonly times: number[];
    readonly values: number[];
    /** Index of the sample at the playhead, within this window. */
    readonly currentIndex?: number;
}

export interface GeneratorData extends Record<string, unknown> {
    readonly name: string;
    readonly waveform: string;
    readonly freq?: number;
    readonly amp: number;
    readonly samples?: SampleWindow;
}

export interface ControlData extends Record<string, unknown> {
    readonly name: string;
    readonly min: number;
    readonly max: number;
    readonly default: number;
    readonly value?: number;
    readonly onChange?: (id: string, value: number) => void;
}

export interface ProcessorData extends Record<string, unknown> {
    readonly name: string;
    readonly inputs: string[];
    readonly outputs: string[];
    /** A harmonic output is a spectrum; everything else is a signal over time. */
    readonly outputDomains: Record<string, 'time' | 'frequency'>;
}

export interface ScreenData extends Record<string, unknown> {
    readonly name: string;
    readonly samples?: SampleWindow;
}

export type GeneratorNode = Node<GeneratorData, 'generator'>;
export type ControlNode = Node<ControlData, 'control'>;
export type ProcessorNode = Node<ProcessorData, 'processor'>;
export type ScreenNode = Node<ScreenData, 'screen'>;
export type PatchNode = GeneratorNode | ControlNode | ProcessorNode | ScreenNode;

export interface PatchFlow {
    readonly nodes: PatchNode[];
    readonly edges: Edge[];
}

/** The size each kind of node is laid out at; the cards are drawn to fit. */
export const NODE_SIZES = {
    generator: { width: 240, height: 300 },
    processor: { width: 240, height: 200 },
    control: { width: 240, height: 150 },
    screen: { width: 300, height: 220 },
} as const;

/** The single socket of a node that has only one. */
export const OUTPUT = 'output';
export const INPUT = 'input';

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

/** Where a link starts or ends: a node, and the socket on it. */
function endpoint(
    end: Link['source'] | Link['target'],
    defaultSocket: (node: unknown) => string | undefined,
): { node?: string; socket?: string } {
    if (end.parent && end.field) {
        return { node: end.parent.element.ref?.name, socket: end.field.ref?.name };
    }
    const node = end.element.ref;
    return { node: node?.name, socket: node ? defaultSocket(node) : undefined };
}

/** A patch as React Flow nodes and edges, before layout. */
export function toFlow(patch: Patch): PatchFlow {
    const nodes: PatchNode[] = [];
    const edges: Edge[] = [];

    for (const element of patch.elements) {
        if (isSignalGenerator(element)) {
            nodes.push({
                ...base('generator', element.name),
                data: {
                    name: element.name,
                    waveform: element.type,
                    freq: element.freq,
                    amp: element.amp,
                },
            });
        } else if (isControl(element)) {
            nodes.push({
                ...base('control', element.name),
                data: {
                    name: element.name,
                    min: element.min,
                    max: element.max,
                    default: element.default,
                },
            });
        } else if (isProcessor(element)) {
            nodes.push({
                ...base('processor', element.name),
                data: {
                    name: element.name,
                    inputs: element.inputs.map((input) => input.name),
                    outputs: element.outputs.map((output) => output.name),
                    outputDomains: Object.fromEntries(
                        element.outputs.map((output) => [
                            output.name,
                            isHarmonicObject(output) ? 'frequency' : 'time',
                        ]),
                    ),
                },
            });
        } else if (isScreen(element)) {
            nodes.push({ ...base('screen', element.name), data: { name: element.name } });
        }
    }

    patch.elements.filter(isLink).forEach((link, index) => {
        const source = endpoint(link.source, (node) =>
            isControl(node) || isSignalGenerator(node) ? OUTPUT : undefined,
        );
        const target = endpoint(link.target, (node) => (isScreen(node) ? INPUT : undefined));

        // A link to something that doesn't resolve is an error the editor
        // already shows; drawing half a cable would only add noise.
        if (source.node && target.node) {
            edges.push({
                id: `e${index}`,
                source: source.node,
                target: target.node,
                sourceHandle: source.socket,
                targetHandle: target.socket,
                type: 'smoothstep',
            });
        }
    });

    return { nodes, edges };
}
