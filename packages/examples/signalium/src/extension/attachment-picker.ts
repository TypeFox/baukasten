/**
 * The chat's attachment picker: VS Code's own quick pick and file dialog,
 * which know the workspace, where the browser's would not. What it picks is
 * read here, beside the files, and crosses to the view as plain data.
 */
import * as path from 'node:path';
import { Uri, window, workspace } from 'vscode';
import type { AttachmentPicker, PickedAttachment } from 'baukasten-ui/agent/session';
import type { SignaliumTools } from '../tools/signalium-tools.js';

/** Text files only: the prompt carries them as embedded text resources. */
const MAX_ATTACHMENT = 512_000;

/** A quick pick of the workspace's .sig files and the presets, or a file dialog. */
export function signaliumFilePicker(tools: Promise<SignaliumTools | undefined>): AttachmentPicker {
    const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
    const attachment = (name: string, uri: string, text: string): PickedAttachment => ({
        kind: 'text',
        name,
        mimeType: 'text/x-signalium',
        size: new TextEncoder().encode(text).length,
        // Read here, where the file is: the view has no way to.
        contents: { uri, text, mimeType: 'text/x-signalium' },
    });
    const fromFile = async (uri: Uri) =>
        attachment(
            path.basename(uri.fsPath),
            uri.toString(),
            decode(await workspace.fs.readFile(uri)),
        );

    return {
        async pick() {
            const loaded = await tools;
            // Browse has no load: it opens a file dialog instead.
            type Item = {
                label: string;
                description?: string;
                load?: () => Promise<PickedAttachment>;
            };
            const files: Item[] = (
                await workspace.findFiles('**/*.sig', '**/node_modules/**', 50)
            ).map((uri) => ({
                label: path.basename(uri.fsPath),
                description: workspace.asRelativePath(uri),
                load: () => fromFile(uri),
            }));
            const presets: Item[] = (loaded?.listResources() ?? [])
                .filter((resource) => resource.uri.startsWith('signalium://presets/'))
                .map((resource) => {
                    const name = resource.name.replace(/^preset-/, '');
                    return {
                        label: name,
                        description: 'preset',
                        load: async () =>
                            attachment(
                                `${name}.sig`,
                                resource.uri,
                                loaded!.readResource(resource.uri).contents[0].text,
                            ),
                    };
                });
            const browse: Item = {
                label: '$(folder-opened) Browse…',
                description: 'a .sig file anywhere',
            };
            const picked = await window.showQuickPick([...files, ...presets, browse], {
                canPickMany: true,
                title: 'Attach to the prompt',
                placeHolder: 'Signalium files and presets',
            });
            if (!picked) return [];
            const attached = await Promise.all(
                picked.flatMap((item) => (item.load ? [item.load()] : [])),
            );
            if (picked.includes(browse)) {
                const chosen = await window.showOpenDialog({
                    canSelectMany: true,
                    filters: { Signalium: ['sig'] },
                    openLabel: 'Attach',
                });
                for (const uri of chosen ?? []) attached.push(await fromFile(uri));
            }
            // The composer's limit judges only pasted and dropped files.
            const tooLarge = attached.filter(({ size = 0 }) => size > MAX_ATTACHMENT);
            if (tooLarge.length) {
                void window.showWarningMessage(
                    `Not attached, larger than 500 KB: ${tooLarge.map(({ name }) => name).join(', ')}.`,
                );
            }
            return attached.filter((picked) => !tooLarge.includes(picked));
        },
    };
}
