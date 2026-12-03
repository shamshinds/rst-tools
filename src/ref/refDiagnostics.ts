import * as vscode from 'vscode';
import { scanRoleTargets } from '../parsing/rstRole';
import { buildLiteralLineSet } from '../utils/rstTextUtils';
import { refAnchorsIn, resolveRefAnchors } from './refIndex';

const sourceName = 'rst-ref';
const delay = 200;

function referencesIn(text: string) {
 if (!text.includes(':ref:`')) {
  return [];
 }
 const literals = buildLiteralLineSet(text);
 const references = [];
 for (const [line, content] of text.split(/\r?\n/).entries()) {
  if (!content.includes(':ref:`') || literals.has(line)) {
   continue;
  }
  for (const { start, end, target } of scanRoleTargets(content, 'ref')) {
   references.push({ target, range: new vscode.Range(line, start, line, end) });
  }
 }
 return references;
}

export function registerRefDiagnostics(context: vscode.ExtensionContext): void {
 const collection = vscode.languages.createDiagnosticCollection(sourceName);
 const watcher = vscode.workspace.createFileSystemWatcher('**/{*.rst,*.rsti,conf.py}');
 const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; source: vscode.CancellationTokenSource }>();
 const anchorSignatures = new WeakMap<vscode.TextDocument, string>();
 let refreshTimer: ReturnType<typeof setTimeout> | undefined;

 function refreshAll() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => vscode.workspace.textDocuments.forEach(schedule), delay);
 }

 function cancel(key: string) {
  const work = pending.get(key);
  if (work) {
   clearTimeout(work.timer);
   work.source.cancel();
   work.source.dispose();
   pending.delete(key);
  }
 }

 async function validate(document: vscode.TextDocument, token: vscode.CancellationToken) {
  const signature = JSON.stringify(refAnchorsIn(document).map(anchor => anchor.name));
  const previous = anchorSignatures.get(document);
  anchorSignatures.set(document, signature);
  if (previous !== signature && (previous !== undefined || signature !== '[]')) {
   refreshAll();
  }

  const version = document.version;
  const references = referencesIn(document.getText());
  const targets = new Set(references.map(reference => reference.target));
  const { found, unknownSections } = await resolveRefAnchors(document, targets, token);
  if (token.isCancellationRequested || document.isClosed || document.version !== version) {
   return;
  }
  const diagnostics = references.filter(({ target }) => !found.has(target)).map(({ range, target }) => {
   const section = unknownSections.get(target);
   const message = section ? `Раздел документации «${section}» не найден` : `Якорь «${target}» не найден`;
   const diagnostic = new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Error);
   diagnostic.source = sourceName;
   diagnostic.code = section ? 'unknown-section' : 'anchor-not-found';
   return diagnostic;
  });
  collection.set(document.uri, diagnostics);
 }

 function schedule(document: vscode.TextDocument) {
  if (document.languageId !== 'restructuredtext') {
   return;
  }
  const key = document.uri.toString();
  cancel(key);
  const source = new vscode.CancellationTokenSource();
  const timer = setTimeout(async () => {
   try {
    await validate(document, source.token);
   } catch (error) {
    console.warn('[RST] ref diagnostics failed', error);
   } finally {
    if (pending.get(key)?.source === source) {
     pending.delete(key);
     source.dispose();
    }
   }
  }, delay);
  pending.set(key, { timer, source });
 }

 context.subscriptions.push(
  collection,
  watcher,
  watcher.onDidCreate(refreshAll),
  watcher.onDidChange(refreshAll),
  watcher.onDidDelete(refreshAll),
  vscode.workspace.onDidOpenTextDocument(schedule),
  vscode.workspace.onDidChangeTextDocument(event => {
   if (event.contentChanges.length) {
    schedule(event.document);
   }
  }),
  vscode.workspace.onDidCloseTextDocument(document => {
   cancel(document.uri.toString());
   collection.delete(document.uri);
   if (anchorSignatures.has(document)) {
    refreshAll();
   }
  }),
  vscode.workspace.onDidSaveTextDocument(document => {
   if (document.languageId === 'restructuredtext' || /[/\\]conf\.py$/.test(document.fileName)) {
    refreshAll();
   }
  }),
  vscode.workspace.onDidChangeConfiguration(event => {
   if (event.affectsConfiguration('rstTools.projectsRoots')) {
    refreshAll();
   }
  }),
  new vscode.Disposable(() => {
   clearTimeout(refreshTimer);
   for (const key of pending.keys()) {
    cancel(key);
   }
  })
 );
 vscode.workspace.textDocuments.forEach(schedule);
}
