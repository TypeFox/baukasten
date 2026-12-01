/**
 * This adapter's types, against the published ACP schema.
 *
 * ## Why this file exists
 *
 * `protocol.ts` is hand-written from a reading of the specification, and for a
 * long time nothing checked it. `AcpUsageUpdate.cost` was typed `number` when
 * the wire carries `{amount, currency}`. Tool-call `content` was
 * `readonly unknown[]`, so the `diff` variant — how ACP reports a file change —
 * was invisible and `SessionChanges` had no route from the wire.
 * `available_commands_update` had no type at all, so the only way an agent
 * announces slash commands was unreachable. And the module's own doc comment
 * asserted that ACP has no elicitation, which it does, in both the modes
 * `InputRequired` renders.
 *
 * Every one of those survived a four-hundred-test suite, because the tests were
 * written from the same reading of the specification as the code. Only
 * something outside that reading can catch the next one.
 *
 * ## Why not generate the types instead
 *
 * Because the leniency is load-bearing. `AcpUnknownUpdate` and
 * `AcpOtherContent` carry index signatures so that an update from a newer agent
 * *renders* rather than throwing; a generated closed union does the opposite.
 * And only the slice this adapter reads is typed, deliberately — the schema has
 * nineteen session updates and this maps seven.
 *
 * So the types stay hand-written, and this file checks them. Two different
 * things, which is why it is in two halves:
 *
 * **Fidelity** — for the fields we *do* declare, are they compatible? That is
 * assignability, and it is direction-sensitive. For something we receive,
 * theirs must fit ours: we have to accept anything the agent may legitimately
 * send. For something we send, ours must fit theirs. Mixing the two up is the
 * mistake that makes a conformance check feel like busywork, so the two
 * directions are separate sections with their own names.
 *
 * **Coverage** — what exists in the schema that we do not mention at all?
 * Assignability cannot answer this, because ignoring a field is never a type
 * error. `ToolCall.name`, the `diff` variant and `available_commands_update`
 * were all omissions, and an omission is a decision nobody made. So each
 * discriminated union in the schema gets a record keyed by *its* discriminant:
 * add a variant upstream and this file stops compiling until someone writes a
 * line saying what we do about it.
 *
 * ## Why a `.test.ts` that also has its own tsconfig
 *
 * The runtime half — string unions, the permission kinds — is ordinary vitest.
 * The type half is invisible to vitest, which transpiles rather than
 * typechecks, so it would pass vacuously. `npm run check:protocol` typechecks
 * this file through `tsconfig.conformance.json`, and `npm test` runs that
 * first. `tsconfig.build.json` already excludes `*.test.ts`, so none of this
 * reaches `dist`. The SDK's only runtime use is `baukasten-ui/agent/acp/node`,
 * the launcher, which is why it is an optional peer dependency for that entry
 * alone.
 *
 * ## Methods
 *
 * `createAcpConnection` is the client side of a session without the transport:
 * it answers some of the agent's requests and calls some of the agent's
 * methods through a port. So the check now covers methods too — the client
 * methods by name, in a coverage record, and the port and the inbound
 * handlers against the SDK's own `ClientSideConnection` and `Client`, which is
 * what an application plugs them into.
 */

import { describe, expect, it } from 'vitest';
import type {
    AvailableCommand,
    CancelNotification,
    CLIENT_METHODS,
    Client,
    ClientSideConnection,
    ContentBlock,
    Cost,
    CreateElicitationRequest,
    CreateElicitationResponse,
    McpCapabilities,
    McpServer,
    PermissionOption,
    PermissionOptionKind,
    PlanEntry,
    PlanEntryPriority,
    PlanEntryStatus,
    PromptCapabilities,
    PromptRequest,
    PromptResponse,
    NewSessionResponse,
    RequestPermissionRequest,
    RequestPermissionResponse,
    SessionMode,
    SessionModeState,
    SessionNotification,
    SessionUpdate,
    SetSessionModeRequest,
    StopReason,
    ToolCallContent,
    ToolCallLocation,
    ToolCallStatus,
    ToolKind,
} from '@agentclientprotocol/sdk';

