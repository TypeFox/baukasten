import { beforeAll, describe, expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EmptyFileSystem, type LangiumDocument } from 'langium';
import { parseHelper } from 'langium/test';
import { createSignaliumServices } from '../../src/language/signalium-module.js';
import {
    isChain,
    isChord,
    isEffect,
    isEnvelope,
    isGroup,
    isHit,
    isHold,
    isMixEndpoint,
    isNumberLit,
    isRest,
    isSeq,
    isTimeLit,
    isVoice,
    type Patch,
} from '../../src/language/generated/ast.js';
import { portNumber } from '../../src/language/model.js';

let parse: ReturnType<typeof parseHelper<Patch>>;

beforeAll(() => {
    const services = createSignaliumServices(EmptyFileSystem);
    parse = parseHelper<Patch>(services.Signalium);
});

function errorsOf(document: LangiumDocument<Patch>): string[] {
    return [
        ...document.parseResult.lexerErrors.map((error) => error.message),
        ...document.parseResult.parserErrors.map((error) => error.message),
    ];
}

async function parsed(text: string): Promise<Patch> {
    const document = await parse(text);
    expect(errorsOf(document)).toEqual([]);
    return document.parseResult.value;
}

describe('parsing', () => {
    test('reads every kind of step', async () => {
        const patch = await parsed(`seq s [x X . _ C2 Eb3+G3+Bb3 (x x)] every 1/8t`);
        const seq = patch.statements[0];
        if (!isSeq(seq)) throw new Error('expected a seq');

        const [hit, accent, rest, hold, note, chord, group] = seq.steps;
        expect(isHit(hit) && !hit.accent).toBe(true);
        expect(isHit(accent) && accent.accent).toBe(true);
        expect(isRest(rest)).toBe(true);
        expect(isHold(hold)).toBe(true);
        expect(isChord(note) && note.notes).toEqual(['C2']);
        expect(isChord(chord) && chord.notes).toEqual(['Eb3', 'G3', 'Bb3']);
        expect(isGroup(group) && group.steps.length).toBe(2);
        expect(seq.every).toMatchObject({ count: 1, division: 8, modifier: 't' });
    });

    test('keeps numbers apart where only whitespace separates them', async () => {
        const patch = await parsed(`voice v : synth { env [1.5 1 .8 4] volume -10 }`);
        const voice = patch.statements[0];
        if (!isVoice(voice)) throw new Error('expected a voice');

        const env = voice.settings[0].value;
        expect(isEnvelope(env) && [env.attack, env.decay, env.sustain, env.release]).toEqual([
            1.5, 1, 0.8, 4,
        ]);
        const volume = voice.settings[1].value;
        expect(isNumberLit(volume) && volume.value).toBe(-10);
    });

    test('reads mix ports, inline effects and named arguments', async () => {
        const patch = await parsed(`
            seq s [x]
            voice v : synth
            s >> v >> delay(3/16, .35, wet: .2) >> mix.3
            mix >> out
        `);
        const chain = patch.statements.find(isChain)!;
        const [, delay, mix] = chain.stages;

        expect(isEffect(delay) && delay.kind).toBe('delay');
        if (!isEffect(delay)) return;
        expect(isTimeLit(delay.args[0].value) && delay.args[0].value).toMatchObject({
            count: 3,
            division: 16,
        });
        expect(delay.args[2].name).toBe('wet');
        expect(isMixEndpoint(mix) && portNumber(mix.port!)).toBe(3);
    });

    test('reads modulation expressions with precedence', async () => {
        const patch = await parsed(`
            knob cutoff { min 700 max 4000 }
            lfo wobble { rate 1/8 depth 600 }
            seq s [x]
            voice v : synth
            s >> v >> filter lowpass(cutoff + wobble * 2) >> out
        `);
        const chain = patch.statements.find(isChain)!;
        const filter = chain.stages[1];
        if (!isEffect(filter)) throw new Error('expected a filter');

        expect(filter.filter).toBe('lowpass');
        expect(filter.args[0].value).toMatchObject({ op: '+', right: { op: '*' } });
    });
});

describe('the samples', () => {
    const samples = join(__dirname, '..', '..', 'samples');

    test.each(readdirSync(samples).filter((file) => file.endsWith('.sig')))(
        '%s parses',
        async (file) => {
            const document = await parse(readFileSync(join(samples, file), 'utf-8'));
            expect(errorsOf(document)).toEqual([]);
        },
    );
});
