import type { Edge } from '@xyflow/react';
import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkExtendedEdge, ElkNode, ElkPort, LayoutOptions } from 'elkjs/lib/elk-api';
import { INPUT, OUTPUT, type PatchFlow, type PatchNode } from './to-flow';

const elk = new ELK();

/** Left to right, in layers: sources first, screens last. */
const LAYOUT: LayoutOptions = {
    'elk.algorithm': 'layered',
    'elk.direction': 'RIGHT',
    'elk.layered.spacing.edgeNodeBetweenLayers': '40',
    'elk.spacing.nodeNode': '50',
    'org.eclipse.elk.layered.thoroughness': '100',
    'elk.layered.nodePlacement.strategy': 'SIMPLE',
};

function port(node: PatchNode, socket: string, side: 'EAST' | 'WEST', index: number): ElkPort {
    return {
        id: `${node.id}.${socket}`,
        layoutOptions: { side, 'org.eclipse.elk.port.index': String(index) },
    };
}

/**
 * Each node's sockets as ELK ports, in a fixed order, so cables leave and
 * arrive where the card draws its sockets rather than wherever is shortest.
 */
function ports(node: PatchNode): ElkPort[] {
    switch (node.type) {
        case 'processor': {
            const { inputs, outputs } = node.data;
            return [
                // ELK numbers ports clockwise from the top, so inputs on the
                // west side count down after the outputs.
                ...inputs.map((input, index) =>
                    port(node, input, 'WEST', outputs.length + (inputs.length - index)),
                ),
                ...outputs.map((output, index) => port(node, output, 'EAST', index)),
            ];
        }
        case 'generator':
        case 'control':
            return [port(node, OUTPUT, 'EAST', 0)];
        case 'screen':
            return [port(node, INPUT, 'WEST', 0)];
    }
}

function toElkNode(node: PatchNode): ElkNode {
    const layerConstraint =
        node.type === 'generator' ? 'FIRST' : node.type === 'screen' ? 'LAST' : undefined;
    return {
        id: node.id,
        width: node.width ?? 100,
        height: node.height ?? 100,
        ports: ports(node),
        layoutOptions: {
            'org.eclipse.elk.portConstraints': 'FIXED_ORDER',
            ...(layerConstraint
                ? { 'org.eclipse.elk.layered.layering.layerConstraint': layerConstraint }
                : {}),
        },
    };
}

/**
 * Staggers the screens in the last layer, so a column of them doesn't line
 * up exactly and hide the cables arriving between them.
 */
function staggerLastLayer(graph: ElkNode, screens: ReadonlySet<string>): void {
    const MARGIN_X = 40;
    const children = graph.children ?? [];
    const lastX = Math.max(
        ...children.filter((node) => screens.has(node.id)).map((node) => node.x!),
    );
    const lastLayer = children.filter((node) => node.x === lastX).sort((a, b) => a.y! - b.y!);

    lastLayer.slice(1, Math.floor(lastLayer.length / 2) + 1).forEach((node, index) => {
        node.x = node.x! + MARGIN_X * (index + 1);
        lastLayer[lastLayer.length - 2 - index].x = node.x;
    });
}

/** The flow with every node placed by ELK; edges are routed by React Flow. */
export async function layoutFlow(flow: PatchFlow): Promise<PatchFlow> {
    const graph: ElkNode = {
        id: 'root',
        layoutOptions: LAYOUT,
        children: flow.nodes.map(toElkNode),
        edges: flow.edges.map(
            (edge: Edge): ElkExtendedEdge => ({
                id: edge.id,
                sources: [`${edge.source}.${edge.sourceHandle}`],
                targets: [`${edge.target}.${edge.targetHandle}`],
            }),
        ),
    };

    const laidOut = await elk.layout(graph);
    staggerLastLayer(
        laidOut,
        new Set(flow.nodes.filter((n) => n.type === 'screen').map((n) => n.id)),
    );

    const placed = new Map((laidOut.children ?? []).map((child) => [child.id, child]));
    return {
        nodes: flow.nodes.map((node) => {
            const child = placed.get(node.id);
            return child ? { ...node, position: { x: child.x!, y: child.y! } } : node;
        }),
        edges: flow.edges,
    };
}
