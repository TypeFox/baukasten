import type { NodeTypes } from '@xyflow/react';
import { ControlNode } from './ControlNode';
import { GeneratorNode } from './GeneratorNode';
import { ProcessorNode } from './ProcessorNode';
import { ScreenNode } from './ScreenNode';

/** React Flow's renderer for each node `type` the flow produces. */
export const nodeTypes: NodeTypes = {
    generator: GeneratorNode,
    control: ControlNode,
    processor: ProcessorNode,
    screen: ScreenNode,
};
