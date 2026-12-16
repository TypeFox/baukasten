'use client';

import { useMemo, useState } from 'react';
import { Alert, Button, Text } from 'baukasten-ui/core';
import {
    Approval,
    Composer,
    InputRequired,
    PromptEditor,
    Transcript,
    defaultRenderers,
    mergeRenderers,
    useAgentSession,
    type AgentConnection,
    type AgentSession,
    type InputEntry,
    type PromptValue,
} from 'baukasten-ui/agent';

export function Chat({ agent }: { agent: AgentConnection | AgentSession }) {
    const session = useAgentSession(agent);
    const { answerApproval, answerInput, cancelInput, status, start } = session;
    const [draft, setDraft] = useState<PromptValue>([]);

    const renderers = useMemo(() => {
        const form = (entry: InputEntry) => {
            const requests = entry.kind === 'tool' ? entry.inputRequests : entry.requests;
            return (
                <InputRequired
                    requests={requests ?? []}
                    onComplete={(responses) => answerInput(entry, responses)}
                    onCancel={() => cancelInput(entry)}
                />
            );
        };
        // Messages, thoughts, plans and tool calls are drawn for you. What
        // needs an answer is yours to wire up.
        return mergeRenderers(defaultRenderers({ toolInput: form }), {
            approval: ({ entry }) => (
                <Approval
                    entry={entry}
                    onDecide={(decision) => answerApproval(entry.request.id, decision)}
                />
            ),
            'input-required': ({ entry }) =>
                entry.responses ? <Text color="muted">Answered.</Text> : form(entry),
        });
    }, [answerApproval, answerInput, cancelInput]);

    const submit = (prompt: PromptValue) => {
        if (!session.canSend) return;
        setDraft([]);
        void session.send(prompt);
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
            {status.state === 'failed' && (
                <Alert variant="error" title={status.message}>
                    {start && <Button onClick={start}>Try again</Button>}
                </Alert>
            )}
            <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
                <Transcript
                    entries={session.entries}
                    renderers={renderers}
                    empty={<Text color="muted">Ask something.</Text>}
                />
            </div>
            <Composer
                value={draft}
                running={session.working}
                onSend={() => submit(draft)}
                onStop={session.cancel}
            >
                <PromptEditor
                    value={draft}
                    onChange={setDraft}
                    onSubmit={submit}
                    placeholder="Ask the agent…"
                />
            </Composer>
        </div>
    );
}
