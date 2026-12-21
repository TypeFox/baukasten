/**
 * The agent's five widget tools, as an SDK-free {@link McpToolSet}.
 *
 * `widgetTools(hub)` is what an application serves to its agent — with
 * `serveTools` from `baukasten-ui/widgets/node`, or any MCP server of its own.
 * Every failure is a tool error worded for the agent, so it can fix its
 * renderer or its data and try again.
 */

import type { WidgetHub } from './createWidgetHub';
import { WIDGET_GUIDE_URI, widgetGuide, widgetInstructions } from './instructions';
import { WidgetValidationError } from './schema';
import type { McpToolCallContext, McpToolResult, McpToolSet } from './toolSet';
import { sourceLine } from './transpile';
import { widgetId, type RendererManifest, type WidgetError } from './types';

export interface WidgetToolsOptions {
    /** The server's name, as the agent lists it. @default 'widgets' */
    readonly name?: string;
    readonly version?: string;
}

const RENDERER_INPUT = {
    type: 'object',
    properties: {
        id: {
            type: 'string',
            pattern: '^[a-z0-9][a-z0-9-]{0,63}$',
            description:
                'Lower-case words joined by dashes. Saving under an existing id replaces it.',
        },
        description: { type: 'string', description: 'What it shows and what data it takes.' },
        kind: { type: 'string', enum: ['dom', 'react'] },
        source: {
            type: 'string',
            description: 'The TSX module. Its default export is the renderer.',
        },
        dataSchema: { type: 'object', description: 'A JSON Schema the data is checked against.' },
        connectDomains: {
            type: 'array',
            items: { type: 'string' },
            description:
                'Origins it fetches from or connects to, such as "https://api.example.com".',
        },
        resourceDomains: {
            type: 'array',
            items: { type: 'string' },
            description: 'Origins it loads images, fonts or stylesheets from.',
        },
    },
    required: ['id', 'description', 'kind', 'source'],
    additionalProperties: false,
} as const;

function text(value: unknown): McpToolResult {
    const structured =
        typeof value === 'object' && value !== null && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : { value };
    return {
        content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
        structuredContent: structured,
    };
}

function failure(message: string): McpToolResult {
    return { content: [{ type: 'text', text: message }], isError: true };
}

