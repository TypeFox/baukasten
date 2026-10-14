import { isControl, isLink, isProcessor, isScreen, isSignalGenerator, Signalium } from "../../../../src/language/generated/ast";

/**
 * Generates a DOT file representation from a Signalium AST
 * @param signalium The Signalium AST node
 * @returns String containing the DOT representation
 */
export function generateDotFromSignalium(signalium: Signalium): string {
    // Start DOT file with digraph definition
    let dotContent = 'digraph Signalium {\n';
    dotContent += '  rankdir=LR;\n'; // Left to right layout
    dotContent += '  node [shape=box, style=filled, fontname="Arial", fontsize=10];\n';
    dotContent += '  edge [fontname="Arial", fontsize=9, penwidth=1.0];\n';
    dotContent += '  graph [splines=polyline, nodesep=0.8, ranksep=1.5];\n';
    
    // Track node IDs to avoid duplicates
    const nodeIds = new Set<string>();
    
    // Process all elements
    if (signalium.elements) {
        // First declare all nodes
        for (const element of signalium.elements) {
            if (isSignalGenerator(element)) {
                const nodeId = `"${element.name}"`;
                nodeIds.add(nodeId);
                
                const color = getGeneratorColor(element.type);
                const freqValue = element.freq != undefined ? element.freq : "n/a";
                
                // For generators, use HTML-like tables for better layout
                dotContent += `  ${nodeId} [shape=record, label="{{Generator: ${element.name}}|{Type: ${element.type}|Freq: ${freqValue}|Amp: ${element.amp}}|<out> Output}", fillcolor="${color}", color="#333333", style="filled,rounded"];\n`;
            }
            else if (isProcessor(element)) {
                const nodeId = `"${element.name}"`;
                nodeIds.add(nodeId);
                
                // Create HTML-like label with inputs on left and outputs on right
                let label = "{";
                
                // Left side: Inputs
                label += "{";
                if (element.inputs && element.inputs.length > 0) {
                    for (const input of element.inputs) {
                        label += `<in_${input.name}> ${input.name}|`;
                    }
                    // Remove the last pipe
                    if (label.endsWith('|')) {
                        label = label.slice(0, -1);
                    }
                }
                label += "}";
                
                // Middle: Processor name
                label += `|{Processor: ${element.name}}|`;
                
                // Right side: Outputs
                label += "{";
                if (element.outputs && element.outputs.length > 0) {
                    for (const output of element.outputs) {
                        label += `<out_${output.name}> ${output.name}|`;
                    }
                    // Remove the last pipe
                    if (label.endsWith('|')) {
                        label = label.slice(0, -1);
                    }
                }
                label += "}";
                
                // Close the label
                label += "}";
                
                dotContent += `  ${nodeId} [shape=record, label="${label}", fillcolor="lightblue", color="#333333", style="filled,rounded"];\n`;
            }
            else if (isScreen(element)) {
                const nodeId = `"${element.name}"`;
                nodeIds.add(nodeId);
                
                dotContent += `  ${nodeId} [label="{{<in> Input}|{Display: ${element.name}}}", shape=record, color="#333333", style="rounded"];\n`;
            }
            else if (isControl(element)) {
                const nodeId = `"${element.name}"`;
                nodeIds.add(nodeId);
                
                dotContent += `  ${nodeId} [label="{{Control: ${element.name}}|{Min: ${element.min}|Max: ${element.max}|Default: ${element.default}}|<out> Output}", shape=record, fillcolor="khaki", color="#333333", style="filled,rounded"];\n`;
            }
        }
        
        // Process links
        for (const element of signalium.elements) {
            if (isLink(element)) {
                if (element.source && element.target) {
                    let sourceNode;
                    let targetNode;
                    let sourcePort = '';
                    let targetPort = '';
                    
                    // Get source node and port
                    if (element.source.parent && element.source.parent.element && element.source.field) {
                        sourceNode = `"${element.source.parent.element.ref?.name}"`;
                        sourcePort = `:out_${element.source.field.ref?.name}`;
                    } else if (element.source.element) {
                        sourceNode = `"${element.source.element.ref?.name}"`;
                        // For generators and controls, use the output port
                        if (isControl(element.source.element.ref!) || isSignalGenerator(element.source.element.ref)) {
                            sourcePort = `:out`;
                        }
                    }
                    
                    // Get target node and port
                    if (element.target.parent && element.target.parent.element && element.target.field) {
                        targetNode = `"${element.target.parent.element.ref?.name}"`;
                        targetPort = `:in_${element.target.field.ref?.name}`;
                    } else if (element.target.element) {
                        targetNode = `"${element.target.element.ref?.name}"`;
                        // For screens, use the input port
                        if (isScreen(element.target.element.ref)) {
                            targetPort = `:in`;
                        }
                    }
                    
                    if (sourceNode && targetNode) {
                        dotContent += `  ${sourceNode}${sourcePort} -> ${targetNode}${targetPort} [color="#555555"];\n`;
                    }
                }
            }
        }
    }
    
    // Add layout optimization hints
    dotContent += '  // Rank layout hints\n';
    
    // Group generators on the same rank
    const generators = signalium.elements?.filter(e => e.$type === 'SignalGenerator') || [];
    if (generators.length > 0) {
        dotContent += '  { rank=same; ';
        generators.forEach(g => dotContent += `"${g.name}" `);
        dotContent += '}\n';
    }
    
    // Group screens on the same rank
    const screens = signalium.elements?.filter(e => e.$type === 'Screen') || [];
    if (screens.length > 0) {
        dotContent += '  { rank=same; ';
        screens.forEach(s => dotContent += `"${s.name}" `);
        dotContent += '}\n';
    }
    
    // Group processors by those with similar connections
    const processors = signalium.elements?.filter(e => e.$type === 'Processor') || [];
    if (processors.length > 4) {
        // If we have many processors, try to organize them in logical groups
        // This is a simplified approach - a more sophisticated approach could analyze connections
        
        // First level processors (those receiving from generators)
        const getInputLinks = (processorName: string): number => {
            return signalium.elements
                ?.filter(e => e.$type === 'Link' && 
                    e.target?.parent?.element?.ref?.name === processorName)
                .length || 0;
        };
        
        // Group processors by similar input counts (heuristic for layout)
        const processorByInputs: Record<string, string[]> = {};
        for (const processor of processors) {
            const name = processor.name;
            const inputCount = getInputLinks(name);
            const countKey = inputCount.toString();
            if (!processorByInputs[countKey]) {
                processorByInputs[countKey] = [];
            }
            processorByInputs[countKey].push(name);
        }
        
        // Add rank constraints for processors with similar input counts
        for (const count in processorByInputs) {
            if (processorByInputs[count].length > 1) {
                dotContent += '  { rank=same; ';
                processorByInputs[count].forEach(name => dotContent += `"${name}" `);
                dotContent += '}\n';
            }
        }
    }
    
    // Close the digraph
    dotContent += '}\n';
    
    return dotContent;
}

/**
 * Returns a color based on generator type
 */
function getGeneratorColor(type: string): string {
    switch (type) {
        case 'sine':
            return '#FFC0CB'; // pink
        case 'square':
            return '#FFD700'; // gold
        case 'constant':
            return '#D3D3D3'; // light gray
        case 'sawtooth':
            return '#ADD8E6'; // light blue
        case 'triangle':
            return '#98FB98'; // pale green
        case 'noise':
            return '#E6E6FA'; // lavender
        default:
            return 'white';
    }
}
