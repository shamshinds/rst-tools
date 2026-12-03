import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { browseDocCommand, selectedDocTarget } from '../doc/docFilePicker';
import { findRoleTarget } from '../parsing/rstRole';

suite('Выбор страницы для doc', () => {
 test('Выбранный файл дает относительный путь или путь с префиксом раздела', () => {
  const home = path.resolve('documentation', 'example', 'ug');
  const remote = path.resolve('documentation', 'other', 'ag');
  const projects = [
   { id: 'example__ug', root: home, confPath: null },
   { id: 'other__ag', root: remote, confPath: null }
  ];
  const source = path.join(home, 'intro', 'index.rst');
  assert.equal(selectedDocTarget(source, path.join(home, 'network', 'setup.rst'), projects), '../network/setup');
  assert.equal(selectedDocTarget(source, path.join(remote, 'network', 'setup.rst'), projects), 'other__ag:network/setup');
  assert.equal(selectedDocTarget(source, source, []), 'index');
 });

 test('Диалог доступен в незаконченной цели и сохраняет текст ссылки при замене', async function () {
  this.timeout(10000);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'rsttools-doc-picker-'));
  const file = path.join(temp, 'index.rst');
  const line = 'See :ref:`other` and :doc:`Setup <old/path>` today';
  const start = line.indexOf('old');
  const end = line.indexOf(' today');
  try {
   await fs.writeFile(file, line);
   const document = await vscode.languages.setTextDocumentLanguage(
    await vscode.workspace.openTextDocument(vscode.Uri.file(file)), 'restructuredtext'
   );
   await vscode.window.showTextDocument(document);
   await vscode.extensions.getExtension('dsshamshin.rsttools')?.activate();
   const position = new vscode.Position(0, start + 3);
   const completions = await vscode.commands.executeCommand<vscode.CompletionList>(
    'vscode.executeCompletionItemProvider', document.uri, position
   );
   const browse = completions.items.find(item => item.command?.command === browseDocCommand);
   assert.equal(browse?.insertText, '');
   assert.deepEqual(findRoleTarget(line, position.character, 'doc'), { start, end, explicit: true, query: 'old' });
   assert.equal(findRoleTarget(line, line.length, 'doc'), undefined);
   assert.ok(findRoleTarget(':doc:`', 6, 'doc'));
  } finally {
   await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
   await fs.rm(file, { force: true });
   await fs.rmdir(temp);
  }
 });
});
