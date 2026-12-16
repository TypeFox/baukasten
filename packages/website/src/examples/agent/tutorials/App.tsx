'use client';

import { Chat } from './Chat';
import { scriptedAgent } from './scriptedAgent';

export function App() {
    return (
        <div style={{ height: 440 }}>
            <Chat agent={scriptedAgent} />
        </div>
    );
}
