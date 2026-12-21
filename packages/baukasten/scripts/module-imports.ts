/**
 * What a built module imports, read from its syntax tree.
 *
 * The entry checks used to match `from "…"` and `require("…")` with a regular
 * expression, which also matched text: a guide that shows
 * `import { useState } from 'react'` as an example read as an import of React.
 * Parsing tells code from strings.
 */

import { parse, type Node } from 'acorn';
import { simple } from 'acorn-walk';

interface Literalish extends Node {
    readonly value?: unknown;
    readonly expressions?: readonly unknown[];
    readonly quasis?: readonly { readonly value: { readonly cooked?: string | null } }[];
}

/** A string literal's value, or a template literal's without substitutions. */
function staticString(node: Node | null | undefined): string | undefined {
    const candidate = node as Literalish | null | undefined;
    if (candidate?.type === 'Literal' && typeof candidate.value === 'string')
        return candidate.value;
    if (candidate?.type === 'TemplateLiteral' && candidate.expressions?.length === 0) {
        return candidate.quasis?.[0]?.value.cooked ?? undefined;
    }
    return undefined;
}

/**
 * Static imports, re-exports, dynamic imports and `require` calls with a
 * literal specifier, in the order they appear. `.cjs` files are parsed as
 * scripts, everything else as modules.
 */
export function moduleImports(source: string, file: string): string[] {
    const ast = parse(source, {
        ecmaVersion: 'latest',
        sourceType: file.endsWith('.cjs') ? 'script' : 'module',
        allowHashBang: true,
    });
    const found: string[] = [];
    const add = (node: Node | null | undefined) => {
        const specifier = staticString(node);
        if (specifier !== undefined) found.push(specifier);
    };
    simple(ast, {
        ImportDeclaration: (node) => add(node.source),
        ExportNamedDeclaration: (node) => add(node.source),
        ExportAllDeclaration: (node) => add(node.source),
        ImportExpression: (node) => add(node.source),
        CallExpression: (node) => {
            if (node.callee.type === 'Identifier' && node.callee.name === 'require') {
                add(node.arguments[0] as Node | undefined);
            }
        },
    });
    return found;
}
