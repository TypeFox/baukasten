/**
 * Reads the restricted schema a form-mode elicitation carries.
 *
 * Bounded on purpose and by specification: a flat object of primitives, with
 * enums and multi-selects, and explicitly *not* nested objects, arrays of
 * objects, or the rest of JSON Schema. That restriction is what makes
 * rendering it a mapping rather than a project — unlike a tool's input schema,
 * which is permitted the whole of 2020-12 and cannot be handled this way.
 *
 * Pure, so it is tested against fixtures with no DOM.
 */

export interface EnumOption {
    /** The value as a control holds it: always a string. */
    readonly value: string;
    readonly label: string;
    /**
     * The value as the schema gave it, which is what goes back. A numeric
     * choice sent as its string form is a different value to the server.
     */
    readonly raw: string | number;
}

interface FieldBase {
    readonly name: string;
    /** `title` when the schema gives one, otherwise the property name. */
    readonly title: string;
    readonly description?: string;
    readonly required: boolean;
}

export interface StringField extends FieldBase {
    readonly kind: 'string';
    readonly format?: 'email' | 'uri' | 'date' | 'date-time';
    readonly minLength?: number;
    readonly maxLength?: number;
    readonly defaultValue?: string;
}

export interface NumberField extends FieldBase {
    readonly kind: 'number';
    readonly integer: boolean;
    readonly minimum?: number;
    readonly maximum?: number;
    readonly defaultValue?: number;
}

export interface BooleanField extends FieldBase {
    readonly kind: 'boolean';
    readonly defaultValue?: boolean;
}

export interface EnumField extends FieldBase {
    readonly kind: 'enum';
    readonly options: readonly EnumOption[];
    readonly defaultValue?: string;
}

export interface MultiEnumField extends FieldBase {
    readonly kind: 'multi-enum';
    readonly options: readonly EnumOption[];
    readonly minItems?: number;
    readonly maxItems?: number;
    readonly defaultValue?: readonly string[];
}

/**
 * A required property this form cannot render — a nested object, say.
 *
 * Kept, rather than skipped like an optional one, because skipping it let the
 * form submit without it: an answer the server can only reject, or worse,
 * misread. Its presence leaves the user Decline instead.
 */
export interface UnsupportedField extends FieldBase {
    readonly kind: 'unsupported';
}

export type ElicitationField =
    | StringField
    | NumberField
    | BooleanField
    | EnumField
    | MultiEnumField
    | UnsupportedField;

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Raw)
        : null;
}

function asNumber(value: unknown): number | undefined {
    return typeof value === 'number' ? value : undefined;
}

function asString(value: unknown): string | undefined {
    return typeof value === 'string' ? value : undefined;
}

/**
 * Reads labelled choices.
 *
 * Two spellings, both current: a bare `enum` where the value is its own label,
 * and `oneOf`/`anyOf` entries carrying `const` plus a display `title` — which
 * is how a schema gives a choice a human name distinct from the value sent
 * back.
 */
function readOptions(schema: Raw): readonly EnumOption[] | null {
    const branches = schema.oneOf ?? schema.anyOf;
    if (Array.isArray(branches)) {
        const options = branches
            .map(asRecord)
            .filter((branch): branch is Raw => branch !== null)
            .map((branch) => {
                const value = branch.const;
                if (typeof value !== 'string' && typeof value !== 'number') return null;
                return {
                    value: String(value),
                    label: asString(branch.title) ?? String(value),
                    raw: value,
                };
            })
            .filter((option): option is EnumOption => option !== null);

        // Branches without `const` are not choices; an `enum` beside them still is.
        if (options.length > 0) return options;
    }

    if (Array.isArray(schema.enum)) {
        const options = schema.enum
            .filter((value): value is string | number =>
                ['string', 'number'].includes(typeof value),
            )
            .map((value) => ({ value: String(value), label: String(value), raw: value }));

        return options.length > 0 ? options : null;
    }

    return null;
}

