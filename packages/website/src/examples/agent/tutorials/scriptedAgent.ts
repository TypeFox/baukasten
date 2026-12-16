import { createMockConnection } from 'baukasten-ui/agent/testing';

/** Plays the same steps for every prompt, and waits for your answer. */
export const scriptedAgent = createMockConnection({
    agent: 'Helper',
    reply: [
        { kind: 'thought', text: 'The port is read from the environment, as text.' },
        { kind: 'tool', title: 'Read', toolKind: 'read', target: 'src/config.ts' },
        {
            kind: 'approval',
            request: {
                id: 'edit',
                title: 'Edit src/config.ts?',
                options: [
                    { id: 'yes', label: 'Allow', outcome: 'allow', scope: 'once' },
                    { id: 'no', label: 'Deny', outcome: 'deny', scope: 'once' },
                ],
            },
        },
        { kind: 'message', text: 'Done. `PORT` is a **number** now.' },
    ],
});
