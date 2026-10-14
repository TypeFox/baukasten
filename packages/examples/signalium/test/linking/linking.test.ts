import { beforeAll, describe, expect, test } from 'vitest';
import { EmptyFileSystem } from 'langium';
import { parseHelper } from 'langium/test';
import { createSignaliumServices } from '../../src/language/signalium-module.js';
import {
    isBinaryExpression,
    isInputReference,
    isLink,
    isProcessor,
    type Patch,
} from '../../src/language/generated/ast.js';

let parse: ReturnType<typeof parseHelper<Patch>>;

beforeAll(() => {
    const services = createSignaliumServices(EmptyFileSystem);
    parse = parseHelper<Patch>(services.Signalium);
});

const patch = `
    generator osc { type: sine freq: 220 amp: 0.5 }
    control gain { min: 0 max: 1 default: 0.5 }
    processor vca {
        inputs { signal }
        outputs { out = signal * gain }
    }
    screen scope
    osc -> vca.signal
    vca.out -> scope
`;

describe('linking', () => {
    test('resolves a link to the processor input it names', async () => {
        const document = await parse(patch);
        const [into] = document.parseResult.value.elements.filter(isLink);

        expect(into.source.element.ref?.name).toBe('osc');
        expect(into.target.field?.ref?.name).toBe('signal');
        expect(into.target.parent?.element.ref?.name).toBe('vca');
    });

    test('resolves a link from the processor output it names', async () => {
        const document = await parse(patch);
        const [, out] = document.parseResult.value.elements.filter(isLink);

        expect(out.source.field?.ref?.name).toBe('out');
        expect(out.target.element.ref?.name).toBe('scope');
    });

    test("lets an expression read its processor's inputs and the patch's controls", async () => {
        const document = await parse(patch);
        const processor = document.parseResult.value.elements.find(isProcessor)!;
        const output = processor.outputs[0];

        expect(isBinaryExpression(output)).toBe(true);
        const references = isBinaryExpression(output) ? [output.left, output.right] : [];
        expect(
            references.map((node) =>
                isInputReference(node) ? node.variable.ref?.name : undefined,
            ),
        ).toEqual(['signal', 'gain']);
    });

    test('reports a link to an input the processor does not have', async () => {
        const document = await parse(`
            generator osc { type: sine freq: 220 amp: 0.5 }
            processor vca { inputs { signal } outputs { out = signal } }
            osc -> vca.missing
        `);
        const [link] = document.parseResult.value.elements.filter(isLink);

        expect(link.target.field?.ref).toBeUndefined();
        expect(link.target.field?.error?.message).toMatch(/missing/);
    });
});
