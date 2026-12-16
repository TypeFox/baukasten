'use client';

import { Plan } from 'baukasten-ui/agent';

export default function Example() {
    return (
        <Plan
            entry={{
                id: '1',
                kind: 'plan',
                items: [
                    { id: 'a', text: 'Read the uploader', status: 'done' },
                    { id: 'b', text: 'Add a retry', status: 'active' },
                    { id: 'c', text: 'Run the tests', status: 'pending' },
                ],
            }}
            style={{ width: '100%' }}
        />
    );
}
