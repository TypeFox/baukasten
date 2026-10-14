import { beforeAll, describe, expect, test } from 'vitest';
import { EmptyFileSystem } from 'langium';
import { expectCompletion, parseHelper } from 'langium/test';
import {
    createSignaliumServices,
    type SignaliumServices,
} from '../../src/language/signalium-module.js';
import {
    isChain,
    isControlRef,
    isEffect,
    isRefEndpoint,
    isScreen,
    type Patch,
} from '../../src/language/generated/ast.js';

let services: SignaliumServices;
let parse: ReturnType<typeof parseHelper<Patch>>;

beforeAll(() => {
    services = createSignaliumServices(EmptyFileSystem).Signalium;
    parse = parseHelper<Patch>(services);
});

describe('linking', () => {
    test('cables and screens resolve to declarations, settings to knobs and lfos', async () => {
        const document = await parse(`
            knob cutoff { min 700 max 4000 }
            seq s [x]
            voice v : synth
            s >> v >> filter lowpass(cutoff) >> out
            scope view <- v
        `);
        const patch = document.parseResult.value;
        const chain = patch.statements.find(isChain)!;
        const screen = patch.statements.find(isScreen)!;

        expect(isRefEndpoint(chain.source) && chain.source.target.ref?.$type).toBe('Seq');
        expect(isRefEndpoint(chain.stages[0]) && chain.stages[0].target.ref?.$type).toBe('Voice');
        const filter = chain.stages[1];
        const cutoff = isEffect(filter) ? filter.args[0].value : undefined;
        expect(isControlRef(cutoff) && cutoff.control.ref?.$type).toBe('Knob');
        expect(isRefEndpoint(screen.target) && screen.target.target.ref?.$type).toBe('Voice');
    });

    test('a setting cannot name a voice, only a knob or an lfo', async () => {
        const document = await parse(`
            seq s [x]
            voice v : synth
            s >> v >> filter lowpass(v) >> out
        `);
        await services.shared.workspace.DocumentBuilder.build([document], { validation: true });
        const codes = document.diagnostics?.map((d) => (d.data as { code?: string }).code);
        expect(codes).toContain('unknown-name');
    });
});

describe('completion', () => {
    test('offers the settings of the voice being written', async () => {
        await expectCompletion(services)({
            text: 'voice kick : membrane { <|> }',
            index: 0,
            assert: (completions) => {
                const labels = completions.items.map((item) => item.label);
                expect(labels).toEqual(
                    expect.arrayContaining(['pitch', 'decay', 'sweep', 'octaves']),
                );
                expect(labels).not.toContain('wave');
            },
        });
    });

    test("offers an effect's named arguments", async () => {
        await expectCompletion(services)({
            text: 'seq s [x]\nvoice v : synth\ns >> v >> delay(1/8, <|>) >> out',
            index: 0,
            assert: (completions) => {
                expect(completions.items.map((item) => item.label)).toEqual(
                    expect.arrayContaining(['time', 'feedback', 'wet']),
                );
            },
        });
    });

    test("offers mix's inputs", async () => {
        await expectCompletion(services)({
            text: 'seq s [x]\nvoice v : synth\ns >> v >> mix.<|>',
            index: 0,
            assert: (completions) => {
                expect(completions.items.map((item) => item.label)).toEqual(
                    expect.arrayContaining(['.1', '.8']),
                );
            },
        });
    });

    test('offers knobs and lfos where a setting reads one', async () => {
        await expectCompletion(services)({
            text: 'knob cutoff { min 700 max 4000 }\nlfo wob { rate 2 depth 100 }\nseq s [x]\nvoice v : synth\ns >> v >> filter lowpass(<|>) >> out',
            index: 0,
            assert: (completions) => {
                expect(completions.items.map((item) => item.label)).toEqual(
                    expect.arrayContaining(['cutoff', 'wob']),
                );
            },
        });
    });

    test('offers voice kinds after the colon', async () => {
        await expectCompletion(services)({
            text: 'voice v : <|>',
            index: 0,
            assert: (completions) => {
                expect(completions.items.map((item) => item.label)).toEqual(
                    expect.arrayContaining(['synth', 'membrane', 'metal', 'noise', 'poly']),
                );
            },
        });
    });
});
