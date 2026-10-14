# Signalium Interpreter

A JavaScript/TypeScript interpreter for the Signalium DSL that enables real-time signal processing and visualization with a focus on digital signal processing concepts.

## Features

- Evaluates Signalium programs and generates waveform data
- Simulates signal generators, processors, controls, and screens
- Provides time-based sampling with configurable sample rates
- Supports all Signalium expression types including math functions
- Implements topological sorting for proper signal flow evaluation
- Handles complex interconnected processor networks
- Real-time control value updates
- Robust error handling and undefined expression detection

## Architecture

The Signalium Interpreter consists of several key components:

- **Interpreter Core**: Manages the evaluation pipeline and node connections
- **Node Evaluators**: Specialized handlers for different node types:
    - `GeneratorEvaluator`: Creates signal sources (sine, square, etc.)
    - `ProcessorEvaluator`: Transforms input signals based on expressions
    - `ScreenEvaluator`: Captures output signals for visualization
    - `ControlEvaluator`: Provides user-adjustable parameter values
- **Expression Evaluator**: Calculates mathematical expressions
- **Sample Cache**: Optimizes performance for visualization and playback

## Installation

```bash
npm install signalium-interpreter
# or
yarn add signalium-interpreter
```

## Basic Usage

```typescript
import { SignaliumInterpreter } from 'signalium-interpreter';
import { deserializeAST } from 'langium-ast-helper';

// Create a signal interpreter with 44.1 kHz sample rate
const interpreter = new SignaliumInterpreter({
    sampleRate: 44.1,
    defaultDuration: 1.0, // Default to 1 second of signal
});

// Parse and interpret a Signalium program
const signaliumModel = deserializeAST(signaliumContent) as Signalium;
const result = interpreter.interpret(signaliumModel);

// Get values at a specific time
const valuesAtTime = result.getValuesAtTime(0.5); // Values at 0.5 seconds

// Get signal samples for visualization
const samples = result.getSamplesForNode('generatorName', 0, 1, 100);
// Returns { times: number[], values: number[] }
```

## Working with Processor Nodes

Processor nodes can have multiple inputs and outputs:

```typescript
// Get samples from a specific processor output
const processorSamples = result.getSamplesForProcessorOutput(
    'processorName',
    'outputName',
    0,
    1,
    100,
);

// Check if a processor has a specific output
const hasOutput = (result.nodes['processorName'] as ProcessorNode).hasOutput('outputName');

// Get all available outputs for a processor
const outputs = (result.nodes['processorName'] as ProcessorNode).getOutputNames();
```

## Configuring Controls

Control nodes are stateful and can be updated at runtime:

```typescript
// Update a control value
const controlNode = result.nodes['controlName'] as ControlNode;
controlNode.setValue(0.75);

// Get current control values
const currentValues = interpreter.getControlValues();
// Returns { controlName: controlValue, ... }

// Set multiple control values at once
interpreter.setControlValues({
    control1: 0.5,
    control2: 0.8,
});
```

## Handling Signal Dependencies

The interpreter automatically detects and manages signal dependencies:

```typescript
// The topological sort ensures proper evaluation order
const processingOrder = interpreter.getProcessingOrder();
console.log('Nodes will be processed in this order:', processingOrder);
```

## Error Handling

The interpreter includes robust error handling:

```typescript
try {
    const result = interpreter.interpret(signaliumModel);
} catch (error) {
    console.error('Interpretation error:', error.message);
}
```

## Advanced Configuration

Fine-tune the interpreter's behavior:

```typescript
const interpreter = new SignaliumInterpreter({
    sampleRate: 48.0, // 48 kHz sampling rate
    defaultDuration: 5.0, // 5 seconds default duration
    debug: true, // Enable detailed logging
});
```

## Recent Improvements

- **Dependency Resolution**: Implemented topological sorting for correct evaluation order
- **Enhanced Error Handling**: Better detection and reporting of undefined expressions
- **Control Value Management**: Improved system for updating and tracking control values
- **Performance Optimizations**: More efficient sample caching and calculation
- **Type Safety**: Reduced usage of `any` types and improved interfaces