function readField(name: string, raw: unknown, required: boolean): ElicitationField | null {
    const schema = asRecord(raw);
    if (!schema) return null;

    const base = {
        name,
        title: asString(schema.title) ?? name,
        description: asString(schema.description),
        required,
    };

    if (schema.type === 'array') {
        const items = asRecord(schema.items);
        const options = items ? readOptions(items) : null;
        // An array of anything other than a fixed set of choices is outside
        // the restricted subset, so it is not a field we can render.
        if (!options) return null;

        return {
            ...base,
            kind: 'multi-enum',
            options,
            minItems: asNumber(schema.minItems),
            maxItems: asNumber(schema.maxItems),
            defaultValue: Array.isArray(schema.default)
                ? schema.default
                      .map((value) => optionFor(options, value)?.value)
                      .filter((value): value is string => value !== undefined)
                : undefined,
        };
    }

    const options = readOptions(schema);
    if (options) {
        return {
            ...base,
            kind: 'enum',
            options,
            defaultValue: optionFor(options, schema.default)?.value,
        };
    }

    if (schema.type === 'boolean') {
        return {
            ...base,
            kind: 'boolean',
            defaultValue: typeof schema.default === 'boolean' ? schema.default : undefined,
        };
    }

    if (schema.type === 'number' || schema.type === 'integer') {
        return {
            ...base,
            kind: 'number',
            integer: schema.type === 'integer',
            minimum: asNumber(schema.minimum),
            maximum: asNumber(schema.maximum),
            defaultValue: asNumber(schema.default),
        };
    }

    if (schema.type === 'string' || schema.type === undefined) {
        const format = asString(schema.format);
        return {
            ...base,
            kind: 'string',
            format:
                format === 'email' ||
                format === 'uri' ||
                format === 'date' ||
                format === 'date-time'
                    ? format
                    : undefined,
            minLength: asNumber(schema.minLength),
            maxLength: asNumber(schema.maxLength),
            defaultValue: asString(schema.default),
        };
    }

    return null;
}

/** The option a schema value names, whether it was written as a string or a number. */
function optionFor(options: readonly EnumOption[], value: unknown): EnumOption | undefined {
    return options.find((option) => option.raw === value);
}

/**
 * Fields in declaration order. An unreadable optional property is skipped; an
 * unreadable required one becomes an {@link UnsupportedField}.
 */
export function readElicitationSchema(schema: unknown): readonly ElicitationField[] {
    const root = asRecord(schema);
    const properties = root ? asRecord(root.properties) : null;
    if (!properties) return [];

    const required = new Set(
        Array.isArray(root?.required)
            ? root.required.filter((name): name is string => typeof name === 'string')
            : [],
    );

    return Object.entries(properties)
        .map(([name, raw]): ElicitationField | null => {
            const field = readField(name, raw, required.has(name));
            if (field || !required.has(name)) return field;
            const title = asString(asRecord(raw)?.title) ?? name;
            return { name, title, required: true, kind: 'unsupported' };
        })
        .filter((field): field is ElicitationField => field !== null);
}

/** Initial form state, honouring the defaults a schema supplies. */
export function initialValues(
    fields: readonly ElicitationField[],
): Record<string, string | number | boolean | string[]> {
    const values: Record<string, string | number | boolean | string[]> = {};

    for (const field of fields) {
        switch (field.kind) {
            case 'boolean':
                values[field.name] = field.defaultValue ?? false;
                break;
            case 'number':
                if (field.defaultValue !== undefined) values[field.name] = field.defaultValue;
                break;
            case 'multi-enum':
                values[field.name] = [...(field.defaultValue ?? [])];
                break;
            case 'unsupported':
                break;
            default:
                if (field.defaultValue !== undefined) values[field.name] = field.defaultValue;
        }
    }

    return values;
}

