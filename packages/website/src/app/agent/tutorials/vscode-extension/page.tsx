import PageLayout from '@/components/PageLayout';
import CodeBlock from '@/components/CodeBlock';
import { A, C, File, P, Section } from '@/components/Doc';
import { readExample } from '@/lib/readExample';

const manifest = `{
    "name": "my-agent",
    "version": "0.0.1",
    "publisher": "me",
    "engines": { "vscode": "^1.91.0" },
    "main": "./dist/extension.js",
    "contributes": {
        "commands": [{ "command": "myAgent.openChat", "title": "Open Agent Chat" }]
    },
    "scripts": {
        "build": "npm run build:extension && npm run build:webview",
        "build:extension": "esbuild src/extension.ts --bundle --platform=node --external:vscode --outfile=dist/extension.js",
        "build:webview": "esbuild src/webview.tsx --bundle --jsx=automatic --loader:.ttf=dataurl --outfile=dist/webview.js"
    }
}`;

export default function VSCodeTutorial() {
    return (
        <PageLayout
            title="Agent Chat in a VS Code Extension"
            description="Run the agent in the extension host and show the chat in a webview."
        >
            <Section title="Before you start">
                <P>
                    You need the <C>Chat</C> component from{' '}
                    <A href="/agent/tutorials/chat-panel">Build a Chat Panel</A>, and an agent that
                    speaks ACP, signed in on your machine. The code uses <C>claude-agent-acp</C>:
                    run <C>claude</C> once in a terminal to sign in.
                </P>
                <CodeBlock
                    code={`npm install baukasten-ui @agentclientprotocol/sdk react react-dom
npm install -D esbuild typescript @types/vscode @types/node`}
                    language="bash"
                />
            </Section>

            <Section title="1. The manifest">
                <File name="package.json" code={manifest} />
            </Section>

            <Section title="2. The extension">
                <P>
                    It starts the agent in the open folder and serves the session to the webview.
                    Closing the panel stops the agent.
                </P>
                <File name="src/extension.ts" code={readExample('agent/tutorials/extension.ts')} />
            </Section>

            <Section title="3. The webview">
                <P>
                    Put <C>Chat.tsx</C> next to this file. It takes its colors from the user&apos;s
                    theme.
                </P>
                <File name="src/webview.tsx" code={readExample('agent/tutorials/webview.tsx')} />
            </Section>

            <Section title="4. Run it">
                <CodeBlock code="npm run build" language="bash" />
                <P>
                    Press <C>F5</C> and pick <strong>VS Code Extension Development</strong> if
                    asked. In the new window, open a folder and run <strong>Open Agent Chat</strong>{' '}
                    from the command palette.
                </P>
            </Section>

            <Section title="Good to know">
                <P>
                    <strong>Unsaved files:</strong> pass <C>files</C> to <C>createAcpAgent</C> to
                    let the agent read and write through the editor instead of the disk.
                </P>
                <P>
                    <strong>Hidden panels:</strong> VS Code discards a hidden webview. The
                    conversation is in the extension, so it comes back with the panel.
                </P>
                <P>
                    A larger example, with file mentions, reviewed edits and its own tools, is{' '}
                    <A href="https://github.com/typefox/baukasten/tree/main/packages/examples/signalium">
                        Signalium
                    </A>
                    .
                </P>
            </Section>
        </PageLayout>
    );
}
