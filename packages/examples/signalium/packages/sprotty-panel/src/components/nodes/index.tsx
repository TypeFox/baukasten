import { GeneratorNode } from './GeneratorNode';
import { ControlNode } from './ControlNode';
import { ProcessorNode } from './ProcessorNode';
import { ScreenNode } from './ScreenNode';
import { NODE_TYPES } from '../../utils/ast-to-flow';

// Node types mapping for React Flow
export const nodeTypes = {
  [NODE_TYPES.GENERATOR]: GeneratorNode,
  [NODE_TYPES.PROCESSOR]: ProcessorNode,
  [NODE_TYPES.CONTROL]: ControlNode,
  [NODE_TYPES.SCREEN]: ScreenNode,
};

export * from './GeneratorNode';
export * from './ControlNode';
export * from './ProcessorNode';
export * from './ScreenNode'; 