import { File as NodeFile } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { AGENT_RELAY, AGENT_RELAY_VERSION, type AgentRelayMessage } from '../relay';
import { createChannelPair } from './createChannelPair';

const File = NodeFile as unknown as typeof globalThis.File;

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const hello = {
    relay: AGENT_RELAY,
    version: AGENT_RELAY_VERSION,
    kind: 'hello',
    view: 'v',
} as const;

describe('createChannelPair', () => {
    it('delivers a copy, later and in order', async () => {
        const pair = createChannelPair();
        const heard: unknown[] = [];
        pair.host.onMessage((message) => heard.push(message));

        pair.view.send(hello);
        pair.view.send({ ...hello, view: 'w' });
        expect(heard).toEqual([]);
        await settle();

        expect(heard).toEqual([hello, { ...hello, view: 'w' }]);
        expect(heard[0]).not.toBe(hello);
    });

    it('refuses what a transport would not carry as data, saying where', () => {
        const pair = createChannelPair();
        const withFile = {
            ...hello,
            kind: 'request',
            id: 1,
            method: 'prompt',
            params: {
                prompt: [],
                attachments: [{ id: 'a', kind: 'file', name: 'x', file: new File(['x'], 'x') }],
            },
        } as unknown as AgentRelayMessage;

        expect(() => pair.view.send(withFile)).toThrow(
            'message.params.attachments[0].file is a File, not plain data.',
        );
        expect(() => pair.view.send({ ...hello, view: (() => 'v') as unknown as string })).toThrow(
            'message.view is a function, not plain data.',
        );
    });

    it('drops what is sent to an end no one listens on', async () => {
        const pair = createChannelPair();
        pair.host.send({ ...hello, kind: 'closed' } as AgentRelayMessage);
        await settle();

        const heard: unknown[] = [];
        pair.view.onMessage((message) => heard.push(message));
        await settle();
        expect(heard).toEqual([]);
    });
});
