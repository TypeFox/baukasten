/**
 * The application's services across the relay, over the in-memory channel
 * that copies every message through JSON and refuses anything that is not
 * plain data — so each piece here is proved to survive postMessage.
 *
 * The host is given the services as an application in an extension host
 * would build them; every assertion is made through the view's connection.
 */

import { File as NodeFile } from 'node:buffer';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withAppApprovals } from './appApprovals';
import type { AgentSessionEvent } from './connection';
import {
    AGENT_RELAY,
    AGENT_RELAY_VERSION,
    connectToAgent,
    serveAgentConnection,
    type AgentRelayResponse,
} from './relay';
import {
    createServerStore,
    createSessionChanges,
    type AgentServices,
    type ServerSnapshot,
} from './services';
import { createChannelPair } from './testing/createChannelPair';
import { createMockConnection, type MockConnectionOptions } from './testing/createMockConnection';
import {
    serverId,
    type ApprovalRequest,
    type CommandSource,
    type MentionSource,
    type PromptValue,
    type SessionChange,
} from './types';
import { useAgentSession, type UseAgentSessionReturn } from './useAgentSession';

/** The item `back` from the end: 1 is the last. */
const last = <T,>(items: readonly T[], back = 1): T | undefined => items[items.length - back];

const File = NodeFile as unknown as typeof globalThis.File;

