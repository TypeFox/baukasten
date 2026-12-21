/**
 * The widget protocol's types, against the published MCP Apps types.
 *
 * `mcpApps.ts` is written by hand from the specification, as the ACP adapter's
 * protocol is, and both halves that speak it — the view's bridge and the
 * frame's runtime — are ours. So nothing at run time would notice a message
 * that drifted from the specification; this file does, at compile time.
 *
 * **Fidelity**: everything either half sends must be valid MCP Apps, so ours
 * must fit theirs. Our types are `readonly` and the wire has no such thing, so
 * each is compared with `readonly` taken off.
 *
 * **Coverage**: every method MCP Apps names has an entry saying whether we
 * send it, handle it, or leave it out and why. A method added upstream stops
 * this file compiling until someone decides.
 *
 * `npm run check:protocol` typechecks this file (vitest only transpiles); the
 * runtime half below keeps the constants in step.
 */

import type {
    AppNotification,
    AppRequest,
    McpUiDisplayMode,
    McpUiHostCapabilities,
    McpUiHostContext,
    McpUiInitializeRequest,
    McpUiInitializeResult,
    McpUiMessageRequest,
    McpUiRequestDisplayModeRequest,
    McpUiRequestDisplayModeResult,
    McpUiResourceCsp,
    McpUiSetViewStateRequest,
    McpUiSizeChangedNotification,
    McpUiTheme,
    McpUiToolCancelledNotification,
    McpUiToolInputNotification,
    McpUiUpdateModelContextRequest,
} from '@modelcontextprotocol/ext-apps';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/ext-apps';
import type {
    CallToolRequest,
    CallToolResult,
    LoggingMessageNotification,
} from '@modelcontextprotocol/client';
import { describe, expect, it } from 'vitest';

import {
    MCP_APPS_PROTOCOL_VERSION,
    type McpAppsCallToolParams,
    type McpAppsCallToolResult,
    type McpAppsDisplayMode,
    type McpAppsHostCapabilities,
    type McpAppsHostContext,
    type McpAppsInitializeParams,
    type McpAppsInitializeResult,
    type McpAppsLoggingMessageParams,
    type McpAppsMessageParams,
    type McpAppsResourceCsp,
    type McpAppsSetViewStateParams,
    type McpAppsSizeChangedParams,
    type McpAppsTheme,
    type McpAppsToolInputParams,
    type McpAppsUpdateModelContextParams,
} from './mcpApps';

/** A type as it travels: JSON has no `readonly`. */
type Wire<T> = T extends readonly (infer E)[]
    ? Wire<E>[]
    : T extends Blob
      ? T
      : T extends object
        ? { -readonly [K in keyof T]: Wire<T[K]> }
        : T;

// ─── Fidelity: what the frame sends ─────────────────────────────────────────

export const _sendsInitialize: McpUiInitializeRequest['params'] =
    {} as Wire<McpAppsInitializeParams>;
export const _sendsCallTool: CallToolRequest['params'] = {} as Wire<McpAppsCallToolParams>;
export const _sendsMessage: McpUiMessageRequest['params'] = {} as Wire<McpAppsMessageParams>;
export const _sendsModelContext: McpUiUpdateModelContextRequest['params'] =
    {} as Wire<McpAppsUpdateModelContextParams>;
export const _sendsViewState: McpUiSetViewStateRequest['params'] =
    {} as Wire<McpAppsSetViewStateParams>;
export const _sendsDisplayMode: McpUiRequestDisplayModeRequest['params'] = {} as {
    mode: McpAppsDisplayMode;
};
export const _sendsSize: McpUiSizeChangedNotification['params'] =
    {} as Wire<McpAppsSizeChangedParams>;
export const _sendsLog: LoggingMessageNotification['params'] =
    {} as Wire<McpAppsLoggingMessageParams>;

// ─── Fidelity: what the view sends ──────────────────────────────────────────

/*
 * The host context, apart from its style variables. MCP Apps types
 * `styles.variables` as `Record<McpUiStyleVariableKey, string | undefined>`,
 * which makes every one of its seventy-odd names required, where the
 * specification lets a host send any of them. Ours is a partial record that
 * also carries the library's `--bk-*` tokens, so it is checked by name below.
 */
export const _sendsHostContext: McpUiHostContext = {} as Wire<Omit<McpAppsHostContext, 'styles'>>;
export const _sendsHostCapabilities: McpUiHostCapabilities = {} as Wire<McpAppsHostCapabilities>;
export const _sendsInitializeResult: McpUiInitializeResult = {} as Wire<
    Omit<McpAppsInitializeResult, 'hostContext'> & {
        hostContext: Omit<McpAppsHostContext, 'styles'>;
    }
>;
export const _sendsToolInput: McpUiToolInputNotification['params'] =
    {} as Wire<McpAppsToolInputParams>;
export const _sendsToolCancelled: McpUiToolCancelledNotification['params'] = {} as {
    reason?: string;
};
export const _sendsCallToolResult: CallToolResult = {} as Wire<McpAppsCallToolResult>;
export const _sendsDisplayModeResult: McpUiRequestDisplayModeResult = {} as {
    mode: McpAppsDisplayMode;
};
export const _sendsCsp: McpUiResourceCsp = {} as Wire<McpAppsResourceCsp>;

