import { Screen } from '../../../../src/language/generated/ast.js';
import {
    SignalNode,
    SignalSamples,
    ProcessorOutputRef,
    InputCapableNode,
    isProcessorOutputRef,
} from '../types.js';

/**
 * Implementation of a screen node
 */
export class ScreenNode implements InputCapableNode {
    public name: string;
    public type: 'screen';
    public element: Screen;
    private inputNode: SignalNode | ProcessorOutputRef | null;

    constructor(screen: Screen) {
        this.name = screen.name;
        this.type = 'screen';
        this.element = screen;
        this.inputNode = null;
    }

    /**
     * Connect an input node to this screen
     */
    setInput(node: SignalNode | ProcessorOutputRef, _inputName?: string): void {
        this.inputNode = node;
    }

    /**
     * Get the value displayed on the screen at the given time
     */
    getValue(time: number): number {
        if (!this.inputNode) {
            return 0;
        }

        // Handle input from processor with specific output
        if (isProcessorOutputRef(this.inputNode)) {
            const { node, output } = this.inputNode;
            return node.getValue(time, output);
        }

        // Standard input node
        return this.inputNode.getValue(time);
    }

    /**
     * Get samples for the screen over a time range
     */
    getSamples(startTime: number, endTime: number, sampleCount: number): SignalSamples {
        if (!this.inputNode) {
            // Return zero samples if no input
            const times: number[] = [];
            const values: number[] = [];

            const step = (endTime - startTime) / (sampleCount - 1);

            for (let i = 0; i < sampleCount; i++) {
                times.push(startTime + i * step);
                values.push(0);
            }

            return { times, values };
        }

        // Handle input from processor with specific output
        if (isProcessorOutputRef(this.inputNode)) {
            const { node, output } = this.inputNode;
            const samples = node.getSamples(startTime, endTime, sampleCount, output);
            console.log(
                `ScreenNode ${this.name} got samples from processor output:`,
                output,
                samples ? samples.values.slice(0, 5) : 'No samples',
            );
            return { times: samples.times, values: samples.values };
        }

        // Delegate to standard input node
        const samples = this.inputNode.getSamples(startTime, endTime, sampleCount);
        return { times: samples.times, values: samples.values };
    }

    /**
     * Check if the screen has an input connected
     */
    hasInput(): boolean {
        return this.inputNode !== null;
    }

    /**
     * Get the connected input node
     */
    getInput(_inputName?: string): SignalNode | ProcessorOutputRef | null {
        return this.inputNode;
    }
}
