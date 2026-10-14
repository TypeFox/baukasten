export class SignaliumErrorCodes {
    static readonly CONTROL_VALUE_NOT_IN_RANGE = 'SIG001';
    static readonly PROCESSOR_HAS_NO_INPUTS = 'SIG002';
    static readonly GENERATOR_AMPLITUDE_NOT_IN_RANGE = 'SIG003';
    static readonly HARM_OBJ_MANDATORY_ATTR_MISSING = 'SIG004';
    static readonly HARM_OBJ_ATTR_NOT_UNIQUE = 'SIG005';
}

export class SignaliumCodeDescription {
    private static readonly ERROR_DESCRIPTION = {
        [SignaliumErrorCodes.CONTROL_VALUE_NOT_IN_RANGE]:
            "Control's default value must be within its min and max values.",
        [SignaliumErrorCodes.PROCESSOR_HAS_NO_INPUTS]: 'Processor must have at least one input.',
        [SignaliumErrorCodes.GENERATOR_AMPLITUDE_NOT_IN_RANGE]:
            'Generator amplitude must be within 0 and 1.',
        [SignaliumErrorCodes.HARM_OBJ_MANDATORY_ATTR_MISSING]:
            'Harmonic object must have all mandatory attributes, which are base, amplitude, harmonicNumber, slope, gap, distribution.',
        [SignaliumErrorCodes.HARM_OBJ_ATTR_NOT_UNIQUE]:
            'Harmonic object must have unique attributes, meaning that each attribute must occur only once.',
    };

    static getErrorDescription(code: string): string {
        return (
            this.ERROR_DESCRIPTION[code as keyof typeof this.ERROR_DESCRIPTION] ||
            'Unknown error code, this should not happen.'
        );
    }
}
