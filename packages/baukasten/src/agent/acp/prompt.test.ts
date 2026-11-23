import { File as NodeFile } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import type { PromptAttachment, PromptValue } from '../types';
import { toAcpPrompt } from './prompt';

function attachment(fields: Partial<PromptAttachment> & { name: string }): PromptAttachment {
    return { id: fields.name, kind: 'file', ...fields };
}

/**
 * jsdom's `File` has no `arrayBuffer`, which every browser and Node have; the
 * mapper reads with it, so the tests build files that can be read.
 */
const File = NodeFile as unknown as typeof globalThis.File;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

describe('toAcpPrompt: text', () => {
    it('sends the prompt as one text block', async () => {
        expect(await toAcpPrompt([{ type: 'text', text: 'Explain this.' }], [])).toEqual([
            { type: 'text', text: 'Explain this.' },
        ]);
    });

    it('writes an agent command as /name and the input that follows it', async () => {
        const value: PromptValue = [
            { type: 'command', name: 'review', label: 'review', arguments: {} },
            { type: 'text', text: ' the last commit' },
        ];

        expect(await toAcpPrompt(value, [])).toEqual([
            { type: 'text', text: '/review the last commit' },
        ]);
    });

    it('lets the application expand a command of its own', async () => {
        const value: PromptValue = [
            { type: 'command', name: 'mine', label: 'mine', arguments: { topic: 'x' } },
            { type: 'text', text: ' and more' },
        ];

        const blocks = await toAcpPrompt(value, [], {
            expandCommand: async (command, rest) =>
                command.name === 'mine'
                    ? `Expanded ${command.arguments.topic}.${rest.length ? ' +rest' : ''}`
                    : undefined,
        });

        expect(blocks).toEqual([{ type: 'text', text: 'Expanded x. +rest' }]);
    });

    it('sends a command the hook declines as ACP does', async () => {
        const value: PromptValue = [
            { type: 'command', name: 'init', label: 'init', arguments: {} },
        ];

        expect(await toAcpPrompt(value, [], { expandCommand: () => undefined })).toEqual([
            { type: 'text', text: '/init' },
        ]);
    });
});

describe('toAcpPrompt: mentions', () => {
    it('sends a mention with a URI as a resource link named by its label', async () => {
        const value: PromptValue = [
            { type: 'text', text: 'Look at ' },
            {
                type: 'mention',
                id: 'm1',
                kind: 'file',
                label: 'main.ts',
                data: { uri: 'file:///w/main.ts', mimeType: 'text/typescript' },
            },
        ];

        expect(await toAcpPrompt(value, [])).toEqual([
            { type: 'text', text: 'Look at main.ts' },
            {
                type: 'resource_link',
                uri: 'file:///w/main.ts',
                name: 'main.ts',
                mimeType: 'text/typescript',
            },
        ]);
    });

    it('embeds a mention that carries its text', async () => {
        const value: PromptValue = [
            {
                type: 'mention',
                id: 'm1',
                kind: 'symbol',
                label: 'foo',
                data: { uri: 'file:///w/a.ts#foo', text: 'function foo() {}' },
            },
        ];

        const [, block] = await toAcpPrompt(value, []);

        expect(block).toEqual({
            type: 'resource',
            resource: { uri: 'file:///w/a.ts#foo', text: 'function foo() {}' },
        });
    });

    it('falls back to an id that is itself a URI', async () => {
        const value: PromptValue = [
            { type: 'mention', id: 'https://example.com/doc', kind: 'url', label: 'the doc' },
        ];

        expect((await toAcpPrompt(value, []))[1]).toEqual({
            type: 'resource_link',
            uri: 'https://example.com/doc',
            name: 'the doc',
        });
    });

    it('sends a mention with nowhere to point only as its label', async () => {
        const value: PromptValue = [
            { type: 'mention', id: 'opaque-1', kind: 'symbol', label: 'Widget' },
        ];

        expect(await toAcpPrompt(value, [])).toEqual([{ type: 'text', text: 'Widget' }]);
    });

    it('sends each mention once, however often it appears', async () => {
        const mention = {
            type: 'mention',
            id: 'm1',
            kind: 'file',
            label: 'a.ts',
            data: { uri: 'file:///a.ts' },
        } as const;

        const blocks = await toAcpPrompt([mention, { type: 'text', text: ' vs ' }, mention], []);

        expect(blocks.filter((block) => block.type === 'resource_link')).toHaveLength(1);
    });

    it('takes the application’s block for a mention when it gives one', async () => {
        const value: PromptValue = [{ type: 'mention', id: 'm1', kind: 'x', label: 'X' }];

        const blocks = await toAcpPrompt(value, [], {
            mention: () => ({ type: 'resource_link', uri: 'app://x', name: 'X' }),
        });

        expect(blocks[1]).toEqual({ type: 'resource_link', uri: 'app://x', name: 'X' });
    });
});

