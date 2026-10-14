import { Expression, isHarmonicObject, Processor } from '../../../../src/language/generated/ast.js';
import {
    ControlValues,
    EvaluationContext,
    isProcessorOutputRef,
    SignalNode,
    SignalSamples,
    IProcessorNode,
    ProcessorOutputRef,
    InputCapableNode,
} from '../types.js';
import { ExpressionEvaluator } from './expression-evaluator.js';
import { HarmonicObjectEvaluator } from './frequency/harmonic-evaluator.js';

/**
 * Implementation of a processor node
 */
export class ProcessorNode implements IProcessorNode, InputCapableNode {
    public name: string;
    public type: 'processor';
    public element: Processor;
    private inputs: Record<string, SignalNode | ProcessorOutputRef>;
    private outputExpressions: Record<string, Expression>;
    private expressionEvaluator: ExpressionEvaluator;
    private harmonicEvaluator: HarmonicObjectEvaluator;
    private controlValues: ControlValues = {};

    constructor(processor: Processor, inputNodes: Record<string, SignalNode | ProcessorOutputRef>) {
        this.name = processor.name;
        this.type = 'processor';
        this.element = processor;
        this.inputs = {};
        this.outputExpressions = {};
        this.expressionEvaluator = new ExpressionEvaluator();
        this.harmonicEvaluator = new HarmonicObjectEvaluator();

        // Map the inputs
        if (processor.inputs && processor.inputs.length > 0) {
            for (const input of processor.inputs) {
                const inputName = input.name;
                if (inputNodes[inputName]) {
                    this.inputs[inputName] = inputNodes[inputName];
                }
            }
        }

        // Map the output expressions
        if (processor.outputs && processor.outputs.length > 0) {
            console.log(`ProcessorNode ${this.name}: Parsing ${processor.outputs.length} outputs`);
            for (const output of processor.outputs) {
                console.log(`ProcessorNode ${this.name}: Output ${output.name}`, output);
                this.outputExpressions[output.name] = output as unknown as Expression;
            }
        } else {
            console.warn(`ProcessorNode ${this.name}: No outputs defined in processor`);
        }
    }

    /**
     * Set an input for this processor
     */
    setInput(node: SignalNode | ProcessorOutputRef, inputName: string): void {
        this.inputs[inputName] = node;
    }

    /**
     * Get an input for this processor
     */
    getInput(inputName: string): SignalNode | ProcessorOutputRef | null {
        return this.inputs[inputName] || null;
    }

    /**
     * Set the current control values to use during expression evaluation
     * This is an internal method used by the interpreter
     */
    _setControlValues(values: ControlValues): void {
        console.log(`ProcessorNode ${this.name}: Setting control values:`, values);
        this.controlValues = values;
    }

    /**
     * Get the value of a specific output at the given time
     */
    getValue(time: number, outputName?: string): number {
        // Default to first output if none specified
        if (!outputName && this.element.outputs && this.element.outputs.length > 0) {
            outputName = this.element.outputs[0].name;
        }

        if (!outputName || !this.outputExpressions[outputName]) {
            console.warn(
                `ProcessorNode ${this.name}: getValue called with invalid output name: ${outputName}`,
            );
            return 0;
        }

        // Collect input values
        const variables: Record<string, number> = {};
        for (const [inputName, inputNodeOrObj] of Object.entries(this.inputs)) {
            if (isProcessorOutputRef(inputNodeOrObj)) {
                // This is a connection from a processor with a specific output
                const { node, output } = inputNodeOrObj;
                variables[inputName] = (node as IProcessorNode).getValue(time, output);
            } else {
                // Standard input node
                variables[inputName] = (inputNodeOrObj as SignalNode).getValue(time);
            }
        }

        // Debug the input variables and control values
        if (time === 0 || time === 0.5) {
            console.log(
                `ProcessorNode ${this.name}: Input variables at time ${time}:`,
                JSON.stringify(variables),
                'Input keys:',
                Object.keys(this.inputs),
                'Control values:',
                JSON.stringify(this.controlValues),
                'Output expression:',
                this.outputExpressions[outputName],
            );
        }

        // Create evaluation context
        const context: EvaluationContext = {
            time,
            variables,
            controls: this.controlValues, // Use the current control values
        };

        // Get the output definition
        const outputDef = this.outputExpressions[outputName];

        // Check if the output definition exists
        if (!outputDef) {
            console.error(`ProcessorNode ${this.name}: No output found with name ${outputName}`);
            return 0;
        }

        // Debug the expression object
        if (time === 0) {
            console.log(
                `ProcessorNode ${this.name}: Using expression for output ${outputName}:`,
                outputDef,
            );
        }

        // Determine how to evaluate based on the output type
        try {
            // Check if this is a HarmonicObject (frequency domain)
            if (isHarmonicObject(outputDef)) {
                // Use the harmonic evaluator to convert frequency to time domain
                const result = this.harmonicEvaluator.evaluateAtTime(outputDef, context);

                // Debug the output for the first few samples
                if (time === 0 || time === 0.5) {
                    console.log(
                        `ProcessorNode ${this.name}: HarmonicObject output ${outputName} = ${result} at time ${time}`,
                    );
                }

                return result;
            } else {
                // Regular expression evaluation (time domain)
                const result = this.expressionEvaluator.evaluate(outputDef, context);

                // Debug the output for the first few samples
                if (time === 0 || time === 0.5) {
                    console.log(
                        `ProcessorNode ${this.name}: Expression output ${outputName} = ${result} at time ${time}`,
                    );
                }

                return result;
            }
        } catch (error) {
            console.error(
                `ProcessorNode ${this.name}: Error evaluating output ${outputName}:`,
                error,
            );
            return 0;
        }
    }

