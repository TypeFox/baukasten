import { Edge, Node } from '@xyflow/react';
import { ElkExtendedEdge, ElkNode, LayoutOptions } from "elkjs/lib/elk-api";
import ELK from "elkjs/lib/elk.bundled.js";

interface BaseNodeData {
    label: string;
}

interface ProcessorNodeData extends BaseNodeData {
    inputs: string[];
    outputs: string[];
    outputDomains?: Record<string, 'time' | 'frequency'>;
}

const elk = new ELK();

type CustomElkPort = {
    id: string;
    properties: {
        side: string;
        'org.eclipse.elk.port.index': number;
    };
}

const defaultOptions = {
    'elk.algorithm': 'layered',
    'elk.direction': 'RIGHT',
    'elk.layered.spacing.edgeNodeBetweenLayers': '40',
    'elk.spacing.nodeNode': '50',
    "org.eclipse.elk.layered.thoroughness": "100",
    'elk.layered.nodePlacement.strategy': 'SIMPLE',
};

function isProcessorNodeData(data: unknown): data is ProcessorNodeData {
    return typeof data === 'object' && 
           data !== null && 
           'inputs' in data && 
           'outputs' in data && 
           'label' in data &&
           Array.isArray((data as ProcessorNodeData).inputs) &&
           Array.isArray((data as ProcessorNodeData).outputs);
}

export async function layoutFlowNodes(
    flow: { nodes:  Node[], edges: Edge[], },
    layoutOptions: LayoutOptions = defaultOptions):
    Promise<{ nodes: Node[], edges: Edge[] }>
{
    const elkNodes: ElkNode[] = [];
    const nodeMap = new Map<string, Node>();

    for (const node of flow.nodes) {
        let targetPorts: CustomElkPort[] = [];
        let sourcePorts: CustomElkPort[] = [];

        if (node.data) {
            if (node.type === 'processor' && isProcessorNodeData(node.data)) {
                const sourceMapCount = node.data.outputs.length;
                const targetMapCount = node.data.inputs.length;
                sourcePorts = node.data.outputs.map((output: string, index: number) => ({
                    id: node.id + "." + output,
                    properties: {
                        side: 'EAST',
                        'org.eclipse.elk.port.index': index
                    }
                }));
                targetPorts = node.data.inputs.map((input: string, index: number) => ({
                    id: node.id + "." + input,
                    properties: {
                        side: 'WEST',
                        'org.eclipse.elk.port.index': sourceMapCount + (targetMapCount - index)
                    }
                }));
            } else if (node.type === 'generator' || node.type === 'control') {
                sourcePorts = [{
                    id: node.id + ".output",
                    properties: {
                        side: 'EAST',
                        'org.eclipse.elk.port.index': 0
                    }
                }];
            } else if (node.type === 'screen') {
                targetPorts = [{
                    id: node.id + ".input",
                    properties: {
                        side: 'WEST',
                        'org.eclipse.elk.port.index': 0
                    }
                }];
            }
        }

        const elkNode = {
            id: node.id,
            width: node.width ? node.width : 100,
            height: node.height ? node.height : 100,
            x: node.position.x,
            y: node.position.y,
            ports: [ ...targetPorts, ...sourcePorts ],
            properties: {
                'org.eclipse.elk.portConstraints': 'FIXED_ORDER'
            } as { [key: string]: string },
            payload: {
                type: node.type,
            }
        };
        if (node.type === 'generator') {
            elkNode.properties['org.eclipse.elk.layered.layering.layerConstraint'] = 'FIRST';
        } else if (node.type === 'screen') {
            elkNode.properties['org.eclipse.elk.layered.layering.layerConstraint'] = 'LAST';
        }
        elkNodes.push(elkNode);
        nodeMap.set(node.id, node);
    }

    const elkGraph: ElkNode = {
        id: "_root",
        layoutOptions: layoutOptions,
        children: elkNodes,
        edges: flow.edges.map((edge: Edge): ElkExtendedEdge => ({
            id: edge.id,
            sources: [edge.source + "." + edge.sourceHandle],
            targets: [edge.target + "." + edge.targetHandle],
        })),
    };

    const layoutedGraph = await elk.layout(elkGraph);
    const layoutedNodes: Node[] = applyLayoutData(postProcessLastLayer(layoutedGraph), nodeMap);
    return { nodes: layoutedNodes, edges: flow.edges };
}

function applyLayoutData(elkNode: ElkNode, nodeMap: Map<string, Node>): Node[] {
    const nodes: Node[] = [];

    if (!elkNode.children) {
        return nodes;
    }

    for (const child of elkNode.children) {
        const originalNode = nodeMap.get(child.id)!;
        const newNode = {
            ...originalNode,
            position: {
                x: child.x!,
                y: child.y!,
            }
        };
        nodes.push(newNode);
    }

    return nodes;
}

function postProcessLastLayer<T extends ElkNode>(elkNode: T): ElkNode {
    const MARGIN_X = 40;

    const maxX = Math.max(...(elkNode.children ?? []).filter((node) => (node as unknown as {payload: {type: string}}).payload?.type == 'screen').map((node) => node.x!));
    const lastLayerNodes = (elkNode.children ?? []).filter((child) => child.x === maxX).sort((a, b) => a.y! - b.y!);

    const upperHalf = lastLayerNodes.slice(1, Math.floor(lastLayerNodes.length / 2) + 1);
    
    upperHalf.forEach((node, index) => {
        node.x = node.x! + MARGIN_X * (index + 1);
        lastLayerNodes[lastLayerNodes.length - 2 - index].x = node.x!;
    });

    return elkNode;
}