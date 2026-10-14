import type { NodeProps } from '@xyflow/react';
import { INPUT, type ScreenNode as ScreenFlowNode } from '../flow/to-flow';
import { NodeCard, Socket } from './NodeCard';
import { ScopeCanvas } from './ScopeCanvas';

/** A screen: the signal arriving on its input, around the playhead. */
export function ScreenNode({ data }: NodeProps<ScreenFlowNode>) {
    const { name, samples } = data;
    const current =
        samples?.currentIndex !== undefined ? samples.values[samples.currentIndex] : undefined;

    return (
        <NodeCard kind="screen" name={name} aside={current?.toFixed(2)}>
            <Socket id={INPUT} side="in" />
            <ScopeCanvas
                samples={samples}
                width={276}
                height={140}
                axes
                emptyLabel="Nothing connected"
                label={`${name}: screen`}
            />
        </NodeCard>
    );
}
