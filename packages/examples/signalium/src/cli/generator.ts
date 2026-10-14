import { NodeFileSystem } from 'langium/node';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
    BinaryExpression,
    HarmonicObject,
    isBinaryExpression,
    isHarmonicObject,
    isLink,
    isProcessor,
    isSignalGenerator,
    Link,
    Processor,
    SignalGenerator,
    type Patch,
} from '../language/generated/ast.js';
import { createSignaliumServices } from '../language/signalium-module.js';
import { extractDestinationAndName } from './cli-util.js';
import { AstUtils } from 'langium';

export function generateJSON(
    model: Patch,
    filePath: string,
    destination: string | undefined,
): string {
    const data = extractDestinationAndName(filePath, destination);
    const generatedFilePath = `${path.join(data.destination, data.name)}.json`;

    const services = createSignaliumServices(NodeFileSystem).Signalium;
    const json = services.serializer.JsonSerializer.serialize(model, {
        comments: true,
        space: 4,
    });

    if (!fs.existsSync(data.destination)) {
        fs.mkdirSync(data.destination, { recursive: true });
    }
    fs.writeFileSync(generatedFilePath, json);
    return json;
}

export function generateHarmonicObjects(
    model: Patch,
    filePath: string,
    destination: string | undefined,
): string {
    const data = extractDestinationAndName(filePath, destination);
    const generatedFilePath = `${path.join(data.destination, data.name)}-spectral-objects.json`;
    const harmonicObjects: Map<string, Array<number>> = new Map();
    const modelStream = AstUtils.streamAst(model);
    const harmonicProcs = modelStream.filter(
        (e) => isProcessor(e) && e.outputs.some((o) => isHarmonicObject(o)),
    );
    if (harmonicProcs.count() > 0) {
        harmonicProcs.forEach((proc) => {
            // The generator feeding the processor: a link into one of its inputs.
            const signalLink: Link = modelStream.find(
                (e) => isLink(e) && e.target.parent?.element.ref === proc,
            ) as Link;
            if (signalLink) {
                const signal = signalLink.source.element?.ref;
                if (signal && isSignalGenerator(signal)) {
                    const processor = proc as Processor;
                    processor.outputs.forEach((o) => {
                        if (isHarmonicObject(o)) {
                            const harmonicObject = o as HarmonicObject;
                            harmonicObjects.set(
                                processor.name + '.' + harmonicObject.name,
                                generateHarmonicObject(harmonicObject, signal),
                            );
                        }
                    });
                }
            }
        });
    }

    const linksWithHarmonicInputs = modelStream.filter((e) => {
        if (isLink(e)) {
            // TODO to make it more generalized we need to check recursively if there is a harmonic object in the processor/link chain
            // const check = (element: any) => {
            //     if(isProcessor(element)) {
            //         return element.outputs.some(o => isHarmonicObject(o));
            //     }
            //     return false;
            // }

            const ref = e.source.parent?.element.ref;

            // for now we just check if the ref is a processor since we know that in the current example are only processors that create harmonic objects
            return isProcessor(ref); // check(ref);
        }
        return false;
    });
    const harmonicObjectProcs: Array<{
        processor: Processor;
        // inputs are key value pairs where key is the name of the respective processor input and the value is an array of numbers from the harmonicObjects array
        inputs: Map<string, Array<number> | string>;
    }> = [];
    linksWithHarmonicInputs.forEach((link) => {
        const inProcessor = (link as Link).target.parent?.element.ref as Processor;
        const outProcessor = (link as Link).source.parent?.element.ref as Processor;
        if (inProcessor && outProcessor) {
            // look up harmonicObjectProcs for processor, if not found, add it, find the harmonicObject in harmonicObjects and add it to the inputs
            let proc = harmonicObjectProcs.find((p) => p.processor === inProcessor);
            if (!proc) {
                proc = {
                    processor: inProcessor,
                    inputs: new Map(),
                };
                harmonicObjectProcs.push(proc);
            }
            const harmonicObject = harmonicObjects.get(
                outProcessor.name + '.' + ((link as Link).source.field?.ref?.name ?? ''),
            );
            if (harmonicObject) {
                proc.inputs.set((link as Link).target.field?.ref?.name ?? '', harmonicObject);
            } else {
                harmonicObjects.set(
                    outProcessor.name + '.' + ((link as Link).source.field?.ref?.name ?? ''),
                    Array<number>(128).fill(0),
                );
                proc.inputs.set(
                    (link as Link).target.field?.ref?.name ?? '',
                    outProcessor.name + '.' + ((link as Link).source.field?.ref?.name ?? ''),
                );
            }
        }
    });
    harmonicObjectProcs.forEach(({ processor, inputs }) => {
        const process = processor.outputs[0];
        if (isBinaryExpression(process)) {
            inputs.forEach((value, key) => {
                if (typeof value === 'string') {
                    inputs.set(key, harmonicObjects.get(value) as Array<number>);
                }
            });
            const values = Array.from(inputs.values());
            const isArray = values.every((v: Array<number> | string) => Array.isArray(v));
            if (isArray) {
                harmonicObjects.set(
                    processor.name + '.' + processor.outputs[0].name,
                    processHarmonicObjects(inputs as Map<string, Array<number>>, process),
                );
            }
        }
    });

    harmonicObjects.forEach((value, key) => {
        generateSVGHistogram(value, key);
    });

    if (!fs.existsSync(data.destination)) {
        fs.mkdirSync(data.destination, { recursive: true });
    }

    const json = JSON.stringify(harmonicObjects, null, 4);
    fs.writeFileSync(generatedFilePath, json);
    return json;
}

