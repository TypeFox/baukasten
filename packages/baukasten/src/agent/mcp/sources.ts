/**
 * Trigger sources backed by MCP.
 *
 * Prompts become the `/` source and resources the `@` source, which is what
 * the protocol's own division suggests: prompts are user-controlled and
 * illustrated as slash commands, resources are application-driven and offered
 * through a picker. Neither mapping is mandated — the protocol declines to
 * mandate any interaction model — so these are defaults an application can
 * replace wholesale.
 */

import type {
    CommandItem,
    CommandSource,
    MentionItem,
    MentionSource,
    ServerId,
    SourceQuery,
    SourceResult,
} from '../types';
import { toCommandItem, toMentionItem, toTemplateMentionItem } from './map';
import type { McpCacheable, McpPort, McpResource } from './protocol';

export interface McpSourceOptions {
    /**
     * The application's own identifier for this server.
     *
     * Never a name the server reported: tool names are unique only within a
     * server and a server's self-reported name is not unique at all, so either
     * would let one server's grants and groupings bleed into another's.
     */
    readonly serverId?: ServerId;
    /** Include parameterised resources alongside concrete ones. Defaults to true. */
    readonly includeTemplates?: boolean;
}

/** A negative TTL is treated as zero; an absent one is left to the caller's default. */
function freshFor(ttlMs: number | undefined): number | undefined {
    return ttlMs === undefined ? undefined : Math.max(0, ttlMs);
}

function cacheHints(result: McpCacheable) {
    return {
        nextCursor: result.nextCursor,
        ttlMs: freshFor(result.ttlMs),
        cacheScope: result.cacheScope,
    };
}

/**
 * The hints for one page built from several lists.
 *
 * Conservative, because the page is only as fresh and as shareable as its
 * least so: the shortest TTL, with an absent one counted as zero as the spec
 * says, and `private` if any part is. Taking one list's hints alone labelled a
 * page holding another list's private results as public.
 */
function mergeHints(parts: readonly McpCacheable[]): Pick<McpCacheable, 'ttlMs' | 'cacheScope'> {
    const scopes = parts.map((part) => part.cacheScope);
    return {
        ttlMs: Math.min(...parts.map((part) => freshFor(part.ttlMs) ?? 0)),
        cacheScope: scopes.includes('private')
            ? 'private'
            : scopes.every((scope) => scope === 'public')
              ? 'public'
              : undefined,
    };
}

/**
 * Where each list has got to, as one cursor.
 *
 * Resources and templates page independently, and the source hands back a
 * single opaque cursor; a list absent from it has no more pages.
 */
interface MentionCursor {
    readonly resources?: string;
    readonly templates?: string;
}

function readCursor(cursor: string): MentionCursor {
    try {
        return JSON.parse(cursor) as MentionCursor;
    } catch {
        return {};
    }
}

/**
 * Filters a page client-side.
 *
 * MCP list endpoints take a cursor but not a search term, so narrowing has to
 * happen here. That is a real limitation rather than a shortcut: with a large
 * resource set the useful page may not be the first one, which is exactly why
 * the source interface exposes a cursor instead of pretending a single call
 * returns everything.
 */
function matches(query: string, ...fields: readonly (string | undefined)[]): boolean {
    if (query === '') return true;
    const needle = query.toLowerCase();
    return fields.some((field) => field?.toLowerCase().includes(needle));
}

/** Backs an `@` trigger with `resources/list` and `resources/templates/list`. */
export function createMentionSource(port: McpPort, options: McpSourceOptions = {}): MentionSource {
    const { serverId, includeTemplates = true } = options;

    const resourceItems = (resources: readonly McpResource[], query: string) =>
        resources
            .filter((resource) => matches(query, resource.title, resource.name, resource.uri))
            .map((resource) => toMentionItem(resource, serverId));

    return {
        async search(query: SourceQuery): Promise<SourceResult<MentionItem>> {
            if (!includeTemplates || !port.listResourceTemplates) {
                const page = await port.listResources(query.cursor);
                return { items: resourceItems(page.resources, query.query), ...cacheHints(page) };
            }

            // Both lists start on the first page, so templates show up at once;
            // after that each is fetched only while it has pages left.
            const first = query.cursor === undefined;
            const cursor = query.cursor === undefined ? {} : readCursor(query.cursor);
            const [resources, templates] = await Promise.all([
                first || cursor.resources !== undefined
                    ? port.listResources(cursor.resources)
                    : undefined,
                first || cursor.templates !== undefined
                    ? port.listResourceTemplates(cursor.templates)
                    : undefined,
            ]);

            const next: MentionCursor = {
                resources: resources?.nextCursor,
                templates: templates?.nextCursor,
            };
            const more = next.resources !== undefined || next.templates !== undefined;

            return {
                items: [
                    ...resourceItems(resources?.resources ?? [], query.query),
                    ...(templates?.resourceTemplates ?? [])
                        .filter((template) => matches(query.query, template.title, template.name))
                        .map((template) => toTemplateMentionItem(template, serverId)),
                ],
                nextCursor: more ? JSON.stringify(next) : undefined,
                ...mergeHints([resources, templates].filter((part) => part !== undefined)),
            };
        },
    };
}

/** Backs a `/` trigger with `prompts/list`, and argument completion when offered. */
export function createCommandSource(port: McpPort, options: McpSourceOptions = {}): CommandSource {
    const { serverId } = options;

    return {
        async search(query: SourceQuery): Promise<SourceResult<CommandItem>> {
            const page = await port.listPrompts(query.cursor);
            const items = page.prompts
                .filter((prompt) => matches(query.query, prompt.title, prompt.name))
                .map((prompt) => toCommandItem(prompt, serverId));

            return { items, ...cacheHints(page) };
        },

        completeArgument: port.complete
            ? async (command, argument, partial, signal, filled) => {
                  const result = await port.complete!(
                      {
                          ref: { type: 'ref/prompt', name: command },
                          argument: { name: argument, value: partial },
                          ...(filled && Object.keys(filled).length > 0
                              ? { context: { arguments: filled } }
                              : {}),
                      },
                      signal,
                  );
                  return result.completion.values;
              }
            : undefined,
    };
}
