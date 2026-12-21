/**
 * `baukasten-ui/widgets`: the view's half of agent widgets.
 *
 * Frames that run agent-written renderers in a sandbox on a second origin,
 * the provider that gives them a hub, a runtime and the view's libraries and
 * actions, and the pieces that put them in a `Transcript`. The hub, its
 * relay and its tools are in `baukasten-ui/widgets/hub`.
 */

export { WidgetFrame } from './WidgetFrame/WidgetFrame';
export type { RendererChangePolicy, WidgetFrameProps } from './WidgetFrame/WidgetFrame';
export { WidgetProvider } from './WidgetProvider';
export type { WidgetProviderProps } from './WidgetProvider';
export { useWidget, useWidgetContext, useWidgetHubState } from './widgetContext';
export type { WidgetContextValue, WidgetDisplayMode } from './widgetContext';
export { isWidgetEntry, widgetEntryRenderer } from './transcript';

export { WIDGET_SANDBOX, attachWidgetBridge, defaultOpenLink } from './hostBridge';
export type {
    ViewActionContext,
    ViewActionHandler,
    WidgetBridge,
    WidgetBridgeOptions,
    WidgetLibraries,
    WidgetLibrary,
} from './hostBridge';
export { readTheme, readThemeKind, STANDARD_VARIABLES, THEME_TOKENS } from './theme';
export type { WidgetTheme, WidgetThemeKind } from './theme';

export { WIDGET_ENTRY_KIND } from './attachWidgetHub';
export type { WidgetEntryData } from './attachWidgetHub';
export type { WidgetHubView } from './createWidgetHub';
export type { WidgetError, WidgetHubState, WidgetId, WidgetInstance, WidgetStatus } from './types';
