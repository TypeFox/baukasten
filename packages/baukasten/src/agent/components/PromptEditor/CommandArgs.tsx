import React, { useEffect, useId, useRef, useState } from 'react';
import clsx from 'clsx';
import { Icon } from '../../../components/Icon';
import type { CommandArgument, CommandSource, PromptCommandNode } from '../../types';
import * as styles from './PromptEditor.css';

export interface CommandArgsProps {
    node: PromptCommandNode;
    /** What the source declared. Values live on the node. */
    args: readonly CommandArgument[];
    /** Supplies `completeArgument`, when the source offers it. */
    source?: CommandSource;
    onChange: (node: PromptCommandNode) => void;
    /**
     * Focus the first argument that has no value yet, once, on mount.
     *
     * Applied after mount rather than with the native `autoFocus` attribute,
     * which does not reliably take effect for an input mounted through a
     * portal into an existing element.
     */
    autoFocus?: boolean;
    /**
     * Called when the user leaves the last argument with Enter or Tab, so the
     * host can put the caret back into the sentence. Without it, Tab keeps its
     * native behaviour.
     */
    onExit?: () => void;
}

/**
 * One argument's input, with completion when the source offers any.
 *
 * Completion is optional at every level — the source may not implement
 * `completeArgument`, and one that does may return nothing — so the input is
 * always usable on its own. A field that only works when a server answers is
 * a field that stops working when it does not.
 */
function ArgumentField({
    argument,
    value,
    source,
    command,
    filled,
    inputRef,
    onNext,
    onExit,
    onChange,
}: {
    argument: CommandArgument;
    value: string;
    source?: CommandSource;
    command: string;
    /** Every argument's current value, this one included. */
    filled: Readonly<Record<string, string>>;
    inputRef: (element: HTMLInputElement | null) => void;
    /** Moves to the next argument; absent on the last one. */
    onNext?: () => void;
    onExit?: () => void;
    onChange: (next: string) => void;
}) {
    const [suggestions, setSuggestions] = useState<readonly string[]>([]);
    const [open, setOpen] = useState(false);
    const id = useId();
    const listId = `${id}-list`;

    // Sized to its content, because an argument row lives inline in a sentence
    // and a fixed-width box would push the rest of the prompt around as it is
    // typed into.
    const label = argument.title ?? argument.name;
    const width = `${Math.max(label.length, value.length) + 1}ch`;

    const abort = useRef<AbortController | null>(null);

    // True while the user is arrowing through the browser's suggestion list.
    // The Enter that follows takes a suggestion, so it must not also move on;
    // taking one changes the value, which clears this.
    const choosing = useRef(false);

    const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        // The editor's own Backspace handling arms and removes tokens. Inside
        // an argument it must do neither, or typing in a field would delete
        // the command the field belongs to.
        event.stopPropagation();

        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            choosing.current = suggestions.length > 0;
            return;
        }

        if (event.key === 'Enter' && !event.shiftKey) {
            // An Enter that confirms an IME composition or picks a suggestion
            // belongs to the browser.
            if (event.nativeEvent.isComposing || choosing.current) {
                choosing.current = false;
                return;
            }
            event.preventDefault();
            if (onNext) onNext();
            else onExit?.();
            return;
        }

        if (event.key === 'Tab' && !event.shiftKey && !onNext && onExit) {
            event.preventDefault();
            onExit();
        }
    };

    useEffect(() => {
        if (!source?.completeArgument || !open) return;

        abort.current?.abort();
        const controller = new AbortController();
        abort.current = controller;

        // The others' values, so a completion can depend on what came before.
        const others = Object.fromEntries(
            Object.entries(filled).filter(([name]) => name !== argument.name),
        );

        void source
            .completeArgument(command, argument.name, value, controller.signal, others)
            .then((results) => {
                if (!controller.signal.aborted) setSuggestions(results);
            })
            .catch(() => {
                // A source that cannot complete is not an error the user needs
                // to see; the field still works by hand.
                if (!controller.signal.aborted) setSuggestions([]);
            });

        return () => controller.abort();
    }, [source, command, argument.name, value, open, filled]);

    return (
        <span className={styles.argField}>
            <input
                className={styles.argInput}
                style={{ width }}
                value={value}
                size={1}
                placeholder={label}
                required={argument.required}
                aria-label={argument.description ?? label}
                // `list` is the browser's own completion UI, which is keyboard
                // accessible, positions itself and does not fight the editor's
                // selection the way a custom popup inside a contentEditable
                // would. The trigger menu is a custom popup because it has to
                // be; this does not.
                list={suggestions.length > 0 ? listId : undefined}
                ref={inputRef}
                onFocus={() => setOpen(true)}
                onBlur={() => {
                    choosing.current = false;
                    setOpen(false);
                }}
                onChange={(event) => {
                    choosing.current = false;
                    onChange(event.target.value);
                }}
                onKeyDown={onKeyDown}
            />

            {suggestions.length > 0 && (
                <datalist id={listId}>
                    {suggestions.map((suggestion) => (
                        <option key={suggestion} value={suggestion} />
                    ))}
                </datalist>
            )}
        </span>
    );
}

/**
 * A pinned command, as a small structured editor rather than an opaque chip.
 *
 * A prompt declares its arguments, and the user has to fill them in *after*
 * picking the command — so the token cannot be a finished thing the moment it
 * is created. It also has to stay editable indefinitely: changing one value
 * should not mean deleting the command and retyping it, which is what an
 * opaque chip forces.
 *
 * Rendered through a portal into the token's own `contentEditable={false}`
 * element, so the browser still treats the whole thing as one atomic unit for
 * arrow keys and selection while the inputs inside it edit independently.
 */
export const CommandArgs: React.FC<CommandArgsProps> = ({
    node,
    args,
    source,
    onChange,
    autoFocus = false,
    onExit,
}) => {
    const missing = args.some(
        (argument) => argument.required && !(node.arguments[argument.name] ?? '').trim(),
    );

    const inputs = useRef<(HTMLInputElement | null)[]>([]);

    // Once: a command picked from the menu hands the caret to its first
    // unfilled argument. Refocusing whenever a value changed would pull the
    // caret out of whatever the user moved on to, hence the guard.
    const focused = useRef(false);
    useEffect(() => {
        if (!autoFocus || focused.current) return;
        focused.current = true;
        const index = args.findIndex((argument) => !(node.arguments[argument.name] ?? '').trim());
        if (index >= 0) inputs.current[index]?.focus();
    }, [autoFocus, args, node.arguments]);

    return (
        <span className={clsx(styles.commandToken, missing && styles.commandTokenIncomplete)}>
            <span className={styles.commandName}>/{node.name}</span>

            {args.map((argument, index) => (
                <ArgumentField
                    key={argument.name}
                    argument={argument}
                    command={node.name}
                    source={source}
                    filled={node.arguments}
                    inputRef={(element) => {
                        inputs.current[index] = element;
                    }}
                    onNext={
                        index < args.length - 1
                            ? () => inputs.current[index + 1]?.focus()
                            : undefined
                    }
                    onExit={onExit}
                    value={node.arguments[argument.name] ?? ''}
                    onChange={(next) =>
                        onChange({
                            ...node,
                            arguments: { ...node.arguments, [argument.name]: next },
                        })
                    }
                />
            ))}

            {missing && (
                <Icon
                    name="warning"
                    size="xs"
                    className={styles.commandWarning}
                    aria-label="Required argument missing"
                />
            )}
        </span>
    );
};

CommandArgs.displayName = 'CommandArgs';
