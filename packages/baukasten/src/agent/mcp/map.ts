/**
 * Pure mappings from MCP wire shapes onto the library's own types.
 *
 * Every function here is a total function of its input — no clock, no
 * randomness, no I/O — so a recorded exchange maps identically every time and
 * can be asserted in a test with no server.
 */

import { RequestState, type ServerId } from '../types';
import { McpProtocolVersionError, UNSUPPORTED_PROTOCOL_VERSION } from './protocol';
import type {
    CommandItem,
    IconSource,
    InputRequest,
    InputResponse,
    MentionItem,
    ToolError,
    ToolInvocation,
    ToolKind,
    ToolOutput,
    ToolStatus,
} from '../types';
import type {
    McpCallToolResult,
    McpCompleteResult,
    McpIcon,
    McpInputRequest,
    McpInputRequiredResult,
    McpInputResponse,
    McpRetryParams,
    McpPrompt,
    McpProtocolError,
    McpResource,
    McpResourceTemplate,
    McpTool,
} from './protocol';

function toIcons(icons: readonly McpIcon[] | undefined): readonly IconSource[] | undefined {
    if (!icons || icons.length === 0) return undefined;
    return icons.map((icon) => ({
        src: icon.src,
        mimeType: icon.mimeType,
        sizes: icon.sizes,
        theme: icon.theme,
    }));
}

/**
 * A resource, as something the prompt editor can pin.
 *
 * `title` is the display name when present and `name` is the fallback — the
 * revision added `title` precisely so `name` could stay machine-oriented.
 */
export function toMentionItem(resource: McpResource, server?: ServerId): MentionItem {
    return {
        id: resource.uri,
        kind: resource.mimeType === 'inode/directory' ? 'folder' : 'resource',
        label: resource.title ?? resource.name,
        description: resource.description,
        icons: toIcons(resource.icons),
        serverId: server,
        data: { uri: resource.uri, mimeType: resource.mimeType, size: resource.size },
    };
}

/**
 * A resource template, as a mention that still needs its arguments filled in.
 *
 * Kept distinct from a plain resource by carrying the template rather than a
 * resolved URI — the editor cannot pin this until the arguments are supplied.
 */
export function toTemplateMentionItem(
    template: McpResourceTemplate,
    server?: ServerId,
): MentionItem {
    return {
        id: template.uriTemplate,
        kind: 'resource',
        label: template.title ?? template.name,
        description: template.description,
        icons: toIcons(template.icons),
        serverId: server,
        data: { uriTemplate: template.uriTemplate, mimeType: template.mimeType },
    };
}

/** A prompt, as a slash command; the prompt itself rides along as `data`. */
export function toCommandItem(prompt: McpPrompt, server?: ServerId): CommandItem {
    return {
        name: prompt.name,
        label: prompt.title ?? prompt.name,
        description: prompt.description,
        icons: toIcons(prompt.icons),
        serverId: server,
        data: prompt,
        arguments: prompt.arguments?.map((argument) => ({
            name: argument.name,
            title: argument.title,
            description: argument.description,
            required: argument.required,
        })),
    };
}

export interface ToolInvocationContext {
    /** Stable for the whole call, including across retries. Minted by the caller. */
    readonly correlationId: string;
    /** The transport's id for this attempt. Changes on retry; informational. */
    readonly requestId?: string;
    readonly serverId?: ServerId;
    readonly status?: ToolStatus;
    readonly arguments?: unknown;
    readonly startedAt?: number;
    /**
     * MCP tools carry no kind, so one cannot be read off the wire. Supply a
     * mapping if the application has one; otherwise everything renders as
     * `other`, which is honest rather than a guess dressed up as knowledge.
     */
    readonly kind?: ToolKind;
}

function annotationTitle(tool: McpTool): string | undefined {
    const title = tool.annotations?.title;
    return typeof title === 'string' ? title : undefined;
}

export function toToolInvocation(tool: McpTool, context: ToolInvocationContext): ToolInvocation {
    return {
        correlationId: context.correlationId,
        requestId: context.requestId,
        kind: context.kind ?? 'other',
        // The spec's display order: title, then the annotations' title, then name.
        title: tool.title ?? annotationTitle(tool) ?? tool.name,
        name: tool.name,
        status: context.status ?? 'pending',
        icons: toIcons(tool.icons),
        arguments: context.arguments,
        serverId: context.serverId,
        startedAt: context.startedAt,
    };
}

