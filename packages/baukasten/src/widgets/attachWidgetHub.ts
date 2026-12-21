/**
 * A widget hub, joined to an agent session beside it.
 *
 * The hub knows nothing of sessions and the session nothing of widgets; this
 * is where they meet, through the session's generic hooks:
 *
 * - every widget shown gets its own transcript entry, of kind `widget`, keyed
 *   by its id, which `widgetEntryRenderer` draws;
 * - what widgets reported since the last prompt — their context, their
 *   errors — rides on the next one as attachments;
 * - a widget's message, or a submit no call was waiting for, is sent as a
 *   prompt of its own, marked as the widget's, once the turn is over;
 * - the turn ending ends the calls that waited on widgets, so a later submit
 *   becomes such a follow-up;
 * - network and action approvals are asked in the transcript, when the
 *   application gives its `withAppApprovals` connection, and remembered when
 *   it gives a permission memory.
 */

import type { AppApprovalConnection } from '../agent/appApprovals';
import type { LocalAgentSession } from '../agent/agentSession';
import type { PermissionMemory, PermissionQuery } from '../agent/permissions';
import { textToPrompt } from '../agent/prompt';
import {
    serverId,
    type ApprovalOption,
    type ApprovalRequest,
    type MessageSource,
    type PromptAttachment,
} from '../agent/types';
import type { WidgetHub } from './createWidgetHub';
import type { WidgetApprovalRequest, WidgetContextItem, WidgetFollowUp } from './types';

/** The transcript entry kind a widget is shown as. */
export const WIDGET_ENTRY_KIND = 'widget';

/** What a `widget` entry carries. */
export interface WidgetEntryData {
    readonly widgetId: string;
}

/** What of a session this needs: one made by `createAgentSession`. */
export type WidgetHubSession = Pick<
    LocalAgentSession,
    'state' | 'subscribe' | 'send' | 'dispatch' | 'addPromptContext'
>;

export interface AttachWidgetHubOptions {
    /**
     * Where approvals are asked: the session's connection, wrapped in
     * `withAppApprovals`. Without it, the hub keeps the approver it was made
     * with, which refuses everything unless the application gave its own.
     */
    readonly approvals?: Pick<AppApprovalConnection, 'requestApproval'>;
    /** Remembers "always" answers, so they are not asked again. */
    readonly memory?: PermissionMemory;
    /** How a follow-up is marked on its message. */
    readonly source?: (followUps: readonly WidgetFollowUp[]) => MessageSource;
}

/** The scope a decision on a widget's request is remembered under. */
export function widgetPermissionQuery(request: WidgetApprovalRequest): PermissionQuery {
    return request.kind === 'network'
        ? {
              serverId: serverId(`widgets:${request.rendererId}`),
              toolName: `network:${request.domain}`,
          }
        : { serverId: serverId('widget-actions'), toolName: request.action };
}

const name = (item: { readonly title?: string; readonly rendererId: string }) =>
    `“${item.title ?? item.rendererId}”`;

function defaultSource(followUps: readonly WidgetFollowUp[]): MessageSource {
    const widgets = new Set(followUps.map((followUp) => followUp.widgetId));
    if (widgets.size > 1) return { label: `From ${widgets.size} widgets`, icon: 'window' };
    const [first] = followUps;
    return {
        label: first.kind === 'submit' ? `Submitted in ${name(first)}` : `From ${name(first)}`,
        icon: 'window',
    };
}

/** The approval card a widget's request is asked with. */
function approvalRequest(request: WidgetApprovalRequest, id: string): ApprovalRequest {
    const scope = widgetPermissionQuery(request);
    const always: ApprovalOption = {
        id: 'always',
        label:
            request.kind === 'network'
                ? 'Always for this renderer'
                : `Always allow ${request.action}`,
        outcome: 'allow',
        scope: 'tool',
    };
    const options: readonly ApprovalOption[] = [
        { id: 'once', label: 'Allow', outcome: 'allow', scope: 'once', shortcut: 'accept' },
        always,
        { id: 'deny', label: 'Deny', outcome: 'deny', scope: 'once', shortcut: 'reject' },
    ];
    const by = request.rendererOrigin === 'agent' ? 'an agent-written widget' : 'a widget';
    return request.kind === 'network'
        ? {
              id,
              title: `Let ${by} reach ${request.domain}?`,
              description: `The renderer “${request.rendererId}” declared it. Its requests carry no credentials of yours.`,
              serverId: scope.serverId,
              toolName: scope.toolName,
              options,
              severity: 'normal',
          }
        : {
              id,
              title: `Let ${by} run ${request.action}?`,
              description: request.description,
              serverId: scope.serverId,
              toolName: scope.toolName,
              tool: {
                  correlationId: id,
                  kind: 'other',
                  title: request.action,
                  name: request.action,
                  status: 'pending',
                  arguments: request.args,
                  serverId: scope.serverId,
              },
              options,
              severity: 'normal',
          };
}

