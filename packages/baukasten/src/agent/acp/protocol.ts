/**
 * The slice of ACP this adapter reads.
 *
 * ACP is the editor-to-agent half of an agent IDE, where MCP is the
 * agent-to-tools half; a real workbench speaks both. This adapter exists less
 * to serve ACP than to prove something about the types it maps onto: an
 * abstraction validated against exactly one protocol is indistinguishable from
 * that protocol with the field names filed off, and there is no way to tell
 * from the inside.
 *
 * **On these values.** All the enum strings below are from the published
 * schema, cross-checked against literal JSON in the specification's tool-call
 * and permission examples. An earlier draft of this file hedged on the
 * permission kinds because a prose page of the documentation described them
 * differently; the schema settles it and the hedge is gone.
 */

import type { Open } from '../types';

/**
 * Absent, or explicitly null.
 *
 * Nearly every optional field in the schema is documented as "Omitted and
 * `null` are equivalent", and agents send both — Rust implementations serialise
 * `Option::None` as `null` rather than dropping the key.
 *
 * This adapter typed those fields as merely optional, which read as a tidier
 * version of the same thing and was not. `messageId: null` is a legal way to
 * say "this chunk belongs to no particular message", and the reducer's check
 * was `!== undefined` — so a null arrived as a *present* id, every such chunk
 * coalesced into one entry keyed `m:null`, and two unrelated messages merged.
 * Nothing threw. The conformance check found it; no test would have.
 *
 * So the wire types say what the wire carries, and the mappers below are where
 * null stops. The library's own types are null-free by design.
 */
export type Nullable<T> = T | null;

/** Literal values from the specification's tool-call examples. */
export type AcpToolCallStatus = 'pending' | 'in_progress' | 'completed' | 'failed';

/**
 * From the published schema.
 *
 * Exactly the library's own `TOOL_KINDS`. MCP has no equivalent field at all,
 * which is the asymmetry the abstraction had to absorb: an ACP tool arrives
 * classified, an MCP tool does not.
 */
export type AcpToolCallKind =
    | 'read'
    | 'edit'
    | 'delete'
    | 'move'
    | 'search'
    | 'execute'
    | 'think'
    | 'fetch'
    | 'switch_mode'
    | 'other';

export interface AcpTextContent {
    readonly type: 'text';
    readonly text: string;
}

export interface AcpResourceLinkContent {
    readonly type: 'resource_link';
    readonly uri: string;
    readonly name?: Nullable<string>;
    readonly mimeType?: Nullable<string>;
}

export interface AcpImageContent {
    readonly type: 'image';
    /** Base64. */
    readonly data: string;
    readonly mimeType: string;
}

/** A resource the agent sent whole: text, or a base64 blob. */
export interface AcpEmbeddedResourceContent {
    readonly type: 'resource';
    readonly resource: {
        readonly uri: string;
        readonly mimeType?: Nullable<string>;
        readonly text?: string;
        readonly blob?: string;
    };
}

export interface AcpOtherContent {
    readonly type: string;
    readonly [key: string]: unknown;
}

export type AcpContentBlock =
    | AcpTextContent
    | AcpResourceLinkContent
    | AcpImageContent
    | AcpEmbeddedResourceContent
    | AcpOtherContent;

export interface AcpToolCallLocation {
    readonly path: string;
    readonly line?: Nullable<number>;
}

export interface AcpMessageChunkUpdate {
    readonly sessionUpdate: 'user_message_chunk' | 'agent_message_chunk' | 'agent_thought_chunk';
    readonly content: AcpContentBlock;
    /**
     * Opaque id grouping chunks of one message.
     *
     * Nullable, and that matters more here than anywhere else in this file: see
     * {@link Nullable}. A chunk whose id is explicitly null belongs to no
     * particular message, and treating that as an id merges unrelated messages.
     */
    readonly messageId?: Nullable<string>;
}

/**
 * A file change, carried on the tool call that made it.
 *
 * This is how ACP reports an edit — not as a separate method. Which means the
 * changeset a review surface shows is derived from the transcript rather than
 * from a parallel channel, and each diff stays attached to the call that
 * caused it.
 */
export interface AcpDiffContent {
    readonly type: 'diff';
    readonly path: string;
    /** Null for a file being created. */
    readonly oldText?: string | null;
    readonly newText: string;
}

/**
 * What a tool produced for the user to see — a log, a listing, the reason it
 * failed. Most agents send this rather than `rawOutput`.
 */
