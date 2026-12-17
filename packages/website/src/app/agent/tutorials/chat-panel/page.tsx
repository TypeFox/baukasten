import PageLayout from '@/components/PageLayout';
import CodeBlock from '@/components/CodeBlock';
import { A, C, File, P, Section } from '@/components/Doc';
import { App } from '@/examples/agent/tutorials/App';
import { readExample } from '@/lib/readExample';

export default function ChatPanelTutorial() {
    return (
        <PageLayout
            title="Build a Chat Panel"
            description="A working agent chat in React: a transcript, a prompt editor, Stop, approvals and forms. No agent or API key needed yet."
        >
            <Section title="What you will build">
                <P>Try it. Every prompt gets the same scripted answer, and asks before it acts.</P>
                <div
                    style={{
                        border: '1px solid var(--bk-color-border)',
                        borderRadius: 'var(--bk-radius-md)',
                        overflow: 'hidden',
                        maxWidth: 640,
                    }}
                >
                    <App />
                </div>
            </Section>

            <Section title="1. Install">
                <CodeBlock code="npm install baukasten-ui react react-dom" language="bash" />
                <P>
                    Load the <A href="/installation">styles</A> once, at the root of your app.
                </P>
            </Section>

            <Section title="2. Something to talk to">
                <P>
                    A chat talks to an <C>AgentConnection</C>. Start with a scripted one, so you can
                    build the UI without an agent running.
                </P>
                <File
                    name="scriptedAgent.ts"
                    code={readExample('agent/tutorials/scriptedAgent.ts')}
                />
            </Section>

            <Section title="3. The chat">
                <P>
                    <C>useAgentSession</C> gives you the conversation and the actions. You draw the
                    two things that need an answer from the user: approvals and forms.
                </P>
                <File name="Chat.tsx" code={readExample('agent/tutorials/Chat.tsx')} />
            </Section>

            <Section title="4. Put it on the page">
                <P>
                    <C>Chat</C> fills its parent, so give the parent a height.
                </P>
                <File name="App.tsx" code={readExample('agent/tutorials/App.tsx')} />
            </Section>

            <Section title="Next">
                <P>
                    <C>Chat</C> works with any agent. Give it a real one:{' '}
                    <A href="/agent/tutorials/web-server">Claude on a web server</A>,{' '}
                    <A href="/agent/tutorials/vscode-extension">in a VS Code extension</A>, or{' '}
                    <A href="/agent/tutorials/your-own-agent">one of your own</A>.
                </P>
            </Section>
        </PageLayout>
    );
}
