'use client';

import { ThoughtBlock } from 'baukasten-ui/agent';

export default function Example() {
    return (
        <ThoughtBlock
            entry={{
                id: '1',
                kind: 'thought',
                text: 'Every caller passes one argument, so a second, optional one is safe.',
                streaming: false,
                durationMs: 3200,
            }}
            style={{ width: '100%' }}
        />
    );
}
