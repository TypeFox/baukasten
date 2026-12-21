import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '../../components/Button';
import { Text } from '../../components/Typography';
import { defaultRenderers } from '../../agent/components/defaultRenderers';
import { Transcript } from '../../agent/components/Transcript';
import { mergeRenderers } from '../../agent/renderers';
import type { TranscriptEntry } from '../../agent/types';
import type { ShowWidgetInput, ShowWidgetResult, WidgetHub } from '../createWidgetHub';
import { createMockWidgetHub, type MockRenderer } from '../testing';
import { isWidgetEntry, widgetEntryRenderer } from '../transcript';
import { useWidgetHubState } from '../widgetContext';
import { WidgetProvider } from '../WidgetProvider';
import {
    BARS,
    BROKEN,
    CHECKLIST,
    FLAKY,
    SLOW,
    STORY_LIBRARIES,
    ZOOMABLE,
    storyLibraries,
    storyRuntimeUrl,
} from './storyRenderers';
import { WidgetFrame, type WidgetFrameProps } from './WidgetFrame';

/** Once for every story: each loader is fetched once, then posted into every frame. */
const LIBRARIES = storyLibraries();

const SALES = {
    title: 'Quarterly sales',
    bars: [
        { label: 'Q1', value: 120 },
        { label: 'Q2', value: 180 },
        { label: 'Q3', value: 90 },
        { label: 'Q4', value: 210 },
    ],
};

const RELEASE = { items: ['Changelog', 'Version bump', 'Tag', 'Release notes', 'Announce'] };

const stack: React.CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    gap: 'var(--bk-gap-md)',
    maxWidth: 560,
};

/** A hub with the stories' renderers, which shows `widgets` once, as an agent would. */
function useStoryHub(
    renderers: readonly MockRenderer[],
    widgets: readonly ShowWidgetInput[],
    onShown?: (result: ShowWidgetResult, index: number) => void,
): WidgetHub {
    const hub = useMemo(
        () =>
            createMockWidgetHub({
                renderers: [...renderers],
                libraries: STORY_LIBRARIES,
                limits: { firstRenderTimeoutMs: 60_000 },
            }),
        // One hub per story: the renderers are constants.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [],
    );
    const shown = useRef(false);
    useEffect(() => {
        if (shown.current) return;
        shown.current = true;
        widgets.forEach((widget, index) => {
            void hub.show(widget).then((result) => onShown?.(result, index));
        });
    }, [hub, widgets, onShown]);
    return hub;
}

/** Every widget the hub shows, one frame each. */
const Frames: React.FC<{ hub: WidgetHub; frame?: Partial<WidgetFrameProps> }> = ({
    hub,
    frame,
}) => {
    const { widgets } = useWidgetHubState(hub);
    return (
        <>
            {widgets.map((widget) => (
                <WidgetFrame key={widget.id} {...frame} widgetId={widget.id} />
            ))}
        </>
    );
};

const meta = {
    title: 'Widgets/WidgetFrame',
    component: WidgetFrame,
    tags: ['autodocs'],
    parameters: {
        docs: {
            description: {
                component:
                    'One agent widget: a sandboxed frame on the runtime’s origin, running a renderer the agent wrote, at the height of what it draws. Needs a `WidgetProvider` with the hub, the runtime’s URL and the view’s libraries. These stories run the real runtime from Storybook (`npm run build:widget-assets`), on `127.0.0.1` when Storybook is on `localhost`.',
            },
        },
    },
    argTypes: {
        widgetId: { control: false, description: 'The widget, by the id `show_widget` gave it' },
        maxHeight: {
            control: { type: 'number', min: 80, step: 20 },
            description: 'The tallest it grows inline before scrolling inside',
            table: { defaultValue: { summary: "the provider's, 480" } },
        },
        onRendererChange: {
            control: 'inline-radio',
            options: ['keep', 'notify', 'reload'],
            description:
                'When the renderer is saved again: keep what is on screen, offer a reload, or reload at once',
            table: { defaultValue: { summary: 'keep' } },
        },
        reloadState: {
            control: 'inline-radio',
            options: ['keep', 'discard'],
            description: 'Whether a reload keeps what the widget saved with `ctx.setState`',
            table: { defaultValue: { summary: 'keep' } },
        },
        displayMode: {
            control: false,
            description:
                'Inline in the page, or filling it; the provider opens full screen in a modal',
            table: { defaultValue: { summary: 'inline' } },
        },
        label: {
            control: 'text',
            description: "The frame's accessible name",
            table: { defaultValue: { summary: "the widget's title" } },
        },
        onFocusChange: { description: 'Focus entered or left the widget' },
    },
} satisfies Meta<typeof WidgetFrame>;

