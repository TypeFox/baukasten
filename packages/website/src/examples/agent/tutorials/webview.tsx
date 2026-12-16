import { createRoot } from 'react-dom/client';
import { GlobalStyles } from 'baukasten-ui/core';
import { connectToAgent } from 'baukasten-ui/agent';
import 'baukasten-ui/dist/baukasten-base.css';
import { Chat } from './Chat';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };
const vscode = acquireVsCodeApi();

async function main() {
    const session = await connectToAgent({
        send: (message) => vscode.postMessage(message),
        onMessage: (listener) => {
            const read = (event: MessageEvent) => listener(event.data);
            window.addEventListener('message', read);
            return () => window.removeEventListener('message', read);
        },
    });
    createRoot(document.getElementById('root')!).render(
        <div style={{ height: '100vh' }}>
            <GlobalStyles />
            <Chat agent={session} />
        </div>,
    );
}

void main();
