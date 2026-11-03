import { describe, expect, it, vi } from 'vitest';
import { createTranscriptState, transcriptReducer, type TranscriptAction } from '../transcript';
import { isFormInputRequest, isToolEntry, isUrlInputRequest, serverId } from '../types';
import {
    MCP_PROTOCOL_VERSION,
    McpProtocolVersionError,
    UNSUPPORTED_PROTOCOL_VERSION,
    assertProtocolVersion,
    declaredClientCapabilities,
    type McpInputRequiredResult,
    type McpPort,
} from './protocol';
import {
    isInputRequired,
    needsUserInput,
    toCommandItem,
    toExecutionError,
    toInputRequests,
    toMentionItem,
    toProtocolError,
    toRequestState,
    toRetryParams,
    toToolInvocation,
    toToolResult,
    toVersionError,
} from './map';
import { createCommandSource, createMentionSource } from './sources';

const server = serverId('local#1');

describe('protocol version', () => {
    it('accepts the revision it was written against', () => {
        expect(() => assertProtocolVersion(MCP_PROTOCOL_VERSION)).not.toThrow();
    });

    it('fails loudly on a different revision rather than degrading', () => {
        expect(() => assertProtocolVersion('2025-06-18')).toThrow(McpProtocolVersionError);
    });

    it('names both revisions in the message, so the cause is obvious', () => {
        expect(() => assertProtocolVersion('2025-06-18')).toThrow(/2025-06-18/);
        expect(() => assertProtocolVersion('2025-06-18')).toThrow(/2026-07-28/);
    });

    it('tolerates an absent version, which is the only ambiguous case', () => {
        expect(() => assertProtocolVersion(undefined)).not.toThrow();
    });

    it('accepts a supported list that includes ours, in any position', () => {
        expect(() => assertProtocolVersion(['2025-11-25', MCP_PROTOCOL_VERSION])).not.toThrow();
        expect(() => assertProtocolVersion(['2025-11-25', '2025-06-18'])).toThrow(
            McpProtocolVersionError,
        );
    });

    it('keeps the supported list from an unsupported-version error', () => {
        const error = toVersionError({
            code: UNSUPPORTED_PROTOCOL_VERSION,
            message: 'Unsupported protocol version',
            data: { supported: ['2026-07-28', '2025-11-25'], requested: '1900-01-01' },
        });

        expect(error).toBeInstanceOf(McpProtocolVersionError);
        expect(error?.supported).toEqual(['2026-07-28', '2025-11-25']);
        expect(toVersionError({ code: -32602, message: 'Unknown tool' })).toBeUndefined();
    });
});

describe('declared capabilities', () => {
    it('declares form elicitation only, by default', () => {
        expect(declaredClientCapabilities()).toEqual({ elicitation: { form: {} } });
    });

    it('adds url elicitation only when the application says it can present one', () => {
        expect(declaredClientCapabilities({ url: true })).toEqual({
            elicitation: { form: {}, url: {} },
        });
    });

    it('never declares sampling or roots', () => {
        const declared = declaredClientCapabilities({ url: true });
        // Under-declaring is the mechanism that stops a server sending a kind
        // we have no renderer for. Declaring these would invite exactly that.
        expect(declared).not.toHaveProperty('sampling');
        expect(declared).not.toHaveProperty('roots');
    });
});

describe('resources to mentions', () => {
    it('prefers the display title over the machine name', () => {
        const item = toMentionItem(
            { uri: 'file:///a.rs', name: 'a.rs', title: 'Main File' },
            server,
        );

        expect(item.label).toBe('Main File');
        expect(item.id).toBe('file:///a.rs');
        expect(item.serverId).toBe(server);
    });

    it('falls back to the name when no title is given', () => {
        expect(toMentionItem({ uri: 'file:///a.rs', name: 'a.rs' }).label).toBe('a.rs');
    });

    it('carries server-supplied icons through instead of discarding them', () => {
        const item = toMentionItem({
            uri: 'file:///a.rs',
            name: 'a.rs',
            icons: [{ src: 'https://example.test/rust.png', sizes: ['48x48'] }],
        });

        expect(item.icons).toEqual([
            { src: 'https://example.test/rust.png', mimeType: undefined, sizes: ['48x48'] },
        ]);
    });

    it('recognises a directory by its mime type', () => {
        const item = toMentionItem({
            uri: 'file:///src',
            name: 'src',
            mimeType: 'inode/directory',
        });

        expect(item.kind).toBe('folder');
    });
});