/**
 * Joins `hub` to `session`. Returns the function that parts them again: the
 * entries stay, the hub's approver is reset, and queued follow-ups are dropped.
 */
export function attachWidgetHub(
    hub: WidgetHub,
    session: WidgetHubSession,
    options: AttachWidgetHubOptions = {},
): () => void {
    const source = options.source ?? defaultSource;
    const cleanups: (() => void)[] = [];

    // Entries: one per widget, appended when it is shown.
    cleanups.push(
        hub.subscribe((update) => {
            if (update.type !== 'shown') return;
            const data: WidgetEntryData = { widgetId: update.widget.id };
            session.dispatch({
                type: 'agent/custom',
                kind: WIDGET_ENTRY_KIND,
                id: update.widget.id,
                data,
            });
        }),
    );

    // Context: on the next prompt, as text attachments.
    let collected = new Map<string, WidgetContextItem>();
    cleanups.push(
        session.addPromptContext({
            collect() {
                collected = new Map();
                return hub.pendingContext().map((item): PromptAttachment => {
                    const id = `widget-${item.kind}:${item.widgetId}`;
                    collected.set(id, item);
                    return {
                        id,
                        kind: 'text',
                        name: item.kind === 'errors' ? `Errors in ${name(item)}` : `${name(item)}`,
                        mimeType: 'text/plain',
                        contents: { text: item.text, mimeType: 'text/plain' },
                        data: { widgetId: item.widgetId, kind: item.kind },
                    };
                });
            },
            consumed(attachments) {
                hub.consumeContext(
                    attachments.flatMap((attachment) => collected.get(attachment.id) ?? []),
                );
            },
        }),
    );

    // Follow-ups: sent once no turn is open, together.
    let queued: WidgetFollowUp[] = [];
    let flushing = false;
    const flush = () => {
        if (flushing || queued.length === 0 || session.state.turnOpen) return;
        flushing = true;
        const followUps = queued;
        queued = [];
        const text = followUps.map((followUp) => followUp.text).join('\n\n');
        void session.send(textToPrompt(text), [], { source: source(followUps) }).finally(() => {
            flushing = false;
        });
    };
    cleanups.push(
        hub.onFollowUp((followUp) => {
            queued.push(followUp);
            // Not inside whatever reported it: the hub may be mid-update.
            queueMicrotask(flush);
        }),
    );

    // The turn's end: the calls that waited on widgets are over.
    let turnOpen = session.state.turnOpen;
    cleanups.push(
        session.subscribe((_update, state) => {
            const ended = turnOpen && !state.turnOpen;
            turnOpen = state.turnOpen;
            if (!ended) return;
            hub.detachAwaits();
            queueMicrotask(flush);
        }),
    );

    // Approvals: asked in the transcript, remembered when "always".
    const { approvals, memory } = options;
    if (approvals) {
        let nextRequest = 0;
        hub.setApprover(async (request) => {
            const remembered = memory?.lookup(widgetPermissionQuery(request));
            if (remembered) return remembered.outcome;
            const id = `widget:${request.widgetId}:${nextRequest++}`;
            const decision = await approvals.requestApproval(approvalRequest(request, id));
            if (!decision) return 'deny';
            memory?.remember({ outcome: decision.outcome, scope: decision.scope, at: decision.at });
            return decision.outcome;
        });
        cleanups.push(() => hub.setApprover(undefined));
    }

    return () => {
        queued = [];
        for (const cleanup of cleanups.splice(0)) cleanup();
    };
}
