import { beforeAll, describe, expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EmptyFileSystem } from 'langium';
import { parseHelper } from 'langium/test';
import type { Diagnostic } from 'vscode-languageserver';
import { createSignaliumServices } from '../../src/language/signalium-module.js';
import type { Patch } from '../../src/language/generated/ast.js';
import { DIAGNOSTICS, type DiagnosticCode } from '../../src/language/validation/error-codes.js';

let parse: ReturnType<typeof parseHelper<Patch>>;

beforeAll(() => {
    const services = createSignaliumServices(EmptyFileSystem);
    parse = parseHelper<Patch>(services.Signalium);
});

async function diagnostics(text: string): Promise<Diagnostic[]> {
    const document = await parse(text, { validation: true });
    return document.diagnostics ?? [];
}

const codeOf = (diagnostic: Diagnostic) => (diagnostic.data as { code?: string } | undefined)?.code;

/** A small patch every rule's passing case starts from. */
const BASE = `
seq a [x . x .]
voice v : synth
a >> v >> mix.1
mix >> out
`;

interface Rule {
    readonly severity: 'error' | 'warning';
    /** A patch that breaks the rule. */
    readonly fails: string;
    /** The same idea, written so the rule holds. */
    readonly passes: string;
}

const ERROR = 1;
const WARNING = 2;

const RULES: Record<DiagnosticCode, Rule> = {
    'unknown-name': {
        severity: 'error',
        fails: `seq a [x]\nvoice v : synth\na >> vv >> out`,
        passes: BASE,
    },
    'duplicate-name': {
        severity: 'error',
        fails: `${BASE}\nbus a`,
        passes: `${BASE}\nbus b\nb >> out`,
    },
    'unknown-port': {
        severity: 'error',
        fails: `seq a [x]\nvoice v : synth\na >> v >> mix.9\nmix >> out`,
        passes: BASE,
    },
    'unknown-setting': {
        severity: 'error',
        fails: `seq a [x]\nvoice v : metal { wave saw }\na >> v >> out`,
        passes: `seq a [x]\nvoice v : synth { wave saw }\na >> v >> out`,
    },
    'missing-setting': {
        severity: 'error',
        fails: `${BASE}\nknob k { max 1 }\nvoice w : synth { volume k }`,
        passes: `${BASE}\nknob k { min -20 max 0 }\nvoice w : synth { volume k }`,
    },
    'pattern-into-audio': {
        severity: 'error',
        fails: `seq a [x]\na >> reverb(2) >> out`,
        passes: `seq a [x]\nvoice v : synth\na >> v >> reverb(2) >> out`,
    },
    'audio-into-voice': {
        severity: 'error',
        fails: `seq a [x]\nvoice v : synth\nvoice w : synth\na >> v >> w >> out`,
        passes: `seq a [x]\nvoice v : synth\na >> v >> out`,
    },
    'control-on-cable': {
        severity: 'error',
        fails: `${BASE}\nknob k { min 100 max 900 }\nk >> out`,
        passes: `${BASE}\nknob k { min 100 max 900 }\nv >> filter lowpass(k) >> out`,
    },
    'after-out': {
        severity: 'error',
        fails: `seq a [x]\nvoice v : synth\na >> v >> out >> reverb(2)`,
        passes: `seq a [x]\nvoice v : synth\na >> v >> reverb(2) >> out`,
    },
    'chord-needs-poly': {
        severity: 'error',
        fails: `seq c [C3+E3+G3 .]\nvoice v : synth\nc >> v >> out`,
        passes: `seq c [C3+E3+G3 .]\nvoice v : poly synth\nc >> v >> out`,
    },
    'poly-not-supported': {
        severity: 'error',
        fails: `seq a [x]\nvoice n : poly noise\na >> n >> out`,
        passes: `seq a [x]\nvoice n : noise\na >> n >> out`,
    },
    'pitch-ignored': {
        severity: 'warning',
        fails: `seq c [C3 E3]\nvoice n : noise\nc >> n >> out`,
        passes: `seq c [x x]\nvoice n : noise\nc >> n >> out`,
    },
    'out-of-range': {
        severity: 'error',
        fails: `seq a [x]\nvoice v : synth\na >> v >> filter lowpass(30000) >> out`,
        passes: `seq a [x]\nvoice v : synth\na >> v >> filter lowpass(3000) >> out`,
    },
    'range-may-exceed': {
        severity: 'warning',
        fails: `${BASE}\nknob cutoff { min 100 max 4000 }\nlfo w { rate 1/8 depth 600 }\nv >> filter lowpass(cutoff + w) >> out`,
        passes: `${BASE}\nknob cutoff { min 700 max 4000 }\nlfo w { rate 1/8 depth 600 }\nv >> filter lowpass(cutoff + w) >> out`,
    },
    'not-modulatable': {
        severity: 'error',
        fails: `${BASE}\nlfo w { rate 1 depth 2 }\nv >> reverb(w) >> out`,
        passes: `${BASE}\nknob tail { min 1 max 8 }\nv >> reverb(tail) >> out`,
    },
    'cycle-without-delay': {
        severity: 'error',
        fails: `seq s [x]\nvoice v : synth\nbus p\nbus q\ns >> v >> p\np >> q\nq >> p\np >> out`,
        passes: `seq s [x]\nvoice v : synth\nbus p\nbus q\ns >> v >> p\np >> q\nq >> delay(1/8, .3) >> p\np >> out`,
    },
    'bad-time': {
        severity: 'error',
        fails: `seq a [x .] every 1/3\nvoice v : synth\na >> v >> out`,
        passes: `seq a [x .] every 1/8t\nvoice v : synth\na >> v >> out`,
    },
    'empty-seq': {
        severity: 'error',
        fails: `seq a [. . _]\nvoice v : synth\na >> v >> out`,
        passes: `seq a [x . _]\nvoice v : synth\na >> v >> out`,
    },
    'tempo-twice': {
        severity: 'error',
        fails: `tempo 120\ntempo 90\n${BASE}`,
        passes: `tempo 120\n${BASE}`,
    },
    silent: {
        severity: 'warning',
        fails: `seq a [x]\nvoice v : synth\nbus b\na >> v >> b`,
        passes: `seq a [x]\nvoice v : synth\nbus b\na >> v >> b\nb >> out`,
    },
    unused: {
        severity: 'warning',
        fails: `${BASE}\nknob k { min 0 max 1 }`,
        passes: `knob k { min -20 max 0 }\nseq a [x]\nvoice v : synth { volume k }\na >> v >> out`,
    },
};

