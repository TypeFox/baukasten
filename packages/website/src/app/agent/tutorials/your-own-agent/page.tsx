import PageLayout from '@/components/PageLayout';
import CodeBlock from '@/components/CodeBlock';
import { A, C, File, P, Rows, Section } from '@/components/Doc';
import { MyAgentApp } from '@/examples/agent/tutorials/MyAgentApp';
import { readExample } from '@/lib/readExample';

export default function YourOwnAgentTutorial() {
    return (
        <PageLayout
            title="Bring Your Own Agent"
            description="Connect an agent that does not speak ACP by writing one function."
        >
            <Section title="The smallest adapter">
                <P>
                    Give <C>createAgentConnection</C> a <C>prompt</C> function: send the prompt,
                    report what comes back, return when the turn is over. This one runs here, in the{' '}
                    <C>Chat</C> from <A href="/agent/tutorials/chat-panel">Build a Chat Panel</A>.
                </P>
                <div
                    style={{
                        border: '1px solid var(--bk-color-border)',
                        borderRadius: 'var(--bk-radius-md)',
                        overflow: 'hidden',
                        maxWidth: 640,
                        marginBottom: 'var(--bk-spacing-4)',
                    }}
                >
                    <MyAgentApp />
                </div>
                <File name="myAgent.ts" code={readExample('agent/tutorials/myAgent.ts')} />
                <P>One turn at a time, Stop, failures and late answers are handled for you.</P>
            </Section>

            <Section title="What a turn can do">
                <Rows
                    head={['To', 'Use']}
                    rows={[
                        [
                            'Stream text',
                            <C key="u">{`turn.report({ type: 'agent/message-chunk', text })`}</C>,
                        ],
                        [
                            'Stream reasoning',
                            <C key="u">{`turn.report({ type: 'agent/thought-chunk', text })`}</C>,
                        ],
                        [
                            'Show a tool call',
                            <C key="u">{`turn.report({ type: 'agent/tool-call', tool })`}</C>,
                        ],
                        [
                            'Update it',
                            <C key="u">{`turn.report({ type: 'agent/tool-update', correlationId, patch })`}</C>,
                        ],
                        ['Ask for permission', <C key="u">await turn.requestApproval(request)</C>],
                        ['Ask for input', <C key="u">await turn.requestInput(request)</C>],
                        ['Know when to stop', <C key="u">turn.signal</C>],
                        ['Fail', 'Throw an error. Its message is shown to the user.'],
                    ]}
                />
                <P>
                    A request resolves with <C>undefined</C> when nobody will answer it, because the
                    user pressed Stop.
                </P>
            </Section>

            <Section title="A complete example">
                <P>
                    An adapter for an agent SDK: text, tool calls, approvals, Stop, and a
                    conversation that goes on from one prompt to the next. This one is for the
                    Claude Agent SDK. For another SDK, the messages have other names and the shape
                    stays the same.
                </P>
                <CodeBlock code="npm install @anthropic-ai/claude-agent-sdk" language="bash" />
                <File
                    name="sdkConnection.ts"
                    code={readExample('agent/tutorials/sdkConnection.ts')}
                />
                <P>
                    It runs in Node.js. In the server from{' '}
                    <A href="/agent/tutorials/web-server">Connect an Agent from a Web Server</A>,
                    replace <C>createAcpAgent</C> with it and drop the calls to <C>agent.start</C>{' '}
                    and <C>agent.stop</C>:
                </P>
                <CodeBlock
                    code={`import { createSdkConnection } from './sdkConnection.ts';

const session = createAgentSession(createSdkConnection(process.cwd()));`}
                    language="ts"
                />
            </Section>

            <Section title="Good to know">
                <P>
                    <strong>Use ACP if the agent speaks it.</strong> It needs{' '}
                    <A href="/agent/tutorials/web-server">no adapter</A>. An SDK is for what ACP
                    cannot carry, such as hooks or tools that run in your own process.
                </P>
                <P>
                    <strong>The adapter is yours to keep up to date.</strong> SDKs change often.
                    This one was written against version 0.3.351.
                </P>
                <P>
                    <strong>Questions from the agent</strong> are turned off here with{' '}
                    <C>disallowedTools</C>. To support them, answer the <C>AskUserQuestion</C> tool
                    with <C>turn.requestInput</C>.
                </P>
                <P>
                    <strong>Signing in:</strong> check what the SDK&apos;s provider allows. This one
                    uses your own login on your machine, but a product needs an API key: Anthropic{' '}
                    <A href="https://code.claude.com/docs/en/agent-sdk/overview">does not allow</A>{' '}
                    others to offer claude.ai login without approval.
                </P>
            </Section>
        </PageLayout>
    );
}
