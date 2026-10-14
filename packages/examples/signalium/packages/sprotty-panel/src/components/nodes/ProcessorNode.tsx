import { Handle, Position, NodeProps } from '@xyflow/react';

type ProcessorNodeProps = NodeProps & {
    data: {
        label: string;
        inputs: string[];
        outputs: string[];
        outputDomains?: Record<string, 'time' | 'frequency'>;
    };
};

export function ProcessorNode({ data }: ProcessorNodeProps) {
    const { inputs, outputs, outputDomains = {} } = data;

    // Calculate handle positions
    const getHandleYPosition = (index: number, total: number): number => {
        if (total === 1) return 50;
        const spacing = 100 / (total + 1);
        return spacing * (index + 1);
    };

    return (
        <div className="p-3 border border-slate-300 rounded-lg bg-white shadow-md w-60 select-none">
            {/* Drag handle at the top of the node */}
            <div className="h-1.5 w-12 bg-slate-200 rounded-full mx-auto mb-2 cursor-move" />

            <div className="font-semibold text-slate-700 mb-2">{data.label}</div>

            <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="border-r pr-2">
                    <div className="font-medium text-slate-600 mb-1">Inputs</div>
                    <ul className="list-none">
                        {inputs.map((input, i) => (
                            <li key={input} className="py-1 relative">
                                <span>{input}</span>
                                <Handle
                                    type="target"
                                    position={Position.Left}
                                    id={input}
                                    className="w-2 h-2 bg-blue-500/70 pointer-events-none"
                                    isConnectable={false}
                                    style={{
                                        top: `${getHandleYPosition(i, inputs.length)}%`,
                                        left: -5
                                    }}
                                />
                            </li>
                        ))}
                    </ul>
                </div>

                <div className="pl-2">
                    <div className="font-medium text-slate-600 mb-1">Outputs</div>
                    <ul className="list-none">
                        {outputs.map((output, i) => (
                            <li key={output} className="py-1 relative flex items-center gap-1">
                                {/* Domain icon */}
                                {outputDomains[output] === 'frequency' ? (
                                    <span className="text-xs text-violet-600" title="Frequency Domain">⊻</span>
                                ) : (
                                    <span className="text-xs text-blue-600" title="Time Domain">⊟</span>
                                )}
                                <span>{output}</span>
                                <Handle
                                    type="source"
                                    position={Position.Right}
                                    id={output}
                                    className="w-2 h-2 bg-green-500/70 pointer-events-none"
                                    isConnectable={false}
                                    style={{
                                        top: `${getHandleYPosition(i, outputs.length)}%`,
                                        right: -5
                                    }}
                                />
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
        </div>
    );
} 