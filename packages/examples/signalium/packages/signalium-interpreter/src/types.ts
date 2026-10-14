/**
 * Types for the Signalium Interpreter
 */

import type {
    Control,
    Processor,
    Screen,
    SignalGenerator,
} from '../../../src/language/generated/ast.js';

/**
 * Signal value provider function
 * Returns the value of a signal at a given time
 */
export type SignalValueProvider = (time: number) => number;

/**
 * Signal samples over a time range
 */
export type SignalSamples = {
    times: number[];
    values: number[];
};

/**
 * Map of control names to their values
 */
export type ControlValues = Record<string, number>;

/**
 * Evaluation context for expressions
 */
export type EvaluationContext = {
    time: number;
    variables: Record<string, number>;
    controls: ControlValues;
};

/**
 * Signal node in the computation graph
 */
export interface SignalNode {
    /** Name of the node */
    name: string;
    /** Type of the node */
    type: 'generator' | 'processor' | 'control' | 'screen';
    /** Get the value at a specific time */
    getValue(time: number): number;
    /** Get samples over a time range */
    getSamples(startTime: number, endTime: number, sampleCount: number): SignalSamples;
    /** Original AST element */
    element: SignalGenerator | Processor | Control | Screen;
}

/**
 * Interface for processor output reference
 */
export interface ProcessorOutputRef {
    node: IProcessorNode;
    output: string;
}

/**
 * Type guard for ProcessorOutputRef
 * Checks if an object is a ProcessorOutputRef
 */
export function isProcessorOutputRef(obj: unknown): obj is ProcessorOutputRef {
    return (
        typeof obj === 'object' &&
        obj !== null &&
        'node' in obj &&
        'output' in obj &&
        typeof (obj as ProcessorOutputRef).output === 'string'
    );
}

/**
 * Interface for nodes that can accept inputs
 */
export interface InputCapableNode extends SignalNode {
    setInput(node: SignalNode | ProcessorOutputRef, inputName?: string): void;
    getInput(inputName?: string): SignalNode | ProcessorOutputRef | null;
}

/**
 * Interface for processor nodes with multiple inputs and outputs
 */
export interface IProcessorNode extends SignalNode, InputCapableNode {
    getValue(time: number, outputName?: string): number;
    getSamples(
        startTime: number,
        endTime: number,
        sampleCount: number,
        outputName?: string,
    ): SignalSamples;
    hasOutput(outputName: string): boolean;
    getOutputNames(): string[];
    getInputNames(): string[];
    getInput(inputName: string): SignalNode | ProcessorOutputRef | null;
}

/**
 * Interface for generator node with frequency field
 */
export interface GeneratorNodeWithFreq extends SignalNode {
    type: 'generator';
    frequency: number;
}

/**
 * Configuration options for the interpreter
 */
export interface InterpreterOptions {
    /** Sample rate in kHz */
    sampleRate: number;
    /** Default duration for sampling in seconds */
    defaultDuration?: number;
}

/**
 * Results from running the interpreter
 */
export interface InterpreterResult {
    /** All signal nodes in the graph */
    nodes: Record<string, SignalNode>;
    /** Get all values for all nodes at a specific time */
    getValuesAtTime(time: number): Record<string, number>;
    /** Get samples for a node over a time range */
    getSamplesForNode(
        nodeName: string,
        startTime?: number,
        endTime?: number,
        sampleCount?: number,
    ): SignalSamples | null;
}
