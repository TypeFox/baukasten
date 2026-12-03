/**
 * What an application plugs into a session beside the agent.
 *
 * An agent brings its own commands, approvals and edits. An application around
 * it usually has more: prompt templates of its own under `/`, its own things
 * to mention under `@`, a file picker better than the browser's, a list of the
 * files the session changed with a way to put one back, the tool servers it
 * gave the agent. Each application used to carry these to its chat with
 * messages of its own, beside the agent's — one message for each, named after
 * the application.
 *
 * Here each is one of the library's existing concepts — a {@link MentionSource},
 * a {@link CommandSource}, a {@link SessionChange} list, a
 * {@link ServerDescriptor} — and {@link AgentServices} gathers the ones an
 * application has. It hands them to `useAgentSession` directly, or, when the
 * agent lives in another process, to the host half of the relay, whose view
 * half hands the same object back as proxies. Either way the hook receives the
 * same shape and cannot tell which.
 *
 * **Every piece is optional, and small.** An application with only a file
 * picker gives only `attachments`. Nothing here is a single interface every
 * application has to implement in full.
 *
 * **Everything crossing is plain data.** A service may be called from another
 * process, so its arguments and results — and what a subscription reports —
 * survive `JSON.stringify` and `structuredClone`, as a connection's events do.
 *
 * The application's *approvals* are not here: they belong in the transcript
 * beside the agent's and are answered through the connection, so they are
 * composed onto it instead (`withAppApprovals`).
 */

import type {
    ResourceContent,
    ResourceDescriptor,
    ServerDescriptor,
    ToolDescriptor,
} from './servers';
import type {
    CommandItem,
    CommandSource,
    FileChange,
    MentionSource,
    PromptAttachment,
    ServerId,
    SessionChange,
    SourceQuery,
    SourceResult,
} from './types';

// ─── Attachments ────────────────────────────────────────────────────────────

/**
 * An attachment as a picker returns it: everything but the id, which
 * `useAttachments().attach` assigns.
 *
 * A picker in another process cannot hand over a `File`, so what it picked
 * comes with its {@link PromptAttachment.contents} already read.
 */
export type PickedAttachment = Omit<PromptAttachment, 'id'>;

/**
 * The application's own way of choosing what to attach — an editor's file
 * picker, a list of presets — for an attach button beside the composer.
 *
 * Resolves with what was picked, or nothing when the user dismissed it.
 */
export interface AttachmentPicker {
    pick(): Promise<readonly PickedAttachment[]>;
}

// ─── Session changes ────────────────────────────────────────────────────────

/**
 * The files the session changed, as the application knows them, and how to
 * put one back.
 *
 * The application reports them because it is the one that knows: an agent
 * that writes through the client writes through the application, and one
 * that writes on its own says so on its tool calls, which the application's
 * adapter reads (see {@link createSessionChanges}).
 */
export interface SessionChangeService {
    /**
     * Listens until the returned function is called. A new listener is told
     * the current list at once, then the whole list on every change.
     */
    subscribe(listener: (changes: readonly SessionChange[]) => void): () => void;
    /**
     * Puts a file back as it was before the session changed it. Resolves
     * `false` when it would not — typically because the file has changed
     * since, and overwriting it would lose that.
     *
     * Absent when the application cannot undo; a rejection is then only
     * recorded.
     */
    revert?(change: SessionChange): boolean | Promise<boolean>;
}

/** A {@link SessionChangeService} the application feeds. */
export interface SessionChangeStore extends SessionChangeService {
    /** The current list: what the application wrote, then what it was told. */
    readonly changes: readonly SessionChange[];
    /**
     * A change the application made itself, so knows exactly — a write that
     * came through it. Merged with the file's earlier change: the first
     * original, the latest content.
     */
    add(change: FileChange): void;
    /**
     * A change the agent says it made — a diff on one of its tool calls.
     * Shown only for a file the application has not recorded with
     * {@link add}, whose account is exact where this one is the agent's word.
     */
    addReported(change: FileChange): void;
    /** Forgets everything, for a new session. */
    clear(): void;
}

export interface CreateSessionChangesOptions {
    /** Becomes the store's {@link SessionChangeService.revert}. */
    readonly revert?: (change: SessionChange) => boolean | Promise<boolean>;
}

