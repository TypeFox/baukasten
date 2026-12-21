/**
 * A set of MCP tools with no MCP SDK and no transport: definitions, the
 * server's instructions, resources, and a function that runs a call.
 *
 * `serveTools` in `baukasten-ui/widgets/node` serves any such set to an agent,
 * over MCP-over-ACP or loopback HTTP; an application can serve it over
 * anything else. `widgetTools` is one.
 */

import type { JsonSchema } from './types';

export interface McpToolDefinition {
    readonly name: string;
    readonly title?: string;
    readonly description: string;
    readonly inputSchema: JsonSchema;
    readonly annotations?: {
        readonly title?: string;
        readonly readOnlyHint?: boolean;
        readonly destructiveHint?: boolean;
        readonly idempotentHint?: boolean;
        readonly openWorldHint?: boolean;
    };
}

export interface McpResourceDefinition {
    readonly uri: string;
    readonly name: string;
    readonly title?: string;
    readonly description?: string;
    readonly mimeType: string;
}

export type McpToolContent =
    | { readonly type: 'text'; readonly text: string }
    | { readonly type: 'image'; readonly data: string; readonly mimeType: string };

/** MCP's `CallToolResult`. */
export interface McpToolResult {
    readonly content: readonly McpToolContent[];
    readonly structuredContent?: { readonly [key: string]: unknown };
    readonly isError?: boolean;
}

export interface McpToolCallContext {
    /** Aborted when the call is cancelled: MCP cancellation, or the transport closing. */
    readonly signal?: AbortSignal;
    /** Reports progress, which keeps a long call alive. Absent when the caller asked for none. */
    readonly progress?: (message: string) => void;
}

export interface McpToolSet {
    readonly info: { readonly name: string; readonly version: string; readonly title?: string };
    /** The server's instructions, which agents put in front of the model. */
    readonly instructions?: string;
    readonly tools: readonly McpToolDefinition[];
    /** Runs one call. Never rejects: a failure is a result with `isError`. */
    call(name: string, args: unknown, context?: McpToolCallContext): Promise<McpToolResult>;
    readonly resources?: readonly McpResourceDefinition[];
    /** A resource's text, or `undefined` for a URI it does not have. */
    readResource?(uri: string): { readonly mimeType: string; readonly text: string } | undefined;
}
