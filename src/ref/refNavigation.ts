import * as vscode from 'vscode';
import { findRoleLink } from '../parsing/rstRole';
import { buildLiteralLineSet } from '../utils/rstTextUtils';
import { resolveRefAnchor } from './refIndex';

const openAnchorCommand = 'rstTools.openRefAnchor';

async function findDestination(document: vscode.TextDocument, position: vscode.Position,
 token: vscode.CancellationToken) {
 const link = findRoleLink(document.lineAt(position.line).text, position.character, 'ref');
 if (!link || buildLiteralLineSet(document.getText()).has(position.line)) {
  return;
 }
 const destination = await resolveRefAnchor(document, link.target, token);
 if (destination && !token.isCancellationRequested) {
  const range = new vscode.Range(position.line, link.start, position.line, link.end);
  return { ...destination, range };
 }
}

export function registerRefNavigation(context: vscode.ExtensionContext): void {
 const selector = { language: 'restructuredtext' };
 context.subscriptions.push(
  vscode.languages.registerHoverProvider(selector, {
   async provideHover(document, position, token) {
    const destination = await findDestination(document, position, token);
    if (!destination) {
     return;
    }
    const { uri, anchor, range } = destination;
    const contents = new vscode.MarkdownString();
    contents.isTrusted = { enabledCommands: [openAnchorCommand] };
    if (anchor.title) {
     contents.appendMarkdown('**Заголовок:** ');
     contents.appendText(anchor.title);
     contents.appendMarkdown('\n\n');
    }
    contents.appendMarkdown('**Путь к якорю:** ');
    contents.appendText(`${uri.fsPath}:${anchor.line + 1}`);
    const args = encodeURIComponent(JSON.stringify([uri.toString(), anchor.line]));
    contents.appendMarkdown(`\n\n[Перейти к якорю](command:${openAnchorCommand}?${args})`);
    return new vscode.Hover(contents, range);
   }
  }),
  vscode.languages.registerDefinitionProvider(selector, {
   async provideDefinition(document, position, token) {
    const destination = await findDestination(document, position, token);
    if (destination) {
     return new vscode.Location(destination.uri, new vscode.Position(destination.anchor.line, 0));
    }
   }
  }),
  vscode.commands.registerCommand(openAnchorCommand, async (uriString: string, line: number) => {
   const uri = vscode.Uri.parse(uriString, true);
   if (uri.scheme !== 'file' && uri.scheme !== 'untitled') {
    return;
   }
   const position = new vscode.Position(line, 0);
   await vscode.window.showTextDocument(uri, { selection: new vscode.Range(position, position) });
  })
 );
}
