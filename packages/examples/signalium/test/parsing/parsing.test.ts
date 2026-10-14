import { beforeAll, describe, expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EmptyFileSystem, type LangiumDocument } from 'langium';
import { parseHelper } from 'langium/test';
import { createSignaliumServices } from '../../src/language/signalium-module.js';
import {
    isBinaryExpression,
    isPatch,
    isProcessor,
    type Patch,
} from '../../src/language/generated/ast.js';

let parse: ReturnType<typeof parseHelper<Patch>>;

beforeAll(() => {
    const services = createSignaliumServices(EmptyFileSystem);
    parse = parseHelper<Patch>(services.Signalium);
});

function problems(document: LangiumDocument): string[] {
    return [
        ...document.parseResult.lexerErrors.map((error) => error.message),
        ...document.parseResult.parserErrors.map((error) => error.message),
    ];
}

describe('parsing', () => {
    test('reads every kind of element in a patch', async () => {
        const document = await parse(`
            generator osc { type: sine freq: 440 amp: 0.5 }
            control gain { min: 0 max: 1 default: 0.5 }
            processor vca {
                inputs { signal }
                outputs { out = signal * gain }
            }
            screen scope
            osc -> vca.signal
            vca.out -> scope
        `);

        expect(problems(document)).toEqual([]);
        const patch = document.parseResult.value;
        expect(isPatch(patch)).toBe(true);
        expect(patch.elements.map((element) => element.$type)).toEqual([
            'SignalGenerator',
            'Control',
            'Processor',
            'Screen',
            'Link',
            'Link',
        ]);
    });

    test('gives arithmetic its usual precedence', async () => {
        const document = await parse(`
            processor p {
                inputs { a, b, c }
                outputs { out = a + b * c }
            }
        `);

        const processor = document.parseResult.value.elements.find(isProcessor)!;
        // An output *is* its expression: the grammar calls the rule unassigned.
        const output = processor.outputs[0];
        // a + (b * c): the addition is at the top.
        expect(isBinaryExpression(output) && output.op).toBe('+');
    });

    test('rejects a generator without its required amplitude', async () => {
        const document = await parse(`generator osc { type: sine freq: 440 }`);
        expect(problems(document)).not.toEqual([]);
    });
});

describe('the samples', () => {
    const samples = join(__dirname, '..', '..', 'samples');

    test.each(readdirSync(samples).filter((file) => file.endsWith('.sig')))(
        '%s parses without errors',
        async (file) => {
            const document = await parse(readFileSync(join(samples, file), 'utf-8'));
            expect(problems(document)).toEqual([]);
        },
    );
});
