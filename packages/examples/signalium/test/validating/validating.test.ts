import { beforeAll, describe, expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EmptyFileSystem } from 'langium';
import { parseHelper } from 'langium/test';
import type { Diagnostic } from 'vscode-languageserver';
import { createSignaliumServices } from '../../src/language/signalium-module.js';
import type { Patch } from '../../src/language/generated/ast.js';
import { SignaliumErrorCodes } from '../../src/language/validation/error-codes.js';

let parse: ReturnType<typeof parseHelper<Patch>>;

beforeAll(() => {
    const services = createSignaliumServices(EmptyFileSystem);
    parse = parseHelper<Patch>(services.Signalium);
});

async function diagnostics(text: string): Promise<Diagnostic[]> {
    const document = await parse(text, { validation: true });
    return document.diagnostics ?? [];
}

const codes = (found: Diagnostic[]) => found.map((diagnostic) => diagnostic.code);

describe('validation', () => {
    test('rejects a control whose default lies outside its range', async () => {
        const found = await diagnostics(`control gain { min: 0 max: 1 default: 2 }`);

        expect(codes(found)).toContain(SignaliumErrorCodes.CONTROL_VALUE_NOT_IN_RANGE);
        expect(
            found.find((d) => d.code === SignaliumErrorCodes.CONTROL_VALUE_NOT_IN_RANGE)?.severity,
        ).toBe(1);
    });

    test('warns about a generator amplitude outside 0 to 1', async () => {
        expect(codes(await diagnostics(`generator g { type: sine freq: 1 amp: 2 }`))).toContain(
            SignaliumErrorCodes.GENERATOR_AMPLITUDE_NOT_IN_RANGE,
        );
        expect(codes(await diagnostics(`generator g { type: sine freq: 1 amp: -1 }`))).toContain(
            SignaliumErrorCodes.GENERATOR_AMPLITUDE_NOT_IN_RANGE,
        );
    });

    test('warns about a harmonic object missing or repeating attributes', async () => {
        const found = await diagnostics(`
            processor h {
                inputs { x }
                outputs { o = harmonic { base: 1, base: 2 } }
            }
        `);

        expect(codes(found)).toContain(SignaliumErrorCodes.HARM_OBJ_MANDATORY_ATTR_MISSING);
        expect(codes(found)).toContain(SignaliumErrorCodes.HARM_OBJ_ATTR_NOT_UNIQUE);
    });

    test('raises nothing for a correct patch', async () => {
        const found = await diagnostics(`
            generator osc { type: sine freq: 440 amp: 0.5 }
            control gain { min: 0 max: 1 default: 0.5 }
            processor vca { inputs { signal } outputs { out = signal * gain } }
            screen scope
            osc -> vca.signal
            vca.out -> scope
        `);

        expect(found).toEqual([]);
    });
});

describe('the samples', () => {
    const samples = join(__dirname, '..', '..', 'samples');

    test.each(readdirSync(samples).filter((file) => file.endsWith('.sig')))(
        '%s has no errors',
        async (file) => {
            const found = await diagnostics(readFileSync(join(samples, file), 'utf-8'));
            // Warnings (an amplitude above 1, say) are the samples' own business.
            expect(found.filter((diagnostic) => diagnostic.severity === 1)).toEqual([]);
        },
    );
});
