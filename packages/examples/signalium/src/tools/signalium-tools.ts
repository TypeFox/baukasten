/**
 * Signalium's knowledge as MCP tools, resources and prompts, for any agent.
 *
 * This is the server's logic only, with no transport: `http.ts` serves it to
 * agents over localhost HTTP, and `acp-binding.ts` over the agent's own ACP
 * connection (MCP-over-ACP). What it needs from the editor (the current file,
 * a render in the patch view) comes through a {@link ToolsHost}.
 */
import { AstUtils, URI, type LangiumDocument } from 'langium';
import { NodeFileSystem } from 'langium/node';
import type { Patch } from '../language/generated/ast.js';
import {
    EFFECTS,
    KNOB_SETTINGS,
    LFO_SETTINGS,
    MIX_CHANNELS,
    VOICES,
    type SettingSpec,
} from '../language/model.js';
import { createSignaliumServices } from '../language/signalium-module.js';
import { describeDiagnostic } from '../language/validation/error-codes.js';

/** A Signalium file's text, and where it is. */
export interface SourceFile {
    readonly uri: string;
    readonly text: string;
}

/** What a render measured. Levels are linear (0..1) unless named in dB. */
export interface RenderFigures {
    readonly seconds: number;
    readonly bars: number;
    readonly rms: number;
    readonly peak: number;
    /** Samples at or over full scale: clipping. */
    readonly clippedSamples: number;
    /** Average level in dB of the low (< 250 Hz), mid and high (> 4 kHz) bands. */
    readonly bands: { readonly low: number; readonly mid: number; readonly high: number };
}

export type Progress = (done: number, total: number, message: string) => void;

/** What the user answered to a form the server asked the client to show. */
export interface ElicitResult {
    readonly action: 'accept' | 'decline' | 'cancel';
    readonly content?: Readonly<Record<string, unknown>>;
}

/**
 * Asks the user for input through the client (MCP elicitation). Absent when
 * the transport or the client can't.
 */
export type Elicit = (message: string, schema: Record<string, unknown>) => Promise<ElicitResult>;

/** What the tools need from wherever they run. */
export interface ToolsHost {
    /** The file the user is working on, if any. */
    current(): Promise<SourceFile | undefined>;
    /** A file by path: absolute, or relative to the workspace. */
    read(file: string): Promise<SourceFile>;
    /**
     * Renders a patch offline for `bars` bars and measures the mix. `patch` is
     * `source` parsed and serialized by Langium's JsonSerializer.
     */
    render(
        source: SourceFile,
        patch: string,
        bars: number,
        progress: Progress,
    ): Promise<RenderFigures>;
    /**
     * Plays a patch live in the patch view, once the user has agreed to
     * playback for this session. Says what happened, in words for the agent.
     */
    play(source: SourceFile, patch: string): Promise<string>;
    /** Stops live playback. */
    stop(): Promise<void>;
}

/** Text the server serves as resources, read once at startup. */
export interface ToolsAssets {
    /** docs/language.md. */
    readonly language: string;
    /** The sample patches, by name. */
    readonly presets: Readonly<Record<string, string>>;
}

// ─── MCP shapes (the parts this server uses) ─────────────────────────────────

export interface ToolDescriptor {
    readonly name: string;
    readonly title: string;
    readonly description: string;
    readonly inputSchema: Record<string, unknown>;
    readonly annotations?: Record<string, unknown>;
}

export interface CallToolResult {
    readonly content: { readonly type: 'text'; readonly text: string }[];
    readonly structuredContent?: Record<string, unknown>;
    readonly isError?: boolean;
}

export interface ResourceDescriptor {
    readonly uri: string;
    readonly name: string;
    readonly title: string;
    readonly description: string;
    readonly mimeType: string;
}

export interface PromptDescriptor {
    readonly name: string;
    readonly title: string;
    readonly description: string;
    readonly arguments: readonly { name: string; description: string; required?: boolean }[];
}

