'use client';

import { useState } from 'react';
import {
    Composer,
    PromptEditor,
    mentionTrigger,
    type MentionSource,
    type PromptValue,
} from 'baukasten-ui/agent';

const FILES = ['src/config.ts', 'src/server.ts', 'README.md'];

const files: MentionSource = {
    search: async ({ query }) => ({
        items: FILES.filter((file) => file.includes(query)).map((file) => ({
            id: file,
            kind: 'file',
            label: file,
        })),
    }),
};
const triggers = [mentionTrigger(files)];

export default function Example() {
    const [value, setValue] = useState<PromptValue>([]);
    const send = () => setValue([]);

    return (
        <Composer value={value} onSend={send} style={{ width: '100%' }}>
            <PromptEditor
                value={value}
                onChange={setValue}
                onSubmit={send}
                triggers={triggers}
                placeholder="Type @ to mention a file"
            />
        </Composer>
    );
}