import { TOOL_KINDS, type KnownToolKind } from '../types';
import { acpPermissionOutcome, toSessionChanges } from './map';
import type { AcpConnection, AcpPort } from './connection';
import type {
    AcpAvailableCommand,
    AcpAvailableCommandsUpdate,
    AcpCancelNotification,
    AcpContentBlock,
    AcpContentToolCallContent,
    AcpCost,
    AcpCurrentModeUpdate,
    AcpDiffContent,
    AcpElicitationResponse,
    AcpEmbeddedResourceContent,
    AcpFormElicitation,
    AcpImageContent,
    AcpMcpCapabilities,
    AcpMcpServer,
    AcpMessageChunkUpdate,
    AcpNewSessionResponse,
    AcpPermissionOption,
    AcpPlanEntry,
    AcpPlanEntryPriority,
    AcpPlanEntryStatus,
    AcpPlanUpdate,
    AcpPromptCapabilities,
    AcpPromptContentBlock,
    AcpPromptRequest,
    AcpPromptResponse,
    AcpRequestPermission,
    AcpRequestPermissionResponse,
    AcpResourceLinkContent,
    AcpSessionMode,
    AcpSessionModeState,
    AcpSessionNotification,
    AcpSetSessionModeRequest,
    AcpStopReason,
    AcpTextContent,
    AcpToolCallKind,
    AcpToolCallLocation,
    AcpToolCallProgressUpdate,
    AcpToolCallStatus,
    AcpToolCallUpdate,
    AcpUrlElicitation,
    AcpUsageUpdate,
} from './protocol';

/** One variant of a schema union, by its discriminant. */
type Variant<TUnion, TKey extends string, TValue extends string> = Extract<
    TUnion,
    Record<TKey, TValue>
>;

type Update<TValue extends string> = Variant<SessionUpdate, 'sessionUpdate', TValue>;

// ─── Fidelity: what we receive ──────────────────────────────────────────────

/*
 * Theirs must fit ours.
 *
 * Plain assignment rather than a `Assert<IsAssignable<A, B>>` helper, because
 * the diagnostic is the whole point: an assignment says *which field* and shows
 * both types, where a conditional-type helper only says that `false` does not
 * satisfy `true`. Exported so `noUnusedLocals` stays happy; nothing imports
 * this module.
 *
 * Asserted per variant rather than union-to-union. A union check passes as soon
 * as every member lands *somewhere*, and every member lands on
 * `AcpUnknownUpdate` — so it would be green while the specific types rotted.
 */

export const _receivesMessageChunk: AcpMessageChunkUpdate = {} as Update<'agent_message_chunk'>;
export const _receivesUserChunk: AcpMessageChunkUpdate = {} as Update<'user_message_chunk'>;
export const _receivesThoughtChunk: AcpMessageChunkUpdate = {} as Update<'agent_thought_chunk'>;
export const _receivesToolCall: AcpToolCallUpdate = {} as Update<'tool_call'>;
export const _receivesToolProgress: AcpToolCallProgressUpdate = {} as Update<'tool_call_update'>;
export const _receivesPlan: AcpPlanUpdate = {} as Update<'plan'>;
export const _receivesUsage: AcpUsageUpdate = {} as Update<'usage_update'>;
export const _receivesCommands: AcpAvailableCommandsUpdate =
    {} as Update<'available_commands_update'>;
export const _receivesMode: AcpCurrentModeUpdate = {} as Update<'current_mode_update'>;

export const _receivesContentBlock: AcpContentBlock = {} as ContentBlock;
export const _receivesText: AcpTextContent = {} as Variant<ContentBlock, 'type', 'text'>;
export const _receivesLink: AcpResourceLinkContent = {} as Variant<
    ContentBlock,
    'type',
    'resource_link'
>;
export const _receivesImage: AcpImageContent = {} as Variant<ContentBlock, 'type', 'image'>;
export const _receivesResource: AcpEmbeddedResourceContent = {} as Variant<
    ContentBlock,
    'type',
    'resource'
>;

/** The variant that makes `SessionChanges` possible, and was `unknown` until recently. */
export const _receivesDiff: AcpDiffContent = {} as Variant<ToolCallContent, 'type', 'diff'>;
export const _receivesToolContent: AcpContentToolCallContent = {} as Variant<
    ToolCallContent,
    'type',
    'content'
>;

export const _receivesLocation: AcpToolCallLocation = {} as ToolCallLocation;
export const _receivesPlanEntry: AcpPlanEntry = {} as PlanEntry;
export const _receivesCost: AcpCost = {} as Cost;
export const _receivesCommand: AcpAvailableCommand = {} as AvailableCommand;
export const _receivesPermissionOption: AcpPermissionOption = {} as PermissionOption;
export const _receivesPermissionRequest: AcpRequestPermission = {} as RequestPermissionRequest;

