import { createAgentConnection, promptToText } from 'baukasten-ui/agent/session';

/** Stands in for your agent: an API, a library, a local model. */
async function* ask(question: string, signal: AbortSignal) {
    for (const word of `You asked: ${question}`.split(' ')) {
        await new Promise((resolve) => setTimeout(resolve, 80));
        if (signal.aborted) return;
        yield `${word} `;
    }
}

export const myAgent = createAgentConnection({
    agent: 'My agent',
    async prompt(prompt, _attachments, turn) {
        for await (const text of ask(promptToText(prompt), turn.signal)) {
            turn.report({ type: 'agent/message-chunk', text });
        }
    },
});