export default meta;
type Story = StoryObj<typeof meta>;

const InteractiveDemo: React.FC<Partial<WidgetFrameProps>> = (args) => {
    const hub = useStoryHub(
        [BARS],
        [{ renderer: 'bar-chart', data: SALES, title: 'Quarterly sales' }],
    );
    return (
        <WidgetProvider hub={hub} runtimeUrl={storyRuntimeUrl()} libraries={LIBRARIES}>
            <div style={stack}>
                <Frames hub={hub} frame={args} />
            </div>
        </WidgetProvider>
    );
};

/**
 * Interactive playground.
 */
export const Interactive: Story = {
    args: { widgetId: '', maxHeight: 480, onRendererChange: 'keep', reloadState: 'keep' },
    render: (args) => <InteractiveDemo {...args} />,
    parameters: {
        docs: {
            description: {
                story: 'A bar chart an agent showed with `show_widget`. Click a bar: the selection is the widget’s view state, and its context rides on the next prompt. Lower `maxHeight` below the chart’s height and it scrolls inside.',
            },
        },
    },
};

const KindsDemo: React.FC = () => {
    const hub = useStoryHub(
        [BARS, CHECKLIST],
        [
            { renderer: 'bar-chart', data: SALES, title: 'A dom renderer' },
            { renderer: 'checklist', data: RELEASE, title: 'A react renderer' },
        ],
    );
    return (
        <WidgetProvider hub={hub} runtimeUrl={storyRuntimeUrl()} libraries={LIBRARIES}>
            <div style={stack}>
                <Frames hub={hub} />
            </div>
        </WidgetProvider>
    );
};

/**
 * The two kinds of renderer.
 */
export const Kinds: Story = {
    args: { widgetId: '' },
    render: () => <KindsDemo />,
    parameters: {
        docs: {
            description: {
                story: 'A `dom` renderer draws into an element with `render(element, data, ctx)`, and takes new data in `update`. A `react` renderer is a component taking `{ data, ctx }`, mounted with the application’s own React, which the view posts into the frame.',
            },
        },
    },
};

const StatesDemo: React.FC = () => {
    const hub = useStoryHub(
        [SLOW, BROKEN, FLAKY, BARS],
        [
            { renderer: 'slow', title: 'Still drawing' },
            { renderer: 'broken', data: {}, title: 'Broken' },
            { renderer: 'flaky', title: 'Failed later' },
            { renderer: 'bar-chart', data: SALES, title: 'Weekly report' },
        ],
        (result, index) => {
            if (index === 3) hub.close(result.widgetId);
        },
    );
    return (
        <WidgetProvider hub={hub} runtimeUrl={storyRuntimeUrl()} libraries={LIBRARIES}>
            <div style={stack}>
                <Frames hub={hub} />
            </div>
        </WidgetProvider>
    );
};

/**
 * Waiting, failed, failing, closed.
 */