// A permission request's tool call carries no `sessionUpdate`, and its diffs
// are what a host shows for review before allowing the call.
export const _permissionCallHasChanges = (request: RequestPermissionRequest) =>
    toSessionChanges(request.toolCall);

export const _receivesFormElicitation: AcpFormElicitation = {} as Variant<
    CreateElicitationRequest,
    'mode',
    'form'
>;
export const _receivesUrlElicitation: AcpUrlElicitation = {} as Variant<
    CreateElicitationRequest,
    'mode',
    'url'
>;

// What a session tells the client outside the stream of updates.
export const _receivesNotification: AcpSessionNotification = {} as SessionNotification;
export const _receivesNewSession: AcpNewSessionResponse = {} as NewSessionResponse;
export const _receivesModeState: AcpSessionModeState = {} as SessionModeState;
export const _receivesSessionMode: AcpSessionMode = {} as SessionMode;
export const _receivesPromptCapabilities: AcpPromptCapabilities = {} as PromptCapabilities;
/** The reply to `session/prompt`, which is how a turn's end arrives. */
export const _receivesPromptResponse: AcpPromptResponse = {} as PromptResponse;
/** What `initialize` says about MCP, which decides how a server is offered. */
export const _receivesMcpCapabilities: AcpMcpCapabilities = {} as McpCapabilities;

// ─── Fidelity: what we send ─────────────────────────────────────────────────

/*
 * Ours must fit theirs — the other direction, and the reason the two groups are
 * named rather than merged. Something the agent accepts from us is only correct
 * if everything we can produce is valid input; whether we could also accept
 * more than it sends is irrelevant.
 *
 * Short list, because this module maps inbound almost exclusively. The replies
 * to an elicitation and to a permission request are what goes the other way.
 */

export const _sendsElicitationResponse: CreateElicitationResponse = {} as AcpElicitationResponse;
export const _sendsPermissionResponse: RequestPermissionResponse =
    {} as AcpRequestPermissionResponse;

/*
 * A prompt, and the requests around a turn. The prompt's blocks are their own,
 * stricter types — a link must have a name, an embedded resource is text or a
 * blob — because the lenient ones the client *reads* would not fit here.
 */
export const _sendsPromptBlock: ContentBlock = {} as AcpPromptContentBlock;
export const _sendsPrompt: PromptRequest = {} as AcpPromptRequest;
export const _sendsCancel: CancelNotification = {} as AcpCancelNotification;
export const _sendsSetMode: SetSessionModeRequest = {} as AcpSetSessionModeRequest;

/*
 * The MCP servers `spawnAcpAgent` declares in `session/new`. Both ways round:
 * they are sent, and an application may build them with the SDK's own types.
 */
export const _sendsMcpServer: McpServer = {} as AcpMcpServer;
export const _takesSdkMcpServer: AcpMcpServer = {} as McpServer;

// ─── Fidelity: where an application plugs the connection in ─────────────────

/*
 * The SDK's own client connection is a port as it stands, and the
 * connection's inbound handlers are the SDK's `Client` methods. Both are
 * promises made in doc comments; these make them checked ones.
 */
export const _sdkConnectionIsAPort: AcpPort = {} as ClientSideConnection;
export const _connectionAnswersAsAClient: Pick<Client, 'sessionUpdate' | 'requestPermission'> & {
    readonly createElicitation: NonNullable<Client['createElicitation']>;
} = {} as AcpConnection;

// ─── Fidelity: closed unions that must match exactly ────────────────────────

/*
 * Both directions, which together mean equality.
 *
 * These are the string unions this library narrows *to* — the ones an
 * exhaustive switch is written against. A value the schema permits and we do
 * not is an unhandled case; one we permit and it does not is a branch that can
 * never run and will be believed anyway.
 */

export const _toolKindsCoverTheirs: AcpToolCallKind = {} as ToolKind;
export const _toolKindsInventNothing: ToolKind = {} as AcpToolCallKind;

/** `TOOL_KINDS` is the protocol-free list the components map to icons. */
export const _knownToolKindsCoverTheirs: KnownToolKind = {} as ToolKind;
export const _knownToolKindsInventNothing: ToolKind = {} as KnownToolKind;