describe('prompts to commands', () => {
    it('carries typed arguments across', () => {
        const item = toCommandItem({
            name: 'code_review',
            title: 'Request Code Review',
            arguments: [{ name: 'code', description: 'The code to review', required: true }],
        });

        expect(item.name).toBe('code_review');
        expect(item.label).toBe('Request Code Review');
        expect(item.arguments).toEqual([
            { name: 'code', description: 'The code to review', required: true },
        ]);
    });

    it('keeps the prompt as data, and the server it came from', () => {
        const prompt = { name: 'review', title: 'Review', arguments: [{ name: 'path' }] };
        const server = serverId('signalium');

        const item = toCommandItem(prompt, server);

        expect(item.data).toEqual(prompt);
        expect(item.serverId).toBe(server);
    });
});

describe('tools', () => {
    it('defaults kind to other rather than guessing one MCP never supplied', () => {
        const invocation = toToolInvocation(
            { name: 'get_weather', title: 'Weather' },
            { correlationId: 'c1' },
        );

        expect(invocation.kind).toBe('other');
        expect(invocation.title).toBe('Weather');
        expect(invocation.status).toBe('pending');
    });

    it('keeps the correlation id distinct from the attempt id', () => {
        const invocation = toToolInvocation(
            { name: 'get_weather' },
            { correlationId: 'c1', requestId: '7' },
        );

        expect(invocation.correlationId).toBe('c1');
        expect(invocation.requestId).toBe('7');
    });

    it('does not fold behaviour annotations into anything', () => {
        const invocation = toToolInvocation(
            { name: 'rm', annotations: { destructiveHint: true } },
            { correlationId: 'c1' },
        );

        // Annotations are server-controlled and untrusted. Nothing about how
        // this renders may be derived from them here.
        expect(invocation).not.toHaveProperty('severity');
        expect(invocation).not.toHaveProperty('annotations');
    });
    it("titles a tool title, then the annotations' title, then name, as the spec orders them", () => {
        const title = (tool: Parameters<typeof toToolInvocation>[0]) =>
            toToolInvocation(tool, { correlationId: 'c1' }).title;

        expect(title({ name: 'get_weather', title: 'Weather', annotations: { title: 'W' } })).toBe(
            'Weather',
        );
        expect(title({ name: 'get_weather', annotations: { title: 'Weather' } })).toBe('Weather');
        expect(title({ name: 'get_weather' })).toBe('get_weather');
    });
});

describe('display metadata', () => {
    it('keeps an argument title and an icon theme', () => {
        const command = toCommandItem(
            {
                name: 'review',
                icons: [{ src: 'dark.svg', theme: 'dark' }],
                arguments: [{ name: 'path', title: 'File to review' }],
            },
            server,
        );

        expect(command.arguments?.[0].title).toBe('File to review');
        expect(command.icons?.[0].theme).toBe('dark');
    });
});

describe('errors', () => {
    it('scopes a reported tool failure as execution, which the agent can recover from', () => {
        const error = toExecutionError({
            isError: true,
            content: [{ type: 'text', text: 'Invalid departure date' }],
        });

        expect(error).toEqual({ scope: 'execution', message: 'Invalid departure date' });
    });

    it('returns nothing for a successful result', () => {
        expect(toExecutionError({ content: [], isError: false })).toBeUndefined();
    });

    it('scopes a transport failure as protocol, which usually needs a human', () => {
        expect(toProtocolError({ code: -32602, message: 'Unknown tool' })).toEqual({
            scope: 'protocol',
            message: 'Unknown tool',
            code: -32602,
        });
    });

    it('explains a failure from an embedded resource when there is no text', () => {
        const error = toExecutionError({
            isError: true,
            content: [{ type: 'resource', resource: { uri: 'log://1', text: 'disk full' } }],
            structuredContent: { reason: 'quota' },
        });

        expect(error?.message).toBe('disk full');
    });

    it('falls back to the structured result, then to a generic line', () => {
        expect(
            toExecutionError({ isError: true, content: [], structuredContent: { reason: 'quota' } })
                ?.message,
        ).toBe('{"reason":"quota"}');
        expect(toExecutionError({ isError: true })?.message).toBe('The tool reported an error.');
    });
});

