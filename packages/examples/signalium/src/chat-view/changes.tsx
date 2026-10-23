/**
 * What the agent changed this session, file by file, for `SessionChanges`.
 *
 * Writes that came through the editor (and its review) are known exactly.
 * An agent that writes files itself only reports diffs on its tool calls;
 * those are shown for any file the editor didn't write.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { ApprovalDecision, SessionChange } from 'baukasten-ui/agent';
import { isAcpToolCall, isAcpToolCallProgress, toSessionChanges } from 'baukasten-ui/agent/acp';
import type { SessionNotification } from '@agentclientprotocol/sdk';
import { RevertEdit, type EditAppliedParams, type RevertEditParams } from '../protocol/agent.js';
import { EXTENSION, messenger } from './messenger';

/** One file's net change: the first original, the latest content. */
function merge(
    changes: ReadonlyMap<string, SessionChange>,
    change: SessionChange,
): Map<string, SessionChange> {
    const next = new Map(changes);
    const earlier = next.get(change.path);
    next.set(change.path, {
        path: change.path,
        original: earlier?.original ?? change.original,
        modified: change.modified,
    });
    return next;
}

export function useSessionChanges(onNote: (note: string) => void) {
    const [written, setWritten] = useState<ReadonlyMap<string, SessionChange>>(new Map());
    const [reported, setReported] = useState<ReadonlyMap<string, SessionChange>>(new Map());

    const applied = useCallback(({ path, original, modified }: EditAppliedParams) => {
        setWritten((current) => merge(current, { path, original, modified }));
    }, []);

    // A call's diff usually comes while it is pending; it counts once the call completes.
    const pending = useRef(new Map<string, readonly SessionChange[]>());
    const fromUpdate = useCallback(({ update }: SessionNotification) => {
        if (!(isAcpToolCall(update) || isAcpToolCallProgress(update))) return;
        const diffs = toSessionChanges(update);
        if (diffs.length) pending.current.set(update.toolCallId, diffs);
        if (update.status !== 'completed') return;
        for (const change of pending.current.get(update.toolCallId) ?? []) {
            setReported((current) => merge(current, change));
        }
        pending.current.delete(update.toolCallId);
    }, []);

    const changes = useMemo(
        () => [
            ...written.values(),
            ...[...reported.values()].filter((change) => !written.has(change.path)),
        ],
        [written, reported],
    );

    // Rejecting after the fact puts the file back, if nothing changed it since.
    const decide = useCallback(
        async (path: string, decision: ApprovalDecision) => {
            const change = changes.find((candidate) => candidate.path === path);
            if (!change || change.decision) return;
            if (decision.outcome === 'deny') {
                const reverted = await messenger.sendRequest<RevertEditParams, boolean>(
                    RevertEdit,
                    EXTENSION,
                    change,
                );
                if (!reverted) {
                    onNote(`${path} has changed since the agent's edit, so it was left as it is.`);
                    return;
                }
            }
            const settle = (current: ReadonlyMap<string, SessionChange>) => {
                const found = current.get(path);
                if (!found) return current;
                return new Map(current).set(path, { ...found, decision });
            };
            setWritten(settle);
            setReported(settle);
        },
        [changes, onNote],
    );

    const reset = useCallback(() => {
        setWritten(new Map());
        setReported(new Map());
    }, []);

    return { changes, applied, fromUpdate, decide, reset };
}
