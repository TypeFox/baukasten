'use client';

import PageLayout from '@/components/PageLayout';
import { Showcase, Variant, VariantGrid, PropDefinition } from '@/components/ComponentShowcase';
import { IconButton } from 'baukasten-ui/core';

const iconButtonProps: PropDefinition[] = [
    {
        name: 'icon',
        type: 'CodiconName | React.ReactElement',
        required: true,
        description: 'A codicon name, or an element for anything else',
    },
    {
        name: 'aria-label',
        type: 'string',
        description:
            'What the button does. Always give one: the icon says nothing to a screen reader',
    },
    {
        name: 'variant',
        type: '"primary" | "secondary" | "ghost" | "link"',
        default: '"primary"',
        description: 'Visual style of the button',
    },
    {
        name: 'size',
        type: '"xs" | "sm" | "md" | "lg" | "xl"',
        default: '"md"',
        description: 'Size of the button, the same height as a Button of that size',
    },
    {
        name: 'outline',
        type: 'boolean',
        default: 'false',
        description: 'Whether to draw only the outline',
    },
];

export default function IconButtonPage() {
    return (
        <PageLayout
            title="IconButton"
            description="A square button with only an icon, as tall as a Button of the same size."
        >
            <Showcase
                title="Basic Usage"
                preview={<IconButton icon="refresh" aria-label="Refresh" />}
                code={`import { IconButton } from 'baukasten-ui/core';

function App() {
  return <IconButton icon="refresh" aria-label="Refresh" onClick={refresh} />;
}`}
            />

            <Showcase
                title="Variants"
                preview={
                    <VariantGrid>
                        {(['primary', 'secondary', 'ghost', 'link'] as const).map((variant) => (
                            <Variant key={variant} label={variant}>
                                <IconButton icon="edit" aria-label="Edit" variant={variant} />
                            </Variant>
                        ))}
                    </VariantGrid>
                }
                code={`<IconButton icon="edit" aria-label="Edit" variant="primary" />
<IconButton icon="edit" aria-label="Edit" variant="secondary" />
<IconButton icon="edit" aria-label="Edit" variant="ghost" />
<IconButton icon="edit" aria-label="Edit" variant="link" />`}
                props={iconButtonProps}
            />
        </PageLayout>
    );
}
