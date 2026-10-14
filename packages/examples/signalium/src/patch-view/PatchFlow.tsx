import { useCallback, useEffect, useMemo, useState } from 'react';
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
import type { Patch } from '../language/generated/ast.js';
import { layoutFlow } from './flow/layout';
import { toFlow, type PatchNode } from './flow/to-flow';
import { nodeTypes } from './nodes';

/**
 * The patch as a graph: modules in layers from patterns to out, cables for
 * notes, sound and modulation. Turning a knob here reports it through onKnob.
 */
export function PatchFlow({
    patch,
    onKnob,
}: {
    patch: Patch;
    /** A knob turned: its name and value. */
    onKnob?: (name: string, value: number) => void;
}) {
    const flow = useReactFlow();
    const [nodes, setNodes] = useState<PatchNode[]>([]);
    const [edges, setEdges] = useState<Edge[]>([]);
    const [knobValues, setKnobValues] = useState<Record<string, number>>({});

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

    const onKnobChange = useCallback(
        (id: string, value: number) => {
            setKnobValues((values) => ({ ...values, [id]: value }));
            // A knob node's id is the knob's name.
            onKnob?.(id, value);
        },
        [onKnob],
    );

    const shown = useMemo(
        () =>
            nodes.map(
                (node): PatchNode =>
                    node.type === 'knob'
                        ? {
                              ...node,
                              data: {
                                  ...node.data,
                                  value: knobValues[node.id],
                                  onChange: onKnobChange,
                              },
                          }
                        : node,
            ),
        [nodes, knobValues, onKnobChange],
    );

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
