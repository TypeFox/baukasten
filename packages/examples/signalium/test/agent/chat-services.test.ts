import type { PromptCommandNode, PromptMentionNode } from 'baukasten-ui/agent/session';
import { describe, expect, test } from 'vitest';
import {
    SIGNALIUM,
    expandSignaliumCommand,
    mentionBlock,
    mentionSource,
    serverSnapshot,
    signaliumCommands,
} from '../../src/extension/chat-services.js';
import { SignaliumTools } from '../../src/tools/signalium-tools.js';

const signalium = () =>
    new SignaliumTools(
        {
            current: async () => undefined,
            read: async () => {
                throw new Error('no files');
            },
            render: async () => {
                throw new Error('no renders');
            },
            play: async () => 'not here',
            stop: async () => {},
        },
        { language: '# Signalium', presets: { techno: 'tempo 128\n' } },
    );

const command = (name: string, args: Record<string, string> = {}): PromptCommandNode => ({
    type: 'command',
    name,
    label: name,
    arguments: args,
    serverId: SIGNALIUM,
});

describe("the chat's services", () => {
    test('lists the Signalium prompts as commands of their own, with completion', async () => {
        const source = signaliumCommands(Promise.resolve(signalium()));
        const { items } = await source.search({ query: 'add' });

        expect(items).toEqual([
            expect.objectContaining({
                name: 'add-module',
                serverId: SIGNALIUM,
                group: 'Signalium',
            }),
        ]);
        await expect(
            source.completeArgument?.('add-module', 'kind', 're', undefined, {}),
        ).resolves.toEqual(['reverb']);
    });

    test('expands a Signalium prompt, keeping what the user typed after it', async () => {
        const expand = expandSignaliumCommand(Promise.resolve(signalium()));

        const text = await expand(command('add-module', { kind: 'reverb' }), [
            { type: 'text', text: ' on the bass' },
        ]);
        expect(text).toMatch(/^Add a reverb to the Signalium patch/);
        expect(text).toMatch(/\n\non the bass$/);
    });

    test("leaves the agent's own commands to the agent", async () => {
        const expand = expandSignaliumCommand(Promise.resolve(signalium()));
        const { serverId: _signalium, ...agents } = command('compact');
        await expect(expand(agents, [])).resolves.toBeUndefined();
    });

    test('says so when a Signalium prompt cannot be expanded without the tools', async () => {
        const expand = expandSignaliumCommand(Promise.resolve(undefined));
        await expect(expand(command('explain-patch'), [])).rejects.toThrow(
            'The Signalium tools are not loaded.',
        );
    });

    test('mentions carry the block they are sent as', async () => {
        const source = mentionSource(Promise.resolve(signalium()));
        const { items } = await source.search({ query: 'techno' });
        const [preset] = items;

        expect(preset).toMatchObject({ kind: 'preset', label: 'techno', group: 'Presets' });
        const pinned: PromptMentionNode = {
            type: 'mention',
            id: preset.id,
            kind: preset.kind,
            label: preset.label,
            data: preset.data,
        };
        expect(mentionBlock(pinned)).toEqual({
            type: 'resource',
            resource: expect.objectContaining({
                uri: 'signalium://presets/techno',
                text: 'tempo 128\n',
            }),
        });
        // Anything else falls through to the adapter's default.
        expect(mentionBlock({ ...pinned, data: { uri: 'file:///x' } })).toBeUndefined();
    });

    describe('the server, as the developer panel shows it', () => {
        test('unreachable when the tools did not load', () => {
            const [server] = serverSnapshot(undefined, undefined).servers;
            expect(server).toMatchObject({ id: SIGNALIUM, health: 'unreachable' });
        });

        test('waiting for an agent, with its tools and resources', () => {
            const snapshot = serverSnapshot(signalium(), undefined);
            expect(snapshot.servers[0]).toMatchObject({
                health: 'unknown',
                statusMessage: 'Offered to the agent when it starts.',
            });
            expect(snapshot.enabled?.[SIGNALIUM]).toContain('validate');
            expect(snapshot.tools?.every((tool) => tool.serverId === SIGNALIUM)).toBe(true);
            expect(snapshot.resources).toContainEqual(
                expect.objectContaining({ uri: 'signalium://presets/techno', serverId: SIGNALIUM }),
            );
        });

        test('in use over HTTP, with the client that connected', () => {
            const [server] = serverSnapshot(signalium(), {
                transport: { transport: 'http', url: 'http://127.0.0.1:4000/mcp' },
                clients: [{ name: 'claude', version: '1.0', protocolVersion: '2025-06-18' }],
            }).servers;
            expect(server).toMatchObject({
                health: 'ok',
                protocolVersion: '2025-06-18',
                expectedProtocolVersion: '2025-06-18',
                statusMessage: 'Over HTTP at http://127.0.0.1:4000/mcp, used by claude 1.0.',
            });
        });
    });
});
