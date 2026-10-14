import { useEffect, useState } from 'react';
import { Alert, Icon, IconButton, Input, Label } from 'baukasten-ui/core';
import type { Problem } from '../protocol/patch-view.js';
import type { PatchSound } from './sound';

const TEMPO_RANGE = [20, 300] as const;

/**
 * Plays and stops the patch, sets the tempo live, shows where the transport
 * is, and says when the file has errors and the last good version plays.
 */
export function Transport({
    file,
    sound,
    errors,
}: {
    file: string;
    sound: PatchSound;
    errors: readonly Problem[];
}) {
    const [, redraw] = useState(0);
    const [position, setPosition] = useState('1.1.1');
    const [tempo, setTempo] = useState(String(sound.tempo));

    useEffect(
        () =>
            sound.subscribe(() => {
                redraw((count) => count + 1);
                setTempo(String(sound.tempo));
            }),
        [sound],
    );

    // While playing, follow the transport once a frame.
    useEffect(() => {
        if (!sound.playing) return;
        let frame = requestAnimationFrame(function follow() {
            setPosition(sound.position());
            frame = requestAnimationFrame(follow);
        });
        return () => cancelAnimationFrame(frame);
    }, [sound, sound.playing]);

    return (
        <header className="patch-header">
            <div className="patch-header-row">
                <span className="patch-header-file">
                    <Icon name="file-code" size="sm" /> {file}
                </span>
                <IconButton
                    icon={<Icon name={sound.playing ? 'debug-stop' : 'play'} />}
                    variant={sound.playing ? 'secondary' : 'primary'}
                    aria-label={sound.playing ? 'Stop' : 'Play'}
                    disabled={!sound.loaded}
                    onClick={() => (sound.playing ? sound.stop() : void sound.play())}
                />
                <Label size="sm" className="patch-tempo">
                    <span className="label">Tempo</span>
                    <Input
                        type="number"
                        size="sm"
                        min={TEMPO_RANGE[0]}
                        max={TEMPO_RANGE[1]}
                        value={tempo}
                        onChange={(event) => {
                            setTempo(event.target.value);
                            const bpm = Number(event.target.value);
                            if (bpm >= TEMPO_RANGE[0] && bpm <= TEMPO_RANGE[1]) sound.setTempo(bpm);
                        }}
                        aria-label="Tempo in beats per minute"
                    />
                    <span className="label">bpm</span>
                </Label>
                <span className="patch-position" aria-label="Bar, beat and sixteenth">
                    {sound.playing ? position : '–.–.–'}
                </span>
            </div>
            {errors.length > 0 && (
                <Alert
                    variant="warning"
                    title="This file has errors; the last good version plays."
                    className="patch-errors"
                >
                    <ul>
                        {errors.slice(0, 3).map((error) => (
                            <li key={`${error.line}:${error.message}`}>
                                Line {error.line}: {error.message}
                            </li>
                        ))}
                        {errors.length > 3 && <li>…and {errors.length - 3} more.</li>}
                    </ul>
                </Alert>
            )}
        </header>
    );
}