export const _statusesCoverTheirs: AcpToolCallStatus = {} as ToolCallStatus;
export const _statusesInventNothing: ToolCallStatus = {} as AcpToolCallStatus;

export const _stopReasonsCoverTheirs: AcpStopReason = {} as StopReason;
export const _stopReasonsInventNothing: StopReason = {} as AcpStopReason;

export const _planStatusesCoverTheirs: AcpPlanEntryStatus = {} as PlanEntryStatus;
export const _planStatusesInventNothing: PlanEntryStatus = {} as AcpPlanEntryStatus;

export const _planPrioritiesCoverTheirs: AcpPlanEntryPriority = {} as PlanEntryPriority;

// ─── Coverage ───────────────────────────────────────────────────────────────

/**
 * What this adapter does about one thing the schema defines.
 *
 * Three states, because the adapter genuinely has three. It maps some updates
 * onto transcript entries, *routes* others to state the application shows
 * around the transcript, and drops the rest. Collapsing routed into mapped
 * would make `toTranscriptAction` returning null look like a gap when it is the
 * design.
 */
type Handling =
    | { readonly status: 'mapped'; readonly by: string }
    | { readonly status: 'routed'; readonly by: string }
    | { readonly status: 'ignored'; readonly because: string };

const mapped = (by: string): Handling => ({ status: 'mapped', by });
const routed = (by: string): Handling => ({ status: 'routed', by });
const ignored = (because: string): Handling => ({ status: 'ignored', because });

/**
 * Every session update the schema defines, and what becomes of it.
 *
 * Keyed by the schema's own discriminant, so **adding a variant upstream breaks
 * this file** until someone writes a line about it. That is the entire point:
 * the last three gaps were not wrong decisions, they were decisions nobody
 * made, and silence is what this turns into a compile error.
 */
export const SESSION_UPDATES: Record<SessionUpdate['sessionUpdate'], Handling> = {
    user_message_chunk: mapped('toTranscriptAction → agent/message-chunk'),
    agent_message_chunk: mapped('toTranscriptAction → agent/message-chunk'),
    agent_thought_chunk: mapped('toTranscriptAction → agent/thought-chunk'),
    tool_call: mapped('toTranscriptAction → agent/tool-call, plus toSessionChanges'),
    tool_call_update: mapped('toTranscriptAction → agent/tool-update, plus toSessionChanges'),
    plan: mapped('toTranscriptAction → agent/plan'),

    usage_update: routed('toUsageReadout → UsageMeter; createAcpConnection → usage'),
    available_commands_update: routed(
        'toCommandItems → the composer’s / trigger; createAcpConnection → commands',
    ),
    current_mode_update: routed(
        'isAcpCurrentMode → the composer’s mode selector; createAcpConnection → modes',
    ),

    session_info_update: ignored(
        'A session title and timestamp. Chrome around the panel, which is the ' +
            'host’s to render — the library has no session-list surface.',
    ),
    config_option_update: ignored(
        'Session config options are ACP’s "steer the agent" surface and have no ' +
            'component yet. Worth one: it is the honest ACP counterpart to ToolPicker.',
    ),
    plan_update: ignored(
        'Experimental, and id-addressed: a plan identified by id, updatable in ' +
            'place, optionally a file or markdown rather than entries. The ' +
            'reducer holds exactly one plan and revises it wholesale. Supporting ' +
            'this means plans becoming a keyed collection — a real change, not an ' +
            'oversight. Gated behind ClientCapabilities.plan, which we do not send.',
    ),
    plan_removed: ignored('Same as plan_update; nothing can be removed that cannot be added.'),
    compaction_update: ignored(
        'Agent-side context management. Gated behind ' +
            'ClientSessionCapabilities.compaction, which we do not send.',
    ),
    compaction_summary_chunk: ignored('Same as compaction_update.'),
    notice: ignored(
        'Live advisory notices with a severity. Not transcript history by the ' +
            'spec’s own definition, and gated behind ' +
            'ClientSessionCapabilities.notices, which we do not send. An Alert ' +
            'above the composer would carry them if a host wants to opt in.',
    ),
    subagent_update: ignored(
        'A child session announced by its parent, with title, state and ' +
            'capabilities. Experimental, and gated behind ' +
            'ClientCapabilities.subagents, which we do not send. The reducer ' +
            'holds one session; showing children means a keyed collection of ' +
            'sub-transcripts, which is a feature, not a mapping.',
    ),
    session_message: ignored(
        'An upsert of a message between two sessions, by sender and recipient ' +
            'id. Gated behind ClientCapabilities.subagents like subagent_update. ' +
            'Folding it into the transcript as an agent message would attribute ' +
            'a parent-to-child instruction to the agent.',
    ),
    session_message_chunk: ignored(
        'Same as session_message, streamed. Deliberately not treated as ' +
            'agent_message_chunk although it carries content.',
    ),
};

