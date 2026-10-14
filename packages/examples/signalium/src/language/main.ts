import { startLanguageServer } from 'langium/lsp';
import { NodeFileSystem } from 'langium/node';
import {
    createConnection,
    NotificationType,
    ProposedFeatures,
    Diagnostic,
} from 'vscode-languageserver/node';
import { createSignaliumServices } from './signalium-module.js';
import { DocumentState } from 'langium';

// Create a connection to the client
const connection = createConnection(ProposedFeatures.all);

// Inject the shared services and language-specific services
const services = createSignaliumServices({ connection, ...NodeFileSystem });

// Start the language server with the shared services
startLanguageServer(services.shared);

type DocumentChange = { uri: string; content: string; diagnostics: Diagnostic[] };
const documentChangeNotification = new NotificationType<DocumentChange>('browser/DocumentChange');
const jsonSerializer = services.Signalium.serializer.JsonSerializer;

services.Signalium.shared.workspace.DocumentBuilder.onBuildPhase(
    DocumentState.Validated,
    (documents) => {
        for (const document of documents) {
            // With text regions, the patch view can reveal where each module is declared.
            const json = jsonSerializer.serialize(document.parseResult.value, {
                textRegions: true,
            });
            connection.sendNotification<DocumentChange>(documentChangeNotification, {
                uri: document.uri.toString(),
                content: json,
                diagnostics: document.diagnostics ?? [],
            });
        }
    },
);

export const getServices = () => services;