export interface AcpContentToolCallContent {
    readonly type: 'content';
    readonly content: AcpContentBlock;
}

export interface AcpOtherToolCallContent {
    readonly type: string;
    readonly [key: string]: unknown;
}

export type AcpToolCallContent =
    | AcpDiffContent
    | AcpContentToolCallContent
    | AcpOtherToolCallContent;

export function isAcpDiff(content: AcpToolCallContent): content is AcpDiffContent {
    return content.type === 'diff' && typeof (content as AcpDiffContent).newText === 'string';
}

export function isAcpToolContent(
    content: AcpToolCallContent,
): content is AcpContentToolCallContent {
    return (
        content.type === 'content' &&
        typeof (content as AcpContentToolCallContent).content === 'object' &&
        (content as AcpContentToolCallContent).content !== null
    );
}

/**
 * What a tool call carries, wherever it appears.
 *
 * Separate from the session-update wrappers because a tool call shows up in
 * three places and only two of them are session updates. The third is
 * `session/request_permission`, whose `toolCall` is a bare descriptor with no
 * `sessionUpdate` field at all — this adapter used to type it as
 * {@link AcpToolCallUpdate}, which demanded one. Nothing broke, because the
 * mapper never reads that field; but the type was over-demanding, so a real
 * agent's permission request did not fit it and a consumer had to cast.
 */
export interface AcpToolCallFields {
    readonly toolCallId: string;
    readonly title?: Nullable<string>;
    /**
     * The programmatic name of the tool, as opposed to the prose title.
     *
     * Marked experimental in the schema and absent from plenty of agents, but
     * it is the only thing on a tool call stable enough to scope a standing
     * permission to. Without it, "always allow" has to key on the title — which
     * is a sentence that changes per call — or on the kind, which is far too
     * broad.
     */
    readonly name?: Nullable<string>;
    readonly kind?: Nullable<AcpToolCallKind | string>;
    readonly status?: Nullable<AcpToolCallStatus | string>;
    readonly locations?: Nullable<readonly AcpToolCallLocation[]>;
    readonly rawInput?: unknown;
    readonly rawOutput?: unknown;
    readonly content?: Nullable<readonly AcpToolCallContent[]>;
}

/** A call being announced. The title is required when a call is first reported. */
export interface AcpToolCallUpdate extends AcpToolCallFields {
    readonly sessionUpdate: 'tool_call';
    readonly title: string;
}

/**
 * A call being revised.
 *
 * Every field but the id is optional, and an omitted one means "unchanged" —
 * which is why {@link toTranscriptAction} builds a patch by conditional spread
 * rather than assignment.
 */
export interface AcpToolCallProgressUpdate extends AcpToolCallFields {
    readonly sessionUpdate: 'tool_call_update';
}

export type AcpPlanEntryStatus = 'pending' | 'in_progress' | 'completed';
export type AcpPlanEntryPriority = 'low' | 'medium' | 'high';

/** All three fields are required by the schema; status and priority stay open. */
export interface AcpPlanEntry {
    readonly content: string;
    readonly status: AcpPlanEntryStatus | string;
    readonly priority: AcpPlanEntryPriority | string;
}

export interface AcpPlanUpdate {
    readonly sessionUpdate: 'plan';
    readonly entries: readonly AcpPlanEntry[];
}

/** Money, as ACP models it. */
export interface AcpCost {
    readonly amount: number;
    /** ISO 4217, e.g. `USD`. */
    readonly currency: string;
}

/**
 * Context window usage, which feeds a usage readout.
 *
 * `cost` is an **object**, not a number. This was typed as `number` here, which
 * is the kind of mistake that survives every test written against the same
 * misreading and produces `[object Object]` the first time a real agent reports
 * money.
 */
export interface AcpUsageUpdate {
    readonly sessionUpdate: 'usage_update';
    readonly used: number;
    readonly size: number;
    readonly cost?: AcpCost | null;
}

/**
 * One command the agent offers.
 *
 * Note what is *not* here: declared arguments. ACP gives a command a name, a
 * description, and at most one unstructured input with a hint — everything the
 * user types after the name arrives as text for the agent to parse. Per-argument
 * declarations and completion are an MCP prompt feature, and a client that
 * expects them from ACP will render an empty argument list forever.
 */
export interface AcpAvailableCommand {
    readonly name: string;
    readonly description: string;
    readonly input?: { readonly hint: string } | null;
}

/**
 * The only route ACP has for slash commands.
 *
 * They are not in the `initialize` result — they arrive as a session update,
 * can change mid-session, and may arrive more than once.
 */