describe('tool results', () => {
    it('settles a successful call with its output and structured result', () => {
        expect(
            toToolResult({
                resultType: 'complete',
                content: [
                    { type: 'text', text: 'Sunny, 21°C' },
                    { type: 'image', data: 'AAAA', mimeType: 'image/png' },
                    { type: 'audio', data: 'BBBB', mimeType: 'audio/wav' },
                    {
                        type: 'resource_link',
                        uri: 'file:///forecast.json',
                        name: 'forecast.json',
                        title: 'Forecast',
                        mimeType: 'application/json',
                    },
                    {
                        type: 'resource',
                        resource: { uri: 'file:///raw.txt', mimeType: 'text/plain', text: 'raw' },
                    },
                    { type: 'something-new' },
                ],
                structuredContent: { temperature: 21 },
            }),
        ).toEqual({
            status: 'completed',
            result: { temperature: 21 },
            // Audio has no visible form here and an unknown kind is skipped.
            output: [
                { type: 'text', text: 'Sunny, 21°C' },
                { type: 'image', data: 'AAAA', mimeType: 'image/png' },
                {
                    type: 'resource',
                    uri: 'file:///forecast.json',
                    name: 'Forecast',
                    mimeType: 'application/json',
                },
                { type: 'resource', uri: 'file:///raw.txt', mimeType: 'text/plain', text: 'raw' },
            ],
            error: undefined,
        });
    });

    it('settles a failed call as failed, with its reason', () => {
        const result = toToolResult({
            isError: true,
            content: [{ type: 'text', text: 'Invalid departure date' }],
        });

        expect(result.status).toBe('failed');
        expect(result.error).toEqual({ scope: 'execution', message: 'Invalid departure date' });
    });

    it('is shaped to patch the invocation it settles', () => {
        const actions: TranscriptAction[] = [
            {
                type: 'agent/tool-call',
                tool: toToolInvocation({ name: 'get_weather' }, { correlationId: 'c1' }),
            },
            {
                type: 'agent/tool-update',
                correlationId: 'c1',
                patch: toToolResult({ content: [{ type: 'text', text: 'ok' }] }),
            },
        ];
        const state = actions.reduce(transcriptReducer, createTranscriptState());

        const [entry] = state.entries;
        expect(isToolEntry(entry) && entry.tool.status).toBe('completed');
        expect(isToolEntry(entry) && entry.tool.output).toEqual([{ type: 'text', text: 'ok' }]);
    });
});

describe('elicitation modes', () => {
    const ask = (params: Record<string, unknown>): McpInputRequiredResult => ({
        resultType: 'input_required',
        inputRequests: {
            k: { method: 'elicitation/create', params: { message: 'Hi', ...params } },
        },
    });

    it('reads an omitted mode as a form, as the spec requires', () => {
        const [request] = toInputRequests(ask({ requestedSchema: { type: 'object' } }));
        expect(isFormInputRequest(request)).toBe(true);
    });

    it('reads an unknown mode as unsupported, never as an empty form', () => {
        const [request] = toInputRequests(ask({ mode: 'oauth' }));

        expect(request.kind).toBe('elicitation/oauth');
        expect(isFormInputRequest(request)).toBe(false);
        expect(isUrlInputRequest(request)).toBe(false);
    });
});

describe('the retry', () => {
    const result: McpInputRequiredResult = {
        resultType: 'input_required',
        inputRequests: {
            github_login: {
                method: 'elicitation/create',
                params: { mode: 'form', message: 'Your username?', requestedSchema: {} },
            },
            authorize: {
                method: 'elicitation/create',
                params: { mode: 'url', message: 'Sign in', url: 'https://example.com' },
            },
        },
        requestState: 'eyJsb2NhdGlvbiI6Ik5ldyBZb3JrIn0',
    };

    it('answers every request by key and echoes the state exactly', () => {
        expect(
            toRetryParams(result, [
                { key: 'github_login', action: 'accept', content: { name: 'octocat' } },
                { key: 'authorize', action: 'accept' },
            ]),
        ).toEqual({
            inputResponses: {
                github_login: { action: 'accept', content: { name: 'octocat' } },
                authorize: { action: 'accept' },
            },
            requestState: 'eyJsb2NhdGlvbiI6Ik5ldyBZb3JrIn0',
        });
    });

    it('never sends content for a URL request or for anything but an accept', () => {
        const params = toRetryParams(result, [
            { key: 'github_login', action: 'decline', content: { name: 'x' } },
            { key: 'authorize', action: 'accept', content: { leaked: true } },
        ]);

        expect(params.inputResponses).toEqual({
            github_login: { action: 'decline' },
            authorize: { action: 'accept' },
        });
    });

    it('sends no requestState when the server sent none, or sent null', () => {
        const answers = [
            { key: 'github_login', action: 'cancel' as const },
            { key: 'authorize', action: 'cancel' as const },
        ];
        const stateless: McpInputRequiredResult = {
            resultType: 'input_required',
            inputRequests: result.inputRequests,
        };

        expect(toRetryParams(stateless, answers)).not.toHaveProperty('requestState');
        expect(
            toRetryParams({ ...stateless, requestState: null as unknown as string }, answers),
        ).not.toHaveProperty('requestState');
    });

    it('refuses to build a retry with an unanswered request', () => {
        expect(() =>
            toRetryParams(result, [{ key: 'github_login', action: 'accept', content: {} }]),
        ).toThrow(/authorize/);
    });
});

