import { NodeFileSystem } from 'langium/node';
import * as path from 'node:path';
import { SignaliumInterpreter } from 'signalium-interpreter/src/interpreter.js';
import { InterpreterResult } from 'signalium-interpreter/src/types.js';
import * as vscode from 'vscode';
import type { LanguageClientOptions, ServerOptions } from 'vscode-languageclient/node';
import { LanguageClient, TransportKind } from 'vscode-languageclient/node';
import { Messenger } from 'vscode-messenger';
import { extractAstNode } from '../cli/cli-util.js';
import { Patch } from '../language/generated/ast.js';
import { createSignaliumServices } from '../language/signalium-module.js';
import { PatchPanel } from './patch-panel.js';
import { ChatPanel } from './chat-panel.js';
import { DocumentUpdated, PATCH_VIEW_TYPE, type DocumentUpdate } from '../protocol/patch-view.js';
import { SignaliumCodeDescription } from '../language/validation/error-codes.js';
import { parseHelper } from 'langium/test';

let client: LanguageClient;
// Deliver to hidden views too: both panels keep their context while hidden,
// and a dropped update would leave them showing a stale state.
const messenger = new Messenger({ ignoreHiddenViews: false });
/** The document most recently validated, for a patch view that opens later. */
let latestDocument: DocumentUpdate | undefined;

/**
 * Serializable representation of interpreter results
 * This format is suitable for communication between VSCode extension and main VSCode
 * as it contains only plain objects and arrays (no class instances or functions)
 */
interface SerializableInterpreterResult {
    /** Array of all node names in the graph */
    nodeNames: string[];
    /** Time series data with values for all nodes at each time point */
    timeValues: {
        time: number;
        values: Record<string, number>;
    }[];
    /** Pre-computed samples for each node over the specified time range */
    nodeSamples: Record<
        string,
        {
            times: number[];
            values: number[];
        }
    >;
}

/**
 * Helper function to serialize interpreter results into a plain object
 * suitable for communication between VSCode extension and main VSCode
 *
 * @param interpreterResult The interpreter result from SignaliumInterpreter.interpret()
 * @param startTime Start time in seconds
 * @param endTime End time in seconds
 * @param sampleRate Sample rate in kHz
 * @returns Serializable object containing node results and time series data
 *
 * @example
 * ```typescript
 * const result = interpreter.interpret(model, controlValues);
 * const serialized = serializeInterpreterResult(result, 0, 1, 44.1);
 * // serialized.nodeNames contains ['oscillator1', 'filter1', 'output']
 * // serialized.timeValues contains [{time: 0, values: {...}}, {time: 0.001, values: {...}}, ...]
 * // serialized.nodeSamples contains pre-computed samples for each node
 * ```
 */
function serializeInterpreterResult(
    interpreterResult: InterpreterResult,
    startTime: number,
    endTime: number,
    sampleRate: number,
): SerializableInterpreterResult {
    const timeStep = 1 / (sampleRate * 1000); // Convert kHz to seconds
    const timeValues: { time: number; values: Record<string, number> }[] = [];
    const nodeSamples: Record<string, { times: number[]; values: number[] }> = {};

    // Get all node names
    const nodeNames = Object.keys(interpreterResult.nodes);

    // Generate time series data
    for (let time = startTime; time <= endTime; time += timeStep) {
        const values = interpreterResult.getValuesAtTime(time);
        timeValues.push({
            time: Math.round(time * 1000000) / 1000000, // Round to 6 decimal places
            values,
        });
    }

    // Get samples for each node
    for (const nodeName of nodeNames) {
        const samples = interpreterResult.getSamplesForNode(
            nodeName,
            startTime,
            endTime,
            Math.ceil((endTime - startTime) * sampleRate * 1000),
        );

        if (samples) {
            nodeSamples[nodeName] = {
                times: samples.times,
                values: samples.values,
            };
        }
    }

    return {
        nodeNames,
        timeValues,
        nodeSamples,
    };
}