export interface AcpAvailableCommandsUpdate {
    readonly sessionUpdate: 'available_commands_update';
    readonly availableCommands: readonly AcpAvailableCommand[];
}

export interface AcpCurrentModeUpdate {
    readonly sessionUpdate: 'current_mode_update';
    readonly currentModeId: string;
}

/**
 * Any update this adapter does not read: a newer agent's, or one it ignores on
 * purpose, such as the subagent and session-message updates. It still parses,
 * so the transcript keeps rendering.
 */
export interface AcpUnknownUpdate {
    readonly sessionUpdate: string;
    readonly [key: string]: unknown;
}

export type AcpSessionUpdate =
    | AcpMessageChunkUpdate
    | AcpToolCallUpdate
    | AcpToolCallProgressUpdate
    | AcpPlanUpdate
    | AcpUsageUpdate
    | AcpAvailableCommandsUpdate
    | AcpCurrentModeUpdate
    | AcpUnknownUpdate;

// ─── Elicitation ────────────────────────────────────────────────────────────

/**
 * ACP's own elicitation. **It has one.**
 *
 * An earlier version of this adapter stated the opposite — that elicitation was
 * MCP's and a client speaking only ACP had no protocol route to
 * `InputRequired`. That was wrong, and wrong in the direction that makes people
 * invent a bespoke method: `elicitation/create` exists, it has `form` and `url`
 * modes matching the component's two kinds exactly, and its form schema is the
 * same restricted subset `readElicitationSchema` already parses — a flat object
 * of primitives with `enum`/`oneOf` choices.
 *
 * The scope is the other half of the fit. A form-mode request may carry
 * `toolCallId`, which is precisely the correlation id the reducer needs to fold
 * the question onto the call it interrupted.
 */
export interface AcpElicitationScope {
    readonly sessionId?: string;
    readonly toolCallId?: string | null;
    readonly requestId?: string | number | null;
}

export interface AcpFormElicitation extends AcpElicitationScope {
    readonly mode: 'form';
    readonly message: string;
    /** A restricted JSON Schema: a flat object of primitives. */
    readonly requestedSchema: unknown;
}

export interface AcpUrlElicitation extends AcpElicitationScope {
    readonly mode: 'url';
    readonly message: string;
    readonly elicitationId: string;
    readonly url: string;
}

export interface AcpUnknownElicitation extends AcpElicitationScope {
    readonly mode: string;
    readonly message: string;
    readonly [key: string]: unknown;
}

export type AcpElicitation = AcpFormElicitation | AcpUrlElicitation | AcpUnknownElicitation;

export function isAcpFormElicitation(request: AcpElicitation): request is AcpFormElicitation {
    return request.mode === 'form' && 'requestedSchema' in request;
}

export function isAcpUrlElicitation(request: AcpElicitation): request is AcpUrlElicitation {
    return request.mode === 'url' && typeof (request as AcpUrlElicitation).url === 'string';
}

/**
 * What the client sends back.
 *
 * The three actions are the same three {@link InputResponseAction} already had —
 * `accept` carries data, `decline` is a refusal, `cancel` is dismissal — which
 * is a convergence rather than a coincidence: both protocols inherited the
 * distinction from the same place, and it is worth keeping for that reason.
 */
export type AcpElicitationResponse =
    | { readonly action: 'accept'; readonly content?: Record<string, unknown> | null }
    | { readonly action: 'decline' }
    | { readonly action: 'cancel' };

/**
 * Narrowing these unions needs guards, not equality checks.
 *
 * `AcpUnknownUpdate` and `AcpOtherContent` carry index signatures and a `string`
 * discriminant, which is what makes them catch-alls — and also what stops
 * `update.sessionUpdate === 'tool_call'` from excluding them. Without these the
 * mapper cast in seven places, and a cast is a claim with nothing behind it.
 * Each guard checks the discriminant *and* a field only the real shape has, the
 * same pattern `isToolEntry` and the `InputRequest` guards already use.
 */
export function isAcpMessageChunk(update: AcpSessionUpdate): update is AcpMessageChunkUpdate {
    return (
        (update.sessionUpdate === 'user_message_chunk' ||
            update.sessionUpdate === 'agent_message_chunk' ||
            update.sessionUpdate === 'agent_thought_chunk') &&
        'content' in update
    );
}

