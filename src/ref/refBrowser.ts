import * as path from 'node:path';
import * as vscode from 'vscode';
import { browsePages } from '../doc/pageBrowser';
import { RefAnchor } from '../parsing/refParser';
import { resolveWorkspaceRoot } from '../utils/workspaceResolver';
import { findRefSection } from './refIndex';

interface AnchorChoice {
 anchor: RefAnchor;
 target: string;
}

function pickAnchor(filePathLabel: string, anchors: RefAnchor[], query: string):
 Promise<RefAnchor | 'back' | undefined> {
 return new Promise(resolve => {
  const picker = vscode.window.createQuickPick<vscode.QuickPickItem & { anchor: RefAnchor }>();
  let result: RefAnchor | 'back' | undefined;
  picker.title = `Якорь ref · ${filePathLabel}`;
  picker.placeholder = anchors.length ? 'Введите имя якоря или текст заголовка' : 'В файле нет явных якорей';
  picker.buttons = [vscode.QuickInputButtons.Back];
  picker.matchOnDescription = true;
  picker.items = anchors.map(anchor => ({ label: anchor.name, description: anchor.title, anchor }));
  picker.value = query;
  picker.onDidAccept(() => {
   result = picker.selectedItems[0]?.anchor;
   if (result) {
    picker.hide();
   }
  });
  picker.onDidTriggerButton(() => {
   result = 'back';
   picker.hide();
  });
  picker.onDidHide(() => {
   picker.dispose();
   resolve(result);
  });
  picker.show();
 });
}

export async function browseRefAnchors(document: vscode.TextDocument, query: string,
 readAnchors: (uri: vscode.Uri) => Promise<RefAnchor[]>): Promise<AnchorChoice | undefined> {
 const directory = path.dirname(document.fileName);
 const current = await findRefSection(directory);
 const workspaceRoot = resolveWorkspaceRoot(document.fileName, document);
 for await (const choice of browsePages({ directory, current, workspaceRoot, title: 'Якорь ref', requireConf: true })) {
  const sameFile = path.relative(choice.path, document.fileName) === '';
  const targetSection = sameFile ? current : await findRefSection(path.dirname(choice.path));
  if (!sameFile && !targetSection) {
   void vscode.window.showWarningMessage('Для ссылки на другую страницу нужен раздел с файлом conf.py.');
   continue;
  }
  const anchors = await readAnchors(vscode.Uri.file(choice.path));
  const anchor = await pickAnchor(choice.label, anchors, query.replace(/^[^:]+:/, ''));
  if (anchor === 'back') {
   continue;
  }
  if (!anchor) {
   return;
  }
  const prefix = targetSection && (!current || path.relative(current.root, targetSection.root) !== '') ?
   `${targetSection.id}:` : '';
  return { anchor, target: prefix + anchor.name };
 }
}
