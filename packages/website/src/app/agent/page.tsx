import PageLayout from '@/components/PageLayout';
import CodeBlock from '@/components/CodeBlock';
import { A, C, P, Rows, Section } from '@/components/Doc';

export default function AgentOverviewPage() {
    return (
        <PageLayout
            title="Agent UI"
            description="Everything between an AI agent and the screen: streaming transcripts, tool calls, approvals, diffs, a prompt editor, and the session behind them."
        >
            <Section title="Install">
                <CodeBlock code="npm install baukasten-ui react react-dom" language="bash" />
                <P>
                    The components are in <C>baukasten-ui/agent</C> and use the same{' '}
                    <A href="/installation">styles</A> as the rest of the toolkit.
                </P>
            </Section>

            <Section title="How it fits together">
                <Rows
                    head={['Layer', 'What it does', 'Made by']}
                    rows={[
                        [
                            'Connection',
                            'Talks to one agent, whatever it speaks.',
                            <C key="c">createAcpAgent, createAgentConnection</C>,
                        ],
                        [
                            'Session',
                            'Holds the conversation: messages, the open turn, pending requests.',
                            <C key="c">createAgentSession</C>,
                        ],
                        [
                            'Relay',
                            'Only when the agent runs in another process than the UI. Carries the session across.',
                            <C key="c">serveAgentSession, connectToAgent</C>,
                        ],
                        [
                            'Hook',
                            'Gives React the session, ready to draw.',
                            <C key="c">useAgentSession</C>,
                        ],
                        [
                            'Components',
                            'Draw it and answer back.',
                            <C key="c">Transcript, Composer, Approval, …</C>,
                        ],
                    ]}
                />
                <P>
                    The session lives beside the agent, not in the page, so a reloaded view or a
                    second tab shows the same conversation.
                </P>
            </Section>

            <Section title="Which import">
                <Rows
                    head={['Import', 'For', 'Runs in']}
                    rows={[
                        [
                            <C key="i">baukasten-ui/agent</C>,
                            'Components, the hook, and everything in the session entry',
                            'Browser, webview',
                        ],
                        [
                            <C key="i">baukasten-ui/agent/session</C>,
                            'Sessions, the relay and adapters, without React',
                            'Anywhere',
                        ],
                        [
                            <C key="i">baukasten-ui/agent/acp</C>,
                            'Agents that speak the Agent Client Protocol',
                            'Anywhere',
                        ],
                        [
                            <C key="i">baukasten-ui/agent/acp/node</C>,
                            'Starting an ACP agent as a child process',
                            'Node.js',
                        ],
                        [
                            <C key="i">baukasten-ui/agent/mcp</C>,
                            'Showing MCP tools, results and forms',
                            'Anywhere',
                        ],
                        [
                            <C key="i">baukasten-ui/agent/testing</C>,
                            'A scripted agent for demos and tests',
                            'Anywhere',
                        ],
                    ]}
                />
            </Section>

            <Section title="Next">
                <P>
                    Start with <A href="/agent/tutorials/chat-panel">Build a Chat Panel</A>, then
                    connect an agent from <A href="/agent/tutorials/web-server">a web server</A>,{' '}
                    <A href="/agent/tutorials/vscode-extension">a VS Code extension</A>, or{' '}
                    <A href="/agent/tutorials/your-own-agent">bring your own</A>.{' '}
                    <A href="/agent/components">Agent Components</A> has a small example of each
                    part.
                </P>
            </Section>
        </PageLayout>
    );
}
