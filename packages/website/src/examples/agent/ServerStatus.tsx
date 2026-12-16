'use client';

import { ServerList, serverId } from 'baukasten-ui/agent';

export default function Example() {
    return (
        <ServerList
            servers={[
                { id: serverId('files'), name: 'Files', health: 'ok' },
                {
                    id: serverId('issues'),
                    name: 'Issues',
                    health: 'unreachable',
                    statusMessage: 'Connection refused.',
                },
            ]}
            onRefresh={(id) => console.log('refresh', id)}
            style={{ width: '100%' }}
        />
    );
}
