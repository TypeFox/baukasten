'use client';

import { useState } from 'react';
import { ProtocolLog, serverId } from 'baukasten-ui/agent';

const files = serverId('files');

export default function Example() {
    const [filter, setFilter] = useState('');

    return (
        <div style={{ display: 'flex', height: 200, width: '100%' }}>
            <ProtocolLog
                messages={[
                    { id: '1', direction: 'outgoing', method: 'tools/list', serverId: files },
                    {
                        id: '2',
                        direction: 'incoming',
                        method: 'response',
                        serverId: files,
                        durationMs: 28,
                    },
                ]}
                filter={filter}
                onFilterChange={setFilter}
            />
        </div>
    );
}
