import type { NodeProps } from '@xyflow/react';
import { OUTPUT, type GeneratorNode as GeneratorFlowNode } from '../flow/to-flow';
import { NodeCard, Socket } from './NodeCard';
import { ScopeCanvas } from './ScopeCanvas';

/** A signal source: its settings, and what it is producing around the playhead. */
export function GeneratorNode({ data }: NodeProps<GeneratorFlowNode>) {
    const { name, waveform, freq, amp, samples } = data;
    const current =
        samples?.currentIndex !== undefined ? samples.values[samples.currentIndex] : undefined;

    return (
        <NodeCard kind="generator" name={name} aside={current?.toFixed(2)}>
            <dl className="patch-facts">
                <dt>Wave</dt>
                <dd>{waveform}</dd>
                <dt>Frequency</dt>
                <dd>{freq !== undefined ? `${freq} Hz` : '—'}</dd>
                <dt>Amplitude</dt>
                <dd>{amp}</dd>
            </dl>
            <ScopeCanvas
                samples={samples}
                width={216}
                height={96}
                steps={waveform === 'square'}
                label={`${name}: ${waveform} wave`}
            />
            <Socket id={OUTPUT} side="out" />
        </NodeCard>
    );
}
