import { act, render, screen, waitFor } from '@testing-library/react';
import { useMemo, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { GlobalStyles } from '../styles';
import { Approval } from './components/Approval';
import { SessionChanges } from './components/DiffView';
import { InputRequired } from './components/InputRequired';
import { Composer, PromptEditor } from './components/PromptEditor';
import { Transcript } from './components/Transcript';
import { defaultRenderers } from './components/defaultRenderers';
import type { AgentConnection } from './connection';
import { mergeRenderers } from './renderers';
import { createMockConnection, type MockStep } from './testing';
import type { PromptValue, SessionChange } from './types';
import { useAgentSession } from './useAgentSession';

const APPROVAL: MockStep = {
    kind: 'approval',
    delay: 0,
    request: {
        id: 'a',
        title: 'Edit uploader.ts?',
        options: [
            { id: 'yes', label: 'Allow', outcome: 'allow', scope: 'once' },
            { id: 'no', label: 'Deny', outcome: 'deny', scope: 'once' },
        ],
    },
};

const FORM: MockStep = {
    kind: 'input-required',
    delay: 0,
    requests: [
        {
            key: 'attempts',
            kind: 'form',
            message: 'How many attempts?',
            schema: { type: 'object', properties: { attempts: { type: 'string' } } },
        },
    ],
};

/** Work after the request, so the session goes on once it is answered. */
const MORE: MockStep = { kind: 'message', text: 'Carrying on.', delay: 0, typing: false };

/** A connection whose answers take a round trip, as a relayed session's do. */
function relayed(connection: AgentConnection, ms: number): AgentConnection {
    const later = (run: () => void) => void setTimeout(run, ms);
    return {
        ...connection,
        answerApproval: (id, decision) => later(() => connection.answerApproval(id, decision)),
        answerInput: (response) => later(() => connection.answerInput(response)),
        cancel: () => later(() => connection.cancel()),
    };
}

function Chat({ reply, roundTrip }: { reply: readonly MockStep[]; roundTrip: number }) {
    const connection = useMemo(
        () => relayed(createMockConnection({ reply }), roundTrip),
        [reply, roundTrip],
    );
    const session = useAgentSession(connection);
    const [draft, setDraft] = useState<PromptValue>([]);
    const send = () => {
        void session.send(draft);
        setDraft([]);
    };

    const renderers = mergeRenderers(defaultRenderers(), {
        approval: ({ entry }) => (
            <Approval
                entry={entry}
                onDecide={(decision) => session.answerApproval(entry.request.id, decision)}
            />
        ),
        // Replaced by a line of text once answered, as an application does.
        'input-required': ({ entry }) =>
            entry.responses ? (
                <span>Answered</span>
            ) : (
                <InputRequired
                    requests={entry.requests}
                    onComplete={(responses) => session.answerInput(entry, responses)}
                    onCancel={() => session.cancelInput(entry)}
                />
            ),
    });

    return (
        <div style={{ height: 500, display: 'flex', flexDirection: 'column' }}>
            <GlobalStyles />
            <Transcript entries={session.entries} renderers={renderers} />
            <Composer value={draft} running={session.working} onSend={send} onStop={session.cancel}>
                <PromptEditor value={draft} onChange={setDraft} onSubmit={send} />
            </Composer>
            <button type="button">Elsewhere</button>
        </div>
    );
}

const focused = () => document.activeElement as HTMLElement;

/** Waits for the session to have moved past the request, and for any late loss of focus. */
async function settled(text: string) {
    await waitFor(() => expect(screen.getByText(text)).toBeInTheDocument(), { timeout: 3000 });
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
}

async function send(reply: readonly MockStep[], roundTrip: number) {
    render(<Chat reply={reply} roundTrip={roundTrip} />);
    await userEvent.click(screen.getByRole('textbox', { name: 'Message' }));
    await userEvent.keyboard('go{Enter}');
}

/** The transcript's row for the entry holding `text`. */
const rowOf = (text: string) => screen.getByText(text).closest('[data-entry-id]');

describe.each([
    ['answered at once', 0],
    ['answered after a round trip', 120],
])('in a session, %s', (_, roundTrip) => {
    it('an approval keeps focus on its card', async () => {
        await send([APPROVAL, MORE], roundTrip);
        (await screen.findByRole('button', { name: /Allow/ })).focus();
        await userEvent.keyboard('{Enter}');
        await settled('Carrying on.');

        expect(rowOf('Edit uploader.ts?')).toContainElement(focused());
    });

    it.each(['Submit', 'Decline', 'Cancel'])(
        'a form the application replaces keeps focus on its row after %s',
        async (name) => {
            await send([FORM, MORE], roundTrip);
            (await screen.findByRole('button', { name })).focus();
            await userEvent.keyboard('{Enter}');
            await settled('Carrying on.');

            expect(rowOf('Answered')).toContainElement(focused());
        },
    );

    it('Stop hands focus to the editor', async () => {
        await send([{ kind: 'message', text: 'Slow.', delay: 60_000 }], roundTrip);
        (await screen.findByRole('button', { name: /Stop/ })).focus();
        await userEvent.keyboard('{Enter}');
        await screen.findByRole('button', { name: /Send/ });
        await act(() => new Promise((resolve) => setTimeout(resolve, 100)));

        expect(focused()).toBe(screen.getByRole('textbox', { name: 'Message' }));
    });
});

it('Stop, pressed twice, does not send the draft written meanwhile', async () => {
    await send([{ kind: 'message', text: 'Slow.', delay: 60_000 }], 0);
    const editor = screen.getByRole('textbox', { name: 'Message' });
    await userEvent.keyboard('next');
    (await screen.findByRole('button', { name: /Stop/ })).focus();
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('button', { name: /Send/ });
    await userEvent.keyboard('!');

    expect(editor).toHaveTextContent('next!');
    expect(screen.getAllByRole('button', { name: /Send/ })).toHaveLength(1);
});

it('the button stays focused as Stop while the agent works on an empty draft', async () => {
    await send([{ kind: 'message', text: 'Slow.', delay: 60_000 }], 0);
    const stop = await screen.findByRole('button', { name: /Stop/ });
    stop.focus();
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));

    expect(focused()).toBe(stop);
});

