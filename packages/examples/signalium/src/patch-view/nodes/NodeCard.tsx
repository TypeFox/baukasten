import type { ReactNode } from 'react';
import { Handle, Position } from '@xyflow/react';
import { Badge, Icon, Tooltip, type BadgeProps, type CodiconName } from 'baukasten-ui/core';

// `BadgeVariant` isn't exported from baukasten-ui/core, so it's derived here.
type BadgeVariant = NonNullable<BadgeProps['variant']>;

const KINDS = {
    pattern: { icon: 'list-ordered', label: 'Pattern', badge: 'info' },
    voice: { icon: 'unmute', label: 'Voice', badge: 'success' },
    effect: { icon: 'symbol-operator', label: 'Effect', badge: 'default' },
    bus: { icon: 'merge', label: 'Bus', badge: 'default' },
    mix: { icon: 'settings', label: 'Mix', badge: 'default' },
    out: { icon: 'broadcast', label: 'Out', badge: 'default' },
    knob: { icon: 'dashboard', label: 'Knob', badge: 'warning' },
    lfo: { icon: 'pulse', label: 'LFO', badge: 'warning' },
    screen: { icon: 'graph-line', label: 'Screen', badge: 'success' },
} as const satisfies Record<string, { icon: CodiconName; label: string; badge: BadgeVariant }>;

export type NodeKind = keyof typeof KINDS;

/** The card every node is drawn on: kind, name, then whatever the node shows. */
export function NodeCard({
    kind,
    name,
    aside,
    children,
}: {
    kind: NodeKind;
    name: string;
    /** Shown at the right of the header, e.g. the current value. */
    aside?: ReactNode;
    children: ReactNode;
}) {
    const { icon, label, badge } = KINDS[kind];
    return (
        <div className="patch-node" data-kind={kind}>
            <div className="patch-node-header">
                <Icon name={icon} size="sm" />
                <span className="patch-node-name">{name}</span>
                <Badge variant={badge} size="sm">
                    {label}
                </Badge>
                {aside && <span className="patch-node-aside">{aside}</span>}
            </div>
            <div className="patch-node-body">{children}</div>
        </div>
    );
}

/**
 * A socket a cable plugs into, labelled when it has a name.
 *
 * Read-only: the patch is the source text, so cables are made by editing it,
 * not by dragging here.
 */
export function Socket({
    id,
    side,
    label,
    detail,
}: {
    id: string;
    /** `mod` sits on top, where knobs and lfos plug in. */
    side: 'in' | 'out' | 'mod';
    label?: string;
    /** What the socket carries, shown on hover. */
    detail?: string;
}) {
    const handle = (
        <Handle
            type={side === 'out' ? 'source' : 'target'}
            position={
                side === 'in' ? Position.Left : side === 'mod' ? Position.Top : Position.Right
            }
            id={id}
            isConnectable={false}
            className="patch-socket-handle"
        />
    );

    if (!label) return handle;
    return (
        <div className="patch-socket" data-side={side}>
            {handle}
            <Tooltip content={detail ?? label} placement={side === 'in' ? 'left' : 'right'}>
                <span className="patch-socket-label">{label}</span>
            </Tooltip>
        </div>
    );
}
