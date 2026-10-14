import { useEffect, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { deserializeAST } from 'langium-ast-helper';
import { Messenger, type VsCodeApi } from 'vscode-messenger-webview';
import { Icon, Paragraph } from 'baukasten-ui/core';
import type { Patch } from '../language/generated/ast.js';
import {
    DocumentSaved,
    DocumentUpdated,
    PatchViewReady,
    RenderPatch,
    RenderProgress,
    RevealDeclaration,
    type DocumentSave,
    type DocumentUpdate,
    type Problem,
    type RenderParams,
    type RenderProgressParams,
    type RenderResult,
    type Reveal,
} from '../protocol/patch-view.js';
import { PatchFlow } from './PatchFlow';
import { PatchSound } from './sound';
import { SoundContext } from './sound-context';
import { Transport } from './Transport';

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
    /** The last version of the current file without errors: the one drawn and played. */
    const [document, setDocument] = useState<{ uri: string; patch: Patch }>();
    const [errors, setErrors] = useState<readonly Problem[]>([]);
    const [sound] = useState(() => new PatchSound());
    const current = useRef(document);
    current.current = document;

    useEffect(() => {
        messenger.onNotification<DocumentUpdate>(DocumentUpdated, ({ uri, content, errors }) => {
            setErrors(errors);
            if (errors.length > 0) return;
            try {
                const patch = deserializeAST(content) as Patch;
                const switched = current.current?.uri !== uri;
                setDocument({ uri, patch });
                // Another file, or the first: play it. The same file recompiles on save.
                if (switched || !sound.loaded) sound.load(patch);
            } catch (error) {
                console.error('Signalium could not read the patch:', error);
            }
        });
        messenger.onNotification<DocumentSave>(DocumentSaved, ({ uri }) => {
            const saved = current.current;
            if (saved?.uri === uri) sound.load(saved.patch);
        });
        // An agent's render: measured offline, so what plays is left alone.
        messenger.onRequest<RenderParams, RenderResult>(
            RenderPatch,
            async ({ id, content, bars }) => {
                messenger.sendNotification<RenderProgressParams>(
                    RenderProgress,
                    { type: 'extension' },
                    { id, done: 0, total: 1, message: `Rendering ${bars} bar(s) offline` },
                );
                return sound.measure(deserializeAST(content) as Patch, bars);
            },
        );
        messenger.sendNotification(PatchViewReady, { type: 'extension' });
        return () => sound.dispose();
    }, [sound]);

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
            <Transport file={fileName(document.uri)} sound={sound} errors={errors} />
            <main className="patch-canvas">
                <SoundContext.Provider value={sound}>
                    <ReactFlowProvider>
                        <PatchFlow
                            patch={document.patch}
                            onKnob={(name, value) => sound.setKnob(name, value)}
                            onReveal={(at) =>
                                messenger.sendNotification<Reveal>(
                                    RevealDeclaration,
                                    { type: 'extension' },
                                    { uri: document.uri, ...at },
                                )
                            }
                        />
                    </ReactFlowProvider>
                </SoundContext.Provider>
            </main>
        </div>
    );
}
