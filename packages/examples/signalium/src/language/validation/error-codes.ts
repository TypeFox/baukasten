/**
 * Every diagnostic's code, and what it means. The codes are stable: the
 * agent's validate tool reports them, and an agent fixes a patch by them.
 * See the validation table in docs/language.md.
 */
export const DIAGNOSTICS = {
    'unknown-name':
        'A reference to nothing declared. The data names the closest declared name, when there is one.',
    'duplicate-name': 'Two declarations share a name.',
    'unknown-port': "A '.N' outside a module's inputs, or on a module that has none.",
    'unknown-setting':
        "A setting the voice, effect, knob or lfo doesn't have, or a word it doesn't accept.",
    'missing-setting': 'A knob without min or max.',
    'pattern-into-audio': 'A pattern cabled into anything but a voice.',
    'audio-into-voice': 'Audio cabled into a voice; voices only play patterns.',
    'control-on-cable':
        'A knob or lfo used as a chain stage; controls set settings, they carry no audio.',
    'after-out': 'A stage after out, or out as a source.',
    'chord-needs-poly': 'A chord step played by a voice without poly.',
    'poly-not-supported': 'poly on a voice kind PolySynth cannot hold (pluck, metal, noise).',
    'pitch-ignored': 'Notes played by a voice that has no pitch.',
    'out-of-range':
        "A constant outside its setting's range, a knob default outside its min and max, or min ≥ max.",
    'range-may-exceed': "A knob or expression that can leave the setting's range.",
    'not-modulatable': "An lfo or expression on a setting that isn't modulatable.",
    'cycle-without-delay': 'A loop of cables with no delay, pingpong or comb in it.',
    'bad-time': 'A musical time that is not a note length.',
    'empty-seq': 'A seq with only rests.',
    'tempo-twice': 'More than one tempo or swing.',
    silent: 'A voice, effect or bus whose sound never reaches out.',
    unused: 'A seq, knob, lfo or voice nothing uses.',
} as const;

export type DiagnosticCode = keyof typeof DIAGNOSTICS;

export function describeDiagnostic(code: string): string {
    return DIAGNOSTICS[code as DiagnosticCode] ?? `There is no diagnostic '${code}'.`;
}