/**
 * A tool that ran and reported a problem.
 *
 * Scoped `execution`, which is the recoverable case: the call itself worked,
 * the agent can usually read the message and route around it, and the
 * conversation continues.
 */
export function toExecutionError(result: McpCallToolResult): ToolError | undefined {
    if (!('isError' in result) || !result.isError) return undefined;
    return {
        scope: 'execution',
        message: describeFailure(toToolOutput(result.content), result.structuredContent),
    };
}

/**
 * A finished call, as the fields it settles on its invocation.
 *
 * Shaped as a patch so it goes straight into an `agent/tool-update`. The
 * content is what the user sees and `structuredContent` the raw value for a
 * program, which is the split {@link ToolOutput} exists for.
 */
export function toToolResult(
    result: McpCompleteResult,
): Pick<ToolInvocation, 'status' | 'result' | 'output' | 'error'> {
    return {
        status: result.isError ? 'failed' : 'completed',
        result: result.structuredContent,
        output: toToolOutput(result.content),
        error: toExecutionError(result),
    };
}

/** What a tool produced for the user to see, from its result's content blocks. */
export function toToolOutput(content: readonly unknown[] | undefined): readonly ToolOutput[] {
    return (content ?? []).map(toOutput).filter((output): output is ToolOutput => output !== null);
}

/**
 * One content block, for the kinds that have a visible form. Audio has none
 * here, and a kind this version does not know is skipped rather than shown
 * wrong.
 */
function toOutput(block: unknown): ToolOutput | null {
    if (typeof block !== 'object' || block === null) return null;
    const value = block as Record<string, unknown>;
    const text = (field: unknown) => (typeof field === 'string' ? field : undefined);

    switch (value.type) {
        case 'text':
            return typeof value.text === 'string' ? { type: 'text', text: value.text } : null;
        case 'image':
            return typeof value.data === 'string' && typeof value.mimeType === 'string'
                ? { type: 'image', data: value.data, mimeType: value.mimeType }
                : null;
        case 'resource_link':
            return typeof value.uri === 'string'
                ? {
                      type: 'resource',
                      uri: value.uri,
                      name: text(value.title) ?? text(value.name),
                      mimeType: text(value.mimeType),
                  }
                : null;
        case 'resource': {
            const resource = value.resource as Record<string, unknown> | null | undefined;
            return resource && typeof resource.uri === 'string'
                ? {
                      type: 'resource',
                      uri: resource.uri,
                      mimeType: text(resource.mimeType),
                      text: text(resource.text),
                  }
                : null;
        }
        default:
            return null;
    }
}

/**
 * A call that did not work.
 *
 * Scoped `protocol`, which is the case an agent rarely recovers from and a
 * human usually has to resolve. Kept separate from an execution failure
 * because collapsing the two throws away the difference the protocol went out
 * of its way to draw.
 */
export function toProtocolError(error: McpProtocolError): ToolError {
    return { scope: 'protocol', message: error.message, code: error.code };
}

/**
 * A server's "unsupported protocol version" error, with the revisions it does
 * support — or undefined for any other error.
 *
 * The list is what a client needs to pick a common revision and retry, or to
 * tell the user there is none; as a plain protocol error it was dropped.
 */
export function toVersionError(error: McpProtocolError): McpProtocolVersionError | undefined {
    if (error.code !== UNSUPPORTED_PROTOCOL_VERSION) return undefined;
    const supported = (error.data as { supported?: unknown } | undefined)?.supported;
    return new McpProtocolVersionError(
        Array.isArray(supported)
            ? supported.filter((version): version is string => typeof version === 'string')
            : [],
    );
}

/**
 * Why a call failed, in the best words the result offers: its text, then the
 * text of an embedded resource, then the structured result. The spec wants
 * execution errors passed to the model, so whatever the tool said is worth
 * more than a generic line.
 */
function describeFailure(output: readonly ToolOutput[], structured: unknown): string {
    const texts = output.flatMap((block) => (block.type === 'text' ? [block.text] : []));
    if (texts.length > 0) return texts.join('\n');

    const embedded = output.flatMap((block) =>
        block.type === 'resource' && block.text ? [block.text] : [],
    );
    if (embedded.length > 0) return embedded.join('\n');

    if (structured !== undefined && structured !== null) {
        try {
            return JSON.stringify(structured);
        } catch {
            // A value that cannot be shown falls through to the generic line.
        }
    }

    return 'The tool reported an error.';
}