it('leaves focus alone once the user has moved it', async () => {
    await send([APPROVAL, MORE], 200);
    (await screen.findByRole('button', { name: /Allow/ })).focus();
    await userEvent.keyboard('{Enter}');
    screen.getByRole('button', { name: 'Elsewhere' }).focus();
    await settled('Carrying on.');

    expect(focused()).toBe(screen.getByRole('button', { name: 'Elsewhere' }));
});

it('does not take focus for an approval that was answered without it', async () => {
    await send([APPROVAL, MORE], 200);
    (await screen.findByRole('button', { name: /Allow/ })).focus();
    await userEvent.keyboard('{Enter}');
    focused().blur();
    await settled('Carrying on.');

    expect(focused()).toBe(document.body);
});

it('deciding on a changed file keeps focus on its row', async () => {
    function Changes() {
        const [changes, setChanges] = useState<readonly SessionChange[]>([
            { path: 'a.ts', original: '1', modified: '2' },
            { path: 'b.ts', original: '1', modified: '2' },
        ]);
        return (
            <SessionChanges
                changes={changes}
                onDecide={(path, decision) =>
                    setTimeout(
                        () =>
                            setChanges((all) =>
                                all.map((one) => (one.path === path ? { ...one, decision } : one)),
                            ),
                        50,
                    )
                }
            />
        );
    }
    render(<Changes />);
    screen.getByRole('button', { name: /Accept a\.ts/ }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() =>
        expect(screen.queryByRole('button', { name: /Accept a\.ts/ })).not.toBeInTheDocument(),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(screen.getByText('a.ts').closest('li')).toContainElement(focused());
});
