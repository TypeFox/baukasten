'use client';

import { Chat } from './Chat';
import { myAgent } from './myAgent';

export function MyAgentApp() {
    return (
        <div style={{ height: 280 }}>
            <Chat agent={myAgent} />
        </div>
    );
}
