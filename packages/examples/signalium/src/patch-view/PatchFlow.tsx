import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Background,
    Controls,
    Panel,
    ReactFlow,
    applyNodeChanges,
    useReactFlow,
    type Edge,
    type OnNodesChange,
} from '@xyflow/react';
import { Icon, IconButton } from 'baukasten-ui/core';
import { SignaliumInterpreter } from 'signalium-interpreter/src/index.js';
import type { Patch } from '../language/generated/ast.js';
import { layoutFlow } from './flow/layout';
import { toFlow, type PatchNode } from './flow/to-flow';
import { nodeTypes } from './nodes';
import { windowAt, type Playback } from './playback';

type Samples = { times: number[]; values: number[] };

/**
 * Every node's samples over the whole range, plus half again so the window
 * near the end still has signal to its right.
 */
function sampleAll(
    patch: Patch,
    controlValues: Record<string, number>,
    { startTime, endTime, sampleRate }: Playback,
): Record<string, Samples> {
    let result;
    try {
        // The interpreter takes its rate in kHz.
        result = new SignaliumInterpreter({ sampleRate: 44.1 }).interpret(patch, controlValues);
    } catch (error) {
        console.error('Signalium could not interpret the patch:', error);
        return {};
    }

    const end = endTime + (endTime - startTime) * 0.5;
    const count = Math.ceil(sampleRate * (end - startTime));
    const samples: Record<string, Samples> = {};
    for (const name of Object.keys(result.nodes)) {
        const found = result.getSamplesForNode(name, startTime, end, count);
        if (found) samples[name] = found;
    }
    return samples;
}

/** The patch as a graph, with live scopes and knobs, stepped through time. */
export function PatchFlow({
    patch,
    playback,
    onPlaybackChange,
}: {
    patch: Patch;
    playback: Playback;
    onPlaybackChange: (change: Partial<Playback>) => void;
}) {
    const flow = useReactFlow();
    const [nodes, setNodes] = useState<PatchNode[]>([]);
    const [edges, setEdges] = useState<Edge[]>([]);
    const [controlValues, setControlValues] = useState<Record<string, number>>({});

    // A new patch is laid out afresh; dragging moves nodes until the next one.
    useEffect(() => {
        let current = true;
        void layoutFlow(toFlow(patch)).then((laidOut) => {
            if (!current) return;
            setNodes(laidOut.nodes);
            setEdges(laidOut.edges);
            requestAnimationFrame(() => flow.fitView({ padding: 0.2 }));
        });
        return () => {
            current = false;
        };
    }, [patch, flow]);

    const onControlChange = useCallback((id: string, value: number) => {
        setControlValues((current) => ({ ...current, [id]: value }));
    }, []);

    const { startTime, endTime, sampleRate, currentTime, windowSize } = playback;
    const samples = useMemo(
        () => sampleAll(patch, controlValues, { ...playback, startTime, endTime, sampleRate }),
        // Only what changes the samples, not the playhead moving through them.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [patch, controlValues, startTime, endTime, sampleRate],
    );

    const shown = useMemo(
        () =>
            nodes.map((node): PatchNode => {
                if (node.type === 'control') {
                    return {
                        ...node,
                        data: {
                            ...node.data,
                            value: controlValues[node.id],
                            onChange: onControlChange,
                        },
                    };
                }
                const nodeSamples = samples[node.id];
                if ((node.type === 'generator' || node.type === 'screen') && nodeSamples) {
                    return {
                        ...node,
                        data: {
                            ...node.data,
                            samples: windowAt(nodeSamples, currentTime, windowSize),
                        },
                    } as PatchNode;
                }
                return node;
            }),
        [nodes, samples, controlValues, onControlChange, currentTime, windowSize],
    );

    // Advances the playhead while playing, looping at the end. Reads the
    // latest playback through a ref so the loop isn't restarted every frame.
    const latest = useRef(playback);
    latest.current = playback;
    useEffect(() => {
        if (!playback.playing) return;
        let frame = 0;
        let last = performance.now();
        const tick = (now: number) => {
            const { currentTime, speed, startTime, endTime } = latest.current;
            const next = currentTime + ((now - last) / 1000) * speed;
            last = now;
            onPlaybackChange({ currentTime: next >= endTime ? startTime : next });
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [playback.playing, onPlaybackChange]);

    const onNodesChange: OnNodesChange<PatchNode> = useCallback(
        (changes) => setNodes((current) => applyNodeChanges(changes, current)),
        [],
    );

    return (
        <ReactFlow
            nodes={shown}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            nodesConnectable={false}
            fitView
            minZoom={0.1}
            maxZoom={1.5}
            snapToGrid
            snapGrid={[15, 15]}
            proOptions={{ hideAttribution: true }}
        >
            <Background gap={16} />
            <Controls showInteractive={false} />
            <Panel position="top-right">
                <IconButton
                    icon={<Icon name="screen-full" />}
                    variant="secondary"
                    aria-label="Fit the patch to the view"
                    onClick={() => flow.fitView({ padding: 0.2 })}
                />
            </Panel>
        </ReactFlow>
    );
}
