import {
    isControl,
    isLink,
    isProcessor,
    isScreen,
    isSignalGenerator,
    Link,
    Patch,
    Processor,
} from '../../../src/language/generated/ast.js';
import { ControlNode, ProcessorNode, ScreenNode, SignalGeneratorNode } from './evaluators/index.js';
import {
    ControlValues,
    InterpreterOptions,
    InterpreterResult,
    SignalNode,
    SignalSamples,
    ProcessorOutputRef,
    InputCapableNode,
    IProcessorNode as IProcessorNode,
} from './types.js';

/**
 * Main interpreter class for Signalium
 */
export class SignaliumInterpreter {
    private options: InterpreterOptions;

    constructor(options: InterpreterOptions) {
        this.options = {
            sampleRate: options.sampleRate || 44.1, // Default to 44.1 kHz
            defaultDuration: options.defaultDuration || 1.0, // Default to 1 second
        };
    }

    /**
     * Interpret a Signalium model and create a runtime representation
     * @param signalium The Signalium model to interpret
     * @param controlValues Optional map of control names to their values
     */
    interpret(signalium: Patch, controlValues: ControlValues = {}): InterpreterResult {
        const nodes: Record<string, SignalNode> = {};

        if (!signalium || !signalium.elements) {
            console.error('No valid signalium model provided');
            return {
                nodes: {},
                getValuesAtTime: () => ({}),
                getSamplesForNode: () => null,
            };
        }

        // Extract all elements from the AST for topological sorting
        const elements = signalium.elements || [];

        // Create collections for different element types
        const processors = elements.filter(isProcessor);
        const generators = elements.filter(isSignalGenerator);
        const screens = elements.filter(isScreen);
        const controls = elements.filter(isControl);
        const links = elements.filter(isLink);

        // Create a dependency graph for processors
        const graph = new Map<string, string[]>();

        // Initialize the graph with all processors
        processors.forEach((processor) => {
            graph.set(processor.name, []);
        });

        // Build dependency graph from links
        links.forEach((link) => {
            // Skip links that don't connect to processors
            if (!link.target?.element?.ref || !link.source?.element?.ref) {
                return;
            }

            const targetElement = link.target.element.ref;
            const sourceElement = link.source.element.ref;

            // We only care about processor dependencies
            if (targetElement.$type === 'Processor') {
                // If source is a processor, add dependency
                if (sourceElement.$type === 'Processor') {
                    const targetName = targetElement.name;
                    const sourceName = sourceElement.name;

                    // Add an edge: targetProcessor depends on sourceProcessor
                    if (graph.has(targetName)) {
                        graph.get(targetName)!.push(sourceName);
                    }
                }
            }
        });

        // Perform topological sort
        const visited = new Set<string>();
        const temp = new Set<string>();
        const sortedProcessors: Processor[] = [];

        // DFS function for topological sort
        const visit = (nodeName: string) => {
            // If node is in temp, we have a cycle
            if (temp.has(nodeName)) {
                console.error(`Cycle detected in processor dependencies involving ${nodeName}`);
                return;
            }

            // If we've already processed this node, skip
            if (visited.has(nodeName)) {
                return;
            }

            // Mark node as being processed
            temp.add(nodeName);

            // Process all dependencies
            const dependencies = graph.get(nodeName) || [];
            dependencies.forEach((dependency: string) => {
                if (graph.has(dependency)) {
                    visit(dependency);
                }
            });

            // Mark node as processed
            temp.delete(nodeName);
            visited.add(nodeName);

            // Find the processor object by name
            const processor = processors.find((p) => p.name === nodeName);
            if (processor) {
                sortedProcessors.push(processor);
            }
        };

        // Start DFS from each unvisited processor
        processors.forEach((processor) => {
            if (!visited.has(processor.name)) {
                visit(processor.name);
            }
        });

        console.log(
            'Processing order:',
            sortedProcessors.map((p) => p.name),
        );

        // First pass: Create generators, controls, and screens
        generators.forEach((element) => {
            nodes[element.name] = new SignalGeneratorNode(element);
        });

        // Create control nodes with provided values or defaults
        controls.forEach((element) => {
            // Check if a value is provided for this control
            const controlValue = controlValues[element.name];
            nodes[element.name] = new ControlNode(element, controlValue);
        });

        screens.forEach((element) => {
            nodes[element.name] = new ScreenNode(element);
        });

        // Second pass: Create processors with empty inputs for now
        // We'll create them in the topologically sorted order
        sortedProcessors.forEach((element) => {
            nodes[element.name] = new ProcessorNode(element, {});
        });

        // Third pass: Connect links
        links.forEach((element) => {
            this.connectLink(element, nodes);
        });

        // Return the interpreter result
        return {
            nodes,

            getValuesAtTime: (time: number) => {
                // Collect control values and create an evaluation context
                const controlsMap = this.collectControlValues(nodes, time);

                // Make the control values available to all processor nodes
                this.updateProcessorControls(nodes, controlsMap);

                const values: Record<string, number> = {};

                for (const [name, node] of Object.entries(nodes)) {
                    values[name] = node.getValue(time);
                }

                return values;
            },

            getSamplesForNode: (
                nodeName: string,
                startTime?: number,
                endTime?: number,
                sampleCount?: number,
            ): SignalSamples | null => {
                // Use defaults if parameters not provided
                const start = startTime !== undefined ? startTime : 0;
                const end = endTime !== undefined ? endTime : this.options.defaultDuration || 1.0;
                const samples =
                    sampleCount !== undefined
                        ? sampleCount
                        : Math.ceil((end - start) * this.options.sampleRate * 1000);

                const node = nodes[nodeName];
                if (!node) {
                    return null;
                }

                // Collect control values at the start time and update processors
                const controlsMap = this.collectControlValues(nodes, start);
                this.updateProcessorControls(nodes, controlsMap);

                return node.getSamples(start, end, samples);
            },
        };
    }

