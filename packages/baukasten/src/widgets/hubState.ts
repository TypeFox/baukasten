/**
 * The hub's state, changed only by a pure reducer.
 *
 * Same model as `agentSessionReducer`: the hub applies each update and tells
 * every view, which applies the same one to its copy. Clock-free and JSON
 * all the way through, so every copy that sees the same updates holds the
 * same state.
 */

import type {
    HostActionInfo,
    LibraryDeclaration,
    WidgetAwait,
    WidgetError,
    WidgetHubState,
    WidgetId,
    WidgetInstance,
    WidgetPermissions,
    WidgetStatus,
} from './types';

/** One change to the hub's state. */
export type WidgetHubUpdate =
    | { readonly type: 'shown'; readonly widget: WidgetInstance }
    | { readonly type: 'data'; readonly id: WidgetId; readonly data: unknown }
    | {
          readonly type: 'status';
          readonly id: WidgetId;
          readonly status: WidgetStatus;
          /** Kept with `error`; absent clears it. */
          readonly error?: WidgetError;
      }
    | { readonly type: 'await'; readonly id: WidgetId; readonly await: WidgetAwait }
    | { readonly type: 'view-state'; readonly id: WidgetId; readonly viewState?: unknown }
    /** Absent `context` clears it: a prompt carried it. */
    | { readonly type: 'context'; readonly id: WidgetId; readonly context?: unknown }
    | { readonly type: 'height'; readonly id: WidgetId; readonly height: number }
    | {
          readonly type: 'permissions';
          readonly id: WidgetId;
          readonly permissions: WidgetPermissions;
      }
    | { readonly type: 'renderers'; readonly renderers: Readonly<Record<string, string>> }
    | { readonly type: 'libraries'; readonly libraries: readonly LibraryDeclaration[] }
    | { readonly type: 'actions'; readonly actions: readonly HostActionInfo[] }
    /** The whole state at once: a view's copy when the hub serves afresh. */
    | { readonly type: 'replace'; readonly state: WidgetHubState };

export function createWidgetHubState(): WidgetHubState {
    return { widgets: [], renderers: {}, libraries: [], actions: [] };
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The widget without an optional field: absent, not `undefined`, so it stays plain JSON. */
function without<K extends 'error' | 'viewState' | 'context'>(
    widget: WidgetInstance,
    key: K,
): WidgetInstance {
    const copy: Mutable<WidgetInstance> = { ...widget };
    delete copy[key];
    return copy;
}

function change(
    state: WidgetHubState,
    id: WidgetId,
    edit: (widget: WidgetInstance) => WidgetInstance,
): WidgetHubState {
    const at = state.widgets.findIndex((widget) => widget.id === id);
    if (at === -1) return state;
    const widgets = [...state.widgets];
    widgets[at] = edit(widgets[at]);
    return { ...state, widgets };
}

/** Applies one update. Pure, so every copy that sees the same updates stays the same. */
export function widgetHubReducer(state: WidgetHubState, update: WidgetHubUpdate): WidgetHubState {
    switch (update.type) {
        case 'shown':
            // Shown again under the same id replaces it, as a relay delivering twice would.
            return state.widgets.some((widget) => widget.id === update.widget.id)
                ? change(state, update.widget.id, () => update.widget)
                : { ...state, widgets: [...state.widgets, update.widget] };
        case 'data':
            return change(state, update.id, (widget) => ({ ...widget, data: update.data }));
        case 'status':
            return change(state, update.id, (widget) =>
                update.error
                    ? { ...widget, status: update.status, error: update.error }
                    : { ...without(widget, 'error'), status: update.status },
            );
        case 'await':
            return change(state, update.id, (widget) => ({ ...widget, await: update.await }));
        case 'view-state':
            return change(state, update.id, (widget) =>
                update.viewState === undefined
                    ? without(widget, 'viewState')
                    : { ...widget, viewState: update.viewState },
            );
        case 'context':
            return change(state, update.id, (widget) =>
                update.context === undefined
                    ? without(widget, 'context')
                    : { ...widget, context: update.context },
            );
        case 'height':
            return change(state, update.id, (widget) => ({ ...widget, height: update.height }));
        case 'permissions':
            return change(state, update.id, (widget) => ({
                ...widget,
                permissions: update.permissions,
            }));
        case 'renderers':
            return { ...state, renderers: update.renderers };
        case 'libraries':
            return { ...state, libraries: update.libraries };
        case 'actions':
            return { ...state, actions: update.actions };
        case 'replace':
            return update.state;
        default:
            return state;
    }
}

/** A widget by id, or `undefined`. */
export function findWidget(state: WidgetHubState, id: string): WidgetInstance | undefined {
    return state.widgets.find((widget) => widget.id === id);
}