describe('an input-required result that asks for nothing', () => {
    it('needs no user input, so the client retries straight away', () => {
        const stateOnly: McpInputRequiredResult = {
            resultType: 'input_required',
            requestState: 'opaque',
        };

        expect(isInputRequired(stateOnly)).toBe(true);
        expect(needsUserInput(stateOnly)).toBe(false);
        expect(needsUserInput({ ...stateOnly, inputRequests: {} })).toBe(false);
        expect(toInputRequests(stateOnly)).toEqual([]);
    });

    it('needs user input when it asks something', () => {
        expect(
            needsUserInput({
                resultType: 'input_required',
                inputRequests: {
                    login: { method: 'elicitation/create', params: { message: 'Name?' } },
                },
            }),
        ).toBe(true);
    });
});

describe('input required', () => {
    const result: McpInputRequiredResult = {
        resultType: 'input_required',
        inputRequests: {
            github_login: {
                method: 'elicitation/create',
                params: {
                    mode: 'form',
                    message: 'Provide your username',
                    requestedSchema: { type: 'object' },
                },
            },
            capital_of_france: {
                method: 'sampling/createMessage',
                params: { maxTokens: 100 },
            },
        },
        requestState: 'AEAD-protected blob',
    };

    it('is detected by result type', () => {
        expect(isInputRequired(result)).toBe(true);
        expect(isInputRequired({ content: [] })).toBe(false);
    });

    it('flattens the map while preserving every key', () => {
        const requests = toInputRequests(result, server);

        // Answers go back under these keys. Losing one makes the retry
        // unanswerable, so the key matters more than the order.
        expect(requests.map((request) => request.key).sort()).toEqual([
            'capital_of_france',
            'github_login',
        ]);
    });

    it('maps a form request with its schema', () => {
        const form = toInputRequests(result).find((request) => request.key === 'github_login');

        expect(form?.kind).toBe('form');
        expect(form && 'schema' in form && form.schema).toEqual({ type: 'object' });
    });

    it('surfaces a kind it has no renderer for instead of dropping it', () => {
        const sampling = toInputRequests(result).find(
            (request) => request.key === 'capital_of_france',
        );

        // Dropping it would leave the call silently stuck; surfacing it lets
        // the application decline explicitly.
        expect(sampling?.kind).toBe('sampling/createMessage');
    });

    it('treats an absent mode as form, per the revision', () => {
        const requests = toInputRequests({
            resultType: 'input_required',
            inputRequests: {
                k: { method: 'elicitation/create', params: { message: 'hi' } },
            },
        });

        expect(requests[0].kind).toBe('form');
    });

    it('maps a url request with its target', () => {
        const requests = toInputRequests({
            resultType: 'input_required',
            inputRequests: {
                k: {
                    method: 'elicitation/create',
                    params: { mode: 'url', message: 'Sign in', url: 'https://example.test/a' },
                },
            },
        });

        expect(requests[0].kind).toBe('url');
        expect(requests[0] && 'url' in requests[0] && requests[0].url).toBe(
            'https://example.test/a',
        );
    });

    it('seals the continuation state against accidental disclosure', () => {
        const state = toRequestState(result);

        expect(state?.reveal()).toBe('AEAD-protected blob');
        // The two commonest ways to leak it both have to fail safe.
        expect(`${state}`).toBe('[requestState]');
        expect(JSON.stringify({ state })).toBe('{"state":"[requestState]"}');
    });

    it('returns nothing when there is no continuation state', () => {
        expect(toRequestState({ resultType: 'input_required' })).toBeUndefined();
    });
});