    /**
     * Get samples for a specific output over a time range
     */
    getSamples(
        startTime: number,
        endTime: number,
        sampleCount: number,
        outputName?: string,
    ): SignalSamples {
        // Default to first output if none specified
        if (!outputName && this.element.outputs && this.element.outputs.length > 0) {
            outputName = this.element.outputs[0].name;
        }

        if (!outputName || !this.outputExpressions[outputName]) {
            console.warn(
                `ProcessorNode ${this.name}: getSamples called with invalid output name: ${outputName}`,
            );
            // Return zeros if no valid output
            const times: number[] = [];
            const values: number[] = [];
            const step = (endTime - startTime) / (sampleCount - 1);
            for (let i = 0; i < sampleCount; i++) {
                times.push(startTime + i * step);
                values.push(0);
            }
            return { times, values };
        }

        console.log(
            `ProcessorNode ${this.name}: getSamples for output ${outputName}, sample count: ${sampleCount}`,
        );

        // Get the output definition
        const outputDef = this.outputExpressions[outputName];

        // Check if this is a HarmonicObject (frequency domain)
        if (isHarmonicObject(outputDef)) {
            // Collect input values for context
            const variables: Record<string, number> = {};
            for (const [inputName, inputNodeOrObj] of Object.entries(this.inputs)) {
                // Just use the value at start time for simplicity
                if (isProcessorOutputRef(inputNodeOrObj)) {
                    const { node, output } = inputNodeOrObj;
                    variables[inputName] = (node as IProcessorNode).getValue(startTime, output);
                } else {
                    variables[inputName] = (inputNodeOrObj as SignalNode).getValue(startTime);
                }
            }

            // Create context without time (will be added in the evaluator)
            const context = {
                variables,
                controls: this.controlValues,
            };

            // Use the harmonic evaluator directly for better performance
            return this.harmonicEvaluator.getSamples(
                outputDef,
                startTime,
                endTime,
                sampleCount,
                context,
            );
        } else {
            // Regular time-domain expression - sample at each time point
            const times: number[] = [];
            const values: number[] = [];

            const step = (endTime - startTime) / (sampleCount - 1);

            for (let i = 0; i < sampleCount; i++) {
                const time = startTime + i * step;
                times.push(time);
                values.push(this.getValue(time, outputName));
            }

            return { times, values };
        }
    }

    /**
     * Get a list of available output names
     */
    getOutputNames(): string[] {
        return Object.keys(this.outputExpressions);
    }

    /**
     * Get a list of input names
     */
    getInputNames(): string[] {
        return Object.keys(this.inputs);
    }

    /**
     * Check if this processor has a specific output
     */
    hasOutput(outputName: string): boolean {
        return outputName in this.outputExpressions;
    }
}
