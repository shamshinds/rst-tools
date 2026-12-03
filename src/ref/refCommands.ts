import * as path from 'node:path';
import * as vscode from 'vscode';
import { findHeadingAnchor, RefAnchor } from '../parsing/refParser';
import { escapeRefCaption, findRoleTarget, RoleTarget } from '../parsing/rstRole';
import { browseRefAnchors } from './refBrowser';
import { readRefAnchors, refAnchorsIn } from './refIndex';

const browseCommand = 'rstTools.browseRefAnchors';
const insertCommand = 'rstTools.insertRefLink';
const generateCommand = 'rstTools.generateRefAnchor';
const triggerSuggest = 'editor.action.triggerSuggest';

function targetRange(position: vscode.Position, target: RoleTarget): vscode.Range {
 return new vscode.Range(position.line, target.start, position.line, target.end);
}

function refInsertion(target: RoleTarget, name: string, anchor: RefAnchor, qualified = false): string | vscode.SnippetString {
 if (target.explicit) {return `${name}>\``;}
 if (anchor.title && !qualified) {return `${name}\``;}
 const snippet = new vscode.SnippetString();
 snippet.appendPlaceholder(escapeRefCaption(anchor.title ?? anchor.name));
 return snippet.appendText(` <${name}>\``);
}

async function wrapSelection(): Promise<void> {
 const editor = vscode.window.activeTextEditor;
 if (editor?.document.languageId !== 'restructuredtext') {
  return;
 }
 const { document } = editor;
 const replacements = editor.selections.filter(selection => !selection.isEmpty).map(selection => ({
  selection,
  prefix: `:ref:\`${escapeRefCaption(document.getText(selection))} <`,
  offset: document.offsetAt(selection.start),
  end: document.offsetAt(selection.end)
 })).sort((a, b) => a.offset - b.offset);
 if (!replacements.length) {
  return;
 }

 const applied = await editor.edit(edit => {
  for (const { selection, prefix } of replacements) {edit.replace(selection, `${prefix}>\``);}
 });
 if (!applied) {
  return;
 }

 let shift = 0;
 editor.selections = replacements.map(({ prefix, offset, end }) => {
  const position = document.positionAt(offset + shift + prefix.length);
  shift += prefix.length + 2 - (end - offset);
  return new vscode.Selection(position, position);
 });
 await vscode.commands.executeCommand(triggerSuggest);
}

async function generateAnchor(): Promise<void> {
 const editor = vscode.window.activeTextEditor;
 if (editor?.document.languageId !== 'restructuredtext' || editor.document.isUntitled) {
  return;
 }
 const { document } = editor;
 const line = editor.selection.active.line;
 const topic = path.basename(document.fileName, path.extname(document.fileName));
 const anchor = findHeadingAnchor(document.getText(), line, topic);
 if (!anchor) {
  void vscode.window.showInformationMessage('Поставьте курсор на заголовок или пустую строку перед ним.');
  return;
 }
 if (anchor.existingLine !== undefined) {
  const position = document.lineAt(anchor.existingLine).range.start;
  editor.selection = new vscode.Selection(position, position);
  editor.revealRange(new vscode.Range(position, position));
  return;
 }
 const endOfLine = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
 const { insertionLine } = anchor;
 const insertion = document.lineAt(insertionLine);
 const leadingBlank = insertionLine > 0 && !document.lineAt(insertionLine - 1).isEmptyOrWhitespace ? endOfLine : '';
 const marker = `${leadingBlank}.. _${anchor.name}:${endOfLine}`;
 await editor.edit(edit => {
  if (insertion.isEmptyOrWhitespace) {
   edit.replace(insertion.range, marker);
  } else {
   edit.insert(insertion.range.start, marker + endOfLine);
  }
 });
}

export function registerRefCommands(context: vscode.ExtensionContext): void {
 context.subscriptions.push(
  vscode.languages.registerCompletionItemProvider({ language: 'restructuredtext' }, {
   provideCompletionItems(document, position, token) {
    if (token.isCancellationRequested) {
     return;
    }
    const target = findRoleTarget(document.lineAt(position.line).text, position.character, 'ref');
    if (!target) {
     return;
    }

    const range = targetRange(position, target);
    const items = refAnchorsIn(document).map(anchor => {
     const item = new vscode.CompletionItem(anchor.name, vscode.CompletionItemKind.Reference);
     item.range = range;
     item.detail = anchor.title;
     item.sortText = `0${anchor.name}`;
     item.insertText = refInsertion(target, anchor.name, anchor);
     return item;
    });

    if (document.uri.scheme === 'file') {
     const label = 'Выбрать якорь в другой странице…';
     const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.Folder);
     item.range = new vscode.Range(position, position);
     item.insertText = '';
     item.sortText = '1';
     item.command = { command: browseCommand, title: label };
     items.push(item);
    }
    return new vscode.CompletionList(items, true);
   }
  }, '`', '<'),
  vscode.commands.registerCommand(insertCommand, wrapSelection),
  vscode.commands.registerCommand(generateCommand, generateAnchor),
  vscode.commands.registerCommand(browseCommand, async () => {
   const editor = vscode.window.activeTextEditor;
   if (!editor || editor.document.uri.scheme !== 'file') {
    return;
   }
   const { document, selection } = editor;
   const position = selection.active;
   const target = findRoleTarget(document.lineAt(position.line).text, position.character, 'ref');
   if (!target) {
    return;
   }
   const version = document.version;

   try {
    const chosen = await browseRefAnchors(document, target.query, readRefAnchors);
    if (!chosen || vscode.window.activeTextEditor !== editor) {
     return;
    }
    if (document.version !== version || !editor.selection.isEqual(selection)) {
     void vscode.window.showInformationMessage('Позиция ссылки изменилась. Откройте выбор якоря снова.');
     return;
    }

    const range = targetRange(position, target);
    const insertion = refInsertion(target, chosen.target, chosen.anchor, chosen.target !== chosen.anchor.name);
    if (typeof insertion === 'string') {
     if (await editor.edit(edit => edit.replace(range, insertion))) {
      const end = range.start.translate(0, insertion.length);
      editor.selection = new vscode.Selection(end, end);
     }
    } else {
     await editor.insertSnippet(insertion, range);
    }
   } catch {
    void vscode.window.showWarningMessage('Не удалось прочитать папку или файл для выбора якоря.');
   }
  })
 );
}