describe('every validation rule', () => {
    test('has a failing and a passing case here', () => {
        expect(Object.keys(RULES).sort()).toEqual(Object.keys(DIAGNOSTICS).sort());
    });

    for (const [code, rule] of Object.entries(RULES)) {
        test(`${code}: reported as ${rule.severity} when broken`, async () => {
            const found = (await diagnostics(rule.fails)).filter(
                (diagnostic) => codeOf(diagnostic) === code,
            );
            expect(found.length).toBeGreaterThan(0);
            expect(found[0].severity).toBe(rule.severity === 'error' ? ERROR : WARNING);
        });

        test(`${code}: not reported when kept`, async () => {
            const found = await diagnostics(rule.passes);
            expect(found.filter((diagnostic) => codeOf(diagnostic) === code)).toEqual([]);
        });
    }

    test('an unknown voice or effect kind is a parse error, not a validator crash', async () => {
        const found = await diagnostics('voice v : nonsense\nv >> nowhere(1) >> mix.1\n');
        expect(found.length).toBeGreaterThan(0);
        expect(found.map((diagnostic) => diagnostic.message).join('\n')).not.toMatch(
            /error occurred during validation/,
        );
    });
});

describe('messages an agent can act on', () => {
    test('a misspelt name suggests the closest one', async () => {
        const [found] = (await diagnostics(RULES['unknown-name'].fails)).filter(
            (diagnostic) => codeOf(diagnostic) === 'unknown-name',
        );
        expect(found.message).toBe("There is no 'vv'. Did you mean 'v'?");
        expect(found.data).toMatchObject({ name: 'vv', suggestion: 'v' });
    });

    test('an unknown word lists the accepted ones', async () => {
        const [found] = await diagnostics(
            `seq a [x]\nvoice v : synth { wave sawtooth }\na >> v >> out`,
        );
        expect(codeOf(found)).toBe('unknown-setting');
        expect(found.message).toBe("'sawtooth' isn't a wave; use sine, square, saw, triangle.");
    });

    test('a pattern into an effect says where the voice goes', async () => {
        const [found] = await diagnostics(RULES['pattern-into-audio'].fails);
        expect(found.message).toBe(
            "A pattern can't patch into an effect: put a voice between 'a' and reverb.",
        );
    });

    test('a constant out of range gives the range', async () => {
        const [found] = await diagnostics(RULES['out-of-range'].fails);
        expect(found.message).toBe('The filter freq must be 20 to 20000 Hz; 30000 is too high.');
        expect(found.data).toMatchObject({ range: [20, 20000], value: 30000 });
    });

    test('a modulation range is worked out from the knob and the lfo', async () => {
        const [found] = (await diagnostics(RULES['range-may-exceed'].fails)).filter(
            (diagnostic) => codeOf(diagnostic) === 'range-may-exceed',
        );
        expect(found.data).toMatchObject({ reach: [-500, 4600] });
    });

    test('a loop names its path', async () => {
        const [found] = (await diagnostics(RULES['cycle-without-delay'].fails)).filter(
            (diagnostic) => codeOf(diagnostic) === 'cycle-without-delay',
        );
        expect(found.message).toMatch(/^p → q → p forms a loop with no delay/);
    });
});

describe('the samples', () => {
    const samples = join(__dirname, '..', '..', 'samples');

    test.each(readdirSync(samples).filter((file) => file.endsWith('.sig')))(
        '%s validates with no diagnostics',
        async (file) => {
            expect(await diagnostics(readFileSync(join(samples, file), 'utf-8'))).toEqual([]);
        },
    );
});
