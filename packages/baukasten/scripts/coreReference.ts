/**
 * The props of `baukasten-ui/core`'s components, as a short markdown
 * reference for agents writing widget renderers. It is read from the types
 * with the TypeScript compiler, so it says what the components take.
 *
 * `scripts/generate-core-reference.ts` writes it to
 * `src/widgets/coreReference.ts`; `src/widgets/instructions.test.ts` fails
 * when the committed one is not what this returns.
 */

import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import ts from 'typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');
const source = `${root}/src/`;

/** Not for a widget: the frame has the styles already, and portals stay in it anyway. */
const SKIPPED = new Set(['GlobalStyles', 'PortalProvider', 'Styles']);
/** Every component takes these; listing them on each says nothing. */
const COMMON = new Set(['className', 'style', 'ref', 'key']);
const DESCRIPTION_LENGTH = 100;
/** A union longer than this, such as every codicon's name, is summarised. */
const LONGEST_UNION = 12;

/** React's names for the elements whose attributes a component takes. */
const ELEMENTS: Record<string, string> = {
    Anchor: 'a',
    Paragraph: 'p',
    Heading: 'h1',
    Image: 'img',
    TextArea: 'textarea',
};

/** The first line of a doc comment, which is where the components' comments put their summary. */
function summary(text: string): string {
    const line = text.trim().split('\n')[0]?.trim() ?? '';
    const sentence = /^(.+?[.!?])(\s|$)/.exec(line)?.[1] ?? line;
    return sentence.length > DESCRIPTION_LENGTH
        ? `${sentence.slice(0, DESCRIPTION_LENGTH - 1).trimEnd()}…`
        : sentence;
}

