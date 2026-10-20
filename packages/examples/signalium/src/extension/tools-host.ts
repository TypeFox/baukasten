import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { Uri, window, workspace } from 'vscode';
import type { PlayParams, PlayResult, RenderParams, RenderResult } from '../protocol/patch-view.js';
import {
    INVALID_PARAMS,
    McpError,
    type Progress,
    type SourceFile,
    type ToolsAssets,
    type ToolsHost,
} from '../tools/signalium-tools.js';

/** What the editor's tools host needs from the extension. */
export interface EditorToolsOptions {
    /** The URI of the Signalium document most recently validated, if any. */
    latest(): string | undefined;
    /** Renders in the patch view, opening it if needed. */
    render(
        params: RenderParams,
        progress: (done: number, total: number, message: string) => void,
    ): Promise<RenderResult>;
    /** Whether the user lets the agent start playback; asked once per session. */
    consent(): Promise<boolean>;
    /** Plays in the patch view, opening it if needed. */
    play(params: PlayParams): Promise<PlayResult>;
    stop(): Promise<void>;
}

/** An open document's text, unsaved edits included, else the file on disk. */
async function readUri(uri: Uri): Promise<SourceFile> {
    const open = workspace.textDocuments.find((doc) => doc.uri.toString() === uri.toString());
    if (open) return { uri: uri.toString(), text: open.getText() };
    try {
        return {
            uri: uri.toString(),
            text: new TextDecoder().decode(await workspace.fs.readFile(uri)),
        };
    } catch {
        throw new McpError(INVALID_PARAMS, `Can't read ${uri.fsPath}.`, { uri: uri.toString() });
    }
}

/**
 * The tools' view of VS Code: the file the user is on, files in the
 * workspace, and renders through the patch view, where the audio runs.
 */
export function editorToolsHost(options: EditorToolsOptions): ToolsHost {
    return {
        async current() {
            const editor = window.activeTextEditor;
            if (editor?.document.languageId === 'signalium') {
                return { uri: editor.document.uri.toString(), text: editor.document.getText() };
            }
            // The chat or the patch view has focus: the file the user last edited.
            const latest = options.latest();
            return latest ? readUri(Uri.parse(latest)) : undefined;
        },

        async read(file) {
            const root = workspace.workspaceFolders?.[0]?.uri.fsPath;
            if (!root) throw new McpError(INVALID_PARAMS, 'No folder is open.');
            const absolute = path.resolve(root, file);
            const relative = path.relative(root, absolute);
            if (relative.startsWith('..') || path.isAbsolute(relative)) {
                throw new McpError(INVALID_PARAMS, `'${file}' is outside the workspace.`, { file });
            }
            return readUri(Uri.file(absolute));
        },

        render(_source, patch, bars, progress: Progress) {
            return options.render({ id: randomUUID(), content: patch, bars }, progress);
        },

        async play(source, patch) {
            if (!(await options.consent())) {
                return 'The user did not allow playback. Ask before trying again.';
            }
            const { playing, reason } = await options.play({ uri: source.uri, content: patch });
            return playing ? `Playing ${source.uri} in the patch view.` : `Not playing: ${reason}`;
        },

        stop: () => options.stop(),
    };
}

/** The language guide and the sample patches, served as resources. */
export async function loadToolsAssets(extensionUri: Uri): Promise<ToolsAssets> {
    const read = async (uri: Uri) => new TextDecoder().decode(await workspace.fs.readFile(uri));
    const samples = Uri.joinPath(extensionUri, 'samples');
    const presets: Record<string, string> = {};
    for (const [name] of await workspace.fs.readDirectory(samples)) {
        if (name.endsWith('.sig')) {
            presets[name.slice(0, -'.sig'.length)] = await read(Uri.joinPath(samples, name));
        }
    }
    return {
        language: await read(Uri.joinPath(extensionUri, 'docs', 'language.md')),
        presets,
    };
}
