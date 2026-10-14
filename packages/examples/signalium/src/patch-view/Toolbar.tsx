import { Button, Icon, IconButton, Input, Label, Slider } from 'baukasten-ui/core';
import type { Playback } from './playback';

type Setting = 'startTime' | 'endTime' | 'sampleRate' | 'speed' | 'windowSize';

const SETTINGS: { key: Setting; label: string; min: number; step: number }[] = [
    { key: 'startTime', label: 'Start (s)', min: 0, step: 0.1 },
    { key: 'endTime', label: 'End (s)', min: 0.1, step: 1 },
    { key: 'sampleRate', label: 'Sample rate (Hz)', min: 10, step: 50 },
    { key: 'speed', label: 'Speed (×)', min: 0.1, step: 0.1 },
    { key: 'windowSize', label: 'Window (s)', min: 0.1, step: 0.1 },
];

/** Play, scrub, and the settings for how the signals are sampled and shown. */
export function Toolbar({
    file,
    playback,
    onChange,
}: {
    /** The name of the file the patch comes from. */
    file: string;
    playback: Playback;
    onChange: (change: Partial<Playback>) => void;
}) {
    const { playing, startTime, endTime, currentTime } = playback;

    return (
        <header className="patch-toolbar">
            <div className="patch-toolbar-row">
                <span className="patch-toolbar-file" title={file}>
                    <Icon name="file-code" size="sm" /> {file}
                </span>
                <IconButton
                    icon={<Icon name={playing ? 'debug-pause' : 'play'} />}
                    variant={playing ? 'secondary' : 'primary'}
                    aria-label={playing ? 'Pause' : 'Play'}
                    onClick={() => onChange({ playing: !playing })}
                />
                <IconButton
                    icon={<Icon name="debug-restart" />}
                    variant="secondary"
                    aria-label="Back to start"
                    onClick={() => onChange({ currentTime: startTime })}
                />
                <div className="patch-toolbar-time" aria-live="off">
                    {currentTime.toFixed(2)}s
                </div>
                <div className="patch-toolbar-scrub">
                    <Slider
                        min={startTime}
                        max={endTime}
                        step={(endTime - startTime) / 500}
                        value={currentTime}
                        onChange={(time) => onChange({ currentTime: time })}
                        fullWidth
                        aria-label="Playhead"
                    />
                </div>
                <Button
                    size="sm"
                    variant="secondary"
                    title="Extend the time range by 10 seconds"
                    onClick={() => onChange({ endTime: endTime + 10 })}
                >
                    <Icon name="add" size="xs" /> 10s
                </Button>
            </div>
            <div className="patch-toolbar-settings">
                {SETTINGS.map(({ key, label, min, step }) => (
                    <Label key={key} size="sm">
                        <span className="label">{label}</span>
                        <Input
                            type="number"
                            size="sm"
                            min={min}
                            step={step}
                            value={playback[key]}
                            onChange={(event) => {
                                const value = Number(event.target.value);
                                if (Number.isFinite(value) && value >= min)
                                    onChange({ [key]: value });
                            }}
                        />
                    </Label>
                ))}
            </div>
        </header>
    );
}