function merge(earlier: FileChange | undefined, change: FileChange): FileChange {
    return {
        path: change.path,
        original: earlier?.original ?? change.original,
        modified: change.modified,
    };
}

/**
 * A list of the session's changes, one entry per file.
 *
 * A file changed twice is one change, from what it held before the first to
 * what it holds after the last — the unit a user reviews is the file, not each
 * write to it.
 */
export function createSessionChanges(
    options: CreateSessionChangesOptions = {},
): SessionChangeStore {
    const written = new Map<string, FileChange>();
    const reported = new Map<string, FileChange>();
    const listeners = new Set<(changes: readonly SessionChange[]) => void>();
    let current: readonly SessionChange[] = [];

    const update = () => {
        current = [
            ...written.values(),
            ...[...reported.values()].filter(({ path }) => !written.has(path)),
        ];
        for (const listener of [...listeners]) listener(current);
    };

    return {
        get changes() {
            return current;
        },
        subscribe(listener) {
            listeners.add(listener);
            listener(current);
            return () => {
                listeners.delete(listener);
            };
        },
        add(change) {
            // What the agent reported is the earlier account of the same file
            // only when it ends where this write begins. An agent's diff may
            // be a snippet of the file rather than the whole of it, and taking
            // a snippet's `original` as the file's would make a revert write
            // the snippet over the file.
            const earlier = reported.get(change.path);
            written.set(
                change.path,
                merge(
                    written.get(change.path) ??
                        (earlier?.modified === change.original ? earlier : undefined),
                    change,
                ),
            );
            update();
        },
        addReported(change) {
            reported.set(change.path, merge(reported.get(change.path), change));
            if (!written.has(change.path)) update();
        },
        clear() {
            written.clear();
            reported.clear();
            update();
        },
        ...(options.revert ? { revert: options.revert } : {}),
    };
}

// ─── Servers ────────────────────────────────────────────────────────────────

/**
 * The tool servers an application gave the agent, as a server panel shows
 * them: `ServerStatus` or `ServerList` for the servers, `ToolPicker` for their
 * tools, `ResourcePreview` for a resource.
 */
export interface ServerSnapshot {
    readonly servers: readonly ServerDescriptor[];
    readonly tools?: readonly ToolDescriptor[];
    /** The names of each server's enabled tools, by server id — `ToolPicker`'s `enabled`. */
    readonly enabled?: Readonly<Record<string, readonly string[]>>;
    readonly resources?: readonly ResourceDescriptor[];
}

/** The application's servers, and what can be done to them from a panel. */
export interface ServerService {
    /**
     * Listens until the returned function is called. A new listener is told
     * the current snapshot at once, then each new one whole.
     */
    subscribe(listener: (snapshot: ServerSnapshot) => void): () => void;
    /** Asks a server how it is again — `ServerStatus`'s `onRefresh`. */
    refresh?(serverId: ServerId): void | Promise<void>;
    /**
     * Turns tools on or off — `ToolPicker`'s `onChange`. The snapshot that
     * follows says what took effect.
     */
    setEnabledTools?(enabled: Readonly<Record<string, readonly string[]>>): void | Promise<void>;
    /** A resource's contents, for `ResourcePreview`. */
    readResource?(
        uri: string,
        serverId?: ServerId,
    ): readonly ResourceContent[] | Promise<readonly ResourceContent[]>;
}

/** A {@link ServerService} the application feeds. */
export interface ServerStore extends ServerService {
    readonly snapshot: ServerSnapshot;
    /** Replaces the snapshot and tells every listener. */
    set(snapshot: ServerSnapshot): void;
}

/** The actions a {@link ServerStore} offers, each optional. */
export type ServerActions = Pick<ServerService, 'refresh' | 'setEnabledTools' | 'readResource'>;

export function createServerStore(
    initial: ServerSnapshot = { servers: [] },
    actions: ServerActions = {},
): ServerStore {
    const listeners = new Set<(snapshot: ServerSnapshot) => void>();
    let snapshot = initial;

    return {
        get snapshot() {
            return snapshot;
        },
        subscribe(listener) {
            listeners.add(listener);
            listener(snapshot);
            return () => {
                listeners.delete(listener);
            };
        },
        set(next) {
            snapshot = next;
            for (const listener of [...listeners]) listener(snapshot);
        },
        ...actions,
    };
}