export function isAcpToolCall(update: AcpSessionUpdate): update is AcpToolCallUpdate {
    return update.sessionUpdate === 'tool_call' && 'toolCallId' in update;
}

export function isAcpToolCallProgress(
    update: AcpSessionUpdate,
): update is AcpToolCallProgressUpdate {
    return update.sessionUpdate === 'tool_call_update' && 'toolCallId' in update;
}

export function isAcpPlan(update: AcpSessionUpdate): update is AcpPlanUpdate {
    return update.sessionUpdate === 'plan' && Array.isArray((update as AcpPlanUpdate).entries);
}

export function isAcpUsage(update: AcpSessionUpdate): update is AcpUsageUpdate {
    return update.sessionUpdate === 'usage_update' && 'used' in update && 'size' in update;
}

export function isAcpAvailableCommands(
    update: AcpSessionUpdate,
): update is AcpAvailableCommandsUpdate {
    return (
        update.sessionUpdate === 'available_commands_update' &&
        Array.isArray((update as AcpAvailableCommandsUpdate).availableCommands)
    );
}

export function isAcpCurrentMode(update: AcpSessionUpdate): update is AcpCurrentModeUpdate {
    return update.sessionUpdate === 'current_mode_update' && 'currentModeId' in update;
}

export function isAcpTextContent(content: AcpContentBlock): content is AcpTextContent {
    return content.type === 'text' && typeof (content as AcpTextContent).text === 'string';
}

export function isAcpResourceLink(content: AcpContentBlock): content is AcpResourceLinkContent {
    return (
        content.type === 'resource_link' &&
        typeof (content as AcpResourceLinkContent).uri === 'string'
    );
}

export function isAcpImage(content: AcpContentBlock): content is AcpImageContent {
    return (
        content.type === 'image' &&
        typeof (content as AcpImageContent).data === 'string' &&
        typeof (content as AcpImageContent).mimeType === 'string'
    );
}

export function isAcpEmbeddedResource(
    content: AcpContentBlock,
): content is AcpEmbeddedResourceContent {
    const resource = (content as AcpEmbeddedResourceContent).resource;
    return (
        content.type === 'resource' &&
        typeof resource === 'object' &&
        resource !== null &&
        typeof resource.uri === 'string'
    );
}

/**
 * The schema's four kinds — `allow_once`, `allow_always`, `reject_once`,
 * `reject_always` — typed open, so a kind added later still maps: to a narrow
 * deny, see `acpPermissionOutcome`.
 */
export type AcpPermissionOptionKind = string;

export interface AcpPermissionOption {
    readonly optionId: string;
    readonly name: string;
    readonly kind: AcpPermissionOptionKind;
}

export interface AcpRequestPermission {
    readonly sessionId: string;
    /** A bare descriptor — not a session update. See {@link AcpToolCallFields}. */
    readonly toolCall: AcpToolCallFields;
    readonly options: readonly AcpPermissionOption[];
}

/**
 * The reply to a permission request: the option chosen, or `cancelled` when
 * the turn was cancelled before the user chose.
 */
export interface AcpRequestPermissionResponse {
    readonly outcome:
        | { readonly outcome: 'selected'; readonly optionId: string }
        | { readonly outcome: 'cancelled' };
}

/** How a turn ended. */
export type AcpStopReason =
    | 'end_turn'
    | 'max_tokens'
    | 'max_turn_requests'
    | 'refusal'
    | 'cancelled';

// ─── Prompting ──────────────────────────────────────────────────────────────

/*
 * What the client sends, which is stricter than what it receives.
 *
 * The content types above are read leniently: a resource link without a name,
 * an embedded resource that may hold text or a blob, a catch-all for block
 * types this version has never seen. That is right for input and wrong for
 * output — the schema requires a link's `name`, and an embedded resource is
 * text *or* a blob, never neither. So a prompt is built from its own, exact
 * shapes, and the conformance check holds them to the schema in the sending
 * direction.
 */

/** Audio the user attached. Sent only to an agent whose prompt capabilities include `audio`. */
export interface AcpAudioContent {
    readonly type: 'audio';
    /** Base64. */
    readonly data: string;
    readonly mimeType: string;
}

/**
 * A reference the agent reads itself. Every agent must accept one, which is
 * why it is the fallback for anything the client cannot or should not inline.
 */
export interface AcpPromptResourceLink {
    readonly type: 'resource_link';
    readonly uri: string;
    /** Required by the schema, unlike on a link the agent sends. */
    readonly name: string;
    readonly mimeType?: string;
    readonly title?: string;
    readonly description?: string;
    readonly size?: number;
}

