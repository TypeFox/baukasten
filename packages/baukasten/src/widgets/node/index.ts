/**
 * `baukasten-ui/widgets/node`: the widgets' parts that run in Node — serving
 * the runtime page and the application's libraries from a second origin.
 *
 * The only widgets entry that may import `node:*` builtins;
 * `scripts/check-node-imports.ts` holds every other entry to that.
 */

export {
    serveWidgetRuntime,
    widgetRuntimeHandler,
    type ServeWidgetRuntimeOptions,
    type WidgetRuntimeHandler,
    type WidgetRuntimeHandlerOptions,
    type WidgetRuntimeServer,
} from './serveRuntime';
export { baseCsp, type BaseCspOptions } from '../csp';