// This function is called when the extension is activated.
export function activate(context: vscode.ExtensionContext) {
    const displayAIPanel = vscode.commands.registerCommand('signalium.renderDiagram', () => {
        PatchPanel.show(context.extensionUri, messenger, () => latestDocument);
    });

    const openChat = vscode.commands.registerCommand('signalium.openChat', () =>
        ChatPanel.show(context.extensionUri, messenger),
    );

    // Command to generate the AST of the current file
    const generateASTCommand = vscode.commands.registerCommand(
        'signalium.generateAST',
        async () => {
            console.log('Generating AST');
            // get the current file
            const editor = vscode.window.activeTextEditor;
            if (!editor) {
                vscode.window.showErrorMessage('No active text editor');
                return;
            }

            const services = createSignaliumServices(NodeFileSystem).Signalium;
            const model = await extractAstNode<Patch>(editor.document.uri.fsPath, services);
            // serialize the model
            const jsonSerializer = services.serializer.JsonSerializer;
            const json = jsonSerializer.serialize(model);
            console.log(json);
        },
    );

    // Command to run the interpreter on the current file and return the result.
    const runInterpreterCommand = vscode.commands.registerCommand(
        'signalium.runInterpreter',
        async ({ startTime, endTime, sampleRate, controlValues }) => {
            try {
                // get the active document
                const editor = vscode.window.activeTextEditor;
                if (!editor) {
                    vscode.window.showErrorMessage('No active text editor');
                    return null;
                }

                // Validate required parameters
                if (startTime === undefined || endTime === undefined || sampleRate === undefined) {
                    vscode.window.showErrorMessage(
                        'Missing required parameters: startTime, endTime, or sampleRate',
                    );
                    return null;
                }

                const services = createSignaliumServices(NodeFileSystem).Signalium;
                const model = await extractAstNode<Patch>(editor.document.uri.fsPath, services);

                const interpreter = new SignaliumInterpreter({
                    sampleRate,
                });

                const result = interpreter.interpret(model, controlValues || {});

                const serializedResult = serializeInterpreterResult(
                    result,
                    startTime,
                    endTime,
                    sampleRate,
                );
                return serializedResult;
            } catch (error) {
                console.error('Error running interpreter:', error);
                vscode.window.showErrorMessage(
                    `Error running interpreter: ${error instanceof Error ? error.message : 'Unknown error'}`,
                );
                return null;
            }
        },
    );

    const diagnosticExplanationCommand = vscode.commands.registerCommand(
        'signalium.diagnosticExplanation',
        async ({ code }) => {
            const description = SignaliumCodeDescription.getErrorDescription(code);
            return description;
        },
    );

    const buildFileCommand = vscode.commands.registerCommand(
        'signalium.buildFile',
        async (params: { content: string } | undefined) => {
            const services = createSignaliumServices(NodeFileSystem);
            const initialized =
                await services.shared.workspace.WorkspaceManager.initializeWorkspace([]);
            const parseHelp = parseHelper<Patch>(services.Signalium);

            // wait until the workspace is initialized
            await initialized;
            const result = await parseHelp(params?.content!, { validation: true });

            console.log(result.parseResult);
            console.log(result.diagnostics);
            return {
                errors: {
                    lexerErrors: result.parseResult.lexerErrors,
                    parserErrors: result.parseResult.parserErrors,
                },
                diagnostics: result.diagnostics,
            };
        },
    );

    // Add commands to the extension context
    context.subscriptions.push(
        displayAIPanel,
        generateASTCommand,
        runInterpreterCommand,
        diagnosticExplanationCommand,
        buildFileCommand,
        openChat,
    );

    client = startLanguageClient(context);

    client.onNotification('browser/DocumentChange', ({ uri, content }: DocumentUpdate) => {
        latestDocument = { uri, content };
        messenger.sendNotification(
            DocumentUpdated,
            { type: 'webview', webviewType: PATCH_VIEW_TYPE },
            latestDocument,
        );
    });

    return messenger.diagnosticApi();
}

// This function is called when the extension is deactivated.
export function deactivate(): Thenable<void> | undefined {
    if (client) {
        return client.stop();
    }
    return undefined;
}

function startLanguageClient(context: vscode.ExtensionContext): LanguageClient {
    const serverModule = context.asAbsolutePath(path.join('out', 'language', 'main.cjs'));
    // The debug options for the server
    // --inspect=6009: runs the server in Node's Inspector mode so VS Code can attach to the server for debugging.
    // By setting `process.env.DEBUG_BREAK` to a truthy value, the language server will wait until a debugger is attached.
    const debugOptions = {
        execArgv: [
            '--nolazy',
            `--inspect${process.env.DEBUG_BREAK ? '-brk' : ''}=${process.env.DEBUG_SOCKET || '6009'}`,
        ],
    };

    // If the extension is launched in debug mode then the debug server options are used
    // Otherwise the run options are used
    const serverOptions: ServerOptions = {
        run: { module: serverModule, transport: TransportKind.ipc },
        debug: { module: serverModule, transport: TransportKind.ipc, options: debugOptions },
    };

    // Options to control the language client
    const clientOptions: LanguageClientOptions = {
        documentSelector: [{ scheme: '*', language: 'signalium' }],
    };

    // Create the language client and start the client.
    const client = new LanguageClient('signalium', 'Signalium', serverOptions, clientOptions);

    // Start the client. This will also launch the server
    client.start();
    return client;
}
