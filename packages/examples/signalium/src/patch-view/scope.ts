import type { SampleWindow } from './flow/to-flow';

/**
 * Colours for a canvas, read from the theme's tokens.
 *
 * A canvas can't use CSS variables directly, so they are resolved from the
 * element at draw time; redrawing after a theme change picks up the new ones.
 */
function themeColors(element: HTMLElement) {
    const style = getComputedStyle(element);
    const token = (name: string) => style.getPropertyValue(`--bk-color-${name}`).trim();
    return {
        background: token('background-secondary'),
        grid: token('border'),
        axis: token('foreground-muted'),
        signal: token('primary'),
        playhead: token('danger'),
        text: token('foreground-muted'),
        font: `${style.getPropertyValue('--bk-font-size-xs').trim() || '11px'} ${style.fontFamily}`,
    };
}

/** Lower and upper bounds for the vertical axis, never empty, including 0 when close. */
function range(values: readonly number[]): [number, number] {
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (Math.abs(max - min) < 0.001) {
        min -= 0.5;
        max += 0.5;
    }
    if (min > 0 && min < max * 0.25) min = 0;
    if (max < 0 && max > min * 0.25) max = 0;
    return [min, max];
}

export interface ScopeOptions {
    /** Draws step edges as vertical lines, for square waves. */
    readonly steps?: boolean;
    /** Labels the vertical range and the time span. */
    readonly axes?: boolean;
    /** Shown when there is nothing to draw. */
    readonly emptyLabel?: string;
}

/** Draws a window of samples onto a canvas, with a playhead and its value. */
export function drawScope(
    canvas: HTMLCanvasElement,
    window: SampleWindow | undefined,
    options: ScopeOptions = {},
): void {
    const context = canvas.getContext('2d');
    if (!context) return;

    const { width, height } = canvas;
    const colors = themeColors(canvas);
    context.clearRect(0, 0, width, height);
    context.fillStyle = colors.background;
    context.fillRect(0, 0, width, height);
    context.font = colors.font;

    // Grid: six time divisions, four amplitude divisions, and the centre line.
    context.strokeStyle = colors.grid;
    context.lineWidth = 0.5;
    for (let i = 1; i < 6; i++) line(context, (width / 6) * i, 0, (width / 6) * i, height);
    for (let i = 1; i < 4; i++) line(context, 0, (height / 4) * i, width, (height / 4) * i);

    if (!window || window.values.length < 2) {
        context.fillStyle = colors.text;
        context.textAlign = 'center';
        context.fillText(options.emptyLabel ?? 'No signal', width / 2, height / 2);
        return;
    }

    const { values, times, currentIndex } = window;
    const [min, max] = range(values);
    const x = (index: number) => (index / (values.length - 1)) * width;
    const y = (value: number) =>
        height - (((value - min) / (max - min)) * height * 0.8 + height * 0.1);

    context.strokeStyle = colors.signal;
    context.lineWidth = 2;
    context.beginPath();
    values.forEach((value, index) => {
        if (index === 0) return context.moveTo(x(0), y(value));
        if (options.steps) context.lineTo(x(index), y(values[index - 1]));
        context.lineTo(x(index), y(value));
    });
    context.stroke();

    if (currentIndex !== undefined) {
        const value = values[currentIndex];
        context.strokeStyle = colors.playhead;
        context.lineWidth = 1;
        line(context, x(currentIndex), 0, x(currentIndex), height);
        context.fillStyle = colors.playhead;
        context.beginPath();
        context.arc(x(currentIndex), y(value), 3, 0, Math.PI * 2);
        context.fill();
    }

    if (options.axes) {
        context.fillStyle = colors.text;
        context.textAlign = 'left';
        context.fillText(max.toFixed(2), 4, 12);
        context.fillText(min.toFixed(2), 4, height - 4);
        context.textAlign = 'right';
        context.fillText(
            `${times[0].toFixed(2)}–${times[times.length - 1].toFixed(2)}s`,
            width - 4,
            height - 4,
        );
    }
}

function line(context: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();
}