// ─── Commands ───────────────────────────────────────────────────────────────

/**
 * Several command sources as one `/` menu.
 *
 * Each source is asked the same query at once, and their items are listed in
 * the order the sources were given. A source that fails drops out of that
 * page rather than taking the others with it — losing the agent's commands
 * because an application's template server is down is the worse outcome. Only
 * when every source fails does the search fail.
 *
 * Pages are followed per source: the merged cursor remembers each one's own.
 * Argument completion goes to the source that last listed the command, so two
 * sources may each have a command of their own with arguments.
 */
export function mergeCommandSources(sources: readonly CommandSource[]): CommandSource {
    // Which source listed each command name, as of the latest search.
    const owner = new Map<string, CommandSource>();

    return {
        async search({ query, cursor, signal }: SourceQuery) {
            const cursors = readCursors(cursor);
            const asked = sources
                .map((source, at) => ({ source, at }))
                .filter(({ at }) => cursors === undefined || cursors[at] !== undefined);

            const settled = await Promise.allSettled(
                asked.map(({ source, at }) =>
                    source.search({ query, cursor: cursors?.[at], signal }),
                ),
            );
            if (signal?.aborted) throw signal.reason;

            const items: CommandItem[] = [];
            const next: Record<number, string> = {};
            const ttls: number[] = [];
            let failure: unknown;
            let succeeded = 0;
            settled.forEach((outcome, index) => {
                if (outcome.status === 'rejected') {
                    failure ??= outcome.reason;
                    return;
                }
                succeeded++;
                const { source, at } = asked[index];
                const result: SourceResult<CommandItem> = outcome.value;
                for (const item of result.items) owner.set(item.name, source);
                items.push(...result.items);
                if (result.nextCursor !== undefined) next[at] = result.nextCursor;
                if (result.ttlMs !== undefined) ttls.push(result.ttlMs);
            });
            if (succeeded === 0 && asked.length > 0) throw failure;

            return {
                items,
                ...(Object.keys(next).length > 0 ? { nextCursor: JSON.stringify(next) } : {}),
                // Kept no longer than the shortest-lived part allows: a source
                // that says "do not cache" is not overruled by one that is
                // happy to be.
                ...(ttls.length > 0 ? { ttlMs: Math.min(...ttls) } : {}),
            };
        },

        async completeArgument(command, argument, partial, signal, filled) {
            const source =
                owner.get(command) ?? sources.find((candidate) => candidate.completeArgument);
            if (!source?.completeArgument) return [];
            return source.completeArgument(command, argument, partial, signal, filled);
        },
    };
}

function readCursors(cursor: string | undefined): Record<number, string> | undefined {
    if (cursor === undefined) return undefined;
    try {
        const parsed: unknown = JSON.parse(cursor);
        if (typeof parsed === 'object' && parsed !== null) {
            return parsed as Record<number, string>;
        }
    } catch {
        // Not one of ours: start again from the first page.
    }
    return undefined;
}

// ─── All together ───────────────────────────────────────────────────────────

/**
 * Everything an application plugs into a session, each piece optional.
 *
 * Given to the session that holds the conversation — `createAgentSession`,
 * or `useAgentSession`'s `services` option when the hook makes the session.
 * When the session lives on the far side of a relay, `connectToAgent`'s
 * session carries the same pieces, as proxies, in its own `services`.
 *
 * Commands the application lists here are its own, and the agent has never
 * heard of them: whoever sends the prompt turns a pinned one into text first,
 * in the adapter's hook for it, beside the agent. A pinned command keeps the
 * `serverId` and `data` of the item it was picked from, and the relay carries
 * it whole, so the sender can tell the application's from the agent's.
 */
export interface AgentServices {
    /** What `@` offers. */
    readonly mentions?: MentionSource;
    /** The application's own `/` commands, listed after the agent's. */
    readonly commands?: CommandSource;
    /** The application's attachment picker. */
    readonly attachments?: AttachmentPicker;
    /** What the session changed, and how to put a file back. */
    readonly changes?: SessionChangeService;
    /** The tool servers the application gave the agent. */
    readonly servers?: ServerService;
}
