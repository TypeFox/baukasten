'use client';

import { useEffect, useState } from 'react';
import { connectToAgent, type RelayedAgentSession } from 'baukasten-ui/agent';
import { Chat } from './Chat';

export function WebApp() {
    const [session, setSession] = useState<RelayedAgentSession>();

    useEffect(() => {
        const leaving = new AbortController();
        const socket = new WebSocket('ws://localhost:3101');
        socket.addEventListener('open', async () => {
            const connected = await connectToAgent(
                {
                    send: (message) => socket.send(JSON.stringify(message)),
                    onMessage: (listener) => {
                        const read = (event: MessageEvent) => listener(JSON.parse(event.data));
                        socket.addEventListener('message', read);
                        return () => socket.removeEventListener('message', read);
                    },
                },
                { signal: leaving.signal },
            ).catch(() => undefined);
            setSession(connected);
        });
        return () => {
            leaving.abort();
            socket.close();
        };
    }, []);

    if (!session) return <p>Connecting…</p>;
    return (
        <div style={{ height: '100vh' }}>
            <Chat agent={session} />
        </div>
    );
}
