import chalk from 'chalk';
import { Command } from 'commander';
import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as url from 'node:url';
import { SignaliumLanguageMetaData } from '../language/generated/module.js';
import { createSignaliumServices } from '../language/signalium-module.js';

const __dirname = url.fileURLToPath(new URL('.', import.meta.url));
const packagePath = path.resolve(__dirname, '..', '..', 'package.json');
const packageContent = await fs.readFile(packagePath, 'utf-8');

/** Parses and validates a file the way the editor does. */
async function load(fileName: string) {
    const services = createSignaliumServices(NodeFileSystem).Signalium;
    const document = await services.shared.workspace.LangiumDocuments.getOrCreateDocument(
        URI.file(path.resolve(fileName)),
    );
    await services.shared.workspace.DocumentBuilder.build([document], { validation: true });
    return { services, document };
}

/** Prints every diagnostic with its code; exits 1 if any is an error. */
export async function checkAction(fileName: string): Promise<void> {
    const { document } = await load(fileName);
    const diagnostics = document.diagnostics ?? [];
    for (const diagnostic of diagnostics) {
        const { line, character } = diagnostic.range.start;
        const where = `${fileName}:${line + 1}:${character + 1}`;
        const code = (diagnostic.data as { code?: string } | undefined)?.code ?? '';
        const colour = diagnostic.severity === 1 ? chalk.red : chalk.yellow;
        console.log(`${where} ${colour(code)} ${diagnostic.message}`);
    }
    const errors = diagnostics.filter((diagnostic) => diagnostic.severity === 1).length;
    console.log(errors ? chalk.red(`${errors} error(s).`) : chalk.green('No errors.'));
    process.exit(errors ? 1 : 0);
}

/** Prints the parsed patch as JSON, the form the patch view receives. */
export async function astAction(fileName: string): Promise<void> {
    const { services, document } = await load(fileName);
    console.log(
        services.serializer.JsonSerializer.serialize(document.parseResult.value, { space: 2 }),
    );
}

export default function (): void {
    const program = new Command();
    program.version(JSON.parse(packageContent).version);

    const fileExtensions = SignaliumLanguageMetaData.fileExtensions.join(', ');
    program
        .command('check')
        .argument('<file>', `source file (possible file extensions: ${fileExtensions})`)
        .description('validates a patch and prints every diagnostic with its code')
        .action(checkAction);
    program
        .command('ast')
        .argument('<file>', `source file (possible file extensions: ${fileExtensions})`)
        .description('prints the parsed patch as JSON')
        .action(astAction);

    program.parse(process.argv);
}
