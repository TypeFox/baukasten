import type { NodeProps } from '@xyflow/react';
import { Slider } from 'baukasten-ui/core';
import { OUTPUT, type KnobNode as KnobFlowNode } from '../flow/to-flow';
import { NodeCard, Socket } from './NodeCard';

/** A knob: turning it changes the value the patch reads, live. */
export function KnobNode({ id, data }: NodeProps<KnobFlowNode>) {
    const { name, min, max, value = data.default, onChange } = data;

    return (
        <NodeCard kind="knob" name={name} aside={value.toFixed(2)}>
            {/* `nodrag`: dragging the slider moves the knob, not the node. */}
            <div className="nodrag">
                <Slider
                    min={min}
                    max={max}
                    step={(max - min) / 100}
                    value={value}
                    onChange={(next) => onChange?.(id, next)}
                    showMinMax
                    fullWidth
                    aria-label={name}
                />
            </div>
            <Socket id={OUTPUT} side="out" />
        </NodeCard>
    );
}
