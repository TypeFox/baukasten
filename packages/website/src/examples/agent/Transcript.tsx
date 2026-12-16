'use client';

import { Transcript, defaultRenderers, type TranscriptEntry } from 'baukasten-ui/agent';

// In an app these come from `useAgentSession(connection).entries`.
const entries: readonly TranscriptEntry[] = [
    { id: '1', kind: 'message', role: 'user', text: 'Why does the build fail?', streaming: false },
    {
        id: '2',
        kind: 'tool',
        tool: {
            correlationId: 'read',
            kind: 'read',
            title: 'Read',
            target: 'src/config.ts',
            status: 'completed',
        },
    },
    {
        id: '3',
        kind: 'message',
        role: 'agent',
        text: '`PORT` is read as a string. Parse it before comparing.',
        streaming: false,
    },
];

export default function Example() {
    return (
        <div style={{ display: 'flex', height: 240, width: '100%' }}>
            <Transcript entries={entries} renderers={defaultRenderers()} />
        </div>
    );
}
