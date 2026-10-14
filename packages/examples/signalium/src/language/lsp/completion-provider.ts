import { AstUtils, type MaybePromise } from 'langium';
import {
    DefaultCompletionProvider,
    type CompletionAcceptor,
    type CompletionContext,
    type NextFeature,
} from 'langium/lsp';
import { CompletionItemKind } from 'vscode-languageserver';
import * as ast from '../generated/ast.js';
import {
    EFFECTS,
    KNOB_SETTINGS,
    LFO_SETTINGS,
    MIX_CHANNELS,
    VOICES,
    type SettingSpec,
} from '../model.js';

/**
 * Langium completes keywords (voice and effect kinds, statements) and names
 * (knobs, lfos, anything a cable can name) by itself. This adds what the
 * grammar can't know: each owner's setting names, an effect's named
 * arguments, and mix's inputs.
 */
export class SignaliumCompletionProvider extends DefaultCompletionProvider {
    protected override completionFor(
        context: CompletionContext,
        next: NextFeature,
        acceptor: CompletionAcceptor,
    ): MaybePromise<void> {
        if (next.type === 'Setting' && next.property === 'name') {
            const owner = AstUtils.getContainerOfType(
                context.node,
                (node): node is ast.Voice | ast.Knob | ast.Lfo =>
                    ast.isVoice(node) || ast.isKnob(node) || ast.isLfo(node),
            );
            const specs = ast.isVoice(owner)
                ? VOICES[owner.kind].settings
                : ast.isKnob(owner)
                  ? KNOB_SETTINGS
                  : ast.isLfo(owner)
                    ? LFO_SETTINGS
                    : [];
            for (const spec of specs) acceptor(context, settingItem(spec, ' '));
            return;
        }
        if (next.type === 'Arg' && next.property === 'name') {
            const effect = AstUtils.getContainerOfType(context.node, ast.isEffect);
            for (const spec of effect ? EFFECTS[effect.kind].args : []) {
                acceptor(context, settingItem(spec, ': '));
            }
            return;
        }
        // Mix and named endpoints share the port feature, and Langium can't
        // tell which it is before the port is typed; only mix has inputs.
        const before = context.textDocument.getText().slice(0, context.tokenOffset).trimEnd();
        if (next.property === 'port' && /\bmix$/.test(before)) {
            for (let channel = 1; channel <= MIX_CHANNELS; channel++) {
                acceptor(context, {
                    label: `.${channel}`,
                    kind: CompletionItemKind.EnumMember,
                    detail: `mix input ${channel}`,
                    sortText: String(channel).padStart(2, '0'),
                });
            }
            return;
        }
        return super.completionFor(context, next, acceptor);
    }
}

function settingItem(spec: SettingSpec, after: string) {
    const range = spec.range
        ? ` (${spec.range[0]}–${spec.range[1]}${spec.unit ? ` ${spec.unit}` : ''})`
        : '';
    const words = spec.words ? ` (${spec.words.join(', ')})` : '';
    return {
        label: spec.name,
        kind: CompletionItemKind.Property,
        detail: `${spec.description}${range}${words}`,
        insertText: `${spec.name}${after}`,
    };
}
