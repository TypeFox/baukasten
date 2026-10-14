import React from 'react';
import { Messenger } from 'vscode-messenger-webview';
import { Signalium } from '../../../src/language/generated/ast';
import { deserializeAST } from 'langium-ast-helper';
import { SignalFlowProvider, useAnimationControls } from './components/SignalFlowProvider';
import { AnimationToolbar } from './components/AnimationToolbar';
import { SignalFlow } from './components/SignalFlow';
import { ReactFlowProvider } from '@xyflow/react';

// Import necessary styles for React Flow
import '@xyflow/react/dist/style.css';

/** @ts-expect-error valid call within vscode webview  */
const vscode = acquireVsCodeApi();
const messenger = new Messenger(vscode);

messenger.start();

// Header component with animation toolbar
function AppHeader() {
    // Access animation controls from context
    const animationControls = useAnimationControls();

    return (
        <header className="bg-white shadow-sm border-b border-slate-200">
            <div className="p-3">
                <div className="flex items-center">
                    <div className="flex-1">
                        <AnimationToolbar {...animationControls} />
                    </div>
                </div>
            </div>
        </header>
    );
}

// Component to render when signalium is loaded
function LoadedApp({ signalium }: { signalium: Signalium }) {
    return (
        <SignalFlowProvider signalium={signalium}>
            <div className="flex flex-col h-screen bg-slate-50">
                <AppHeader />
                <main className="flex-1 overflow-hidden pt-4">
                    <div className="w-full h-full">
                        <SignalFlowArea signalium={signalium} />
                    </div>
                </main>
            </div>
        </SignalFlowProvider>
    );
}

// Separate component to render just the flow inside the provider context
function SignalFlowArea({ signalium }: { signalium: Signalium }) {
    const { settings, onSettingsChange, onPlayPause, onExtendRange } = useAnimationControls();
    
    return (
        <ReactFlowProvider>
            <div className="w-full h-full">
                <SignalFlow 
                    signalium={signalium} 
                    animationSettings={settings}
                    onSettingsChange={onSettingsChange}
                    onPlayPause={onPlayPause}
                    onExtendRange={onExtendRange}
                />
            </div>
        </ReactFlowProvider>
    );
}

function App() {
    const [signalium, setSignalium] = React.useState<Signalium | null>(null);
    React.useEffect(() => {
        messenger.onNotification({ method: 'signalium/DocumentUpdated' }, (params: { content: string }) => {
            const signalium = deserializeAST(params.content) as Signalium;
            setSignalium(signalium);
        });
    }, []);
    
    // When no signalium is loaded, show a basic layout with loading message
    if (!signalium) {
        return (
            <div className="flex flex-col h-screen bg-slate-50">
                <main className="flex-1 overflow-hidden flex items-center justify-center">
                    <div className="text-slate-400">
                        No Signalium data available. Load a Signalium file to view the flow.
                    </div>
                </main>
            </div>
        );
    }
    
    return <LoadedApp signalium={signalium} />;
}

export default App;
