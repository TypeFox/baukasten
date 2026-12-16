import type { ComponentType } from 'react';
import PageLayout from '@/components/PageLayout';
import { Showcase } from '@/components/ComponentShowcase';
import { C, P, Section, StorybookLink } from '@/components/Doc';
import { readExample } from '@/lib/readExample';
import Approval from '@/examples/agent/Approval';
import Attachment from '@/examples/agent/Attachment';
import DiffView from '@/examples/agent/DiffView';
import InputRequired from '@/examples/agent/InputRequired';
import Markdown from '@/examples/agent/Markdown';
import Message from '@/examples/agent/Message';
import Plan from '@/examples/agent/Plan';
import PromptEditor from '@/examples/agent/PromptEditor';
import ProtocolLog from '@/examples/agent/ProtocolLog';
import ResourcePreview from '@/examples/agent/ResourcePreview';
import ServerStatus from '@/examples/agent/ServerStatus';
import SessionChanges from '@/examples/agent/SessionChanges';
import StreamingText from '@/examples/agent/StreamingText';
import ThoughtBlock from '@/examples/agent/ThoughtBlock';
import ToolCall from '@/examples/agent/ToolCall';
import ToolPicker from '@/examples/agent/ToolPicker';
import Transcript from '@/examples/agent/Transcript';
import UsageMeter from '@/examples/agent/UsageMeter';

interface Documented {
    readonly name: string;
    readonly description: string;
    /** The file in `src/examples/agent`, shown and run. */
    readonly file: string;
    readonly Example: ComponentType;
    readonly storybook: string;
}

const groups: readonly { readonly title: string; readonly items: readonly Documented[] }[] = [
    {
        title: 'The conversation',
        items: [
            {
                name: 'Transcript',
                description:
                    'The scrolling conversation. Follows new output until the reader scrolls up, and stays fast when it gets long. defaultRenderers draws messages, thoughts, plans and tool calls.',
                file: 'Transcript',
                Example: Transcript,
                storybook: 'agent-transcript',
            },
            {
                name: 'Message',
                description:
                    'What the user or the agent said, with a retry when sending it failed.',
                file: 'Message',
                Example: Message,
                storybook: 'agent-message',
            },
            {
                name: 'ToolCall',
                description:
                    'One tool call: what it acts on, its status, its latest output, and why it failed.',
                file: 'ToolCall',
                Example: ToolCall,
                storybook: 'agent-toolcall',
            },
            {
                name: 'ThoughtBlock',
                description: 'The agent’s reasoning, collapsed once it is over.',
                file: 'ThoughtBlock',
                Example: ThoughtBlock,
                storybook: 'agent-thoughtblock',
            },
            {
                name: 'Plan',
                description: 'The agent’s to-do list, updated in place as it works.',
                file: 'Plan',
                Example: Plan,
                storybook: 'agent-plan',
            },
            {
                name: 'Markdown',
                description:
                    'Markdown that can be drawn while it is still arriving. MarkdownProvider swaps in your own renderer or highlighter.',
                file: 'Markdown',
                Example: Markdown,
                storybook: 'agent-markdown',
            },
            {
                name: 'StreamingText',
                description: 'Plain text with a caret while it streams.',
                file: 'StreamingText',
                Example: StreamingText,
                storybook: 'agent-streamingtext',
            },
        ],
    },
    {
        title: 'Asking the user',
        items: [
            {
                name: 'Approval',
                description:
                    'Asks before the agent acts. Answered by mouse or keyboard, once, and then shows what was decided.',
                file: 'Approval',
                Example: Approval,
                storybook: 'agent-approval',
            },
            {
                name: 'InputRequired',
                description:
                    'A form from a JSON schema, or consent to open an address, when the agent needs something from the user.',
                file: 'InputRequired',
                Example: InputRequired,
                storybook: 'agent-inputrequired',
            },
            {
                name: 'DiffView',
                description:
                    'What an edit changes, in one column or two. DiffReview adds the buttons to accept or reject it.',
                file: 'DiffView',
                Example: DiffView,
                storybook: 'agent-diffview',
            },
            {
                name: 'SessionChanges',
                description: 'Every file the session changed, to keep or reject one by one.',
                file: 'SessionChanges',
                Example: SessionChanges,
                storybook: 'agent-sessionchanges',
            },
        ],
    },
    {
        title: 'Writing a prompt',
        items: [
            {
                name: 'PromptEditor and Composer',
                description:
                    'A text field with @ mentions and / commands that stay whole, in a box whose one button sends or stops.',
                file: 'PromptEditor',
                Example: PromptEditor,
                storybook: 'agent-prompteditor',
            },
            {
                name: 'Attachment',
                description:
                    'Files sent along with a prompt. useAttachments handles paste and drop.',
                file: 'Attachment',
                Example: Attachment,
                storybook: 'agent-attachment',
            },
        ],
    },
    {
        title: 'Around the session',
        items: [
            {
                name: 'UsageMeter',
                description: 'How full the context window is, and what tools cost before you type.',
                file: 'UsageMeter',
                Example: UsageMeter,
                storybook: 'agent-usagemeter',
            },
            {
                name: 'ServerStatus',
                description: 'The state of MCP servers, the broken ones first.',
                file: 'ServerStatus',
                Example: ServerStatus,
                storybook: 'agent-serverstatus',
            },
            {
                name: 'ToolPicker',
                description: 'Turns tools on and off by server, showing what each costs.',
                file: 'ToolPicker',
                Example: ToolPicker,
                storybook: 'agent-toolpicker',
            },
            {
                name: 'ResourcePreview',
                description: 'The contents of an MCP resource.',
                file: 'ResourcePreview',
                Example: ResourcePreview,
                storybook: 'agent-resourcepreview',
            },
            {
                name: 'ProtocolLog',
                description: 'Protocol traffic for debugging, with secrets redacted.',
                file: 'ProtocolLog',
                Example: ProtocolLog,
                storybook: 'agent-protocollog',
            },
        ],
    },
];

export default function AgentComponentsPage() {
    return (
        <PageLayout
            title="Agent Components"
            description="What is in baukasten-ui/agent, with a small example of each. Storybook has every prop and state."
        >
            <P>
                The examples pass data by hand to show one component at a time. In an app it comes
                from <C>useAgentSession</C>.
            </P>
            {groups.map(({ title, items }) => (
                <Section key={title} title={title}>
                    {items.map(({ name, description, file, Example, storybook }) => (
                        <Showcase
                            key={name}
                            title={name}
                            level={3}
                            description={description}
                            preview={<Example />}
                            code={readExample(`agent/${file}.tsx`)}
                            footer={
                                <StorybookLink id={storybook}>{name} in Storybook</StorybookLink>
                            }
                        />
                    ))}
                </Section>
            ))}
        </PageLayout>
    );
}