/** Field names that are required but still empty. */
export function missingRequired(
    fields: readonly ElicitationField[],
    values: Record<string, unknown>,
): readonly string[] {
    return fields
        .filter((field) => {
            if (!field.required) return false;
            const value = values[field.name];

            if (field.kind === 'multi-enum') return !Array.isArray(value) || value.length === 0;
            if (field.kind === 'boolean') return typeof value !== 'boolean';
            return value === undefined || value === '';
        })
        .map((field) => field.name);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function formatProblem(format: StringField['format'], value: string): string | undefined {
    switch (format) {
        case 'email':
            return EMAIL.test(value) ? undefined : 'Enter an email address.';
        case 'uri':
            try {
                new URL(value);
                return undefined;
            } catch {
                return 'Enter a full address, such as https://example.com.';
            }
        case 'date':
            return DATE.test(value) && !Number.isNaN(Date.parse(value))
                ? undefined
                : 'Enter a date as YYYY-MM-DD.';
        case 'date-time':
            return Number.isNaN(Date.parse(value)) ? 'Enter a date and time.' : undefined;
        default:
            return undefined;
    }
}

/**
 * Why each filled-in value breaks its schema, by field name.
 *
 * Empty values are left to {@link missingRequired}: a field nobody has typed
 * into yet is not wrong, only unfinished. Without this the form sent whatever
 * was typed — `3.5` for an integer of at least 18 — and the server had to
 * reject an answer the user believed was accepted.
 */
export function fieldProblems(
    fields: readonly ElicitationField[],
    values: Record<string, unknown>,
): Readonly<Record<string, string>> {
    const problems: Record<string, string> = {};

    for (const field of fields) {
        const value = values[field.name];
        let problem: string | undefined;

        if (field.kind === 'string' && typeof value === 'string' && value !== '') {
            if (field.minLength !== undefined && value.length < field.minLength) {
                problem = `Use at least ${field.minLength} characters.`;
            } else if (field.maxLength !== undefined && value.length > field.maxLength) {
                problem = `Use at most ${field.maxLength} characters.`;
            } else {
                problem = formatProblem(field.format, value);
            }
        } else if (field.kind === 'number' && typeof value === 'number') {
            if (Number.isNaN(value)) problem = 'Enter a number.';
            else if (field.integer && !Number.isInteger(value)) problem = 'Enter a whole number.';
            else if (field.minimum !== undefined && value < field.minimum) {
                problem = `Enter ${field.minimum} or more.`;
            } else if (field.maximum !== undefined && value > field.maximum) {
                problem = `Enter ${field.maximum} or less.`;
            }
        } else if (field.kind === 'multi-enum' && Array.isArray(value) && value.length > 0) {
            if (field.minItems !== undefined && value.length < field.minItems) {
                problem = `Choose at least ${field.minItems}.`;
            } else if (field.maxItems !== undefined && value.length > field.maxItems) {
                problem = `Choose at most ${field.maxItems}.`;
            }
        }

        if (problem) problems[field.name] = problem;
    }

    return problems;
}

/**
 * The `content` of an accepted answer, as the schema expects it.
 *
 * Choices go back as the values the schema declared, numbers included, and an
 * optional field left empty is left out rather than sent as `""` or `[]` — an
 * empty string where a number belongs is a type error to the server.
 */
export function toContent(
    fields: readonly ElicitationField[],
    values: Record<string, unknown>,
): Record<string, unknown> {
    const content: Record<string, unknown> = {};
    // A control holds a choice as its string form; send what the schema declared.
    const raw = (options: readonly EnumOption[], held: unknown) =>
        options.find((option) => option.value === held)?.raw ?? held;

    for (const field of fields) {
        const value = values[field.name];
        if (value === undefined || value === '') continue;
        if (Array.isArray(value) && value.length === 0 && !field.required) continue;

        if (field.kind === 'enum') {
            content[field.name] = raw(field.options, value);
        } else if (field.kind === 'multi-enum' && Array.isArray(value)) {
            content[field.name] = value.map((item) => raw(field.options, item));
        } else if (field.kind !== 'unsupported') {
            content[field.name] = value;
        }
    }

    return content;
}