export function coreReference(): string {
    const entryFile = `${root}/src/core.ts`;
    const program = ts.createProgram([entryFile], {
        jsx: ts.JsxEmit.ReactJSX,
        strict: true,
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        skipLibCheck: true,
        noEmit: true,
    });
    const checker = program.getTypeChecker();
    const entry = program.getSourceFile(entryFile);
    const module = entry && checker.getSymbolAtLocation(entry);
    if (!module) throw new Error('src/core.ts was not found, or has no exports.');

    const inSource = (node: ts.Node) => node.getSourceFile().fileName.startsWith(source);
    const isOurs = (symbol: ts.Symbol | undefined) => (symbol?.declarations ?? []).some(inSource);
    const flags =
        ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseSingleQuotesForStringLiteralType;

    /** Object types of ours that props refer to, such as `SelectOption`: listed after the components. */
    const referenced = new Map<string, ts.InterfaceDeclaration>();

    const printType = (type: ts.Type, at: ts.Node): string => {
        if (type.isUnion() && type.types.length > LONGEST_UNION) {
            const literals = type.types.filter((member) => member.isStringLiteral());
            const examples = literals.slice(0, 3).map((member) => `'${member.value}'`);
            return `string (one of ${literals.length}, such as ${examples.join(', ')})`;
        }
        if (type.isUnion() && type.types.every((member) => member.isNumberLiteral())) {
            return type.types
                .map((member) => (member as ts.NumberLiteralType).value)
                .sort((a, b) => a - b)
                .join(' | ');
        }
        if (type.isUnion()) return type.types.map((member) => printType(member, at)).join(' | ');
        return checker.typeToString(type, at, flags);
    };

    const collectReferences = (node: ts.Node) => {
        if (ts.isTypeReferenceNode(node)) {
            const symbol = checker.getSymbolAtLocation(node.typeName);
            const target =
                symbol && symbol.flags & ts.SymbolFlags.Alias
                    ? checker.getAliasedSymbol(symbol)
                    : symbol;
            const declaration = target?.declarations?.find(ts.isInterfaceDeclaration);
            if (declaration && inSource(declaration)) {
                referenced.set(declaration.name.text, declaration);
            }
        }
        node.forEachChild(collectReferences);
    };

    /**
     * A prop's type as written, with our own aliases spelled out (an agent
     * has no source to look `ButtonVariant` up in) and React's left named.
     */
    const printProp = (prop: ts.Symbol, at: ts.Node): string => {
        const declaration = prop.declarations?.find(inSource) as ts.PropertySignature | undefined;
        const node = declaration?.type;
        const type = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(prop, at));
        if (!node) return printType(type, at);
        // Spelled out: our aliases, unions of literals however they were written
        // (`Extract<FontSize, 'sm' | 'md'>`), and unions too long to print.
        const literals = type.isUnion() && type.types.every((member) => member.isLiteral());
        const ownAlias = type.aliasSymbol && isOurs(type.aliasSymbol) && type.isUnion();
        if (ownAlias || literals || (type.isUnion() && type.types.length > LONGEST_UNION)) {
            return printType(type, at);
        }
        collectReferences(node);
        return node.getText().replace(/\s+/g, ' ');
    };

    const propLine = (prop: ts.Symbol, at: ts.Node): string => {
        const optional = (prop.flags & ts.SymbolFlags.Optional) !== 0;
        const fallback = prop
            .getJsDocTags(checker)
            .find((tag) => tag.name === 'default')
            ?.text?.map((part) => part.text)
            .join('')
            .trim();
        const description = summary(ts.displayPartsToString(prop.getDocumentationComment(checker)));
        return `\`${prop.getName()}${optional ? '?' : ''}: ${printProp(prop, at)}\`${
            fallback && fallback !== 'undefined' ? ` = \`${fallback}\`` : ''
        }${description ? ` — ${description}` : ''}`;
    };

    /** Our own props of a props type, and the element whose attributes it also takes. */
    const describeProps = (props: ts.Type, at: ts.Node) => {
        const own = new Map<string, string>();
        const elements = new Map<string, number>();
        for (const prop of checker.getPropertiesOfType(props)) {
            if (COMMON.has(prop.getName())) continue;
            if (!(prop.declarations ?? []).some(inSource)) {
                // One of React's attributes for an element: its handlers name the element.
                const text = checker.typeToString(checker.getTypeOfSymbolAtLocation(prop, at));
                const element = /<HTML(\w+)Element>/.exec(text)?.[1];
                if (element) elements.set(element, (elements.get(element) ?? 0) + 1);
                continue;
            }
            own.set(prop.getName(), propLine(prop, at));
        }
        const element = [...elements].sort((a, b) => b[1] - a[1])[0]?.[0];
        return { own, element };
    };

    const entries: string[] = [];
    for (const exported of checker.getExportsOfModule(module)) {
        const name = exported.getName();
        if (!/^[A-Z]/.test(name) || SKIPPED.has(name)) continue;
        const symbol =
            exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
        if (!(symbol.flags & ts.SymbolFlags.Value)) continue;
        const at = symbol.valueDeclaration ?? symbol.declarations?.[0];
        if (!at) continue;
        const signature = checker.getTypeOfSymbolAtLocation(symbol, at).getCallSignatures()[0];
        const parameter = signature?.getParameters()[0];
        if (!parameter) continue;
        const props = checker.getTypeOfSymbolAtLocation(parameter, at);

        // Props that are a union, such as Select's single and multiple forms: the
        // first form in full, then what each other form changes.
        const forms = props.isUnion() ? props.types : [props];
        const first = describeProps(forms[0], at);
        const lines = [...first.own.values()].map((line) => `  - ${line}`);
        for (const form of forms.slice(1)) {
            const { own } = describeProps(form, at);
            const changed = [...own].filter(([prop, line]) => first.own.get(prop) !== line);
            if (changed.length === 0) continue;
            lines.push(`  - Or instead:`, ...changed.map(([, line]) => `    - ${line}`));
        }
        const element = first.element && (ELEMENTS[first.element] ?? first.element.toLowerCase());
        const also = element ? ` Also takes the attributes of \`<${element}>\`.` : '';
        entries.push(`- **${name}**${also}\n${lines.join('\n')}`);
    }

    const types = [...referenced.values()].map((declaration) => {
        const type = checker.getTypeAtLocation(declaration);
        const fields = checker
            .getPropertiesOfType(type)
            .map((prop) => `  - ${propLine(prop, declaration)}`);
        const parameters = declaration.typeParameters
            ? `<${declaration.typeParameters.map((parameter) => parameter.getText()).join(', ')}>`
            : '';
        return `- \`${declaration.name.text}${parameters}\`\n${fields.join('\n')}`;
    });

    return `Import the components by name: \`import { Button, Input } from 'baukasten-ui/core'\`. They are styled with the host's theme already. Their props, with defaults:

${entries.join('\n')}

Types the props refer to:

${types.join('\n')}
`;
}

/** The module `src/widgets/coreReference.ts`, which holds {@link coreReference}'s text. */
export function coreReferenceModule(): string {
    const text = coreReference().replace(/[\\`]|\$\{/g, (match) => `\\${match}`);
    return `// Generated by scripts/generate-core-reference.ts from the types of src/core.ts. Do not edit.

/**
 * The props of \`baukasten-ui/core\`'s components, as markdown: give it to
 * agents as that library's \`docs\` where renderers may import it.
 *
 * \`\`\`ts
 * libraries: [{ specifier: 'baukasten-ui/core', docs: BAUKASTEN_CORE_REFERENCE, … }]
 * \`\`\`
 */
export const BAUKASTEN_CORE_REFERENCE = \`${text}\`;
`;
}
