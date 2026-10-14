import type { NodeProps } from '@xyflow/react';
import { INPUT, type ScreenNode as ScreenFlowNode } from '../flow/to-flow';
import { NodeCard, Socket } from './NodeCard';
import { ScopeCanvas } from './ScopeCanvas';

/** A screen: the sound arriving on its input, as a waveform or a spectrum. */
export function ScreenNode({ data }: NodeProps<ScreenFlowNode>) {
    const { name, spectrum, samples } = data;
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
                emptyLabel="Shows the sound while the patch plays"
                label={`${name}: ${spectrum ? 'spectrum' : 'scope'}`}
            />
        </NodeCard>
    );
}
