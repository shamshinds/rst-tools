import * as path from 'node:path';
import * as vscode from 'vscode';
import { parseRedirectConfig, RedirectSyntaxError } from './redirectConfig';
import { validateRedirects } from './redirectValidation';
import { isFile, isRedirectConfig } from './redirectWorkspace';

const source = 'rst-redirects';

export function registerRedirectDiagnostics(context: vscode.ExtensionContext): void {
 const collection = vscode.languages.createDiagnosticCollection(source);
 const watcher = vscode.workspace.createFileSystemWatcher('**/*.rst', false, true, false);
 let timer: ReturnType<typeof setTimeout> | undefined;
 let generation = 0;

 async function validate(document: vscode.TextDocument, check: number): Promise<void> {
  const configured = await isRedirectConfig(document);
  if (check !== generation || document.isClosed) {
   return;
  }
  if (!configured) {
   collection.delete(document.uri);
   return;
  }
  const diagnostics: vscode.Diagnostic[] = [];
  const version = document.version;
  const text = document.getText();
  function add(offset: number, length: number, message: string, code: string, warning = false) {
   const start = Math.min(offset, Math.max(0, text.length - 1));
   const range = new vscode.Range(document.positionAt(start), document.positionAt(start + Math.max(1, length)));
   const diagnostic = new vscode.Diagnostic(range, message,
    warning ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error);
   diagnostic.source = source;
   diagnostic.code = code;
   diagnostics.push(diagnostic);
  }

  try {
   const config = parseRedirectConfig(text);
   const issues = await validateRedirects(config.entries, file => isFile(path.join(path.dirname(document.fileName), file)));
   for (const [entry, problems] of issues) {
    for (const issue of problems) {
     const offset = issue.field === 'from' ? entry.fromOffset : entry.toOffset;
     const length = issue.field === 'from' ? entry.fromLength : entry.toLength;
     add(offset ?? config.start, length ?? 1, issue.message, issue.code, issue.code === 'duplicate-to');
    }
   }
  } catch (error) {
   if (error instanceof RedirectSyntaxError) {
    add(error.offset, 1, error.message, 'invalid-config');
   } else {
    console.warn('[RST] redirect diagnostics failed', error);
   }
  }
  if (check === generation && !document.isClosed && document.version === version) {
   collection.set(document.uri, diagnostics);
  }
 }

 function refresh() {
  clearTimeout(timer);
  const check = ++generation;
  timer = setTimeout(() => {
   for (const document of vscode.workspace.textDocuments) {
    if (path.basename(document.fileName) === 'conf.py') {
     void validate(document, check);
    }
   }
  }, 200);
 }

 function refreshConfig(document: vscode.TextDocument) {
  if (path.basename(document.fileName) === 'conf.py') {
   refresh();
  }
 }

 context.subscriptions.push(collection, watcher, watcher.onDidCreate(refresh), watcher.onDidDelete(refresh),
  vscode.workspace.onDidOpenTextDocument(refreshConfig),
  vscode.workspace.onDidSaveTextDocument(refreshConfig),
  vscode.workspace.onDidChangeTextDocument(event => {
   if (event.contentChanges.length) {
    refreshConfig(event.document);
   }
  }),
  vscode.workspace.onDidCloseTextDocument(document => collection.delete(document.uri)),
  vscode.workspace.onDidChangeConfiguration(event => {
   if (event.affectsConfiguration('rstTools.redirectsConfigDir')) {
    refresh();
   }
  }),
  new vscode.Disposable(() => {
   clearTimeout(timer);
   generation++;
  })
 );
 refresh();
}
