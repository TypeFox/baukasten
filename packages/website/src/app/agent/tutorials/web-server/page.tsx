import PageLayout from '@/components/PageLayout';
import CodeBlock from '@/components/CodeBlock';
import { A, C, File, P, Section } from '@/components/Doc';
import { readExample } from '@/lib/readExample';

export default function WebServerTutorial() {
    return (
        <PageLayout
            title="Connect an Agent from a Web Server"
            description="Run an agent beside a Node.js server and chat with it from the browser, over the Agent Client Protocol (ACP)."
        >
            <Section title="Before you start">
                <P>
                    You need the <C>Chat</C> component from{' '}
                    <A href="/agent/tutorials/chat-panel">Build a Chat Panel</A>, and Node.js 22.18
                    or later.
                </P>
                <P>
                    You also need an agent that speaks ACP, signed in on your machine. The code uses{' '}
                    <C>claude-agent-acp</C>: run <C>claude</C> once in a terminal to sign in.
                </P>
                <CodeBlock
                    code="npm install baukasten-ui @agentclientprotocol/sdk ws react react-dom"
                    language="bash"
                />
            </Section>

            <Section title="1. The server">
                <P>
                    The server starts the agent, keeps the conversation, and sends it to every page
                    that connects. The agent works in the directory you start the server in. Unless
                    you have set it up differently, it asks before it edits or runs anything.
                </P>
                <File name="server.ts" code={readExample('agent/tutorials/server.ts')} />
            </Section>

            <Section title="2. The page">
                <P>
                    <C>connectToAgent</C> gives the page its own copy of the session, and{' '}
                    <C>Chat</C> draws it as before.
                </P>
                <File name="WebApp.tsx" code={readExample('agent/tutorials/WebApp.tsx')} />
            </Section>

            <Section title="3. Run it">
                <CodeBlock code="node server.ts" language="bash" />
                <P>
                    Serve the page with your usual dev server, on <C>localhost</C>. The first start
                    takes a moment while <C>npx</C> downloads the agent. Reload the page or open a
                    second tab: the conversation is still there.
                </P>
            </Section>

            <Section title="Good to know">
                <P>
                    <strong>Another agent:</strong> change <C>command</C>, for example to{' '}
                    <C>@agentclientprotocol/codex-acp</C>. Nothing else changes.
                </P>
                <P>
                    <strong>The agent&apos;s own settings</strong>, such as a system prompt, go in{' '}
                    <C>sessionMeta</C>. What it accepts is in that agent&apos;s documentation.
                </P>
                <P>
                    <strong>More than one user:</strong> this server is for one person on their own
                    machine. Everyone who connects shares one conversation and can approve what the
                    agent does, so add sign-in and a session for each user before you put it online.
                </P>
                <P>
                    The complete example is{' '}
                    <A href="https://github.com/typefox/baukasten/tree/main/packages/examples/agent-web">
                        agent-web
                    </A>{' '}
                    in the repository.
                </P>
            </Section>
        </PageLayout>
    );
}
