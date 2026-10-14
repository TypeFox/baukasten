import type { ValidationAcceptor, ValidationChecks } from 'langium';
import * as ast from './generated/ast.js';
import type { SignaliumServices } from './signalium-module.js';
import { SignaliumErrorCodes } from './validation/error-codes.js';

/**
 * Register custom validation checks.
 */
export function registerValidationChecks(services: SignaliumServices) {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.SignaliumValidator;
    const checks: ValidationChecks<ast.SignaliumAstType> = {
        HarmonicObject: validator.checkHarmonicObject,
        Control: validator.checkControlValue,
        Processor: validator.checkProcessorHasInputs,
        SignalGenerator: validator.checkGeneratorAmplitude,
    };
    registry.register(checks, validator);
}

/**
 * Implementation of custom validations.
 */
export class SignaliumValidator {
    checkControlValue(controlValue: ast.Control, accept: ValidationAcceptor): void {
        if (controlValue.default < controlValue.min || controlValue.default > controlValue.max) {
            accept('error', 'Control value must be in range.', {
                node: controlValue,
                code: SignaliumErrorCodes.CONTROL_VALUE_NOT_IN_RANGE,
            });
        }
    }

    checkProcessorHasInputs(processor: ast.Processor, accept: ValidationAcceptor): void {
        if (!processor.inputs) {
            accept('warning', 'Processor must have at least one input.', {
                node: processor,
                code: SignaliumErrorCodes.PROCESSOR_HAS_NO_INPUTS,
            });
        }
    }

    checkGeneratorAmplitude(generator: ast.SignalGenerator, accept: ValidationAcceptor): void {
        if (generator.amp < 0) {
            accept('warning', 'Generator amplitude must be greater than 0.', {
                node: generator,
                code: SignaliumErrorCodes.GENERATOR_AMPLITUDE_NOT_IN_RANGE,
            });
        } else if (generator.amp > 1) {
            accept('warning', 'Generator amplitude must be less than 1.', {
                node: generator,
                code: SignaliumErrorCodes.GENERATOR_AMPLITUDE_NOT_IN_RANGE,
            });
        }
    }

    checkHarmonicObject(harmonicObject: ast.HarmonicObject, accept: ValidationAcceptor): void {
        // check mandatory attributes: base, amplitude, harmonicNumber, slope, gap, distribution
        const mandatoryAttributes = [
            'base',
            'amplitude',
            'harmonicNumber',
            'slope',
            'gap',
            'distribution',
        ];
        const attributes = harmonicObject.attributes;
        for (const attribute of mandatoryAttributes) {
            if (!attributes.find((attr) => attr.name === attribute)) {
                accept('warning', `Harmonic object must have attribute ${attribute}.`, {
                    node: harmonicObject,
                    code: SignaliumErrorCodes.HARM_OBJ_MANDATORY_ATTR_MISSING,
                });
            }
        }
        // check that each attribute occurs only once
        const attributeNames = attributes.map((attr) => attr.name);
        const uniqueAttributeNames = new Set(attributeNames);
        if (attributeNames.length !== uniqueAttributeNames.size) {
            accept('warning', 'Harmonic object must have unique attributes.', {
                node: harmonicObject,
                code: SignaliumErrorCodes.HARM_OBJ_ATTR_NOT_UNIQUE,
            });
        }
    }
}