export const States: Story = {
    args: { widgetId: '' },
    render: () => <StatesDemo />,
    parameters: {
        docs: {
            description: {
                story: 'A spinner until the renderer has drawn. A first render that throws shows what failed and on which line — the agent was told the same, as `show_widget`’s error. An error after that leaves the widget up, with the error below it, queued for the agent’s next turn. A closed widget lets its renderer clean up and leaves a line in its place.',
            },
        },
    },
};

const RECOLORED = BARS.code.split('var(--bk-color-primary)').join('var(--bk-color-success)');

const RendererChangeDemo: React.FC = () => {
    const hub = useStoryHub(
        [BARS],
        [
            { renderer: 'bar-chart', data: { ...SALES, title: 'keep' }, title: 'keep' },
            { renderer: 'bar-chart', data: { ...SALES, title: 'notify' }, title: 'notify' },
            { renderer: 'bar-chart', data: { ...SALES, title: 'reload' }, title: 'reload' },
        ],
    );
    const { widgets } = useWidgetHubState(hub);
    const [version, setVersion] = useState(1);
    const save = async () => {
        await hub.saveRenderer({
            id: 'bar-chart',
            description: BARS.description ?? '',
            kind: 'dom',
            source: version % 2 === 1 ? RECOLORED : BARS.code,
        });
        setVersion(version + 1);
    };
    const policies = ['keep', 'notify', 'reload'] as const;
    return (
        <WidgetProvider hub={hub} runtimeUrl={storyRuntimeUrl()} libraries={LIBRARIES}>
            <div style={stack}>
                <div>
                    <Button onClick={() => void save()}>
                        Save version {version + 1} of the renderer
                    </Button>
                </div>
                {widgets.map((widget, index) => (
                    <WidgetFrame
                        key={widget.id}
                        widgetId={widget.id}
                        onRendererChange={policies[index]}
                    />
                ))}
            </div>
        </WidgetProvider>
    );
};

/**
 * What a frame does when its renderer is saved again.
 */
export const RendererChange: Story = {
    args: { widgetId: '' },
    render: () => <RendererChangeDemo />,
    parameters: {
        docs: {
            description: {
                story: 'The store always serves the latest version; each frame decides what to do with it. `keep` leaves what the user is looking at alone — the default, right for a chat. `notify` offers a reload. `reload` takes it at once. Either reload keeps the selection the widget saved, unless `reloadState="discard"`.',
            },
        },
    },
};

const AwaitDemo: React.FC = () => {
    const [result, setResult] = useState<ShowWidgetResult>();
    const hub = useStoryHub(
        [CHECKLIST],
        [{ renderer: 'checklist', data: RELEASE, title: 'Release checklist', await: true }],
        setResult,
    );
    return (
        <WidgetProvider hub={hub} runtimeUrl={storyRuntimeUrl()} libraries={LIBRARIES}>
            <div style={stack}>
                <Frames hub={hub} />
                <Text size="sm">
                    {result
                        ? `show_widget returned: ${JSON.stringify(result.result)}`
                        : 'show_widget is waiting for the submit…'}
                </Text>
            </div>
        </WidgetProvider>
    );
};

/**
 * A form the agent waits for.
 */
export const AwaitingASubmit: Story = {
    args: { widgetId: '' },
    render: () => <AwaitDemo />,
    parameters: {
        docs: {
            description: {
                story: '`show_widget({ …, await: true })` holds the agent’s call open until the widget calls `ctx.submit(result)`; the result is what the call returns. Had the call ended first, the submit would have arrived as a follow-up prompt instead.',
            },
        },
    },
};

const FullScreenDemo: React.FC = () => {
    const hub = useStoryHub(
        [ZOOMABLE],
        [
            {
                renderer: 'zoomable',
                title: 'Architecture notes',
                data: {
                    text: 'The hub holds every widget beside the agent; views follow it through the relay, and each frame runs one renderer on the runtime’s origin.',
                },
            },
        ],
    );
    return (
        <WidgetProvider hub={hub} runtimeUrl={storyRuntimeUrl()} libraries={LIBRARIES}>
            <div style={stack}>
                <Frames hub={hub} />
            </div>
        </WidgetProvider>
    );
};