function processHarmonicObjects(
    inputs: Map<string, Array<number>>,
    process: BinaryExpression,
): Array<number> {
    let result = Array<number>(128).fill(process.op === '*' ? 1 : 0);
    inputs.forEach((value, key) => {
        if (process.op === '*') {
            result = result.map((v, i) => v * value[i]);
        } else if (process.op === '+') {
            result = result.map((v, i) => v + value[i]);
        }
    });
    return result;
}

function calculateSlopeFactor(distance: number, slopeValue: number): number {
    if (slopeValue < 0.5) {
        const normalisedSlopeValue = slopeValue * 2;
        const factor = Math.pow(1 - distance, 1 / (normalisedSlopeValue + 0.0001));
        return factor;
    } else {
        const normalisedSlopeValue = (1 - slopeValue) * 2;
        const divider = normalisedSlopeValue + 0.0001;
        const exponent = 1 / divider;
        const factor = Math.pow(distance, exponent);
        return 1 - factor;
    }
}

function addHarmonics(
    harmonicCount: number,
    baseIndex: number,
    isRight: boolean,
    values: number[],
    baseValue: number,
    decimalPart: number,
    slopeValue: number,
    gapValue: number,
) {
    for (let i = gapValue; i <= harmonicCount; i += gapValue) {
        const index = baseIndex + (isRight ? i : -i);
        if (index >= 0 && index < 128) {
            const distance = i / (harmonicCount + 1);
            const slopeFactor = calculateSlopeFactor(distance, slopeValue);
            values[index] = Number(baseValue * slopeFactor);
        }
    }
}

function generateHarmonicObject(
    harmonicObject: HarmonicObject,
    signal: SignalGenerator,
): Array<number> {
    const values: Array<number> = new Array<number>(128).fill(0);
    const base = harmonicObject.attributes.find((a) => a.name === 'base')?.value;
    const amplitude = harmonicObject.attributes.find((a) => a.name === 'amplitude')?.value;
    const harmonicNumber = harmonicObject.attributes.find(
        (a) => a.name === 'harmonicNumber',
    )?.value;
    const distribution = harmonicObject.attributes.find((a) => a.name === 'distribution')?.value;
    const slope = harmonicObject.attributes.find((a) => a.name === 'slope')?.value;
    const gap = harmonicObject.attributes.find((a) => a.name === 'gap')?.value;

    if (base !== undefined && amplitude !== undefined && harmonicNumber !== undefined) {
        const baseValue = Number((Number(amplitude) * Number(signal.amp)).toFixed(3));
        const numHarmonics = Number(harmonicNumber);
        const dist = Number(distribution) || 0;
        const slopeValue = Number(slope) || 0;
        const gapValue = Number(gap) || 0;

        // Set the base value
        const baseIndex = base;
        const integerPart = Math.floor(baseIndex);
        const decimalPart = baseIndex - integerPart;

        if (decimalPart === 0) {
            // If it's a whole number, just set the value directly
            values[integerPart] = baseValue;
        } else {
            // Distribute the value between two adjacent indices
            values[integerPart] = baseValue * (1 - decimalPart);
            if (integerPart + 1 < values.length) {
                values[integerPart + 1] = baseValue * decimalPart;
            }
        }

        // Calculate how many harmonics go to the left and right
        const totalHarmonics = numHarmonics;
        const rightHarmonics = Math.round(((dist + 1) * totalHarmonics) / 2);
        const leftHarmonics = totalHarmonics - rightHarmonics;

        // Add harmonics to both sides
        addHarmonics(
            rightHarmonics,
            base,
            true,
            values,
            baseValue,
            decimalPart,
            slopeValue,
            gapValue,
        );
        addHarmonics(
            leftHarmonics,
            base,
            false,
            values,
            baseValue,
            decimalPart,
            slopeValue,
            gapValue,
        );
    }

    return values;
}

function generateSVGHistogram(values: number[], name: string): void {
    const width = 800;
    const height = 400;
    const padding = 40;
    const barWidth = (width - 2 * padding) / values.length;
    const maxValue = 1;
    const scale = (height - 2 * padding) / maxValue;

    let svg = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <style>
        .bar { fill: #4a90e2; }
        .axis { stroke: #333; stroke-width: 2; }
        .label { font-family: Arial; font-size: 14px; }
    </style>
    
    <!-- Draw bars -->
    ${values
        .map((value, index) => {
            const x = padding + index * (barWidth + 2);
            const y = height - padding - value * scale;
            const barHeight = value * scale;
            return `<rect class="bar" x="${x}" y="${y}" width="${barWidth}" height="${barHeight}" />`;
        })
        .join('\n    ')}
    
    <!-- Draw axes -->
    <line class="axis" x1="${padding}" y1="${height - padding}" x2="${width - padding}" y2="${height - padding}" />
    <line class="axis" x1="${padding}" y1="${padding}" x2="${padding}" y2="${height - padding}" />
    
    <!-- Add labels -->
    <text class="label" x="${width / 2}" y="${height - 10}" text-anchor="middle">Frequency Bins</text>
    <text class="label" x="20" y="${height / 2}" text-anchor="middle" transform="rotate(-90, 20, ${height / 2})">Amplitude</text>
    <text class="label" x="${width / 2}" y="30" text-anchor="middle">${name}</text>
</svg>`;

    // Save SVG file
    const svgPath = `generated/${name}-histogram.svg`;
    if (!fs.existsSync('generated')) {
        fs.mkdirSync('generated', { recursive: true });
    }
    fs.writeFileSync(svgPath, svg);
}