/**
 * Content blocks, and what `toText` does with each.
 *
 * `toText` returns an empty string for anything it cannot read, which is
 * deliberate — a block type this version does not know must not blank the
 * message around it. This record is where that becomes visible rather than
 * looking like a missing branch.
 */
export const CONTENT_BLOCKS: Record<ContentBlock['type'], Handling> = {
    text: mapped('toText → the text'),
    resource_link: mapped('toText → the name, falling back to the uri'),
    image: ignored(
        'Skipped in a message chunk: messages are text, so an image would only ' +
            'make an empty bubble. In tool content it maps to ToolOutput.',
    ),
    audio: ignored('Nothing renders audio; skipped rather than shown as an empty message.'),
    resource: ignored(
        'Skipped in a message chunk, for the same reason as an image: pasting a ' +
            "file's contents into the agent's sentence would misrepresent both. " +
            'In tool content it maps to ToolOutput.',
    ),
};

/**
 * Tool-call content.
 *
 * `diff` is how ACP reports a file change — there is no propose-edit method —
 * and `content` is what the user should see of a call's result.
 */
export const TOOL_CALL_CONTENT: Record<ToolCallContent['type'], Handling> = {
    diff: mapped('toSessionChanges → SessionChange[], also on a request_permission toolCall'),
    content: mapped('toToolOutput → ToolInvocation.output, and the error text on failure'),
    terminal: ignored(
        'An embedded live terminal, by id. Needs the terminal/* client methods ' +
            'and a component to host it; we advertise terminal: false.',
    ),
};

/**
 * Elicitation modes, against `InputRequest`'s kinds.
 *
 * The fit here is the finding that mattered: `form` and `url` are exactly the
 * two kinds `InputRequired` renders, over the same restricted schema
 * `readElicitationSchema` already parses. This adapter documented the opposite
 * for months.
 */
export const ELICITATION_MODES: Record<CreateElicitationRequest['mode'] & string, Handling> = {
    form: mapped('toInputRequest → FormInputRequest'),
    url: mapped('toInputRequest → UrlInputRequest'),
};

/**
 * Content blocks, and what `toAcpPrompt` sends as each.
 *
 * The other direction from {@link CONTENT_BLOCKS}: that record says what the
 * client does with a block it receives, this one what it produces. Every type
 * the schema allows in a prompt has a source, which is the reason `audio` is
 * here at all.
 */
export const PROMPT_CONTENT_BLOCKS: Record<ContentBlock['type'], Handling> = {
    text: mapped('the prompt’s text, with a command written as /name and its input'),
    resource_link: mapped('a mention with a URI, or an attachment that is only a reference'),
    resource: mapped(
        'a mention carrying its text, or an attached file; inlined as text for an ' +
            'agent without embeddedContext',
    ),
    image: mapped('an image attachment, base64; refused for an agent without image'),
    audio: mapped('an audio attachment, base64; refused for an agent without audio'),
};

/**
 * The methods an agent may call on the client, and which of them
 * `createAcpConnection` answers.
 *
 * Keyed by method name, so a method added upstream breaks this file until
 * someone says whether the connection answers it or the application must.
 */
export const CLIENT_METHOD_HANDLING: Record<
    (typeof CLIENT_METHODS)[keyof typeof CLIENT_METHODS],
    Handling