    /**
     * Collect control values from all control nodes
     */
    private collectControlValues(nodes: Record<string, SignalNode>, time: number): ControlValues {
        const controlsMap: ControlValues = {};

        // Populate the controls map with current values from control nodes
        for (const [name, node] of Object.entries(nodes)) {
            if (node.type === 'control') {
                controlsMap[name] = node.getValue(time);
            }
        }

        console.log(`SignaliumInterpreter: Collected control values at time ${time}:`, controlsMap);
        return controlsMap;
    }

    /**
     * Update all processor nodes with current control values
     */
    private updateProcessorControls(
        nodes: Record<string, SignalNode>,
        controlsMap: ControlValues,
    ): void {
        console.log(`SignaliumInterpreter: Updating processors with control values:`, controlsMap);

        // Make the control values available to all processor nodes
        for (const node of Object.values(nodes)) {
            if (node.type === 'processor') {
                (node as ProcessorNode)._setControlValues?.(controlsMap);
            }
        }
    }

    /**
     * Connect a link between nodes
     */
    private connectLink(link: Link, nodes: Record<string, SignalNode>): void {
        if (!link.source || !link.target) {
            return;
        }

        console.log('Connecting link:', link);

        let sourceNode: SignalNode | undefined;
        let sourceOutput: string | undefined;
        let targetNode: SignalNode | undefined;
        let targetInput: string | undefined;

        // Get source node and output
        if (link.source.parent && link.source.parent.element && link.source.field) {
            const sourceNodeName = link.source.parent.element.ref?.name;
            if (sourceNodeName) {
                sourceNode = nodes[sourceNodeName];
                sourceOutput = link.source.field.ref?.name;
                console.log(`Link source: Processor ${sourceNodeName}, output ${sourceOutput}`);
            }
        } else if (link.source.element) {
            const sourceNodeName = link.source.element.ref?.name;
            if (sourceNodeName) {
                sourceNode = nodes[sourceNodeName];
                console.log(`Link source: ${sourceNodeName}`);
            }
        }

        // Get target node and input
        if (link.target.parent && link.target.parent.element && link.target.field) {
            const targetNodeName = link.target.parent.element.ref?.name;
            if (targetNodeName) {
                targetNode = nodes[targetNodeName];
                targetInput = link.target.field.ref?.name;
                console.log(`Link target: Processor ${targetNodeName}, input ${targetInput}`);
            }
        } else if (link.target.element) {
            const targetNodeName = link.target.element.ref?.name;
            if (targetNodeName) {
                targetNode = nodes[targetNodeName];
                console.log(`Link target: ${targetNodeName}`);
            }
        }

        // Connect nodes based on their types
        if (sourceNode && targetNode) {
            if (targetNode.type === 'screen') {
                // For screens, check if the source is a processor with multiple outputs
                if (sourceNode.type === 'processor' && sourceOutput) {
                    // Pass both the node and the specific output name
                    const outputSourceNode: ProcessorOutputRef = {
                        node: sourceNode as IProcessorNode,
                        output: sourceOutput,
                    };
                    (targetNode as InputCapableNode).setInput(outputSourceNode);
                    console.log(
                        `Connected screen ${targetNode.name} to processor ${sourceNode.name}, output ${sourceOutput}`,
                    );
                } else {
                    // Otherwise, pass the source node directly
                    (targetNode as InputCapableNode).setInput(sourceNode);
                    console.log(
                        `Connected screen ${targetNode.name} to ${sourceNode.name} (${sourceNode.type})`,
                    );
                }
            } else if (targetNode.type === 'processor' && sourceNode) {
                // We need to rebuild the processor with its inputs
                const processorNode = targetNode as IProcessorNode;

                // Ensure we're working with a processor element
                if (isProcessor(processorNode.element)) {
                    const processor = processorNode.element;

                    // Create input mapping
                    const inputNodes: Record<string, SignalNode | ProcessorOutputRef> = {};

                    // First copy any existing inputs
                    for (const inputName of processorNode.getInputNames()) {
                        const input = processorNode.getInput(inputName);
                        if (input) {
                            inputNodes[inputName] = input;
                        }
                    }

                    // Then add the new input
                    if (targetInput) {
                        // For processors with multiple outputs, we need to handle the output name
                        if (sourceNode.type === 'processor' && sourceOutput) {
                            // Store reference to specific output when connecting from processor
                            const outputSourceNode: ProcessorOutputRef = {
                                node: sourceNode as IProcessorNode,
                                output: sourceOutput,
                            };
                            inputNodes[targetInput] = outputSourceNode;
                            console.log(
                                `Connected processor ${targetNode.name} input ${targetInput} to processor ${sourceNode.name}, output ${sourceOutput}`,
                            );
                        } else {
                            inputNodes[targetInput] = sourceNode;
                            console.log(
                                `Connected processor ${targetNode.name} input ${targetInput} to ${sourceNode.name} (${sourceNode.type})`,
                            );
                        }
                    }

                    // Create a new processor node with all inputs
                    const newProcessor = new ProcessorNode(processor, inputNodes);

                    // Make sure the new processor has the current control values by collecting them
                    const currentControlValues: ControlValues = {};
                    for (const [nodeName, node] of Object.entries(nodes)) {
                        if (node.type === 'control') {
                            currentControlValues[nodeName] = node.getValue(0); // Use time 0 for initial values
                        }
                    }

                    // Apply control values if any exist
                    if (Object.keys(currentControlValues).length > 0) {
                        console.log(
                            `Setting control values for new processor ${newProcessor.name}:`,
                            currentControlValues,
                        );
                        newProcessor._setControlValues(currentControlValues);
                    }

                    nodes[newProcessor.name] = newProcessor;

                    console.log(
                        `Rebuilt processor ${newProcessor.name} with inputs:`,
                        Object.keys(inputNodes),
                    );
                }
            }
        }
    }
}