function args(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

/** A manifest as `list_renderers` shows it. */
function summary(manifest: RendererManifest) {
    return {
        id: manifest.id,
        description: manifest.description,
        kind: manifest.kind,
        ...(manifest.dataSchema ? { dataSchema: manifest.dataSchema } : {}),
        ...(manifest.connectDomains || manifest.resourceDomains
            ? {
                  domains: [
                      ...new Set([
                          ...(manifest.connectDomains ?? []),
                          ...(manifest.resourceDomains ?? []),
                      ]),
                  ],
              }
            : {}),
        origin: manifest.origin,
        updatedAt: manifest.updatedAt,
    };
}

/** A render error, with the line of the source it happened at. */
function renderError(error: WidgetError, source: string | undefined): string {
    const lines = [`The widget failed to render (${error.phase}): ${error.message}`];
    if (error.line !== undefined && source !== undefined) {
        const line = sourceLine(source, error.line);
        if (line !== undefined) lines.push(`at line ${error.line}: ${line.trim()}`);
    }
    if (error.stack) lines.push('', error.stack);
    return lines.join('\n');
}

export function widgetTools(hub: WidgetHub, options: WidgetToolsOptions = {}): McpToolSet {
    const teaching = () => ({
        libraries: hub.libraries,
        actions: hub.state.actions,
        guidance: hub.guidance,
        limits: hub.limits,
        guideUri: WIDGET_GUIDE_URI,
    });

    const call = async (
        name: string,
        input: unknown,
        context: McpToolCallContext = {},
    ): Promise<McpToolResult> => {
        const params = args(input);
        try {
            switch (name) {
                case 'list_renderers':
                    return text({ renderers: (await hub.listRenderers()).map(summary) });

                case 'get_renderer': {
                    if (typeof params.id !== 'string') return failure('get_renderer needs the id.');
                    const stored = await hub.getRenderer(params.id);
                    if (!stored) {
                        return failure(
                            `There is no renderer "${params.id}". list_renderers shows the ones there are.`,
                        );
                    }
                    return text({ manifest: stored.manifest, source: stored.source });
                }

                case 'save_renderer': {
                    const manifest = await hub.saveRenderer(params as never);
                    return text({ saved: manifest });
                }

                case 'show_widget': {
                    const result = await hub.show(
                        {
                            renderer: params.renderer as string,
                            data: params.data,
                            title: params.title as string | undefined,
                            await: params.await === true,
                        },
                        context,
                    );
                    if (result.status === 'error' && result.error) {
                        const stored = await hub.getRenderer(params.renderer as string);
                        return failure(
                            `${renderError(result.error, stored?.source)}\n\nThe widget ${result.widgetId} shows an error to the user. Fix the renderer with save_renderer and show it again.`,
                        );
                    }
                    return text({
                        widgetId: result.widgetId,
                        status: result.status,
                        ...(result.awaited ? { awaited: result.awaited } : {}),
                        ...(result.awaited === 'resolved' ? { result: result.result } : {}),
                    });
                }

                case 'update_widget': {
                    if (typeof params.widgetId !== 'string')
                        return failure('update_widget needs the widgetId.');
                    const updated = await hub.update(
                        widgetId(params.widgetId),
                        params.data ?? null,
                    );
                    return text({ widgetId: updated.id, status: updated.status });
                }

                default:
                    return failure(`There is no tool "${name}".`);
            }
        } catch (error) {
            if (error instanceof WidgetValidationError) return failure(error.message);
            return failure(
                `The tool failed: ${error instanceof Error ? error.message : String(error)}`,
            );
        }
    };

    return {
        info: {
            name: options.name ?? 'widgets',
            version: options.version ?? '1.0.0',
            title: 'Widgets',
        },
        get instructions() {
            return widgetInstructions(teaching());
        },
        tools: [
            {
                name: 'list_renderers',
                title: 'List widget renderers',
                description:
                    'Lists the widget renderers saved so far: id, description, kind, data schema. Reuse one before writing another.',
                inputSchema: { type: 'object', properties: {}, additionalProperties: false },
                annotations: { readOnlyHint: true },
            },
            {
                name: 'get_renderer',
                title: 'Read a widget renderer',
                description:
                    "One renderer's manifest and TSX source, to change it or learn from it.",
                inputSchema: {
                    type: 'object',
                    properties: { id: { type: 'string' } },
                    required: ['id'],
                    additionalProperties: false,
                },
                annotations: { readOnlyHint: true },
            },
            {
                name: 'save_renderer',
                title: 'Save a widget renderer',
                description: `Saves a widget renderer: a TSX module whose default export renders data. kind "dom": export default { render(element, data, ctx) {…}, update?(data) {} }. kind "react": export default function Widget({ data, ctx }). Compile errors and unavailable imports are returned as errors. Before the first one, read the resource ${WIDGET_GUIDE_URI}: it has the ctx type and the props of the libraries' components.`,
                inputSchema: RENDERER_INPUT,
                annotations: { idempotentHint: true, destructiveHint: false },
            },
            {
                name: 'show_widget',
                title: 'Show a widget',
                description:
                    'Shows the user a widget: an instance of a saved renderer with data. Returns { widgetId, status } once it rendered, or its render error with the source line. With await: true, waits until the user submits (ctx.submit) and returns what they submitted as result; if this call ends first, the submit arrives later as a message.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        renderer: { type: 'string', description: "The renderer's id." },
                        data: {
                            description:
                                "The widget's data, checked against the renderer's dataSchema.",
                        },
                        title: { type: 'string', description: 'A short title the user sees.' },
                        await: {
                            type: 'boolean',
                            description:
                                'Wait for the user to submit, and return what they submitted.',
                        },
                    },
                    required: ['renderer'],
                    additionalProperties: false,
                },
                annotations: { readOnlyHint: false, destructiveHint: false },
            },
            {
                name: 'update_widget',
                title: 'Update a widget',
                description: 'Gives a widget that is shown new data.',
                inputSchema: {
                    type: 'object',
                    properties: { widgetId: { type: 'string' }, data: {} },
                    required: ['widgetId', 'data'],
                    additionalProperties: false,
                },
                annotations: { idempotentHint: true, destructiveHint: false },
            },
        ],
        call,
        resources: [
            {
                uri: WIDGET_GUIDE_URI,
                name: 'widget-guide',
                title: 'Writing widget renderers',
                description:
                    'The full API for widget renderers, with examples. Read it before writing one.',
                mimeType: 'text/markdown',
            },
        ],
        readResource(uri) {
            return uri === WIDGET_GUIDE_URI
                ? { mimeType: 'text/markdown', text: widgetGuide(teaching()) }
                : undefined;
        },
    };
}
