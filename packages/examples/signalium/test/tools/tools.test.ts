import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RequestError, type MessageMcpNotification } from '@agentclientprotocol/sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, describe, expect, test } from 'vitest';
import { AcpMcpBinding, MCP_PROTOCOL_VERSION } from '../../src/tools/acp-binding.js';
import { serveHttp, type HttpEndpoint } from '../../src/tools/http.js';
import {
    McpError,
    SignaliumTools,
    transpose,
    type RenderFigures,
    type SourceFile,
    type ToolsHost,
} from '../../src/tools/signalium-tools.js';

const techno = readFileSync(join(__dirname, '..', '..', 'samples', 'techno.sig'), 'utf-8');
const BROKEN = 'tempo 120\nvoice kick : nonsense {}\n';

const FIGURES: RenderFigures = {
    seconds: 4,
    bars: 2,
    rms: 0.25,
    peak: 0.9,
    clippedSamples: 0,
    bands: { low: -12, mid: -18, high: -30 },
};

/** A host with one open file, which records what it was asked to render. */
function fakeHost(open: SourceFile | null = { uri: 'file:///w/techno.sig', text: techno }) {
    const renders: { source: SourceFile; patch: string; bars: number }[] = [];
    const plays: ({ source: SourceFile; patch: string } | undefined)[] = [];
    const host: ToolsHost = {
        current: async () => open ?? undefined,
        read: async (file) => {
            if (file === 'techno.sig') return { uri: 'file:///w/techno.sig', text: techno };
            throw new McpError(-32602, `No ${file}.`);
        },
        render: async (source, patch, bars, progress) => {
            renders.push({ source, patch, bars });
            progress(0, 1, 'Rendering');
            progress(1, 1, 'Done');
            return { ...FIGURES, bars };
        },
        play: async (source, patch) => {
            plays.push({ source, patch });
            return 'Playing.';
        },
        stop: async () => {
            plays.push(undefined);
        },
    };
    return { host, renders, plays };
}

const assets = { language: '# Signalium', presets: { techno } };

const tools = (open?: SourceFile | null) => {
    const { host, renders, plays } = fakeHost(open);
    return { tools: new SignaliumTools(host, assets), renders, plays };
};

const textOf = (result: { content: readonly { text: string }[] }) =>
    result.content.map((part) => part.text).join('\n');

describe('SignaliumTools', () => {
    test('validates the open file, and a draft with its diagnostics and codes', async () => {
        const { tools: server } = tools();
        expect(textOf(await server.callTool('validate'))).toContain('No errors');

        const broken = await server.callTool('validate', { text: BROKEN });
        const structured = broken.structuredContent as {
            errors: number;
            diagnostics: { line: number; code: string }[];
        };
        expect(structured.errors).toBeGreaterThan(0);
        expect(structured.diagnostics[0].line).toBe(2);
        expect(textOf(broken)).toMatch(/error/);
    });

    test('reads a workspace file by path', async () => {
        const { tools: server } = tools(null);
        await expect(server.callTool('validate')).rejects.toThrow('No Signalium file is open');
        expect(textOf(await server.callTool('validate', { file: 'techno.sig' }))).toContain(
            'No errors',
        );
    });

    test('lists the effects written inline in chains', async () => {
        const { tools: server } = tools();
        const described = await server.callTool('describe_patch');
        const effects = (described.structuredContent as { effects: { inline?: string }[] }).effects;
        expect(effects.map((effect) => effect.inline)).toContain('reverb(2.5, wet: .2)');
        expect(textOf(described)).toMatch(/Effects: .*filter bandpass\(1800\)/);
    });

    test('lists modules and describes the patch', async () => {
        const { tools: server } = tools();
        const voices = (await server.callTool('list_modules', { kind: 'voice' }))
            .structuredContent as { voices: { kind: string }[] };
        expect(voices.voices.map((voice) => voice.kind)).toContain('membrane');
        expect(textOf(await server.callTool('describe_patch'))).toMatch(/tempo|bpm/i);
    });

    test('renders through the host with the serialized patch, and reports the figures', async () => {
        const { tools: server, renders } = tools();
        const progress: string[] = [];
        const result = await server.callTool('render', { bars: 4 }, (_done, _total, message) =>
            progress.push(message),
        );

        expect(renders).toHaveLength(1);
        expect(renders[0].bars).toBe(4);
        expect(JSON.parse(renders[0].patch).$type).toBe('Patch');
        expect(progress).toEqual(['Rendering', 'Done']);
        expect(result.structuredContent).toMatchObject({ bars: 4, peak: 0.9 });
        expect(textOf(result)).toContain('No clipping.');
    });

    test("won't render a patch with errors, and says why as a tool error", async () => {
        const { tools: server, renders } = tools({ uri: 'file:///w/x.sig', text: BROKEN });
        const result = await server.callTool('render');
        expect(result.isError).toBe(true);
        expect(textOf(result)).toContain('call validate');
        expect(renders).toHaveLength(0);
    });

    test('refuses an unknown tool and out-of-range bars as protocol errors', async () => {
        const { tools: server } = tools();
        await expect(server.callTool('nope')).rejects.toMatchObject({ code: -32602 });
        await expect(server.callTool('render', { bars: 99 })).rejects.toMatchObject({
            code: -32602,
        });
    });

    test('serves the language, module and preset resources', () => {
        const { tools: server } = tools();
        const uris = server.listResources().map((resource) => resource.uri);
        expect(uris).toContain('signalium://language');
        expect(uris).toContain('signalium://modules/effect/reverb');
        expect(uris).toContain('signalium://presets/techno');

        expect(server.readResource('signalium://presets/techno').contents[0].text).toBe(techno);
        expect(server.readResource('signalium://modules/effect/reverb').contents[0].text).toMatch(
            /\| Setting/,
        );
        expect(() => server.readResource('signalium://nothing')).toThrow(McpError);
    });

    test('fills its prompts, and needs a kind for add-module', () => {
        const { tools: server } = tools();
        expect(server.getPrompt('add-module', { kind: 'reverb' }).messages[0].content.text).toMatch(
            /reverb[\s\S]*validate/,
        );
        expect(() => server.getPrompt('add-module')).toThrow('needs a kind');
    });
});

