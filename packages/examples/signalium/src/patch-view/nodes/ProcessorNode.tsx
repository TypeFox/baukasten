import type { NodeProps } from '@xyflow/react';
import type { ProcessorNode as ProcessorFlowNode } from '../flow/to-flow';
import { NodeCard, Socket } from './NodeCard';

/** A processor: its named inputs on the left and outputs on the right. */
export function ProcessorNode({ data }: NodeProps<ProcessorFlowNode>) {
    const { name, inputs, outputs, outputDomains } = data;

    return (
        <NodeCard kind="processor" name={name}>
            <div className="patch-sockets">
                <div>
                    {inputs.map((input) => (
                        <Socket
                            key={input}
                            id={input}
                            side="in"
                            label={input}
                            detail={`Input ${input}`}
                        />
                    ))}
                </div>
                <div>
                    {outputs.map((output) => (
                        <Socket
                            key={output}
                            id={output}
                            side="out"
                            label={output}
                            detail={
                                outputDomains[output] === 'frequency'
                                    ? `Output ${output}: a spectrum`
                                    : `Output ${output}: a signal over time`
                            }
                        />
                    ))}
                </div>
            </div>
        </NodeCard>
    );
}
