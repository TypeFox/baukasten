import { HarmonicObject } from '../../../../../src/language/generated/ast.js';
import { EvaluationContext, SignalSamples } from '../../types.js';

/**
 * Class that handles evaluation of HarmonicObject expressions
 * and transforms them to time-domain signals
 */
export class HarmonicObjectEvaluator {
    /**
     * Transform a HarmonicObject into a time-domain signal
     *
     * @param harmonicObject The HarmonicObject AST node
     * @param context The evaluation context
     * @returns The value at the specified time
     */
    evaluateAtTime(harmonicObject: HarmonicObject, context: EvaluationContext): number {
        // Get the attributes from the harmonic object
        const base = this.getAttributeValue(harmonicObject, 'base', 0, context);
        const amplitude = this.getAttributeValue(harmonicObject, 'amplitude', 1, context);
        const harmonicNumber = this.getAttributeValue(harmonicObject, 'harmonicNumber', 1, context);
        const slope = this.getAttributeValue(harmonicObject, 'slope', 0, context);
        const gap = this.getAttributeValue(harmonicObject, 'gap', 1, context);
        const distribution = this.getAttributeValue(harmonicObject, 'distribution', 0, context);

        // Calculate the time-domain value using our frequency domain information
        // We'll use a simplified additive synthesis approach
        let value = 0;

        // Calculate how many harmonics go to the left and right of base frequency
        const totalHarmonics = harmonicNumber;
        const rightHarmonics = Math.round(((distribution + 1) * totalHarmonics) / 2);
        const leftHarmonics = totalHarmonics - rightHarmonics;

        // Add harmonics to the right (higher frequencies)
        for (let i = 0; i < rightHarmonics; i++) {
            // Calculate the harmonic's frequency and amplitude
            const harmonic = base + (i + 1) * gap;
            const harmonicAmplitude = amplitude * Math.pow(1 - slope, i);

            // Add the harmonic's contribution at this time point
            value += harmonicAmplitude * Math.sin(2 * Math.PI * harmonic * context.time);
        }

        // Add harmonics to the left (lower frequencies)
        for (let i = 0; i < leftHarmonics; i++) {
            // Ensure we don't go below 0 Hz
            if (base - (i + 1) * gap <= 0) continue;

            // Calculate the harmonic's frequency and amplitude
            const harmonic = base - (i + 1) * gap;
            const harmonicAmplitude = amplitude * Math.pow(1 - slope, i);

            // Add the harmonic's contribution at this time point
            value += harmonicAmplitude * Math.sin(2 * Math.PI * harmonic * context.time);
        }

        return value;
    }

    /**
     * Generate samples for a HarmonicObject over a time range
     *
     * @param harmonicObject The HarmonicObject to evaluate
     * @param startTime The start time
     * @param endTime The end time
     * @param sampleCount The number of samples to generate
     * @param context The base evaluation context (variables & controls)
     * @returns The signal samples
     */
    getSamples(
        harmonicObject: HarmonicObject,
        startTime: number,
        endTime: number,
        sampleCount: number,
        context: Omit<EvaluationContext, 'time'>,
    ): SignalSamples {
        const times: number[] = [];
        const values: number[] = [];
        const step = (endTime - startTime) / (sampleCount - 1);

        for (let i = 0; i < sampleCount; i++) {
            const time = startTime + i * step;
            times.push(time);

            // Create a context with the current time
            const timeContext: EvaluationContext = {
                ...context,
                time,
            };

            values.push(this.evaluateAtTime(harmonicObject, timeContext));
        }

        return { times, values };
    }

    /**
     * Helper to get a numeric attribute value with a default fallback
     */
    private getAttributeValue(
        harmonicObject: HarmonicObject,
        attributeName: string,
        defaultValue: number,
        context: EvaluationContext,
    ): number {
        const attribute = harmonicObject.attributes.find((attr) => attr.name === attributeName);
        if (!attribute) {
            return defaultValue;
        }

        if (attribute.value) {
            return attribute.value;
        } else if (attribute.control) {
            // get the value from the control
            const control = context.controls[attribute.control.$refText];
            return control ?? defaultValue;
        }

        return defaultValue;
    }
}