describe('toAcpPrompt: attachments', () => {
    it('embeds a text file under an attachment URI', async () => {
        const file = new File(['hello'], 'notes.md', { type: 'text/markdown' });

        const blocks = await toAcpPrompt(
            [{ type: 'text', text: 'Read this' }],
            [attachment({ name: 'notes.md', file, mimeType: 'text/markdown' })],
        );

        expect(blocks[1]).toEqual({
            type: 'resource',
            resource: { uri: 'attachment:///notes.md', text: 'hello', mimeType: 'text/markdown' },
        });
    });

    it('reads a file with no type as text when it decodes as UTF-8', async () => {
        const file = new File(['signal x = 1'], 'robot.sig');

        const [block] = await toAcpPrompt([], [attachment({ name: 'robot.sig', file })]);

        expect(block).toEqual({
            type: 'resource',
            resource: {
                uri: 'attachment:///robot.sig',
                text: 'signal x = 1',
                mimeType: 'text/plain',
            },
        });
    });

    it('sends an image as base64 image content', async () => {
        const file = new File([PNG], 'shot.png', { type: 'image/png' });

        const [block] = await toAcpPrompt(
            [],
            [attachment({ name: 'shot.png', kind: 'image', file })],
        );

        expect(block).toEqual({ type: 'image', data: btoa('\x89PNG'), mimeType: 'image/png' });
    });

    it('sends audio as base64 audio content', async () => {
        const file = new File([new Uint8Array([1, 2, 3])], 'note.wav', { type: 'audio/wav' });

        const [block] = await toAcpPrompt([], [attachment({ name: 'note.wav', file })]);

        expect(block).toEqual({ type: 'audio', data: btoa('\x01\x02\x03'), mimeType: 'audio/wav' });
    });

    it('embeds any other binary file as a blob', async () => {
        const file = new File([new Uint8Array([0xff, 0xfe, 0x00])], 'data.bin', {
            type: 'application/octet-stream',
        });

        const [block] = await toAcpPrompt([], [attachment({ name: 'data.bin', file })]);

        expect(block).toEqual({
            type: 'resource',
            resource: {
                uri: 'attachment:///data.bin',
                blob: btoa('\xff\xfe\x00'),
                mimeType: 'application/octet-stream',
            },
        });
    });

    it('uses contents already read, without a file', async () => {
        // What a relay sends across a process boundary, where a File is nothing.
        const [block] = await toAcpPrompt(
            [],
            [attachment({ name: 'a.sig', contents: { uri: 'file:///w/a.sig', text: 'x' } })],
        );

        expect(block).toEqual({
            type: 'resource',
            resource: { uri: 'file:///w/a.sig', text: 'x', mimeType: 'text/plain' },
        });
    });

    it('reads contents only from contents, passing data through untouched', async () => {
        // `data` is the application's: shaped like contents, it is still not read.
        const seen: unknown[] = [];
        const [text, image] = await toAcpPrompt(
            [],
            [
                attachment({
                    name: 'a.sig',
                    contents: { uri: 'file:///w/a.sig', text: 'x' },
                    data: { uri: 'file:///w/other.sig', text: 'not this' },
                }),
                attachment({
                    name: 'shot.png',
                    kind: 'image',
                    contents: { blob: 'AAAA', mimeType: 'image/png' },
                }),
            ],
        );

        expect(text).toEqual({
            type: 'resource',
            resource: { uri: 'file:///w/a.sig', text: 'x', mimeType: 'text/plain' },
        });
        expect(image).toEqual({ type: 'image', data: 'AAAA', mimeType: 'image/png' });

        await toAcpPrompt([], [attachment({ name: 'app', data: { uri: 'file:///w/x', n: 1 } })], {
            attachment: (given) => {
                seen.push(given.data);
                return null;
            },
        });
        expect(seen).toEqual([{ uri: 'file:///w/x', n: 1 }]);
        await expect(
            toAcpPrompt([], [attachment({ name: 'only-data', data: { text: 'not contents' } })]),
        ).rejects.toThrow("Couldn't attach only-data: there is nothing to send.");
    });

    it('sends an attachment that is only a URI as a link', async () => {
        const [block] = await toAcpPrompt(
            [],
            [attachment({ name: 'big.log', contents: { uri: 'file:///w/big.log' } })],
        );

        expect(block).toEqual({ type: 'resource_link', uri: 'file:///w/big.log', name: 'big.log' });
    });

    it('rejects, naming it, an attachment with nothing to send', async () => {
        await expect(toAcpPrompt([], [attachment({ name: 'ghost.txt' })])).rejects.toThrow(
            /ghost\.txt/,
        );
    });

    it('takes the application’s blocks for an attachment when it gives them', async () => {
        const blocks = await toAcpPrompt([], [attachment({ name: 'preset' })], {
            attachment: async () => [
                { type: 'text', text: 'one' },
                { type: 'text', text: 'two' },
            ],
        });

        expect(blocks).toEqual([
            { type: 'text', text: 'one' },
            { type: 'text', text: 'two' },
        ]);
    });

    it('drops an attachment the application says to send nothing for', async () => {
        const blocks = await toAcpPrompt(
            [{ type: 'text', text: 'hi' }],
            [attachment({ name: 'x' })],
            {
                attachment: () => null,
            },
        );

        expect(blocks).toEqual([{ type: 'text', text: 'hi' }]);
    });
});

