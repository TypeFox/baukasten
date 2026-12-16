'use client';

import { useState } from 'react';
import { SessionChanges, type SessionChange } from 'baukasten-ui/agent';

export default function Example() {
    const [changes, setChanges] = useState<readonly SessionChange[]>([
        { path: 'src/config.ts', original: 'const port = 1;', modified: 'const port = 3000;' },
        { path: 'README.md', original: '', modified: 'Set PORT to change the port.' },
    ]);

    return (
        <SessionChanges
            changes={changes}
            onDecide={(path, decision) =>
                setChanges((all) =>
                    all.map((change) => (change.path === path ? { ...change, decision } : change)),
                )
            }
            style={{ width: '100%' }}
        />
    );
}
