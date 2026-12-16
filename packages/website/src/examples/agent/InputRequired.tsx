'use client';

import { useState } from 'react';
import { Text } from 'baukasten-ui/core';
import { InputRequired, type InputRequest, type InputResponse } from 'baukasten-ui/agent';

const requests: readonly InputRequest[] = [
    {
        key: 'deploy',
        kind: 'form',
        message: 'Where should this go?',
        schema: {
            type: 'object',
            properties: {
                target: { type: 'string', title: 'Target', enum: ['staging', 'production'] },
                notify: { type: 'boolean', title: 'Tell the team', default: true },
            },
            required: ['target'],
        },
    },
];

export default function Example() {
    const [answer, setAnswer] = useState<InputResponse>();

    if (answer) return <Text>You chose to {answer.action}.</Text>;
    return (
        <InputRequired
            requests={requests}
            onComplete={([response]) => setAnswer(response)}
            style={{ width: '100%' }}
        />
    );
}
