import { query, type CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import {
    createAgentConnection,
    promptToText,
    type AgentTurn,
    type ToolKind,
} from 'baukasten-ui/agent/session';

const KINDS: Record<string, ToolKind> = {
    Read: 'read',
    Edit: 'edit',
    Write: 'edit',
    Bash: 'execute',
    Grep: 'search',
    Glob: 'search',
    WebFetch: 'fetch',
};

export function createClaudeConnection(cwd: string) {
    let sessionId: string | undefined;

    return createAgentConnection({
        agent: 'Claude',
        async prompt(prompt, _attachments, turn) {
            const stop = new AbortController();
            turn.signal.addEventListener('abort', () => stop.abort());

            const messages = query({
                prompt: promptToText(prompt),
                options: {
                    cwd,
                    resume: sessionId, // Go on with the same conversation.
                    abortController: stop,
                    includePartialMessages: true,
                    canUseTool: askUser(turn),
                    disallowedTools: ['AskUserQuestion'],
                    // Project settings can run commands without asking.
                    settingSources: [],
                },
            });

            for await (const message of messages) {
                if (turn.signal.aborted) return; // Stopped: leave now, not at the end.
                sessionId = message.session_id;

                if (message.type === 'stream_event') {
                    const { event } = message;
                    if (event.type !== 'content_block_delta') continue;
                    if (event.delta.type === 'text_delta') {
                        turn.report({ type: 'agent/message-chunk', text: event.delta.text });
                    } else if (event.delta.type === 'thinking_delta') {
                        turn.report({ type: 'agent/thought-chunk', text: event.delta.thinking });
                    }
                } else if (message.type === 'assistant') {
                    for (const block of message.message.content) {
                        if (block.type !== 'tool_use') continue;
                        turn.report({
                            type: 'agent/tool-call',
                            tool: {
                                ...describe(block.id, block.name, block.input),
                                status: 'running',
                            },
                        });
                    }
                } else if (message.type === 'user') {
                    const { content } = message.message;
                    if (typeof content === 'string') continue;
                    for (const block of content) {
                        if (block.type !== 'tool_result') continue;
                        turn.report({
                            type: 'agent/tool-update',
                            correlationId: block.tool_use_id,
                            patch: { status: block.is_error ? 'failed' : 'completed' },
                        });
                    }
                } else if (message.type === 'result') {
                    if (message.subtype === 'error_max_turns') return 'max-turn-requests';
                    if (message.subtype !== 'success') throw new Error(message.errors.join('\n'));
                    if (message.is_error) throw new Error(message.result);
                }
            }
        },
    });
}

/** Shows Claude's permission requests as approvals. */
function askUser(turn: AgentTurn): CanUseTool {
    return async (name, input, { toolUseID, title, signal }) => {
        const decision = await turn.requestApproval(
            {
                id: toolUseID,
                title: title ?? `Use ${name}?`,
                tool: { ...describe(toolUseID, name, input), status: 'pending' },
                options: [
                    { id: 'yes', label: 'Allow', outcome: 'allow', scope: 'once' },
                    { id: 'no', label: 'Deny', outcome: 'deny', scope: 'once' },
                ],
            },
            { signal },
        );
        return decision?.outcome === 'allow'
            ? { behavior: 'allow', updatedInput: input }
            : { behavior: 'deny', message: 'The user said no.' };
    };
}

function describe(id: string, name: string, input: unknown) {
    const { file_path, command, pattern, url } = input as Record<string, string | undefined>;
    return {
        correlationId: id,
        kind: KINDS[name] ?? 'other',
        title: name,
        name,
        target: file_path ?? command ?? pattern ?? url,
        arguments: input,
    };
}
