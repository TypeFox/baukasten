import { useCallback, useEffect, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { deserializeAST } from 'langium-ast-helper';
import { Messenger, type VsCodeApi } from 'vscode-messenger-webview';
import { Icon, Paragraph } from 'baukasten-ui/core';
import type { Patch } from '../language/generated/ast.js';
import { DocumentUpdated, PatchViewReady, type DocumentUpdate } from '../protocol/patch-view.js';
import { PatchFlow } from './PatchFlow';
import { DEFAULT_PLAYBACK, updatePlayback, type Playback } from './playback';
import { Toolbar } from './Toolbar';

// Provided by VS Code in every webview, and only once per page. The
// messenger's own `acquireVsCodeApi` is a type declaration, not a function.
declare function acquireVsCodeApi(): VsCodeApi;

const messenger = new Messenger(acquireVsCodeApi());
messenger.start();

/** The last path segment of a document URI, for the header. */
function fileName(uri: string): string {
    return decodeURIComponent(uri.slice(uri.lastIndexOf('/') + 1));
}

export function App() {
    const [document, setDocument] = useState<{ uri: string; patch: Patch }>();
    const [playback, setPlayback] = useState<Playback>(DEFAULT_PLAYBACK);

    useEffect(() => {
        messenger.onNotification<DocumentUpdate>(DocumentUpdated, ({ uri, content }) => {
            try {
                setDocument({ uri, patch: deserializeAST(content) as Patch });
            } catch (error) {
                console.error('Signalium could not read the patch:', error);
            }
        });
        messenger.sendNotification(PatchViewReady, { type: 'extension' });
    }, []);

    const onPlaybackChange = useCallback(
        (change: Partial<Playback>) => setPlayback((current) => updatePlayback(current, change)),
        [],
    );

    if (!document) {
        return (
            <main className="patch-empty">
                <Icon name="circuit-board" size="xl" />
                <Paragraph>Open or edit a Signalium file (.sig) to see its patch here.</Paragraph>
            </main>
        );
    }

    return (
        <div className="patch-view">
            <Toolbar
                file={fileName(document.uri)}
                playback={playback}
                onChange={onPlaybackChange}
            />
            <main className="patch-canvas">
                <ReactFlowProvider>
                    <PatchFlow
                        patch={document.patch}
                        playback={playback}
                        onPlaybackChange={onPlaybackChange}
                    />
                </ReactFlowProvider>
            </main>
        </div>
    );
}
