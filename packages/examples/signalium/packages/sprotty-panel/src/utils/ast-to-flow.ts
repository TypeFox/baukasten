import { isControl, isHarmonicObject, isLink, isProcessor, isScreen, isSignalGenerator, Signalium } from "../../../../src/language/generated/ast";
import { Edge, Node, Position } from '@xyflow/react';

// Node types
export const NODE_TYPES = {
    GENERATOR: 'generator',
    PROCESSOR: 'processor',
    CONTROL: 'control',
    SCREEN: 'screen'
};

// Default node sizes
const NODE_SIZES = {
    [NODE_TYPES.GENERATOR]: { width: 240, height: 300 }, 
    [NODE_TYPES.PROCESSOR]: { width: 240, height: 200 }, 
    [NODE_TYPES.CONTROL]: { width: 240, height: 150 },   
    [NODE_TYPES.SCREEN]: { width: 300, height: 200 }     
};

// Function to generate React Flow compatible nodes and edges from Signalium AST
export function generateFlowFromSignalium(signalium: Signalium): { nodes: Node[], edges: Edge[] } {
    const nodes: Node[] = [];
    const edges: Edge[] = [];

    // Track node IDs to avoid duplicates
    const nodeIds = new Set<string>();

    // Maps to track input and output handles for connecting edges
    const sourceHandles: Record<string, string[]> = {};
    const targetHandles: Record<string, string[]> = {};

    const xPos = 50;
    const yPos = 100;

    // Initial positions for different node types
    const positions = {
        generators: { x: xPos, y: yPos },
        controls: { x: xPos, y: yPos + 250 },
        processors: { x: xPos + 350, y: yPos },
        screens: { x: xPos + 700, y: yPos }
    };

    // First create all nodes
    if (signalium.elements) {
        // Add generators
        const generators = signalium.elements.filter(e => isSignalGenerator(e));
        generators.forEach((element, index) => {
            if (isSignalGenerator(element)) {
                const nodeId = element.name;
                nodeIds.add(nodeId);

                // Create node
                nodes.push({
                    id: nodeId,
                    type: NODE_TYPES.GENERATOR,
                    position: {
                        x: positions.generators.x,
                        y: positions.generators.y + index * 150
                    },
                    data: {
                        label: `Generator: ${element.name}`,
                        type: element.type,
                        freq: element.freq || 'N/A',
                        amp: element.amp
                    },
                    sourcePosition: Position.Right,
                    targetPosition: Position.Left,
                    draggable: true,
                    width: NODE_SIZES[NODE_TYPES.GENERATOR].width,
                    height: NODE_SIZES[NODE_TYPES.GENERATOR].height
                });

                // Track output handles
                sourceHandles[nodeId] = ['output'];
            }
        });

        // Add controls
        const controls = signalium.elements.filter(e => isControl(e));
        controls.forEach((element, index) => {
            if (isControl(element)) {
                const nodeId = element.name;
                nodeIds.add(nodeId);

                // Create node
                nodes.push({
                    id: nodeId,
                    type: NODE_TYPES.CONTROL,
                    position: {
                        x: positions.controls.x,
                        y: positions.controls.y + index * 150
                    },
                    data: {
                        label: `Control: ${element.name}`,
                        min: element.min,
                        max: element.max,
                        default: element.default
                    },
                    sourcePosition: Position.Right,
                    targetPosition: Position.Left,
                    draggable: true,
                    width: NODE_SIZES[NODE_TYPES.CONTROL].width,
                    height: NODE_SIZES[NODE_TYPES.CONTROL].height
                });

                // Track output handles
                sourceHandles[nodeId] = ['output'];
            }
        });

        // Add processors
        const processors = signalium.elements.filter(e => isProcessor(e));
        processors.forEach((element, index) => {
            if (isProcessor(element)) {
                const nodeId = element.name;
                nodeIds.add(nodeId);

                // Track input and output handles for processors
                const inputHandles = element.inputs?.map(input => input.name) || [];
                const outputHandles = element.outputs?.map(output => output.name) || [];
                
                // Create a map of output domains (time or frequency)
                const outputDomains = element.outputs?.reduce<Record<string, 'time' | 'frequency'>>((domains, output) => {
                    // If it's a HarmonicObject, it's in the frequency domain, otherwise it's in the time domain
                    domains[output.name] = isHarmonicObject(output) ? 'frequency' : 'time';
                    return domains;
                }, {}) || {};

                targetHandles[nodeId] = inputHandles;
                sourceHandles[nodeId] = outputHandles;

                // Create node
                nodes.push({
                    id: nodeId,
                    type: NODE_TYPES.PROCESSOR,
                    position: {
                        x: positions.processors.x,
                        y: positions.processors.y + index * 150
                    },
                    data: {
                        label: `Processor: ${element.name}`,
                        inputs: inputHandles,
                        outputs: outputHandles,
                        outputDomains // Add the output domains to the node data
                    },
                    sourcePosition: Position.Right,
                    targetPosition: Position.Left,
                    draggable: true,
                    width: NODE_SIZES[NODE_TYPES.PROCESSOR].width,
                    height: NODE_SIZES[NODE_TYPES.PROCESSOR].height
                });
            }
        });

        // Add screens
        const screens = signalium.elements.filter(e => isScreen(e));
        screens.forEach((element, index) => {
            if (isScreen(element)) {
                const nodeId = element.name;
                nodeIds.add(nodeId);

                // Create node
                nodes.push({
                    id: nodeId,
                    type: NODE_TYPES.SCREEN,
                    position: {
                        x: positions.screens.x,
                        y: positions.screens.y + index * 150
                    },
                    data: {
                        label: `Screen: ${element.name}`
                    },
                    sourcePosition: Position.Right,
                    targetPosition: Position.Left,
                    draggable: true,
                    width: NODE_SIZES[NODE_TYPES.SCREEN].width,
                    height: NODE_SIZES[NODE_TYPES.SCREEN].height
                });

                // Track input handles
                targetHandles[nodeId] = ['input'];
            }
        });

        // Process links to create edges
        const links = signalium.elements.filter(e => isLink(e));
        links.forEach((element, index) => {
            if (isLink(element)) {
                if (element.source && element.target) {
                    let sourceNode: string | undefined;
                    let targetNode: string | undefined;
                    let sourceHandle: string | undefined;
                    let targetHandle: string | undefined;

                    // Get source node and handle
                    if (element.source.parent && element.source.parent.element && element.source.field) {
                        sourceNode = element.source.parent.element.ref?.name;
                        sourceHandle = element.source.field.ref?.name;
                    } else if (element.source.element) {
                        sourceNode = element.source.element.ref?.name;
                        // For generators and controls, use the default output handle
                        if (isControl(element.source.element.ref!) || isSignalGenerator(element.source.element.ref!)) {
                            sourceHandle = 'output';
                        }
                    }

                    // Get target node and handle
                    if (element.target.parent && element.target.parent.element && element.target.field) {
                        targetNode = element.target.parent.element.ref?.name;
                        targetHandle = element.target.field.ref?.name;
                    } else if (element.target.element) {
                        targetNode = element.target.element.ref?.name;
                        // For screens, use the default input handle
                        if (isScreen(element.target.element.ref!)) {
                            targetHandle = 'input';
                        }
                    }

                    if (sourceNode && targetNode) {
                        edges.push({
                            id: `e${index}`,
                            source: sourceNode,
                            target: targetNode,
                            sourceHandle: sourceHandle,
                            targetHandle: targetHandle,
                            type: 'smoothstep', // Use a smooth step connection style
                            style: { stroke: '#555' }
                        });
                    }
                }
            }
        });
    }

    return { nodes, edges };
} 