import type { Signalium } from '../language/generated/ast.js';
import chalk from 'chalk';
import { Command } from 'commander';
import { SignaliumLanguageMetaData } from '../language/generated/module.js';
import { createSignaliumServices } from '../language/signalium-module.js';
import { extractAstNode } from './cli-util.js';
import { generateHarmonicObjects } from './generator.js';
import { NodeFileSystem } from 'langium/node';
import * as url from 'node:url';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { watch } from './watch.js';

const __dirname = url.fileURLToPath(new URL('.', import.meta.url));

const packagePath = path.resolve(__dirname, '..', '..', 'package.json');
const packageContent = await fs.readFile(packagePath, 'utf-8');

export const generateAction = async (fileName: string, opts: GenerateOptions): Promise<void> => {
        const services = createSignaliumServices(NodeFileSystem).Signalium;
        const model = await extractAstNode<Signalium>(fileName, services);
        const harmonicObjects = generateHarmonicObjects(model, fileName, opts.destination);
        console.log(chalk.green(`Spectral objects generated successfully: ${harmonicObjects}`));
};
export const generateActionOnce = async (fileName: string, opts: GenerateOptions): Promise<void> => {
    try {
        await generateAction(fileName, opts);
        process.exit(0); // Exit successfully after generation
    } catch (error) {
        console.error(chalk.red('Error during generation:', error));
        process.exit(1); // Exit with error code
    }
};

export type GenerateOptions = {
    destination?: string;
}

export default function(): void {
    const program = new Command();

    program.version(JSON.parse(packageContent).version);

    const fileExtensions = SignaliumLanguageMetaData.fileExtensions.join(', ');
    program
        .command('generate')
        .argument('<file>', `source file (possible file extensions: ${fileExtensions})`)
        .option('-d, --destination <dir>', 'destination directory of generating')
        .description('generates JavaScript code that prints "Hello, {name}!" for each greeting in a source file')
        .action(generateActionOnce);

    program
        .command('watch')
        .description('starts a web server and watches for changes in the test.sig file')
        .action(() => {
            console.log('Starting watch command...');
            watch();
            console.log('Watch command started');
        });

    program.parse(process.argv);
}
