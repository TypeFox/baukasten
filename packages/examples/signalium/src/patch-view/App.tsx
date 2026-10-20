import { useEffect, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { deserializeAST } from 'langium-ast-helper';
import { Messenger, type VsCodeApi } from 'vscode-messenger-webview';
import { Alert, Button, Icon, Paragraph } from 'baukasten-ui/core';
import type { Patch } from '../language/generated/ast.js';
import {
    DocumentSaved,
    DocumentUpdated,
    PatchViewReady,
    PlayPatch,
    RenderPatch,
    RenderProgress,
    RevealDeclaration,
    StopPatch,
    type DocumentSave,
    type DocumentUpdate,
    type PlayParams,
    type PlayResult,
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
const TIMED_OUT = Symbol('timed out');
/** Audio already unlocked starts at once; anything slower is waiting for a click. */
const STARTS_AT_ONCE_MS = 1_500;
const CLICK_WAIT_MS = 120_000;

function within<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
    return Promise.race([
        work,
        new Promise<typeof TIMED_OUT>((resolve) => setTimeout(() => resolve(TIMED_OUT), ms)),
    ]);
}

function fileName(uri: string): string {
    return decodeURIComponent(uri.slice(uri.lastIndexOf('/') + 1));
}

export function App() {
    /** The last version of the current file without errors: the one drawn and played. */
    const [document, setDocument] = useState<{ uri: string; patch: Patch }>();
    const [errors, setErrors] = useState<readonly Problem[]>([]);
    const [sound] = useState(() => new PatchSound());
    /** Set while an agent's play waits for the click the browser needs. */
    const [waitingForClick, setWaitingForClick] = useState<() => void>();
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
        // An agent's play, once the user has agreed: show the patch and start it.
        messenger.onRequest<PlayParams, PlayResult>(PlayPatch, async ({ uri, content }) => {
            const patch = deserializeAST(content) as Patch;
            setDocument({ uri, patch });
            sound.load(patch);
            const started = (await within(sound.play(), STARTS_AT_ONCE_MS)) !== TIMED_OUT;
            if (started) return { playing: true };
            // The browser holds audio back until a click in this view: the
            // consent was given in the chat. Ask for the click here, once.
            const clicked = await within(
                new Promise<void>((resolve) => setWaitingForClick(() => resolve)),
                CLICK_WAIT_MS,
            );
            setWaitingForClick(undefined);
            if (clicked === TIMED_OUT) {
                return {
                    playing: false,
                    reason: 'the patch view needs a click to start audio, and nobody clicked. Ask the user to press play there.',
                };
            }
            return { playing: true };
        });
        messenger.onRequest(StopPatch, () => sound.stop());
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
            {waitingForClick && (
                <Alert
                    variant="info"
                    title="The agent wants to play this patch"
                    className="patch-start"
                >
                    <Button
                        size="sm"
                        autoFocus
                        onClick={() => {
                            // The click is what lets the browser start audio.
                            void sound.play().then(() => waitingForClick());
                        }}
                    >
                        <Icon name="play" size="sm" /> Start playback
                    </Button>
                </Alert>
            )}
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
