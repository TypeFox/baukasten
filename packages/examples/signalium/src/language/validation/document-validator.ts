import { DefaultDocumentValidator, type LangiumDocument, type ValidationOptions } from 'langium';
import type { Diagnostic } from 'vscode-languageserver-types';
import * as ast from '../generated/ast.js';
import { KNOB_SETTINGS, LFO_SETTINGS, VOICES, type SettingSpec } from '../model.js';

/**
 * Words a setting doesn't know (`wave sawtooth`) parse as references to a
 * knob that doesn't exist, and any misspelt name fails to link. Langium
 * reports both as "Could not resolve reference"; this reports them the way
 * the design says, with a code and the closest name, so an agent can fix them.
 */
export class SignaliumDocumentValidator extends DefaultDocumentValidator {
    protected override processLinkingErrors(
        document: LangiumDocument,
        diagnostics: Diagnostic[],
        _options: ValidationOptions,
    ): void {
        const patch = document.parseResult.value as ast.Patch;
        for (const reference of document.references) {
            const error = reference.error;
            if (!error) continue;
            const container = error.info.container;
            const text = error.info.reference.$refText;
            const range = reference.$refNode?.range;

            const spec = wordSettingFor(container);
            if (spec) {
                diagnostics.push(
                    this.toDiagnostic(
                        'error',
                        `'${text}' isn't a ${spec.name}; use ${spec.words?.join(', ')}.`,
                        {
                            node: container,
                            range,
                            data: { code: 'unknown-setting', accepted: spec.words },
                        },
                    ),
                );
                continue;
            }

            const candidates = ast.isControlRef(container)
                ? patch.statements.filter(
                      (statement) => ast.isKnob(statement) || ast.isLfo(statement),
                  )
                : patch.statements.filter(
                      (statement): statement is ast.Declaration =>
                          ast.isSeq(statement) ||
                          ast.isVoice(statement) ||
                          ast.isFx(statement) ||
                          ast.isBus(statement) ||
                          ast.isKnob(statement) ||
                          ast.isLfo(statement),
                  );
            const suggestion = closest(
                text,
                // A parse error can leave a declaration without its name.
                candidates
                    .map((candidate) => (candidate as { name?: string }).name)
                    .filter((name) => !!name) as string[],
            );
            diagnostics.push(
                this.toDiagnostic(
                    'error',
                    `There is no '${text}'.${suggestion ? ` Did you mean '${suggestion}'?` : ''}`,
                    {
                        node: container,
                        range,
                        data: { code: 'unknown-name', name: text, suggestion },
                    },
                ),
            );
        }
    }
}

/** The word-valued setting a reference sits in, if it is one. */
function wordSettingFor(node: ast.ControlRef | ast.RefEndpoint | object): SettingSpec | undefined {
    if (!ast.isControlRef(node) || !ast.isSetting(node.$container)) return undefined;
    const setting = node.$container;
    const owner = setting.$container;
    const specs = ast.isVoice(owner)
        ? VOICES[owner.kind].settings
        : ast.isKnob(owner)
          ? KNOB_SETTINGS
          : ast.isLfo(owner)
            ? LFO_SETTINGS
            : [];
    const spec = specs.find((candidate) => candidate.name === setting.name);
    return spec?.type === 'word' ? spec : undefined;
}

/** The candidate within two edits of `text`, if there is one. */
function closest(text: string, candidates: readonly string[]): string | undefined {
    let best: string | undefined;
    let bestDistance = 3;
    for (const candidate of candidates) {
        const distance = editDistance(text.toLowerCase(), candidate.toLowerCase());
        if (distance < bestDistance) {
            best = candidate;
            bestDistance = distance;
        }
    }
    return best;
}

function editDistance(a: string, b: string): number {
    const row = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
        let previous = row[0];
        row[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const current = row[j];
            row[j] = Math.min(
                row[j] + 1,
                row[j - 1] + 1,
                previous + (a[i - 1] === b[j - 1] ? 0 : 1),
            );
            previous = current;
        }
    }
    return row[b.length];
}