describe('toAcpPrompt: what the agent accepts', () => {
    const text = attachment({ name: 'a.txt', contents: { uri: 'file:///a.txt', text: 'body' } });

    it('inlines an embedded text resource for an agent without embedded context', async () => {
        const blocks = await toAcpPrompt([{ type: 'text', text: 'see' }], [text], {
            capabilities: {},
        });

        expect(blocks).toEqual([
            { type: 'text', text: 'see' },
            { type: 'text', text: 'file:///a.txt:\nbody' },
        ]);
    });

    it('keeps it embedded for an agent that takes embedded context', async () => {
        const blocks = await toAcpPrompt([], [text], { capabilities: { embeddedContext: true } });

        expect(blocks[0].type).toBe('resource');
    });

    it('refuses an image an agent cannot take, naming it', async () => {
        const image = attachment({
            name: 'shot.png',
            contents: { blob: 'AAAA', mimeType: 'image/png' },
        });

        await expect(toAcpPrompt([], [image], { capabilities: {} })).rejects.toThrow(
            "Couldn't send shot.png: this agent doesn't accept images.",
        );
    });

    it('refuses audio an agent cannot take', async () => {
        const audio = attachment({
            name: 'a.wav',
            contents: { blob: 'AAAA', mimeType: 'audio/wav' },
        });

        await expect(toAcpPrompt([], [audio], { capabilities: {} })).rejects.toThrow(/audio/);
    });

    it('refuses a binary file for an agent without embedded context', async () => {
        const blob = attachment({ name: 'x.bin', contents: { blob: 'AAAA' } });

        await expect(toAcpPrompt([], [blob], { capabilities: {} })).rejects.toThrow(/x\.bin/);
    });

    it('gates nothing when the capabilities are not given', async () => {
        const image = attachment({
            name: 'i.png',
            contents: { blob: 'AAAA', mimeType: 'image/png' },
        });

        expect(await toAcpPrompt([], [image])).toEqual([
            { type: 'image', data: 'AAAA', mimeType: 'image/png' },
        ]);
    });
});
