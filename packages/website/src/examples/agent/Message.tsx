'use client';

import { Message } from 'baukasten-ui/agent';

export default function Example() {
    return (
        <div style={{ display: 'grid', gap: 'var(--bk-gap-md)', width: '100%' }}>
            <Message
                entry={{
                    id: '1',
                    kind: 'message',
                    role: 'user',
                    text: 'Deploy it.',
                    streaming: false,
                    delivery: 'failed',
                    error: 'No connection to the agent.',
                }}
                onRetry={(id) => console.log('send again', id)}
            />
            <Message
                entry={{
                    id: '2',
                    kind: 'message',
                    role: 'agent',
                    text: 'Done. The **staging** site is live.',
                    streaming: false,
                }}
            />
        </div>
    );
}
