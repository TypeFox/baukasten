'use client';

import { DiffView } from 'baukasten-ui/agent';

export default function Example() {
    return (
        <DiffView
            path="src/config.ts"
            original={'const port = process.env.PORT;\nserve(port);'}
            modified={'const port = Number(process.env.PORT ?? 3000);\nserve(port);'}
            style={{ width: '100%' }}
        />
    );
}
