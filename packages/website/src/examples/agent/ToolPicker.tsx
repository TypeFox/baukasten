'use client';

import { useState } from 'react';
import { ToolPicker, serverId } from 'baukasten-ui/agent';

const files = serverId('files');

export default function Example() {
    const [enabled, setEnabled] = useState<Readonly<Record<string, readonly string[]>>>({
        [files]: ['read_file'],
    });

    return (
        <ToolPicker
            servers={[{ id: files, name: 'Files', health: 'ok' }]}
            tools={[
                { serverId: files, name: 'read_file', title: 'Read a file', tokens: 220 },
                { serverId: files, name: 'write_file', title: 'Write a file', tokens: 310 },
            ]}
            enabled={enabled}
            onChange={setEnabled}
            style={{ width: '100%' }}
        />
    );
}