describe('starting and playing', () => {
    test('transposes the notes in patterns only, spelling with flats', () => {
        expect(transpose('tempo 120\nseq bass [C2 . Eb2 G1]\nknob C2x { }', 2)).toBe(
            'tempo 120\nseq bass [D2 . F2 A1]\nknob C2x { }',
        );
        expect(transpose('seq a [B3 C4]', 1)).toBe('seq a [C4 Db4]');
    });

    test('start_patch asks for tempo, key and style, and builds the patch from them', async () => {
        const { tools: server } = tools();
        const asked: Record<string, unknown>[] = [];
        const result = await server.callTool('start_patch', {}, undefined, async (_m, schema) => {
            asked.push(schema);
            return { action: 'accept', content: { tempo: 140, key: 'D', style: 'techno' } };
        });
        expect(Object.keys((asked[0].properties as object) ?? {})).toEqual([
            'tempo',
            'key',
            'style',
        ]);
        const { patch } = result.structuredContent as { patch: string };
        expect(patch).toMatch(/^tempo 140/);
        expect(patch).toMatch(/seq bass \[D2 \. D2 F2/);
        expect(textOf(await server.callTool('validate', { text: patch }))).toContain('No errors');
    });

    test('start_patch says so when the user declines, and needs arguments without a form', async () => {
        const { tools: server } = tools();
        const declined = await server.callTool('start_patch', {}, undefined, async () => ({
            action: 'decline',
        }));
        expect(textOf(declined)).toContain('declined');
        await expect(server.callTool('start_patch', {})).rejects.toThrow('cannot show a form');
        const direct = await server.callTool('start_patch', {
            tempo: 90,
            key: 'C',
            style: 'techno',
        });
        expect((direct.structuredContent as { patch: string }).patch).toMatch(/^tempo 90/);
    });

    test('play hands a valid patch to the host and refuses one with errors', async () => {
        const { tools: server, plays } = tools();
        expect(textOf(await server.callTool('play'))).toBe('Playing.');
        expect(JSON.parse(plays[0]!.patch).$type).toBe('Patch');
        expect((await server.callTool('play', { text: BROKEN })).isError).toBe(true);
        await server.callTool('stop');
        expect(plays).toHaveLength(2);
        expect(plays[1]).toBeUndefined();
    });

    test("problems lists a patch's errors for the editor's review", async () => {
        const { tools: server } = tools();
        expect(await server.problems({ uri: 'file:///w/t.sig', text: techno })).toEqual([]);
        const found = await server.problems({ uri: 'file:///w/t.sig', text: BROKEN });
        expect(found[0]).toMatch(/^2:\d+ \[/);
    });
});

describe('turning tools off', () => {
    test('hides a tool from the list and refuses a call to it, until turned back on', async () => {
        const { tools: server } = tools();
        server.setEnabled(['validate', 'list_modules']);
        expect(server.listTools().map((tool) => tool.name)).toEqual(['validate', 'list_modules']);
        expect(server.allTools()).toHaveLength(7);
        await expect(server.callTool('render')).rejects.toThrow('turned off');
        server.setEnabled(server.allTools().map((tool) => tool.name));
        expect(server.listTools()).toHaveLength(7);
    });
});

describe('chat mentions', () => {
    test("offer the open patch's declarations from the index, with their lines", async () => {
        const { tools: server } = tools();
        const found = await server.mentions('kick');
        const declaration = found.find((mention) => mention.kind === 'declaration');
        expect(declaration).toMatchObject({
            label: 'kick',
            group: 'techno.sig',
            block: { type: 'resource_link', uri: 'file:///w/techno.sig' },
        });
        expect(declaration?.description).toMatch(/line \d+/);
        expect(found.map((mention) => mention.label)).toContain('kickDrum');
    });

    test('offer modules and presets with their resources embedded', async () => {
        const { tools: server } = tools(null);
        const [reverb] = await server.mentions('reverb');
        expect(reverb).toMatchObject({
            kind: 'module',
            block: { type: 'resource', resource: { uri: 'signalium://modules/effect/reverb' } },
        });
        const [preset] = await server.mentions('techno');
        expect(preset).toMatchObject({ kind: 'preset', block: { resource: { text: techno } } });
    });

    test('keep only the latest parse in the index', async () => {
        const { tools: server } = tools();
        await server.mentions('');
        await server.mentions('');
        const kicks = (await server.mentions('kick')).filter((m) => m.label === 'kick');
        expect(kicks).toHaveLength(1);
    });

    test("complete add-module's kind with voice and effect kinds", () => {
        const { tools: server } = tools();
        expect(server.completeArgument('add-module', 'kind', 're')).toEqual(['reverb']);
        expect(server.completeArgument('explain-patch', 'kind', '')).toEqual([]);
    });
});

describe('AcpMcpBinding', () => {
    const meta = (extra: Record<string, unknown> = {}) => ({
        _meta: { 'io.modelcontextprotocol/protocolVersion': MCP_PROTOCOL_VERSION, ...extra },
    });

    const bound = () => {
        const sent: MessageMcpNotification[] = [];
        const binding = new AcpMcpBinding(tools().tools, (message) => sent.push(message));
        const request = (
            method: string,
            params: Record<string, unknown> = meta(),
            requestId = 'r1',
        ) => binding.handle({ serverId: binding.serverId, requestId, method, params });
        return { binding, sent, request };
    };

    test('declares itself for session/new with an opaque server id', () => {
        const { binding } = bound();
        expect(binding.declaration()).toEqual({
            type: 'acp',
            name: 'signalium',
            serverId: binding.serverId,
        });
    });

    test('answers discovery and lists, each as a complete result in the carrier', async () => {
        const { request } = bound();
        const discover = (await request('server/discover')) as { result: Record<string, unknown> };
        expect(discover.result).toMatchObject({
            resultType: 'complete',
            supportedVersions: [MCP_PROTOCOL_VERSION],
            capabilities: { tools: {}, resources: {}, prompts: {} },
        });
        const listed = (await request('tools/list')) as { result: { tools: { name: string }[] } };
        expect(listed.result.tools.map((tool) => tool.name)).toEqual([
            'validate',
            'list_modules',
            'describe_patch',
            'render',
            'start_patch',
            'play',
            'stop',
        ]);
    });

    test('calls a tool, sending its progress as mcp/message notifications', async () => {
        const { request, sent, binding } = bound();
        const carrier = (await request(
            'tools/call',
            { name: 'render', arguments: { bars: 2 }, ...meta({ progressToken: 'p1' }) },
            'call-7',
        )) as { result: { isError: boolean; structuredContent: unknown } };

        expect(carrier.result.isError).toBe(false);
        expect(carrier.result.structuredContent).toMatchObject({ bars: 2 });
        expect(sent).toEqual([
            expect.objectContaining({
                serverId: binding.serverId,
                requestId: 'call-7',
                method: 'notifications/progress',
                params: expect.objectContaining({ progressToken: 'p1', progress: 0 }),
            }),
            expect.objectContaining({ params: expect.objectContaining({ progress: 1 }) }),
        ]);
    });

    test('puts MCP errors in the carrier: unknown method, unknown tool, other versions', async () => {
        const { request } = bound();
        expect(await request('sampling/createMessage')).toMatchObject({
            error: { code: -32601 },
        });
        expect(await request('tools/call', { name: 'nope', ...meta() })).toMatchObject({
            error: { code: -32602 },
        });
        expect(
            await request('tools/list', {
                _meta: { 'io.modelcontextprotocol/protocolVersion': '2025-11-25' },
            }),
        ).toMatchObject({
            error: { code: -32022, data: { supported: [MCP_PROTOCOL_VERSION] } },
        });
    });

    test('fails the outer request for a bad envelope, another server or after release', async () => {
        const { binding, request } = bound();
        await expect(binding.handle({ serverId: binding.serverId })).rejects.toBeInstanceOf(
            RequestError,
        );
        await expect(
            binding.handle({ serverId: 'other', requestId: 'r', method: 'tools/list' }),
        ).rejects.toMatchObject({ code: -33001 });
        binding.release();
        await expect(request('tools/list')).rejects.toMatchObject({ code: -33001 });
    });
});

describe('serveHttp', () => {
    let endpoint: HttpEndpoint | undefined;
    afterEach(async () => {
        await endpoint?.close();
        endpoint = undefined;
    });

    const connect = async () => {
        endpoint = await serveHttp(tools().tools);
        const headers = Object.fromEntries(
            endpoint.headers.map(({ name, value }) => [name, value]),
        );
        const client = new Client({ name: 'test', version: '1' });
        await client.connect(
            new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers } }),
        );
        return client;
    };

    test('serves tools, resources and prompts to the SDK client', async () => {
        const client = await connect();
        expect(client.getServerVersion()?.name).toBe('signalium');

        const { tools: listed } = await client.listTools();
        expect(listed.map((tool) => tool.name)).toContain('render');

        const progress: number[] = [];
        const rendered = await client.callTool(
            { name: 'render', arguments: { bars: 3 } },
            undefined,
            { onprogress: ({ progress: done }) => progress.push(done) },
        );
        expect(rendered.structuredContent).toMatchObject({ bars: 3 });
        expect(progress).toEqual([0, 1]);

        const language = await client.readResource({ uri: 'signalium://language' });
        expect(language.contents[0]).toMatchObject({ text: '# Signalium' });
        await expect(client.readResource({ uri: 'signalium://nothing' })).rejects.toThrow(
            /No resource/,
        );

        const prompt = await client.getPrompt({ name: 'explain-patch' });
        expect(prompt.messages).toHaveLength(1);
        await client.close();
    });

    test('asks the client for a form during a tool call, on the same session', async () => {
        endpoint = await serveHttp(tools().tools);
        const headers = Object.fromEntries(
            endpoint.headers.map(({ name, value }) => [name, value]),
        );
        const client = new Client(
            { name: 'test', version: '1' },
            { capabilities: { elicitation: { form: {} } } },
        );
        const asked: string[] = [];
        client.setRequestHandler(ElicitRequestSchema, async (request) => {
            asked.push(request.params.message);
            return { action: 'accept', content: { tempo: 100, key: 'F', style: 'techno' } };
        });
        await client.connect(
            new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers } }),
        );
        const started = await client.callTool({ name: 'start_patch', arguments: {} });
        expect(asked).toEqual(['How should the new patch start?']);
        expect(endpoint.clients()).toEqual([
            expect.objectContaining({
                name: 'test',
                version: '1',
                protocolVersion: expect.any(String),
            }),
        ]);
        expect(started.structuredContent).toMatchObject({ tempo: 100, key: 'F' });
        await client.close();
    });

    test('refuses a request without a session that is not an initialize', async () => {
        endpoint = await serveHttp(tools().tools);
        const response = await fetch(endpoint.url, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                accept: 'application/json, text/event-stream',
                [endpoint.headers[0].name]: endpoint.headers[0].value,
            },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        });
        expect(response.status).toBe(400);
    });

    test('refuses a request without the token, or from a browser origin', async () => {
        endpoint = await serveHttp(tools().tools);
        const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
        const post = (headers: Record<string, string>) =>
            fetch(endpoint!.url, {
                method: 'POST',
                headers: { 'content-type': 'application/json', ...headers },
                body,
            });
        const auth = { [endpoint.headers[0].name]: endpoint.headers[0].value };

        expect((await post({})).status).toBe(401);
        expect((await post({ ...auth, origin: 'https://example.com' })).status).toBe(403);
        expect(endpoint.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    });
});
