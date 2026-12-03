import * as vscode from 'vscode';
import { registerCompletionProvider } from './providers/completionProvider';
import { registerHoverProvider } from './providers/hoverProvider';
import { registerDiagnosticsProvider } from './providers/diagnosticsProvider';
import { registerDefinitionProvider } from './providers/definitionProvider';
import { registerDocCompletionProvider } from './providers/docCompletionProvider';
import { registerDocDiagnosticsProvider } from './providers/docDiagnosticsProvider';
import { registerDocFilePicker } from './doc/docFilePicker';
import { registerDocDefinitionProvider } from './providers/docDefinitionProvider';
import { registerDocLinkProvider } from './providers/docLinkProvider';
import { registerImagePreviewCommand } from './images/previewCommand';
import { registerDocHoverProvider } from './providers/docHoverProvider';
import { registerIncludeSnippetHoverProvider } from './providers/includeSnippetHoverProvider';
import { registerIncludeSnippetDiagnosticsProvider } from './providers/includeSnippetDiagnosticsProvider';
import { registerIncludeSnippetLinkProvider } from './providers/includeSnippetLinkProvider';
import { registerIncludeDefinitionProvider } from './providers/includeDefinitionProvider';
import { registerTermCompletionProvider } from './providers/termCompletionProvider';
import { registerTermHoverProvider } from './providers/termHoverProvider';
import { registerTermDiagnosticsProvider } from './providers/termDiagnosticsProvider';
import { registerFlatTableCommand } from './tables/flatTableCommand';
import { registerVariableHighlightProvider } from './providers/variableHighlightProvider';
import { registerInsertDocLinkCommand } from './urls/insertDocLinkCommand';
import { registerInsertExternalLinkCommand } from './urls/insertExternalLinkCommand';
import { registerMaskUuidCommand } from './uuid/maskUuidCommand';
import { registerFilterPreviewCommand } from './filter/filterPreviewCommand';
import { registerRefCommands } from './ref/refCommands';
import { registerRefNavigation } from './ref/refNavigation';
import { registerRefDiagnostics } from './ref/refDiagnostics';
import { registerRedirectManager } from './redirects/redirectManager';
import { registerRedirectDiagnostics } from './redirects/redirectDiagnostics';

export function activate(context: vscode.ExtensionContext) {
 console.log('[RST] Extension activated');
 
 registerImagePreviewCommand(context);

 registerCompletionProvider(context);
 registerHoverProvider(context);
 registerDiagnosticsProvider(context);
 registerDefinitionProvider(context);
 
 registerDocCompletionProvider(context);
 registerDocDiagnosticsProvider(context);
 registerDocFilePicker(context);
 registerDocDefinitionProvider(context);
 registerDocHoverProvider(context);
 registerDocLinkProvider(context);
 registerRefCommands(context);
 registerRefNavigation(context);
 registerRefDiagnostics(context);
 registerRedirectManager(context);
 registerRedirectDiagnostics(context);

 registerIncludeSnippetHoverProvider(context);
 registerIncludeSnippetDiagnosticsProvider(context);
 registerIncludeSnippetLinkProvider(context);
 registerIncludeDefinitionProvider(context);

 registerTermCompletionProvider(context);
 registerTermHoverProvider(context);
 registerTermDiagnosticsProvider(context);

 registerFlatTableCommand(context);

 registerVariableHighlightProvider(context);

 registerInsertDocLinkCommand(context);
 registerInsertExternalLinkCommand(context);
 registerMaskUuidCommand(context);
 registerFilterPreviewCommand(context);

}

export function deactivate() { }