export interface PromptResult {
    readonly description: string;
    readonly messages: {
        readonly role: 'user';
        readonly content: { readonly type: 'text'; readonly text: string };
    }[];
}

/** An MCP protocol error, raised for the transport to report. */
export class McpError extends Error {
    constructor(
        readonly code: number,
        message: string,
        readonly data?: unknown,
    ) {
        super(message);
    }
}

export const INVALID_PARAMS = -32602;
const RESOURCE_NOT_FOUND = -32002;

const FILE_ARGUMENT = {
    file: {
        type: 'string',
        description:
            'A .sig file, absolute or relative to the workspace. Omit it for the file the user has open.',
    },
};

/** Keys a starting patch can be in; the presets are written in C. */
const KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const TOOLS: readonly ToolDescriptor[] = [
    {
        name: 'validate',
        title: 'Validate a patch',
        description:
            'Checks a Signalium patch and returns every diagnostic with its line, column, severity and stable code (see list_modules and the signalium://language resource). Pass text to check a draft before writing it.',
        inputSchema: {
            type: 'object',
            properties: {
                ...FILE_ARGUMENT,
                text: { type: 'string', description: 'Patch text to check instead of a file.' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'list_modules',
        title: 'List the modules',
        description:
            'The module catalogue: every voice kind and effect with its settings (type, range, unit, accepted words, whether an lfo or expression can modulate it), knob and lfo settings, and the mix and out modules.',
        inputSchema: {
            type: 'object',
            properties: {
                kind: {
                    type: 'string',
                    enum: ['voice', 'effect', 'control'],
                    description: 'Only this part of the catalogue.',
                },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'describe_patch',
        title: 'Describe a patch',
        description:
            "A patch's tempo, patterns, voices, effects, buses, knobs, lfos, cables and screens, as written.",
        inputSchema: { type: 'object', properties: { ...FILE_ARGUMENT } },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'render',
        title: 'Render and measure',
        description:
            "Renders a patch offline in the patch view for a few bars and measures it: RMS and peak level, clipped samples, and the low, mid and high bands in dB. Use it to check an edit's effect on the sound.",
        inputSchema: {
            type: 'object',
            properties: {
                ...FILE_ARGUMENT,
                bars: {
                    type: 'integer',
                    minimum: 1,
                    maximum: 16,
                    default: 2,
                    description: 'How many bars.',
                },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'start_patch',
        title: 'Start a patch',
        description:
            'Asks the user for a tempo, a key and a style (a form in their editor), and returns a starting patch built from the matching preset, transposed and set to that tempo. Write it to a .sig file. Without a form, pass tempo, key and style yourself.',
        inputSchema: {
            type: 'object',
            properties: {
                tempo: { type: 'integer', minimum: 40, maximum: 220 },
                key: { type: 'string', enum: KEYS },
                style: { type: 'string', description: 'A preset: techno, ambient or groovebox.' },
            },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: 'play',
        title: 'Play a patch',
        description:
            'Plays a patch live in the patch view, so the user hears it. The user is asked once per session whether the agent may start playback.',
        inputSchema: { type: 'object', properties: { ...FILE_ARGUMENT } },
    },
    {
        name: 'stop',
        title: 'Stop playback',
        description: 'Stops live playback in the patch view.',
        inputSchema: { type: 'object', properties: {} },
    },
];

/** Moves every note in the patterns by `semitones`, spelling with flats. */
export function transpose(text: string, semitones: number): string {
    if (semitones === 0) return text;
    const pitch: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    return text
        .split('\n')
        .map((line) =>
            /^\s*seq\b/.test(line)
                ? line.replace(/\b([A-G])(#|b)?(-?\d)\b/g, (_, letter, accidental, octave) => {
                      const midi =
                          (Number(octave) + 1) * 12 +
                          pitch[letter] +
                          (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0) +
                          semitones;
                      return `${KEYS[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
                  })
                : line,
        )
        .join('\n');
}

const PROMPTS: readonly PromptDescriptor[] = [
    {
        name: 'add-module',
        title: 'Add a module',
        description: 'Add a voice or an effect to the open patch, wired in and validated.',
        arguments: [
            {
                name: 'kind',
                description: 'A voice kind or an effect, e.g. membrane or reverb.',
                required: true,
            },
            { name: 'name', description: 'What to call it.' },
        ],
    },
    {
        name: 'explain-patch',
        title: 'Explain the patch',
        description: 'Explain what the open patch plays and how its signal flows.',
        arguments: [],
    },
];

function text(value: string, structured?: Record<string, unknown>): CallToolResult {
    return { content: [{ type: 'text', text: value }], structuredContent: structured };
}

function describeSetting(spec: SettingSpec) {
    return {
        name: spec.name,
        type: spec.type,
        ...(spec.range ? { range: spec.range } : {}),
        ...(spec.unit ? { unit: spec.unit } : {}),
        ...(spec.words ? { words: spec.words } : {}),
        modulatable: !!spec.modulatable,
        description: spec.description,
    };
}

export class SignaliumTools {
    readonly info = { name: 'signalium', title: 'Signalium', version: '0.1.0' };
    readonly instructions =
        'Tools for Signalium patches (.sig): a language for patching a synth and groovebox. ' +
        'Read signalium://language for the syntax, call list_modules for what each module accepts, ' +
        'validate before and after editing a patch, and render to hear what an edit did.';
    private readonly services = createSignaliumServices(NodeFileSystem).Signalium;
    private documents = 0;
    /** Tools turned off in the developer panel; agents neither see nor call them. */
    private readonly disabled = new Set<string>();
    /** The last document loaded, the only one kept in the index. */
    private loaded: URI | undefined;

    constructor(
        private readonly host: ToolsHost,
        private readonly assets: ToolsAssets,
    ) {}

    // ─── Tools ──────────────────────────────────────────────────────────────

    listTools(): readonly ToolDescriptor[] {
        return TOOLS.filter((tool) => !this.disabled.has(tool.name));
    }

    /** Every tool, on or off, for the developer panel. */
    allTools(): readonly ToolDescriptor[] {
        return TOOLS;
    }

    /**
     * Turns tools on or off. Agents list tools when a session starts, so the
     * change shows in the next session; a call to an off tool is refused now.
     */
    setEnabled(names: readonly string[]): void {
        this.disabled.clear();
        for (const tool of TOOLS) if (!names.includes(tool.name)) this.disabled.add(tool.name);
    }

    async callTool(
        name: string,
        args: Record<string, unknown> = {},
        progress?: Progress,
        elicit?: Elicit,
    ): Promise<CallToolResult> {
        if (this.disabled.has(name)) {
            throw new McpError(INVALID_PARAMS, `The tool ${name} is turned off.`, { name });
        }
        switch (name) {
            case 'start_patch':
                return this.startPatch(args, elicit);
            case 'play':
                return this.play(args);
            case 'stop':
                await this.host.stop();
                return text('Stopped.');
            case 'validate':
                return this.validate(args);
            case 'list_modules':
                return this.listModules(args);
            case 'describe_patch':
                return this.describePatch(args);
            case 'render':
                return this.render(args, progress);
        }
        throw new McpError(INVALID_PARAMS, `Unknown tool: ${name}`, { name });
    }

    private async source(args: Record<string, unknown>): Promise<SourceFile> {
        if (typeof args.text === 'string') return { uri: 'untitled:draft.sig', text: args.text };
        if (typeof args.file === 'string' && args.file) return this.host.read(args.file);
        const current = await this.host.current();
        if (!current) {
            throw new McpError(INVALID_PARAMS, 'No Signalium file is open; pass file or text.');
        }
        return current;
    }

    /** Parses and validates `source` in a document of its own. */
    private async load(source: SourceFile): Promise<LangiumDocument<Patch>> {
        // A fresh URI each time, so drafts never collide with open files.
        const uri = URI.parse(
            `signalium-tools:/${++this.documents}/${encodeURIComponent(source.uri)}.sig`,
        );
        const document = this.services.shared.workspace.LangiumDocumentFactory.fromString<Patch>(
            source.text,
            uri,
        );
        // Each call parses afresh; without this the index would keep them all.
        if (this.loaded) this.services.shared.workspace.IndexManager.remove(this.loaded);
        this.loaded = uri;
        await this.services.shared.workspace.DocumentBuilder.build([document], {
            validation: true,
        });
        return document;
    }

    private async validate(args: Record<string, unknown>): Promise<CallToolResult> {
        const source = await this.source(args);
        const diagnostics = await this.diagnose(source);
        const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 'error').length;
        const lines = diagnostics.map(
            (d) => `${d.line}:${d.column} ${d.severity} [${d.code}] ${d.message}`,
        );
        return text(
            [
                errors ? `${errors} error(s) in ${source.uri}.` : `No errors in ${source.uri}.`,
                ...lines,
            ].join('\n'),
            { uri: source.uri, errors, diagnostics },
        );
    }

    /**
     * The errors in a patch, one line each, for an edit the editor is about
     * to write: empty when it may be written.
     */
    async problems(source: SourceFile): Promise<readonly string[]> {
        return (await this.diagnose(source))
            .filter((diagnostic) => diagnostic.severity === 'error')
            .map((d) => `${d.line}:${d.column} [${d.code}] ${d.message}`);
    }

    private async diagnose(source: SourceFile) {
        const document = await this.load(source);
        return (document.diagnostics ?? []).map((diagnostic) => {
            const data = (diagnostic.data ?? {}) as { code?: string } & Record<string, unknown>;
            return {
                line: diagnostic.range.start.line + 1,
                column: diagnostic.range.start.character + 1,
                severity:
                    diagnostic.severity === 1
                        ? 'error'
                        : diagnostic.severity === 2
                          ? 'warning'
                          : 'info',
                code: data.code ?? 'parse',
                message: diagnostic.message,
                ...(data.code && data.code !== 'parsing-error'
                    ? { meaning: describeDiagnostic(data.code) }
                    : {}),
                data,
            };
        });
    }

    private async startPatch(
        args: Record<string, unknown>,
        elicit: Elicit | undefined,
    ): Promise<CallToolResult> {
        const styles = Object.keys(this.assets.presets);
        let tempo = typeof args.tempo === 'number' ? args.tempo : undefined;
        let key = typeof args.key === 'string' ? args.key : undefined;
        let style = typeof args.style === 'string' ? args.style : undefined;

        if (elicit) {
            const answer = await elicit('How should the new patch start?', {
                type: 'object',
                properties: {
                    tempo: {
                        type: 'integer',
                        title: 'Tempo (bpm)',
                        minimum: 40,
                        maximum: 220,
                        default: tempo ?? 120,
                    },
                    key: { type: 'string', title: 'Key', enum: KEYS, default: key ?? 'C' },
                    style: {
                        type: 'string',
                        title: 'Style',
                        enum: styles,
                        default: style && styles.includes(style) ? style : styles[0],
                    },
                },
                required: ['tempo', 'key', 'style'],
            });
            if (answer.action !== 'accept') {
                return text(
                    `The user ${answer.action === 'decline' ? 'declined' : 'cancelled'} the form; no patch was started.`,
                );
            }
            tempo = Number(answer.content?.tempo);
            key = String(answer.content?.key);
            style = String(answer.content?.style);
        }

        if (!tempo || !key || !style) {
            throw new McpError(
                INVALID_PARAMS,
                'This client cannot show a form: ask the user for tempo, key and style, then pass them.',
            );
        }
        const preset = this.assets.presets[style];
        if (preset === undefined) {
            throw new McpError(
                INVALID_PARAMS,
                `No style ${style}; use one of ${styles.join(', ')}.`,
            );
        }
        if (!KEYS.includes(key)) {
            throw new McpError(INVALID_PARAMS, `No key ${key}; use one of ${KEYS.join(', ')}.`);
        }
        const patch = transpose(
            preset.replace(/^tempo\s+\d+(\.\d+)?/m, `tempo ${Math.round(tempo)}`),
            KEYS.indexOf(key),
        );
        return text(
            `A ${style} patch in ${key} at ${Math.round(tempo)} bpm. Write it to a .sig file:\n\n${patch}`,
            { tempo: Math.round(tempo), key, style, patch },
        );
    }

    private async play(args: Record<string, unknown>): Promise<CallToolResult> {
        const source = await this.source(args);
        const document = await this.load(source);
        if ((document.diagnostics ?? []).some((d) => d.severity === 1)) {
            return {
                ...text(`${source.uri} has errors; call validate and fix them before playing.`),
                isError: true,
            };
        }
        const patch = this.services.serializer.JsonSerializer.serialize(document.parseResult.value);
        return text(await this.host.play(source, patch));
    }

    private listModules(args: Record<string, unknown>): CallToolResult {
        const kind = args.kind;
        const voices = Object.entries(VOICES).map(([name, voice]) => ({
            kind: name,
            tone: voice.tone,
            poly: voice.poly,
            settings: voice.settings.map(describeSetting),
        }));
        const effects = Object.entries(EFFECTS).map(([name, effect]) => ({
            kind: name,
            tone: effect.tone,
            description: effect.description,
            ...(name === 'filter' ? { types: ['lowpass', 'highpass', 'bandpass', 'notch'] } : {}),
            closesLoops: !!effect.delays,
            arguments: effect.args.map(describeSetting),
        }));
        const controls = {
            knob: KNOB_SETTINGS.map(describeSetting),
            lfo: LFO_SETTINGS.map(describeSetting),
        };
        const catalogue = {
            ...(kind === undefined || kind === 'voice' ? { voices } : {}),
            ...(kind === undefined || kind === 'effect' ? { effects } : {}),
            ...(kind === undefined || kind === 'control' ? { controls } : {}),
            ...(kind === undefined
                ? {
                      builtIn: {
                          mix: {
                              inputs: MIX_CHANNELS,
                              usage: 'mix.1 … mix.8 as inputs; mix as a source',
                          },
                          out: 'the speakers',
                      },
                  }
                : {}),
        };
        const summary = [
            ...(catalogue.voices ? [`Voices: ${voices.map((v) => v.kind).join(', ')}.`] : []),
            ...(catalogue.effects ? [`Effects: ${effects.map((e) => e.kind).join(', ')}.`] : []),
            ...(catalogue.controls
                ? ['Controls: knob { min max default curve }, lfo { rate depth shape }.']
                : []),
        ];
        return text(`${summary.join('\n')}\n\n${JSON.stringify(catalogue, null, 2)}`, catalogue);
    }

    private async describePatch(args: Record<string, unknown>): Promise<CallToolResult> {
        const source = await this.source(args);
        const document = await this.load(source);
        const patch = document.parseResult.value;
        const textOf = (node: { $cstNode?: { text: string } } | undefined) =>
            node?.$cstNode?.text.replace(/\s+/g, ' ') ?? '';
        const settings = (list: readonly { name: string; value: unknown }[]) =>
            Object.fromEntries(
                list.map((setting) => [setting.name, textOf(setting.value as never)]),
            );
        const out = {
            uri: source.uri,
            tempo: patch.statements.find((s) => s.$type === 'Tempo')?.bpm ?? 120,
            swing: patch.statements.find((s) => s.$type === 'Swing')?.amount ?? 0,
            patterns: [] as unknown[],
            voices: [] as unknown[],
            effects: [] as unknown[],
            buses: [] as string[],
            knobs: [] as unknown[],
            lfos: [] as unknown[],
            cables: [] as string[],
            screens: [] as unknown[],
        };
        for (const statement of patch.statements) {
            switch (statement.$type) {
                case 'Seq':
                    out.patterns.push({
                        name: statement.name,
                        steps: statement.steps.length,
                        every: statement.every ? textOf(statement.every) : '1/16',
                        written: textOf(statement),
                    });
                    break;
                case 'Voice':
                    out.voices.push({
                        name: statement.name,
                        kind: statement.kind,
                        poly: statement.poly,
                        settings: settings(statement.settings),
                    });
                    break;
                case 'Fx':
                    out.effects.push({ name: statement.name, effect: textOf(statement.effect) });
                    break;
                case 'Bus':
                    out.buses.push(statement.name);
                    break;
                case 'Knob':
                    out.knobs.push({ name: statement.name, ...settings(statement.settings) });
                    break;
                case 'Lfo':
                    out.lfos.push({ name: statement.name, ...settings(statement.settings) });
                    break;
                case 'Chain':
                    out.cables.push(textOf(statement));
                    // Effects written inline in a chain, which most patches use.
                    for (const node of AstUtils.streamAllContents(statement)) {
                        if (node.$type === 'Effect') {
                            out.effects.push({
                                inline: textOf(node as never),
                                in: textOf(statement),
                            });
                        }
                    }
                    break;
                case 'Screen':
                    out.screens.push({
                        name: statement.name,
                        kind: statement.kind,
                        of: textOf(statement.target),
                    });
                    break;
            }
        }
        const errors = (document.diagnostics ?? []).filter((d) => d.severity === 1).length;
        const summary = [
            `${source.uri}: ${out.tempo} bpm${out.swing ? `, swing ${out.swing}` : ''}${errors ? `, ${errors} error(s) (call validate)` : ''}.`,
            `Patterns: ${out.patterns.map((p) => (p as { name: string }).name).join(', ') || 'none'}.`,
            `Voices: ${out.voices.map((v) => `${(v as { name: string }).name} (${(v as { kind: string }).kind})`).join(', ') || 'none'}.`,
            `Effects: ${out.effects.map((e) => (e as { name?: string; inline?: string }).name ?? (e as { inline: string }).inline).join(', ') || 'none'}.`,
            `Knobs: ${out.knobs.map((k) => (k as { name: string }).name).join(', ') || 'none'}.`,
            'Cables:',
            ...out.cables.map((cable) => `  ${cable}`),
        ];
        return text(summary.join('\n'), { ...out, errors });
    }

    private async render(
        args: Record<string, unknown>,
        progress: Progress = () => {},
    ): Promise<CallToolResult> {
        const bars = typeof args.bars === 'number' ? Math.round(args.bars) : 2;
        if (bars < 1 || bars > 16)
            throw new McpError(INVALID_PARAMS, 'bars must be 1 to 16.', { bars });
        const source = await this.source(args);
        const document = await this.load(source);
        const errors = (document.diagnostics ?? []).filter((d) => d.severity === 1);
        if (errors.length) {
            // A tool-level failure: the agent should read it and fix the patch.
            return {
                ...text(
                    `${source.uri} has ${errors.length} error(s); call validate and fix them before rendering.`,
                ),
                isError: true,
            };
        }
        const patch = this.services.serializer.JsonSerializer.serialize(document.parseResult.value);
        const figures = await this.host.render(source, patch, bars, progress);
        const db = (level: number) =>
            level > 0 ? `${(20 * Math.log10(level)).toFixed(1)} dBFS` : '-inf dBFS';
        return text(
            [
                `Rendered ${figures.bars} bar(s), ${figures.seconds.toFixed(2)} s, of ${source.uri}.`,
                `Level: RMS ${db(figures.rms)}, peak ${db(figures.peak)}.`,
                figures.clippedSamples
                    ? `Clipping: ${figures.clippedSamples} samples at or over full scale.`
                    : 'No clipping.',
                `Bands: low ${figures.bands.low.toFixed(1)} dB, mid ${figures.bands.mid.toFixed(1)} dB, high ${figures.bands.high.toFixed(1)} dB.`,
            ].join('\n'),
            { uri: source.uri, ...figures },
        );
    }

    // ─── Resources ──────────────────────────────────────────────────────────

    listResources(): readonly ResourceDescriptor[] {
        return [
            {
                uri: 'signalium://language',
                name: 'language',
                title: 'The Signalium language',
                description:
                    'The language design: statements, operators, modules, validation rules and samples.',
                mimeType: 'text/markdown',
            },
            ...Object.keys(VOICES).map((kind) => ({
                uri: `signalium://modules/voice/${kind}`,
                name: `voice-${kind}`,
                title: `${kind} voice`,
                description: `The ${kind} voice and its settings.`,
                mimeType: 'text/markdown',
            })),
            ...Object.keys(EFFECTS).map((kind) => ({
                uri: `signalium://modules/effect/${kind}`,
                name: `effect-${kind}`,
                title: `${kind} effect`,
                description: EFFECTS[kind as keyof typeof EFFECTS].description,
                mimeType: 'text/markdown',
            })),
            ...Object.keys(this.assets.presets).map((name) => ({
                uri: `signalium://presets/${name}`,
                name: `preset-${name}`,
                title: `${name} preset`,
                description: `The ${name} sample patch, to start from.`,
                mimeType: 'text/x-signalium',
            })),
        ];
    }

    readResource(uri: string): { contents: { uri: string; mimeType: string; text: string }[] } {
        const read = (mimeType: string, value: string) => ({
            contents: [{ uri, mimeType, text: value }],
        });
        if (uri === 'signalium://language') return read('text/markdown', this.assets.language);
        const module = /^signalium:\/\/modules\/(voice|effect)\/([a-z]+)$/.exec(uri);
        if (module) {
            const [, group, kind] = module;
            const specs =
                group === 'voice'
                    ? VOICES[kind as keyof typeof VOICES]?.settings
                    : EFFECTS[kind as keyof typeof EFFECTS]?.args;
            if (specs) {
                const rows = specs.map(
                    (spec) =>
                        `| \`${spec.name}\` | ${spec.type} | ${spec.range ? `${spec.range[0]}–${spec.range[1]}${spec.unit ? ` ${spec.unit}` : ''}` : (spec.words?.join(', ') ?? '')} | ${spec.modulatable ? 'yes' : 'no'} | ${spec.description} |`,
                );
                const heading =
                    group === 'voice'
                        ? `# ${kind} voice\n\n\`voice name : ${kind} { … }\`, Tone.js ${VOICES[kind as keyof typeof VOICES].tone}.`
                        : `# ${kind}\n\n${EFFECTS[kind as keyof typeof EFFECTS].description}. Arguments in this order, or named: \`${kind}${kind === 'filter' ? ' lowpass' : ''}(${specs.map((s) => s.name).join(', ')})\`.`;
                return read(
                    'text/markdown',
                    `${heading}\n\n| Setting | Type | Range or words | Modulatable | What |\n| - | - | - | - | - |\n${rows.join('\n')}\n`,
                );
            }
        }
        const preset = /^signalium:\/\/presets\/([\w-]+)$/.exec(uri);
        if (preset && this.assets.presets[preset[1]] !== undefined) {
            return read('text/x-signalium', this.assets.presets[preset[1]]);
        }
        throw new McpError(RESOURCE_NOT_FOUND, `No resource ${uri}.`, { uri });
    }

    // ─── Prompts ────────────────────────────────────────────────────────────

    listPrompts(): readonly PromptDescriptor[] {
        return PROMPTS;
    }

    getPrompt(name: string, args: Record<string, string> = {}): PromptResult {
        const user = (value: string): PromptResult['messages'][number] => ({
            role: 'user',
            content: { type: 'text', text: value },
        });
        if (name === 'add-module') {
            if (!args.kind)
                throw new McpError(INVALID_PARAMS, 'add-module needs a kind.', {
                    argument: 'kind',
                });
            return {
                description: `Add a ${args.kind} to the patch.`,
                messages: [
                    user(
                        `Add a ${args.kind}${args.name ? ` named ${args.name}` : ''} to the Signalium patch that is open. ` +
                            'First call describe_patch to see the patch and list_modules for what a ' +
                            `${args.kind} accepts. Wire it in with >> cables where it makes musical sense, ` +
                            'then call validate and fix every error before you finish, and render to check the level.',
                    ),
                ],
            };
        }
        if (name === 'explain-patch') {
            return {
                description: 'Explain the open patch.',
                messages: [
                    user(
                        'Explain what the Signalium patch that is open plays: call describe_patch, then walk through ' +
                            'the patterns, the voices that play them, the effects and the mix, and say what each knob and lfo changes.',
                    ),
                ],
            };
        }
        throw new McpError(INVALID_PARAMS, `Unknown prompt: ${name}`, { name });
    }

    // ─── Chat ───────────────────────────────────────────────────────────────

    /**
     * What `@` offers in the chat: the open patch's declarations (from the
     * Langium index), the modules and the presets. Each carries the ACP
     * content block it becomes in the prompt.
     */
    async mentions(query: string): Promise<readonly Mention[]> {
        const wanted = query.toLowerCase();
        const matches = (label: string) => label.toLowerCase().includes(wanted);
        const found: Mention[] = [];

        const current = await this.host.current();
        if (current) {
            const document = await this.load(current);
            for (const symbol of this.services.shared.workspace.IndexManager.allElements()) {
                if (symbol.documentUri.toString() !== document.uri.toString()) continue;
                if (!matches(symbol.name)) continue;
                const line = (symbol.nameSegment?.range.start.line ?? 0) + 1;
                found.push({
                    id: `declaration:${symbol.name}`,
                    kind: 'declaration',
                    label: symbol.name,
                    description: `${symbol.type.toLowerCase()}, line ${line}`,
                    group: fileName(current.uri),
                    block: {
                        type: 'resource_link',
                        uri: current.uri,
                        name: `${symbol.name} (${symbol.type.toLowerCase()} at line ${line} of ${fileName(current.uri)})`,
                    },
                });
            }
        }

        const embed = (uri: string) => {
            const [content] = this.readResource(uri).contents;
            return { type: 'resource' as const, resource: content };
        };
        for (const kind of Object.keys(VOICES)) {
            if (!matches(kind)) continue;
            const uri = `signalium://modules/voice/${kind}`;
            found.push({
                id: uri,
                kind: 'module',
                label: kind,
                description: 'voice',
                group: 'Modules',
                block: embed(uri),
            });
        }
        for (const [kind, effect] of Object.entries(EFFECTS)) {
            if (!matches(kind)) continue;
            const uri = `signalium://modules/effect/${kind}`;
            found.push({
                id: uri,
                kind: 'module',
                label: kind,
                description: effect.description,
                group: 'Modules',
                block: embed(uri),
            });
        }
        for (const name of Object.keys(this.assets.presets)) {
            if (!matches(name)) continue;
            const uri = `signalium://presets/${name}`;
            found.push({
                id: uri,
                kind: 'preset',
                label: name,
                description: 'sample patch',
                group: 'Presets',
                block: embed(uri),
            });
        }
        return found;
    }

    /** Completions for a prompt's argument, as the chat's command menu asks. */
    completeArgument(prompt: string, argument: string, partial: string): readonly string[] {
        if (prompt !== 'add-module' || argument !== 'kind') return [];
        return [...Object.keys(VOICES), ...Object.keys(EFFECTS)].filter((kind) =>
            kind.startsWith(partial.toLowerCase()),
        );
    }
}

/** Something to mention in a chat prompt, and the content it stands for. */
export interface Mention {
    readonly id: string;
    readonly kind: 'declaration' | 'module' | 'preset';
    readonly label: string;
    readonly description: string;
    readonly group: string;
    /** An ACP content block: a link to the file, or the resource embedded. */
    readonly block:
        | { readonly type: 'resource_link'; readonly uri: string; readonly name: string }
        | {
              readonly type: 'resource';
              readonly resource: { uri: string; mimeType: string; text: string };
          };
}

function fileName(uri: string): string {
    return decodeURIComponent(uri.slice(uri.lastIndexOf('/') + 1));
}