describe('sources', () => {
    function port(overrides: Partial<McpPort> = {}): McpPort {
        return {
            listPrompts: vi.fn(async () => ({ prompts: [] })),
            listResources: vi.fn(async () => ({ resources: [] })),
            ...overrides,
        };
    }

    it('passes the cursor through and returns the next one', async () => {
        const listResources = vi.fn(async () => ({
            resources: [{ uri: 'file:///a', name: 'a' }],
            nextCursor: 'page2',
            ttlMs: 300000,
            cacheScope: 'public' as const,
        }));

        const source = createMentionSource(port({ listResources }));
        const page = await source.search({ query: '', cursor: 'page1' });

        expect(listResources).toHaveBeenCalledWith('page1');
        expect(page.nextCursor).toBe('page2');
        expect(page.ttlMs).toBe(300000);
        expect(page.cacheScope).toBe('public');
    });

    it('pages templates with their own cursor, without repeating them', async () => {
        const listResources = vi.fn(async () => ({
            resources: [{ uri: 'file:///a', name: 'a' }],
        }));
        const listResourceTemplates = vi.fn(async (cursor?: string) =>
            cursor === undefined
                ? {
                      resourceTemplates: [{ uriTemplate: 'file:///{path}', name: 'Files' }],
                      nextCursor: 't2',
                  }
                : { resourceTemplates: [{ uriTemplate: 'db://{table}', name: 'Tables' }] },
        );
        const source = createMentionSource(port({ listResources, listResourceTemplates }));

        const first = await source.search({ query: '' });
        expect(first.items.map((item) => item.label)).toEqual(['a', 'Files']);

        // Resources are exhausted, so only the templates' second page is fetched.
        const second = await source.search({ query: '', cursor: first.nextCursor });
        expect(listResources).toHaveBeenCalledTimes(1);
        expect(listResourceTemplates).toHaveBeenLastCalledWith('t2');
        expect(second.items.map((item) => item.label)).toEqual(['Tables']);
        expect(second.nextCursor).toBeUndefined();
    });

    it('labels a page private when any list in it is private', async () => {
        const source = createMentionSource(
            port({
                listResources: vi.fn(async () => ({
                    resources: [],
                    ttlMs: 300000,
                    cacheScope: 'public' as const,
                })),
                listResourceTemplates: vi.fn(async () => ({
                    resourceTemplates: [],
                    ttlMs: 60000,
                    cacheScope: 'private' as const,
                })),
            }),
        );

        const page = await source.search({ query: '' });
        expect(page.cacheScope).toBe('private');
        expect(page.ttlMs).toBe(60000);
    });

    it('counts a missing or negative TTL as immediately stale when merging', async () => {
        const source = createMentionSource(
            port({
                listResources: vi.fn(async () => ({ resources: [], ttlMs: 300000 })),
                listResourceTemplates: vi.fn(async () => ({ resourceTemplates: [], ttlMs: -5 })),
            }),
        );
        expect((await source.search({ query: '' })).ttlMs).toBe(0);

        const unhinted = createMentionSource(
            port({
                listResources: vi.fn(async () => ({ resources: [], ttlMs: 300000 })),
                listResourceTemplates: vi.fn(async () => ({ resourceTemplates: [] })),
            }),
        );
        const page = await unhinted.search({ query: '' });
        expect(page.ttlMs).toBe(0);
        expect(page.cacheScope).toBeUndefined();
    });

    it('narrows a page client-side, since MCP list calls take no search term', async () => {
        const listResources = vi.fn(async () => ({
            resources: [
                { uri: 'file:///uploader.ts', name: 'uploader.ts' },
                { uri: 'file:///types.ts', name: 'types.ts' },
            ],
        }));

        const source = createMentionSource(port({ listResources }));
        const page = await source.search({ query: 'upload' });

        expect(page.items).toHaveLength(1);
        expect(page.items[0].label).toBe('uploader.ts');
    });

    it('offers argument completion only when the port supports it', async () => {
        expect(createCommandSource(port()).completeArgument).toBeUndefined();

        const complete = vi.fn(async () => ({
            completion: { values: ['main.rs'], total: 1, hasMore: false },
        }));
        const source = createCommandSource(port({ complete }));

        expect(source.completeArgument).toBeDefined();
        await expect(source.completeArgument?.('code_review', 'code', 'ma')).resolves.toEqual([
            'main.rs',
        ]);
        // The spec's request shape: a `ref/prompt` reference, no empty context.
        expect(complete).toHaveBeenCalledWith(
            {
                ref: { type: 'ref/prompt', name: 'code_review' },
                argument: { name: 'code', value: 'ma' },
            },
            undefined,
        );
    });

    it('passes the arguments already filled in, so completion can depend on them', async () => {
        const complete = vi.fn(async () => ({ completion: { values: ['main'] } }));
        const source = createCommandSource(port({ complete }));

        await source.completeArgument?.('checkout', 'branch', 'ma', undefined, {
            repository: 'baukasten',
        });

        expect(complete).toHaveBeenCalledWith(
            {
                ref: { type: 'ref/prompt', name: 'checkout' },
                argument: { name: 'branch', value: 'ma' },
                context: { arguments: { repository: 'baukasten' } },
            },
            undefined,
        );
    });
});