> = {
    'session/update': mapped('AcpConnection.sessionUpdate → transcript and session events'),
    'session/request_permission': mapped(
        'AcpConnection.requestPermission → agent/approval, answered by answerApproval',
    ),
    'elicitation/create': mapped(
        'AcpConnection.createElicitation → agent/input-required, answered by answerInput',
    ),
    'elicitation/complete': ignored(
        'Says a URL-mode elicitation finished elsewhere. The request it completes ' +
            'was already answered when the user consented to open the URL.',
    ),
    'fs/read_text_file': ignored(
        'The application’s: only it knows the workspace, unsaved buffers included. ' +
            'spawnAcpAgent answers it from the application’s callback.',
    ),
    'fs/write_text_file': ignored(
        'The application’s: where a write may land, and whether it is reviewed ' +
            'first, is policy this library cannot set. spawnAcpAgent holds it to the ' +
            'working directory and hands the rest to the application.',
    ),
    'terminal/create': ignored('No terminal is hosted; the client advertises terminal: false.'),
    'terminal/output': ignored('Same as terminal/create.'),
    'terminal/release': ignored('Same as terminal/create.'),
    'terminal/wait_for_exit': ignored('Same as terminal/create.'),
    'terminal/kill': ignored('Same as terminal/create.'),
    'mcp/message': ignored(
        'MCP carried over the ACP connection, to tools the application serves. ' +
            'The application’s, like the tools: spawnAcpAgent routes it to extMethod.',
    ),
};

/** Permission option kinds, against what `acpPermissionOutcome` decides. */
export const PERMISSION_KINDS: Record<PermissionOptionKind, Handling> = {
    allow_once: mapped('acpPermissionOutcome → allow / once'),
    allow_always: mapped('acpPermissionOutcome → allow / tool'),
    reject_once: mapped('acpPermissionOutcome → deny / once'),
    reject_always: mapped('acpPermissionOutcome → deny / tool'),
};

// ─── The runtime half ───────────────────────────────────────────────────────

describe('the coverage records', () => {
    it('account for every session update the schema defines', () => {
        // The type already guarantees this; the count is here so a reader sees
        // the number, and so deleting a key is caught by a failing test rather
        // than only by a typecheck someone might not have run.
        expect(Object.keys(SESSION_UPDATES)).toHaveLength(19);
    });

    it('map or route everything the components need, and say why for the rest', () => {
        const handled = Object.entries(SESSION_UPDATES).filter(
            ([, handling]) => handling.status !== 'ignored',
        );

        expect(handled.map(([name]) => name).sort()).toEqual([
            'agent_message_chunk',
            'agent_thought_chunk',
            'available_commands_update',
            'current_mode_update',
            'plan',
            'tool_call',
            'tool_call_update',
            'usage_update',
            'user_message_chunk',
        ]);
    });

    it('give a reason for everything ignored', () => {
        /*
         * What this is guarding against is someone adding a variant and
         * writing `ignored('')` or `ignored('TODO')` to get the build green —
         * a real gap wearing the costume of a decision.
         *
         * The first version of this check asserted a minimum length, and it
         * failed on `compaction_summary_chunk: 'Same as compaction_update.'` —
         * which is a perfectly good reason that happens to be short, because a
         * cross-reference does not need restating. A length threshold is a
         * proxy for thought, and proxies punish exactly the concise cases you
         * want to encourage.
         */
        const placeholders = ['', 'todo', 'tbd', 'n/a', 'fixme', '?'];

        for (const [name, handling] of Object.entries(SESSION_UPDATES)) {
            if (handling.status !== 'ignored') continue;

            const reason = handling.because
                .trim()
                .toLowerCase()
                .replace(/[.!]+$/, '');
            expect(placeholders, `${name} is ignored without a reason`).not.toContain(reason);
        }
    });
});

describe('closed unions the components switch on', () => {
    it('lists exactly the tool kinds the schema defines', () => {
        // The type assertions above prove the unions are equal; this proves the
        // exported *array* has not drifted from the union it is meant to mirror.
        expect([...TOOL_KINDS].sort()).toEqual(
            [
                'read',
                'edit',
                'delete',
                'move',
                'search',
                'execute',
                'think',
                'fetch',
                'switch_mode',
                'other',
            ].sort(),
        );
    });
});

describe('permission option kinds', () => {
    it('decides an outcome and a scope for each one the schema defines', () => {
        for (const kind of Object.keys(PERMISSION_KINDS) as PermissionOptionKind[]) {
            const decision = acpPermissionOutcome(kind);

            expect(['allow', 'deny']).toContain(decision.outcome);
            expect(['once', 'tool', 'server']).toContain(decision.scope);
        }
    });

    it('still denies narrowly for a kind the schema does not define', () => {
        // The safe direction, and the reason this is not a lookup table: a kind
        // added upstream must not grant anything until someone decides it does.
        expect(acpPermissionOutcome('allow_for_the_whole_afternoon')).toEqual({
            outcome: 'deny',
            scope: 'once',
        });
    });
});