export interface AcpTextResourceContents {
    readonly uri: string;
    readonly text: string;
    readonly mimeType?: string;
}

export interface AcpBlobResourceContents {
    readonly uri: string;
    /** Base64. */
    readonly blob: string;
    readonly mimeType?: string;
}

/**
 * A resource sent whole, so the agent need not read it. Sent only to an agent
 * whose prompt capabilities include `embeddedContext`.
 */
export interface AcpPromptResource {
    readonly type: 'resource';
    readonly resource: AcpTextResourceContents | AcpBlobResourceContents;
}

/** One block of a prompt, as the client may send it. */
export type AcpPromptContentBlock =
    | AcpTextContent
    | AcpImageContent
    | AcpAudioContent
    | AcpPromptResourceLink
    | AcpPromptResource;

/**
 * What the agent said, in `initialize`, it accepts in a prompt beyond text and
 * resource links — which every agent must accept.
 */
export interface AcpPromptCapabilities {
    readonly image?: boolean;
    readonly audio?: boolean;
    readonly embeddedContext?: boolean;
}

/**
 * `session/prompt`.
 *
 * `prompt` is a mutable array where the rest of this file is readonly: the
 * schema's is a plain `Array`, and a readonly one is not assignable to it — so
 * a readonly array here would stop an application handing these params to the
 * SDK's own client unchanged, which is the whole reason to type them.
 */
export interface AcpPromptRequest {
    readonly sessionId: string;
    readonly prompt: AcpPromptContentBlock[];
}

/**
 * The reply to `session/prompt`, which arrives when the turn ends — not when
 * the agent has the prompt.
 *
 * The reason is open where {@link AcpStopReason} is closed: that one is held to
 * the schema exactly, and this is what a newer agent may actually send.
 */
export interface AcpPromptResponse {
    readonly stopReason: Open<AcpStopReason>;
}

/** `session/cancel`: a notification, so nothing comes back. */
export interface AcpCancelNotification {
    readonly sessionId: string;
}

/** `session/set_mode`. */
export interface AcpSetSessionModeRequest {
    readonly sessionId: string;
    readonly modeId: string;
}

// ─── The session ────────────────────────────────────────────────────────────

export interface AcpSessionMode {
    readonly id: string;
    readonly name: string;
    readonly description?: Nullable<string>;
}

/** The modes a session offers, from `session/new`. */
export interface AcpSessionModeState {
    readonly currentModeId: string;
    readonly availableModes: readonly AcpSessionMode[];
}

/** The slice of `session/new`'s reply a connection reads. */
export interface AcpNewSessionResponse {
    readonly sessionId: string;
    readonly modes?: Nullable<AcpSessionModeState>;
}

/** `session/update`, with the session it is about. */
export interface AcpSessionNotification {
    readonly sessionId: string;
    readonly update: AcpSessionUpdate;
}

// ─── Opening a session ──────────────────────────────────────────────────────

/**
 * What the agent said, in `initialize`, it can reach an MCP server over —
 * beyond stdio, which every agent must. `acp` is MCP carried over the ACP
 * connection itself, as `mcp/message` requests.
 */
export interface AcpMcpCapabilities {
    readonly http?: boolean;
    readonly sse?: boolean;
    readonly acp?: boolean;
}

/** A header the agent sends to an MCP server it reaches over HTTP or SSE. */
export interface AcpHttpHeader {
    readonly name: string;
    readonly value: string;
}

/** An environment variable for an MCP server the agent runs itself. */
export interface AcpEnvVariable {
    readonly name: string;
    readonly value: string;
}

/**
 * An MCP server offered to the agent in `session/new`: one it runs itself
 * (stdio, the only variant without a `type`), one it reaches over HTTP or
 * SSE, or one served over the ACP connection itself.
 *
 * The arrays are mutable for the reason {@link AcpPromptRequest}'s is: the
 * schema's are plain arrays, and these are sent.
 */
export type AcpMcpServer =
    | {
          readonly type: 'http' | 'sse';
          readonly name: string;
          readonly url: string;
          readonly headers: AcpHttpHeader[];
      }
    | {
          readonly type: 'acp';
          readonly name: string;
          /** Opaque, and unique on the connection: what `mcp/message` addresses. */
          readonly serverId: string;
      }
    | {
          readonly type?: undefined;
          readonly name: string;
          readonly command: string;
          readonly args: string[];
          readonly env: AcpEnvVariable[];
      };
