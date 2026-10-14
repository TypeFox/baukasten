import { useContext, useEffect, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import { INPUT, type SampleWindow, type ScreenNode as ScreenFlowNode } from '../flow/to-flow';
import type { ScreenTrace } from '../sound';
import { SoundContext } from '../sound-context';
import { NodeCard, Socket } from './NodeCard';
import { ScopeCanvas } from './ScopeCanvas';

function toWindow(trace: ScreenTrace | undefined): SampleWindow | undefined {
    if (!trace || trace.values.length === 0) return undefined;
    const { values, seconds } = trace;
    return {
        times: values.map((_, index) => (seconds ? (index / values.length) * seconds : index)),
        values: [...values],
    };
}

/**
 * A screen: the sound arriving on its input, as a waveform or a spectrum.
 * Live from its analyser while the patch plays; a short offline render of
 * it while stopped.
 */
export function ScreenNode({ data }: NodeProps<ScreenFlowNode>) {
    const { name, spectrum } = data;
    const sound = useContext(SoundContext);
    const [trace, setTrace] = useState<ScreenTrace>();

    useEffect(() => {
        if (!sound) return;
        const read = () => setTrace(sound.trace(name));
        read();
        const unsubscribe = sound.subscribe(read);
        let frame = requestAnimationFrame(function follow() {
            if (sound.playing) read();
            frame = requestAnimationFrame(follow);
        });
        return () => {
            unsubscribe();
            cancelAnimationFrame(frame);
        };
    }, [sound, name]);

    return (
        <NodeCard kind="screen" name={name} aside={spectrum ? 'spectrum' : 'scope'}>
            <Socket id={INPUT} side="in" />
            <ScopeCanvas
                samples={toWindow(trace)}
                width={276}
                height={140}
                axes={!spectrum}
                emptyLabel="Shows the sound once the patch compiles"
                label={`${name}: ${spectrum ? 'spectrum' : 'scope'}`}
            />
        </NodeCard>
    );
}
