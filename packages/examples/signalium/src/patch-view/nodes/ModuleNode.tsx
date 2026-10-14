import { useContext, useEffect, useState } from 'react';
import type { NodeProps } from '@xyflow/react';
import { INPUT, MODULATION, OUTPUT, type ModuleNode as ModuleFlowNode } from '../flow/to-flow';
import { SoundContext } from '../sound-context';
import { NodeCard, Socket } from './NodeCard';

const CELL_LABELS = {
    hit: 'hit',
    accent: 'accented hit',
    rest: 'rest',
    hold: 'held',
    note: 'note',
    chord: 'chord',
    group: 'split step',
} as const;

/**
 * Every module but a knob or a screen: its kind, its settings as written,
 * a pattern's steps, and its sockets.
 */
export function ModuleNode({ data }: NodeProps<ModuleFlowNode>) {
    const { name, kind, detail, facts, inputs, output, modulated, steps } = data;
    const numbered = inputs.length > 1 || (inputs.length === 1 && inputs[0] !== INPUT);
    const current = useCurrentStep(steps ? name : undefined);

    return (
        <NodeCard kind={kind} name={name}>
            {modulated && <Socket id={MODULATION} side="mod" />}
            {inputs.length === 1 && !numbered && <Socket id={INPUT} side="in" />}
            {detail && <span className="patch-node-detail">{detail}</span>}
            {steps && (
                <div className="patch-steps" role="img" aria-label={`${steps.length} steps`}>
                    {steps.map((cell, index) => (
                        <span
                            key={index}
                            className="patch-step"
                            data-cell={cell}
                            data-current={index === current || undefined}
                            title={CELL_LABELS[cell]}
                        />
                    ))}
                </div>
            )}
            {facts.length > 0 && (
                <dl className="patch-facts">
                    {facts.map(([label, value]) => (
                        <div key={label} className="patch-fact">
                            <dt>{label}</dt>
                            <dd>{value}</dd>
                        </div>
                    ))}
                </dl>
            )}
            {numbered && (
                <div className="patch-sockets">
                    <div>
                        {inputs.map((input) => (
                            <Socket
                                key={input}
                                id={input}
                                side="in"
                                label={`.${input}`}
                                detail={`Input ${input}`}
                            />
                        ))}
                    </div>
                </div>
            )}
            {output && <Socket id={OUTPUT} side="out" />}
        </NodeCard>
    );
}

/** The step a pattern is on while the patch plays, followed once a frame. */
function useCurrentStep(pattern: string | undefined): number | undefined {
    const sound = useContext(SoundContext);
    const [step, setStep] = useState<number>();
    useEffect(() => {
        if (!sound || !pattern) return;
        let frame = requestAnimationFrame(function follow() {
            setStep(sound.step(pattern));
            frame = requestAnimationFrame(follow);
        });
        return () => cancelAnimationFrame(frame);
    }, [sound, pattern]);
    return step;
}
