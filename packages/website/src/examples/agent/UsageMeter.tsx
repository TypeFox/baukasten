'use client';

import { UsageMeter } from 'baukasten-ui/agent';

export default function Example() {
    return (
        <UsageMeter
            usage={{ used: 148_000, total: 200_000, toolCount: 23, toolTokens: 9_400 }}
            showTools
            style={{ width: '100%' }}
        />
    );
}
