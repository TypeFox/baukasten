'use client';

import { ResourcePreview } from 'baukasten-ui/agent';

export default function Example() {
    return (
        <ResourcePreview
            resource={{ uri: 'file:///app/config.json', mimeType: 'application/json' }}
            contents={[{ mimeType: 'application/json', text: '{ "port": 3000 }' }]}
            style={{ width: '100%' }}
        />
    );
}
