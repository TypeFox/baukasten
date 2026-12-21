/**
 * Checking what crosses into the hub: JSON Schema validation, and that a
 * value is plain JSON within a size.
 *
 * The validator is `@cfworker/json-schema`: small, no dependencies, and it
 * interprets schemas rather than compiling them with `new Function`, so it
 * runs under a strict CSP as well as in Node.
 */

import { Validator, type Schema } from '@cfworker/json-schema';
import type { JsonSchema } from './types';

/** A failed check, worded for the agent: each problem names where in the value it is. */
export class WidgetValidationError extends Error {
    constructor(
        message: string,
        readonly problems: readonly string[] = [],
    ) {
        super(
            problems.length > 0
                ? `${message}\n${problems.map((p) => `- ${p}`).join('\n')}`
                : message,
        );
        this.name = 'WidgetValidationError';
    }
}

const validators = new WeakMap<object, Validator>();

function validatorFor(schema: JsonSchema): Validator {
    let validator = validators.get(schema);
    if (!validator) {
        // Short-circuit off: every problem at once, so the agent fixes them in one go.
        validator = new Validator(schema as Schema, '2020-12', false);
        validators.set(schema, validator);
    }
    return validator;
}

/** `#/a/0/b` → `data.a[0].b`, the way the agent wrote the value. */
function where(root: string, instanceLocation: string): string {
    const parts = instanceLocation.replace(/^#\/?/, '').split('/').filter(Boolean);
    return parts.reduce(
        (path, part) =>
            /^\d+$/.test(part)
                ? `${path}[${part}]`
                : `${path}.${part.replace(/~1/g, '/').replace(/~0/g, '~')}`,
        root,
    );
}

/**
 * The problems with `value` against `schema`, worded for the agent, or none.
 * Only the most specific of each location's errors is kept: the validator
 * reports the failed `properties` keyword above every failed property.
 */
export function validateAgainstSchema(
    schema: JsonSchema,
    value: unknown,
    root = 'data',
): readonly string[] {
    let result;
    try {
        result = validatorFor(schema).validate(value);
    } catch (error) {
        return [`The schema itself could not be used: ${(error as Error).message}`];
    }
    if (result.valid) return [];
    const problems: string[] = [];
    const seen = new Set<string>();
    for (const unit of result.errors) {
        // Summaries of the errors below them, which are listed on their own.
        if (['properties', 'items', 'allOf', '$ref', 'prefixItems'].includes(unit.keyword))
            continue;
        const text = `${where(root, unit.instanceLocation)}: ${unit.error}`;
        if (!seen.has(text)) {
            seen.add(text);
            problems.push(text);
        }
    }
    return problems.length > 0 ? problems : ['does not match the schema'];
}

/** Throws a {@link WidgetValidationError} unless `value` matches `schema`. */
export function assertMatchesSchema(
    schema: JsonSchema | undefined,
    value: unknown,
    what: string,
    root = 'data',
): void {
    if (!schema) return;
    const problems = validateAgainstSchema(schema, value, root);
    if (problems.length > 0) {
        throw new WidgetValidationError(`${what} does not match its schema:`, problems);
    }
}

/** Why `value` is not plain JSON, naming where, or `undefined` when it is. */
export function notJson(value: unknown, path = 'value'): string | undefined {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
    if (typeof value === 'number') {
        return Number.isFinite(value) ? undefined : `${path} is ${value}, which JSON cannot carry.`;
    }
    if (Array.isArray(value)) {
        for (let at = 0; at < value.length; at++) {
            if (value[at] === undefined) return `${path}[${at}] is undefined.`;
            const problem = notJson(value[at], `${path}[${at}]`);
            if (problem) return problem;
        }
        return;
    }
    if (typeof value === 'object') {
        const proto = Object.getPrototypeOf(value);
        if (proto !== Object.prototype && proto !== null) {
            return `${path} is a ${(value as object).constructor?.name ?? 'object'}, not plain data.`;
        }
        for (const [key, item] of Object.entries(value)) {
            if (item === undefined) continue;
            const problem = notJson(item, `${path}.${key}`);
            if (problem) return problem;
        }
        return;
    }
    return `${path} is a ${typeof value}, not plain data.`;
}

/** Its size as UTF-8 JSON, the way `ui/set-view-state` counts it. */
export function jsonBytes(value: unknown): number {
    return new TextEncoder().encode(JSON.stringify(value) ?? '').length;
}

/**
 * Throws a {@link WidgetValidationError} unless `value` is plain JSON of at
 * most `maxBytes`.
 */
export function assertJson(value: unknown, what: string, maxBytes?: number): void {
    const problem = notJson(value, what);
    if (problem) throw new WidgetValidationError(problem);
    if (maxBytes !== undefined) {
        const size = jsonBytes(value);
        if (size > maxBytes) {
            throw new WidgetValidationError(
                `${what} is ${size} bytes as JSON; the limit is ${maxBytes}.`,
            );
        }
    }
}
