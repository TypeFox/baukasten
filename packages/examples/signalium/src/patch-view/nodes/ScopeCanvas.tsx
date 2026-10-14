import { useEffect, useRef } from 'react';
import type { SampleWindow } from '../flow/to-flow';
import { drawScope, type ScopeOptions } from '../scope';
import { useThemeVersion } from '../theme';

/** A scope drawn on a canvas, redrawn when its samples or the theme change. */
export function ScopeCanvas({
    samples,
    width,
    height,
    label,
    ...options
}: ScopeOptions & {
    samples?: SampleWindow;
    width: number;
    height: number;
    /** Accessible name; a canvas is otherwise silent. */
    label: string;
}) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const theme = useThemeVersion();
    const { steps, axes, emptyLabel } = options;

    useEffect(() => {
        if (canvas.current) drawScope(canvas.current, samples, { steps, axes, emptyLabel });
    }, [samples, theme, steps, axes, emptyLabel]);

    return (
        <canvas
            ref={canvas}
            className="patch-scope"
            width={width}
            height={height}
            role="img"
            aria-label={label}
        />
    );
}
