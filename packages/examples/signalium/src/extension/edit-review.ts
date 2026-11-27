/**
 * Whether an agent's write has been reviewed by the user.
 *
 * An agent that edits through the client asks permission first, with the
 * change as a diff on the tool call; the chat shows that diff for review. If
 * the user allows it, the write that follows needs no second review — but
 * only if it is the change they saw. Anything else is reviewed on its own.
 */
import { isAcpDiff, type AcpRequestPermission } from 'baukasten-ui/agent/acp';

/** What of a permission request is read here: its tool call's diffs and its options. */
type PermissionRequest = Pick<AcpRequestPermission, 'toolCall' | 'options'>;

/** A change the user saw, as a tool call's diff: a snippet replaced, or a whole file. */
export interface ReviewedEdit {
    readonly path: string;
    /** Empty for a new file or a whole-file write. */
    readonly oldText: string;
    readonly newText: string;
}

/** The diffs a permission request shows, if any. */
export function editsIn(request: PermissionRequest): ReviewedEdit[] {
    return (request.toolCall.content ?? []).flatMap((content) =>
        isAcpDiff(content)
            ? [{ path: content.path, oldText: content.oldText ?? '', newText: content.newText }]
            : [],
    );
}

/** Whether a permission option allows (once or always). */
export function allows(request: PermissionRequest, optionId: string): boolean {
    const kind = request.options.find((option) => option.optionId === optionId)?.kind;
    return kind === 'allow_once' || kind === 'allow_always';
}

/**
 * The file an edit leaves: the shown snippet replaced once, or the whole file
 * when there is no snippet. Undefined when the snippet isn't in the file.
 */
export function applyEdit(current: string, edit: ReviewedEdit): string | undefined {
    if (!edit.oldText) return edit.newText;
    const at = current.indexOf(edit.oldText);
    if (at === -1) return undefined;
    return current.slice(0, at) + edit.newText + current.slice(at + edit.oldText.length);
}

/**
 * Whether writing `content` over `current` is exactly one of the reviewed
 * edits: the whole file as shown, or the shown snippet replaced once.
 */
export function wasReviewed(
    path: string,
    current: string,
    content: string,
    reviewed: readonly ReviewedEdit[],
): boolean {
    return reviewed.some(
        (edit) =>
            edit.path === path &&
            (edit.newText === content || applyEdit(current, edit) === content),
    );
}

/** What the agent is told when a write would leave the patch invalid. */
export function invalidEditMessage(path: string, problems: readonly string[]): string {
    return [
        `Not written: ${path} would not be a valid Signalium patch.`,
        ...problems.map((problem) => `  ${problem}`),
        'Fix these and write the file again; the validate tool explains each code.',
    ].join('\n');
}