/** Lets every pending delivery, and every zero-delay step, run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const instant = { wait: () => Promise.resolve() } satisfies MockConnectionOptions;

const APP = serverId('app');

const mentions: MentionSource = {
    async search({ query }) {
        return {
            items: [{ id: 'file:///a.sig', kind: 'file', label: `a.sig (${query})` }],
            ttlMs: 2_000,
        };
    },
};

const commands: CommandSource = {
    async search({ query }) {
        return {
            items: [
                {
                    name: 'preset',
                    label: 'Preset',
                    serverId: APP,
                    group: 'App',
                    arguments: [{ name: 'name', required: true }],
                    data: { template: true },
                },
            ].filter(({ name }) => name.includes(query)),
        };
    },
    async completeArgument(command, argument, partial, _signal, filled) {
        return [`${command}.${argument}:${partial}`, JSON.stringify(filled ?? {})];
    },
};

const review: ApprovalRequest = {
    id: 'review-1',
    title: 'Review the edit to a.sig',
    change: { path: 'a.sig', original: 'old', modified: 'new' },
    options: [
        { id: 'accept', label: 'Accept', outcome: 'allow', scope: 'once' },
        { id: 'reject', label: 'Reject', outcome: 'deny', scope: 'once' },
    ],
};

function serve(services: AgentServices, options: MockConnectionOptions = {}) {
    const pair = createChannelPair();
    const agent = createMockConnection({ ...instant, agent: 'Echo', ...options });
    const stop = serveAgentConnection(agent, pair.host, { services });
    return { pair, agent, stop };
}

afterEach(cleanup);

describe('relay: the application’s services', () => {
    it('offers none when the host was given none', async () => {
        const pair = createChannelPair();
        serveAgentConnection(createMockConnection(instant), pair.host);
        const connection = await connectToAgent(pair.view);

        expect(connection.services).toEqual({});
        const state = pair.log.find(
            ({ message }) => (message as { kind?: string }).kind === 'state',
        );
        expect(state?.message).not.toHaveProperty('state.services');
    });

    it('searches the host’s mentions from the view', async () => {
        const { pair } = serve({ mentions });
        const { services } = await connectToAgent(pair.view);

        await expect(services.mentions?.search({ query: 'a' })).resolves.toEqual({
            items: [{ id: 'file:///a.sig', kind: 'file', label: 'a.sig (a)' }],
            ttlMs: 2_000,
        });
    });

    it('searches the host’s commands, and completes their arguments', async () => {
        const { pair } = serve({ commands });
        const { services } = await connectToAgent(pair.view);

        const { items } = (await services.commands?.search({ query: 'pre' })) ?? { items: [] };
        expect(items).toEqual([
            {
                name: 'preset',
                label: 'Preset',
                serverId: 'app',
                group: 'App',
                arguments: [{ name: 'name', required: true }],
                data: { template: true },
            },
        ]);
        await expect(
            services.commands?.completeArgument?.('preset', 'name', 'ki', undefined, {
                other: 'x',
            }),
        ).resolves.toEqual(['preset.name:ki', '{"other":"x"}']);
    });

    it('offers argument completion only when the host’s source has it', async () => {
        const { pair } = serve({ commands: { search: commands.search } });
        const { services } = await connectToAgent(pair.view);

        expect(services.commands?.completeArgument).toBeUndefined();
    });

    it('gives up a search the view no longer wants, and drops its answer', async () => {
        const { pair } = serve({ mentions });
        const { services } = await connectToAgent(pair.view);
        const controller = new AbortController();

        const search = services.mentions?.search({ query: 'a', signal: controller.signal });
        controller.abort(new Error('typed past it'));

        await expect(search).rejects.toThrow('typed past it');
        await settle();
    });

    it('carries what the host’s picker picked, without what cannot cross', async () => {
        const pick = vi.fn(async () => [
            {
                kind: 'text',
                name: 'robot.sig',
                mimeType: 'text/x-signalium',
                file: new File(['x'], 'robot.sig'),
                previewUrl: 'blob:host/1',
                contents: { uri: 'file:///robot.sig', text: 'patch robot {}' },
            },
        ]);
        const { pair } = serve({ attachments: { pick } });
        const { services } = await connectToAgent(pair.view);

        await expect(services.attachments?.pick()).resolves.toEqual([
            {
                kind: 'text',
                name: 'robot.sig',
                mimeType: 'text/x-signalium',
                contents: { uri: 'file:///robot.sig', text: 'patch robot {}' },
            },
        ]);
    });

    it('reports the session’s changes as they come, and reverts one from the view', async () => {
        const revert = vi.fn((change: SessionChange) => change.path === 'a.sig');
        const store = createSessionChanges({ revert });
        store.add({ path: 'a.sig', original: 'old', modified: 'new' });
        const { pair } = serve({ changes: store });
        const { services } = await connectToAgent(pair.view);

        const heard: (readonly SessionChange[])[] = [];
        services.changes?.subscribe((changes) => heard.push(changes));
        store.addReported({ path: 'b.sig', original: '', modified: 'made' });
        await settle();

        // Told the list at once, and again whole when it changed. (The host's
        // first state and its answer to the hello may both tell the first.)
        expect(heard[0].map(({ path }) => path)).toEqual(['a.sig']);
        const latest = last(heard) ?? [];
        expect(latest.map(({ path }) => path)).toEqual(['a.sig', 'b.sig']);
        await expect(Promise.resolve(services.changes?.revert?.(latest[0]))).resolves.toBe(true);
        await expect(Promise.resolve(services.changes?.revert?.(latest[1]))).resolves.toBe(false);
        expect(revert).toHaveBeenCalledWith({ path: 'a.sig', original: 'old', modified: 'new' });
    });

    it('offers no revert when the host cannot', async () => {
        const { pair } = serve({ changes: createSessionChanges() });
        const { services } = await connectToAgent(pair.view);

        expect(services.changes?.revert).toBeUndefined();
    });

    it('reports the host’s servers, and runs their actions from the view', async () => {
        const tools = serverId('tools');
        const initial: ServerSnapshot = {
            servers: [{ id: tools, name: 'Tools', health: 'unknown' }],
            tools: [{ name: 'read', serverId: tools }],
            enabled: { tools: ['read'] },
            resources: [{ uri: 'tools://guide', name: 'Guide' }],
        };
        const setEnabledTools = vi.fn((enabled: Readonly<Record<string, readonly string[]>>) =>
            store.set({ ...store.snapshot, enabled }),
        );
        const store = createServerStore(initial, {
            refresh: (id) =>
                store.set({
                    ...store.snapshot,
                    servers: [{ id, name: 'Tools', health: 'ok' }],
                }),
            setEnabledTools,
            readResource: async (uri) => {
                if (uri !== 'tools://guide') throw new Error(`No resource at ${uri}.`);
                return [{ uri, mimeType: 'text/markdown', text: '# Guide' }];
            },
        });
        const { pair } = serve({ servers: store });
        const { services } = await connectToAgent(pair.view);

        const heard: ServerSnapshot[] = [];
        services.servers?.subscribe((snapshot) => heard.push(snapshot));
        expect(heard).toEqual([initial]);

        await services.servers?.refresh?.(tools);
        await services.servers?.setEnabledTools?.({ tools: [] });
        await settle();
        expect(last(heard, 2)?.servers[0].health).toBe('ok');
        expect(last(heard)?.enabled).toEqual({ tools: [] });
        expect(setEnabledTools).toHaveBeenCalledWith({ tools: [] });

        await expect(
            Promise.resolve(services.servers?.readResource?.('tools://guide', tools)),
        ).resolves.toEqual([{ uri: 'tools://guide', mimeType: 'text/markdown', text: '# Guide' }]);
        await expect(
            Promise.resolve(services.servers?.readResource?.('tools://nowhere')),
        ).rejects.toThrow('No resource at tools://nowhere.');
    });

    it('gives a view that connects late the latest changes and servers', async () => {
        const changes = createSessionChanges();
        const servers = createServerStore();
        const { pair } = serve({ changes, servers });
        await connectToAgent(pair.view);
        changes.add({ path: 'late.sig', original: '', modified: 'x' });
        servers.set({ servers: [{ id: APP, name: 'App' }] });
        await settle();

        const late = await connectToAgent(pair.addView());
        const heardChanges: (readonly SessionChange[])[] = [];
        const heardServers: ServerSnapshot[] = [];
        late.services.changes?.subscribe((next) => heardChanges.push(next));
        late.services.servers?.subscribe((next) => heardServers.push(next));

        expect(heardChanges).toEqual([[{ path: 'late.sig', original: '', modified: 'x' }]]);
        expect(heardServers).toEqual([{ servers: [{ id: 'app', name: 'App' }] }]);
    });

    it('answers a call to a service it does not have with an error, not silence', async () => {
        const { pair } = serve({});
        const responses: AgentRelayResponse[] = [];
        pair.view.onMessage((message) => {
            if ((message as { kind?: string }).kind === 'response') {
                responses.push(message as AgentRelayResponse);
            }
        });

        pair.view.send({
            relay: AGENT_RELAY,
            version: AGENT_RELAY_VERSION,
            kind: 'request',
            view: 'newer-view',
            id: 1,
            method: 'mentions.search',
            params: { query: '' },
        });
        await settle();

        expect(responses).toEqual([
            expect.objectContaining({ ok: false, error: 'This host offers no mentions.' }),
        ]);
    });

    it('stops reporting to the view once the host has gone', async () => {
        const changes = createSessionChanges();
        const { pair, stop } = serve({ changes });
        const { services } = await connectToAgent(pair.view);
        const heard = vi.fn();
        services.changes?.subscribe(heard);
        await settle();
        const before = heard.mock.calls.length;

        stop();
        changes.add({ path: 'after.sig', original: '', modified: 'x' });
        await settle();

        expect(heard).toHaveBeenCalledTimes(before);
    });
});

describe('relay: the application’s approvals and commands', () => {
    it('raises an approval on the host, answered from the view, unseen by the agent', async () => {
        const pair = createChannelPair();
        const agent = createMockConnection({ ...instant, agent: 'Echo' });
        const answerAgent = vi.spyOn(agent, 'answerApproval');
        const wrapped = withAppApprovals(agent);
        serveAgentConnection(wrapped, pair.host);
        const connection = await connectToAgent(pair.view);
        const events: AgentSessionEvent[] = [];
        connection.subscribe((event) => events.push(event));

        const decided = wrapped.requestApproval(review);
        await settle();
        expect(last(events)).toMatchObject({
            type: 'transcript',
            action: { type: 'agent/approval', request: review },
        });

        connection.answerApproval('review-1', {
            optionId: 'reject',
            outcome: 'deny',
            scope: { level: 'once' },
        });
        await expect(decided).resolves.toMatchObject({ optionId: 'reject', outcome: 'deny' });
        expect(answerAgent).not.toHaveBeenCalled();
    });

    it('carries a pinned command of the application’s to the host whole', async () => {
        let received: PromptValue = [];
        const { pair } = serve(
            { commands },
            {
                reply: (prompt) => {
                    received = prompt;
                    return [];
                },
            },
        );
        const connection = await connectToAgent(pair.view);
        const pinned: PromptValue = [
            {
                type: 'command',
                name: 'preset',
                label: 'Preset',
                arguments: { name: 'kick' },
                serverId: APP,
                data: { template: true },
            },
            { type: 'text', text: ' and make it louder' },
        ];

        await connection.sendPrompt(pinned, []);
        await settle();

        // Expanding it is the host's sender's: it must see whose command it is.
        expect(received).toEqual(pinned);
    });
});

// ─── The hook, on the far side ──────────────────────────────────────────────

function Chat({ session }: { session: UseAgentSessionReturn }) {
    return (
        <>
            {session.entries.map((entry) =>
                entry.kind === 'approval' ? (
                    <button
                        key={entry.id}
                        type="button"
                        onClick={() =>
                            session.answerApproval('review-1', {
                                optionId: 'accept',
                                outcome: 'allow',
                                scope: { level: 'once' },
                            })
                        }
                    >
                        Accept review
                    </button>
                ) : null,
            )}
            <ul aria-label="changes">
                {session.changes.map((change) => (
                    <li key={change.path}>
                        {change.path}: {change.decision?.outcome ?? 'open'}
                    </li>
                ))}
            </ul>
        </>
    );
}

function Host({
    connection,
    out,
}: {
    connection: Awaited<ReturnType<typeof connectToAgent>>;
    out: { s?: UseAgentSessionReturn };
}) {
    const session = useAgentSession(connection, { services: connection.services });
    out.s = session;
    return <Chat session={session} />;
}

describe('relay: useAgentSession with the application’s services', () => {
    it('merges the host’s commands, shows its changes and its review, all from the view', async () => {
        const changes = createSessionChanges({ revert: () => true });
        changes.add({ path: 'a.sig', original: 'old', modified: 'new' });
        const pair = createChannelPair();
        const agent = withAppApprovals(
            createMockConnection({
                ...instant,
                agent: 'Echo',
                commands: [{ name: 'review', label: 'Review' }],
            }),
        );
        serveAgentConnection(agent, pair.host, { services: { commands, changes } });
        const connection = await connectToAgent(pair.view);
        const out: { s?: UseAgentSessionReturn } = {};
        render(<Host connection={connection} out={out} />);
        await act(settle);

        const { items } = (await out.s?.commandSource.search({ query: '' })) ?? { items: [] };
        expect(items.map(({ name }) => name)).toEqual(['review', 'preset']);
        await expect(
            out.s?.commandSource.completeArgument?.('preset', 'name', 'k'),
        ).resolves.toEqual(['preset.name:k', '{}']);

        expect(screen.getByText('a.sig: open')).toBeTruthy();
        await act(async () => {
            await out.s?.decideChange('a.sig', {
                optionId: 'reject',
                outcome: 'deny',
                scope: { level: 'once' },
            });
        });
        expect(screen.getByText('a.sig: deny')).toBeTruthy();

        let decided: Promise<unknown> = Promise.resolve();
        await act(async () => {
            decided = agent.requestApproval(review);
            await settle();
        });
        await act(async () => {
            fireEvent.click(screen.getByText('Accept review'));
            await settle();
        });
        await expect(decided).resolves.toMatchObject({ outcome: 'allow' });
    });
});
