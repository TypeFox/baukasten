import { Control } from '../../../../src/language/generated/ast.js';
import { SignalNode, SignalSamples } from '../types.js';

/**
 * Implementation of a control node
 */
export class ControlNode implements SignalNode {
    public name: string;
    public type: 'control';
    public element: Control;
    private minValue: number;
    private maxValue: number;
    private defaultValue: number;
    private currentValue: number;

    /**
     * Create a new control node
     * @param control The control AST element
     * @param initialValue Optional initial value to use (defaults to control's default value)
     */
    constructor(control: Control, initialValue?: number) {
        this.name = control.name;
        this.type = 'control';
        this.element = control;
        this.minValue = control.min;
        this.maxValue = control.max;
        this.defaultValue = control.default;

        // Use provided initial value if available, otherwise use default
        if (initialValue !== undefined) {
            // Clamp the value to min/max range
            this.currentValue = Math.max(this.minValue, Math.min(this.maxValue, initialValue));
        } else {
            this.currentValue = this.defaultValue;
        }
    }

    /**
     * Get the control value
     * (Control values don't depend on time)
     */
    getValue(_time: number): number {
        return this.currentValue;
    }

    /**
     * Update the control value
     */
    setValue(value: number): void {
        // Clamp to min/max range
        this.currentValue = Math.max(this.minValue, Math.min(this.maxValue, value));
    }

    /**
     * Get control value samples over a time range
     * (Will be a constant value across all samples)
     */
    getSamples(startTime: number, endTime: number, sampleCount: number): SignalSamples {
        const times: number[] = [];
        const values: number[] = [];

        const step = (endTime - startTime) / (sampleCount - 1);

        for (let i = 0; i < sampleCount; i++) {
            const time = startTime + i * step;
            times.push(time);
            values.push(this.currentValue);
        }

        return { times, values };
    }

    /**
     * Get the minimum value for this control
     */
    getMinValue(): number {
        return this.minValue;
    }

    /**
     * Get the maximum value for this control
     */
    getMaxValue(): number {
        return this.maxValue;
    }

    /**
     * Get the default value for this control
     */
    getDefaultValue(): number {
        return this.defaultValue;
    }
}