/** The style variables, by any name, are strings as MCP Apps' are. */
export const _styleVariablesAreStrings: Partial<Record<string, string | undefined>> =
    {} as NonNullable<Wire<NonNullable<McpAppsHostContext['styles']>['variables']>>;

// ─── Fidelity: closed unions that must match exactly ────────────────────────

export const _displayModesCoverTheirs: McpAppsDisplayMode = {} as McpUiDisplayMode;
export const _displayModesInventNothing: McpUiDisplayMode = {} as McpAppsDisplayMode;
export const _themesCoverTheirs: McpAppsTheme = {} as McpUiTheme;
export const _themesInventNothing: McpUiTheme = {} as McpAppsTheme;

// ─── Coverage ───────────────────────────────────────────────────────────────

type Coverage =
    | { readonly status: 'sent'; readonly by: 'view' | 'frame' }
    | { readonly status: 'handled'; readonly by: 'view' | 'frame' }
    | { readonly status: 'left-out'; readonly because: string };

/** Every request MCP Apps names, frame to view and view to frame. */
export const REQUESTS: Record<AppRequest['method'], Coverage> = {
    'ui/initialize': { status: 'handled', by: 'view' },
    'ui/open-link': { status: 'handled', by: 'view' },
    'ui/download-file': {
        status: 'left-out',
        because:
            'not offered: a widget has no file system to download into; an application gives it an action',
    },
    'ui/message': { status: 'handled', by: 'view' },
    'ui/update-model-context': { status: 'handled', by: 'view' },
    'ui/set-view-state': { status: 'handled', by: 'view' },
    'ui/resource-teardown': { status: 'handled', by: 'frame' },
    'ui/request-display-mode': { status: 'handled', by: 'view' },
    'tools/call': {
        status: 'handled',
        by: 'view',
        // Only `widget.submit` and `action.<name>`: a widget calls the host, never the agent's tools.
    },
    'tools/list': {
        status: 'left-out',
        because: 'a widget’s tools are fixed: submit and the actions it was given',
    },
    'resources/list': {
        status: 'left-out',
        because: 'renderers and libraries arrive in baukasten/load',
    },
    'resources/templates/list': {
        status: 'left-out',
        because: 'renderers and libraries arrive in baukasten/load',
    },
    'resources/read': {
        status: 'left-out',
        because: 'renderers and libraries arrive in baukasten/load',
    },
    'prompts/list': {
        status: 'left-out',
        because: 'a widget prompts the agent through ui/message',
    },
    'sampling/createMessage': {
        status: 'left-out',
        because: 'a widget never calls a model directly',
    },
    ping: {
        status: 'left-out',
        because: 'both halves are in one page’s lifetime; the hub times the first render',
    },
};

/** Every notification MCP Apps names. */
export const NOTIFICATIONS: Record<AppNotification['method'], Coverage> = {
    'ui/notifications/initialized': { status: 'sent', by: 'frame' },
    'ui/notifications/size-changed': { status: 'sent', by: 'frame' },
    'ui/notifications/tool-input': {
        status: 'sent',
        by: 'view',
        // Again on every data update, which the specification leaves open.
    },
    'ui/notifications/tool-input-partial': {
        status: 'left-out',
        because: 'a widget is shown once its data is complete and validated',
    },
    'ui/notifications/tool-result': {
        status: 'left-out',
        because: 'show_widget’s result goes to the agent; the widget already has its data',
    },
    'ui/notifications/tool-cancelled': { status: 'sent', by: 'view' },
    'ui/notifications/host-context-changed': { status: 'sent', by: 'view' },
    'ui/notifications/sandbox-proxy-ready': {
        status: 'left-out',
        because: 'no proxy frame: the runtime page is the sandbox, on its own origin',
    },
    'ui/notifications/sandbox-resource-ready': {
        status: 'left-out',
        because:
            'replaced by baukasten/load, which carries the renderer’s code, its libraries and its CSP',
    },
    'ui/notifications/request-teardown': {
        status: 'left-out',
        because: 'a widget closes through the hub, which the agent and the user drive',
    },
    'notifications/message': { status: 'sent', by: 'frame' },
    'notifications/tools/list_changed': {
        status: 'left-out',
        because: 'the widget’s tools never change',
    },
    'notifications/resources/list_changed': {
        status: 'left-out',
        because: 'no resources are offered',
    },
    'notifications/prompts/list_changed': { status: 'left-out', because: 'no prompts are offered' },
};

describe('the MCP Apps protocol', () => {
    it('speaks the version the published types do', () => {
        expect(MCP_APPS_PROTOCOL_VERSION).toBe(LATEST_PROTOCOL_VERSION);
    });

    it('says, for every method, what it does with it', () => {
        for (const coverage of [...Object.values(REQUESTS), ...Object.values(NOTIFICATIONS)]) {
            expect(coverage.status === 'left-out' ? coverage.because : coverage.by).toBeTruthy();
        }
    });
});
