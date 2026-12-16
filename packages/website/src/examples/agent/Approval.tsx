'use client';

import { useState } from 'react';
import { Approval, type ApprovalDecision } from 'baukasten-ui/agent';

export default function Example() {
    const [decision, setDecision] = useState<ApprovalDecision>();

    return (
        <Approval
            entry={{
                id: '1',
                kind: 'approval',
                request: {
                    id: 'run-tests',
                    title: 'Run the tests?',
                    toolName: 'npm test',
                    options: [
                        { id: 'yes', label: 'Allow', outcome: 'allow', scope: 'once' },
                        { id: 'no', label: 'Deny', outcome: 'deny', scope: 'once' },
                    ],
                },
                decision,
            }}
            onDecide={setDecision}
            style={{ width: '100%' }}
        />
    );
}