/**
 * A widget that asks for the whole screen.
 */
export const FullScreen: Story = {
    args: { widgetId: '' },
    render: () => <FullScreenDemo />,
    parameters: {
        docs: {
            description: {
                story: '`ctx.requestDisplayMode("fullscreen")` opens the widget in a modal by default; `WidgetProvider`’s `onDisplayMode` can show it elsewhere instead, such as an editor tab. The modal runs a second frame of the same widget, from the state it saved, and the inline one says where it went.',
            },
        },
    },
};

const renderers = mergeRenderers(defaultRenderers(), {
    custom: { widget: widgetEntryRenderer() },
});

const TranscriptDemo: React.FC = () => {
    const hub = useStoryHub(
        [BARS],
        [{ renderer: 'bar-chart', data: SALES, title: 'Quarterly sales' }],
    );
    const { widgets } = useWidgetHubState(hub);
    const entries: TranscriptEntry[] = [
        {
            id: 'u1',
            kind: 'message',
            role: 'user',
            text: 'How did sales go this year?',
            streaming: false,
            delivery: 'sent',
        },
        {
            id: 'a1',
            kind: 'message',
            role: 'agent',
            text: 'Here they are by quarter. Q3 dipped; click a bar to ask about it.',
            streaming: false,
        },
        ...widgets.map((widget) => ({
            id: `c:${widget.id}`,
            kind: 'widget',
            data: { widgetId: widget.id },
        })),
    ];
    return (
        <WidgetProvider hub={hub} runtimeUrl={storyRuntimeUrl()} libraries={LIBRARIES}>
            <div
                style={{ height: 480, display: 'flex', border: '1px solid var(--bk-color-border)' }}
            >
                <Transcript entries={entries} renderers={renderers} keepMounted={isWidgetEntry} />
            </div>
        </WidgetProvider>
    );
};

/**
 * In a conversation.
 */
export const InATranscript: Story = {
    args: { widgetId: '' },
    render: () => <TranscriptDemo />,
    parameters: {
        docs: {
            description: {
                story: '`attachWidgetHub` gives every widget the agent shows a `widget` entry; `widgetEntryRenderer()` draws it. `keepMounted={isWidgetEntry}` keeps widgets loaded while a long conversation’s windowing unmounts the rows around them.',
            },
        },
    },
};

const ShowcaseDemo: React.FC = () => {
    const hub = useStoryHub(
        [BARS, CHECKLIST, ZOOMABLE, FLAKY],
        [
            { renderer: 'bar-chart', data: SALES, title: 'Quarterly sales' },
            { renderer: 'checklist', data: RELEASE, title: 'Release checklist' },
            {
                renderer: 'zoomable',
                data: { text: 'Widgets follow the host’s theme: switch it in the toolbar.' },
                title: 'Theme',
            },
            { renderer: 'flaky', title: 'Forecast' },
        ],
    );
    return (
        <WidgetProvider hub={hub} runtimeUrl={storyRuntimeUrl()} libraries={LIBRARIES}>
            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
                    gap: 'var(--bk-gap-lg)',
                    padding: 'var(--bk-padding-lg)',
                    alignItems: 'start',
                }}
            >
                <Frames hub={hub} />
            </div>
        </WidgetProvider>
    );
};

/**
 * Comprehensive overview.
 */
export const Showcase: Story = {
    args: { widgetId: '' },
    render: () => <ShowcaseDemo />,
    parameters: {
        layout: 'fullscreen',
        docs: {
            description: {
                story: 'A cockpit of widgets: a chart, a React form, a note that can go full screen, and one that failed after rendering. Each runs in its own sandboxed frame, styled with the host’s tokens.',
            },
        },
    },
};
