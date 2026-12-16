'use client';

import { ToolCall } from 'baukasten-ui/agent';

export default function Example() {
    return (
        <div style={{ display: 'grid', gap: 'var(--bk-gap-sm)', width: '100%' }}>
            <ToolCall
                entry={{
                    id: '1',
                    kind: 'tool',
                    tool: {
                        correlationId: 'test',
                        kind: 'execute',
                        title: 'Run',
                        target: 'npm test',
                        status: 'running',
                    },
                }}
                tail="42 of 60 passed"
            />
            <ToolCall
                entry={{
                    id: '2',
                    kind: 'tool',
                    tool: {
                        correlationId: 'search',
                        kind: 'search',
                        title: 'Search',
                        target: 'flushQueue(',
                        status: 'failed',
                        error: { scope: 'execution', message: 'The index is still building.' },
                    },
                }}
            />
        </div>
    );
}