export function isInputRequired(result: McpCallToolResult): result is McpInputRequiredResult {
    return 'resultType' in result && result.resultType === 'input_required';
}

/**
 * Whether the user has anything to answer before the retry.
 *
 * A server may return `input_required` carrying only a `requestState`: it needs
 * another round trip but asks the user nothing, and the client retries straight
 * away. `InputRequired` given no requests shows nothing and never completes, so
 * a client that always routed through it stalled the call for good — check
 * this first.
 *
 * @example
 * ```ts
 * if (isInputRequired(result)) {
 *   if (needsUserInput(result)) show(toInputRequests(result));
 *   else retry([]);
 * }
 * ```
 */
export function needsUserInput(result: McpInputRequiredResult): boolean {
    return Object.keys(result.inputRequests ?? {}).length > 0;
}

/**
 * Turns the keyed `inputRequests` map into a flat list, preserving each key.
 *
 * The key is not decoration: answers go back under it, so losing it makes the
 * retry unanswerable. Kinds with no renderer here are mapped rather than
 * dropped, so an application can decline them explicitly instead of leaving a
 * call silently stuck.
 */
export function toInputRequests(
    result: McpInputRequiredResult,
    server?: ServerId,
): readonly InputRequest[] {
    const requests = result.inputRequests;
    if (!requests) return [];

    return Object.entries(requests).map(([key, request]) => toInputRequest(key, request, server));
}

function toInputRequest(key: string, request: McpInputRequest, server?: ServerId): InputRequest {
    if (request.method !== 'elicitation/create') {
        return { key, kind: request.method, message: '', serverId: server };
    }

    const params = (request as { params?: Record<string, unknown> }).params ?? {};
    const message = typeof params.message === 'string' ? params.message : '';

    // Only an *omitted* mode means form. Any other mode is one this client
    // does not know, and reading it as a form showed an empty one the user
    // could accept — answering a question nobody here understood.
    const mode = params.mode ?? 'form';
    if (mode !== 'form' && mode !== 'url') {
        return { key, kind: `elicitation/${String(mode)}`, message, serverId: server };
    }

    if (mode === 'url') {
        return {
            key,
            kind: 'url',
            message,
            url: typeof params.url === 'string' ? params.url : '',
            serverId: server,
        };
    }

    return { key, kind: 'form', message, schema: params.requestedSchema, serverId: server };
}

/**
 * Seals the continuation blob so it cannot be logged or serialised by accident.
 *
 * Servers put integrity-protected authorisation context in here and clients
 * are required to treat it as opaque, so it stops being a string the moment it
 * crosses into our types.
 */
export function toRequestState(result: McpInputRequiredResult): RequestState | undefined {
    // `== null`: a null is a server saying "none", not a state to echo back.
    return result.requestState == null ? undefined : new RequestState(result.requestState);
}

/**
 * The params a retry adds, built from the user's answers.
 *
 * Spread over the original request's params. Applies the rules every client
 * would otherwise re-implement: an answer for every request, `requestState`
 * echoed exactly and only when the server sent one, and no `content` on a URL
 * request or on anything but an accept.
 *
 * Throws if a request has no answer — `InputRequired` always supplies all of
 * them, so a gap is a wiring mistake, and a retry missing one would only be
 * asked again.
 *
 * @example
 * ```ts
 * <InputRequired
 *   requests={toInputRequests(result)}
 *   onComplete={(responses) =>
 *     client.callTool({ ...original, ...toRetryParams(result, responses) })}
 * />
 * ```
 */
export function toRetryParams(
    result: McpInputRequiredResult,
    responses: readonly InputResponse[],
): McpRetryParams {
    const requests = result.inputRequests ?? {};
    const answers = new Map(responses.map((response) => [response.key, response]));

    const missing = Object.keys(requests).filter((key) => !answers.has(key));
    if (missing.length > 0) {
        throw new Error(`No answer for input request(s): ${missing.join(', ')}`);
    }

    const inputResponses: Record<string, McpInputResponse> = {};
    for (const [key, request] of Object.entries(requests)) {
        const { action, content } = answers.get(key)!;
        const isUrl = (request.params as { mode?: unknown } | undefined)?.mode === 'url';
        inputResponses[key] =
            action === 'accept' && !isUrl && content !== undefined
                ? { action, content }
                : { action };
    }

    const state = toRequestState(result);
    return state ? { inputResponses, requestState: state.reveal() } : { inputResponses };
}
