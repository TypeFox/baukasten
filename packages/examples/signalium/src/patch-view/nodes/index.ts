import type { NodeTypes } from '@xyflow/react';
import { KnobNode } from './KnobNode';
import { ModuleNode } from './ModuleNode';
import { ScreenNode } from './ScreenNode';

/** React Flow's renderer for each node `type` the flow produces. */
export const nodeTypes: NodeTypes = {
    module: ModuleNode,
    knob: KnobNode,
    screen: ScreenNode,
};
