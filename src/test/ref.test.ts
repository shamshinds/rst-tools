import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findHeadingAnchor, parseRefAnchors } from '../parsing/refParser';
import { findRoleLink, findRoleTarget } from '../parsing/rstRole';

function hoverText(hovers: vscode.Hover[]): string {
 return hovers.flatMap(hover => hover.contents.map(content =>
  typeof content === 'string' ? content : content.value)).join('\n').replace(/&nbsp;|\u00a0/g, ' ');
}

async function waitForRefDiagnostics(uri: vscode.Uri, count: number): Promise<vscode.Diagnostic[]> {
 for (let attempt = 0; attempt < 50; attempt++) {
  const diagnostics = vscode.languages.getDiagnostics(uri).filter(diagnostic => diagnostic.source === 'rst-ref');
  if (diagnostics.length === count) {
   return diagnostics;
  }
  await new Promise(resolve => setTimeout(resolve, 50));
 }
 assert.fail(`Expected ${count} ref diagnostics`);
}

suite('Якоря ref', () => {
 test('Читает явные метки и пропускает примеры кода, комментарии и внешние цели', () => {
  const text = [
   '.. _setup__install:', '', 'Install', '~~~~~~~', '',
   '.. _setup__diagram:', '', '.. figure:: diagram.png', '', '   Diagram', '',
   '.. code-block:: rst', '', '   .. _fake__code:', '',
   '.. Comment', '   .. _fake__comment:', '',
   '.. _website: https://example.com', '.. __:', '.. _setup__other:'
  ].join('\n');
  assert.deepEqual(parseRefAnchors(text), [
   { name: 'setup__install', line: 0, title: 'Install' },
   { name: 'setup__diagram', line: 5, title: 'Diagram' },
   { name: 'setup__other', line: 20 }
  ]);
 });

 test('Транслитерирует имя файла и заголовок, учитывает дубли и верхнюю линию', () => {
  const text = ['.. _set__nastroyka-api-v2:', '', 'Old', '---', '',
   '=================', 'Настройка API v2', '================='].join('\r\n');
  assert.deepEqual(findHeadingAnchor(text, 4, 'сеть'), { name: 'set__nastroyka-api-v2-2', insertionLine: 4 });
  for (const line of [1, 2, 3]) {
   assert.deepEqual(findHeadingAnchor(text, line, 'сеть'), {
    name: 'set__nastroyka-api-v2', insertionLine: 1, existingLine: 0
   });
  }
  for (const line of [5, 6, 7]) {
   assert.deepEqual(findHeadingAnchor(text, line, 'сеть'), { name: 'set__nastroyka-api-v2-2', insertionLine: 4 });
  }
  assert.deepEqual(findHeadingAnchor('\n\nHeading\n=======', 0, 'setup'), {
   name: 'setup__heading', insertionLine: 0
  });
  assert.deepEqual(findHeadingAnchor('Heading\n=======', 0, 'setup'), {
   name: 'setup__heading', insertionLine: 0
  });
 });

 test('Находит цель только внутри роли и включает существующий хвост в замену', () => {
  const line = 'See :ref:`Text <old__name>` now';
  assert.deepEqual(findRoleTarget(line, line.indexOf('__'), 'ref'), {
   start: line.indexOf('old'), end: line.indexOf(' now'), explicit: true, query: 'old'
  });
  assert.equal(findRoleTarget(line, line.indexOf('Text'), 'ref'), undefined);
  assert.equal(findRoleTarget(line, line.length, 'ref'), undefined);
  assert.equal(findRoleTarget('``:ref:`fake``', 11, 'ref'), undefined);
  assert.deepEqual(findRoleLink(line, line.indexOf('Text'), 'ref'), {
   start: line.indexOf(':ref:'), end: line.indexOf(' now'), target: 'old__name'
  });
  assert.equal(findRoleLink(':ref:`Text <`', 7, 'ref'), undefined);
 });

 test('Команды редактора и автодополнение видят новый якорь до сохранения', async function () {
  this.timeout(10000);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'rsttools-ref-'));
  const file = path.join(temp, 'setup.rst');
  try {
   await fs.writeFile(file, 'Предыдущий абзац\r\n\r\nНастройка сети\r\n==============\r\n\r\nТекст ссылки\r\n');
   const doc = await vscode.languages.setTextDocumentLanguage(
    await vscode.workspace.openTextDocument(vscode.Uri.file(file)), 'restructuredtext'
   );
   const editor = await vscode.window.showTextDocument(doc);
   await vscode.extensions.getExtension('dsshamshin.rsttools')?.activate();
   editor.selection = new vscode.Selection(2, 0, 2, 0);
   await vscode.commands.executeCommand('rstTools.generateRefAnchor');
   assert.ok(doc.getText().startsWith('Предыдущий абзац\r\n\r\n.. _setup__nastroyka-seti:\r\n\r\nНастройка сети'));

   const range = doc.lineAt(7).range;
   editor.selection = new vscode.Selection(range.start, range.end);
   await vscode.commands.executeCommand('rstTools.insertRefLink');
   assert.equal(doc.lineAt(7).text, ':ref:`Текст ссылки <>`');
   const position = editor.selection.active;
   assert.equal(doc.lineAt(7).text[position.character], '>');
   const suggestions = await vscode.commands.executeCommand<vscode.CompletionList>(
    'vscode.executeCompletionItemProvider', doc.uri, position
   );
   assert.ok(suggestions.items.some(item => item.label === 'setup__nastroyka-seti' &&
    item.insertText === 'setup__nastroyka-seti>`'));
   const browse = suggestions.items.find(item => item.command?.command === 'rstTools.browseRefAnchors');
   assert.equal(browse?.insertText, '');
   await editor.edit(edit => edit.insert(position, 'setup__nastroyka-seti'));
   const caption = new vscode.Position(7, 7);
   const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', doc.uri, caption);
   const contents = hoverText(hovers);
   assert.match(contents, /\*\*Заголовок:\*\* Настройка сети/);
   assert.match(contents, /\*\*Путь к якорю:\*\* .*setup\.rst:3/);
   assert.match(contents, /command:rstTools\.openRefAnchor/);
   const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
    'vscode.executeDefinitionProvider', doc.uri, caption
   );
   assert.ok(definitions.some(definition => definition.uri.toString() === doc.uri.toString() &&
    definition.range.start.line === 2));
   await vscode.commands.executeCommand('rstTools.openRefAnchor', doc.uri.toString(), 2);
   assert.equal(editor.selection.active.line, 2);
   assert.ok(doc.isDirty);
  } finally {
   await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
   await fs.rm(file, { force: true });
   await fs.rmdir(temp);
  }
 });

 test('Переход и диагностика проверяют ссылки на метки другой сборки', async function () {
  this.timeout(10000);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'rsttools-ref-nav-'));
  const roots = path.join(temp, 'source', 'ru', 'ru');
  const section = path.join(roots, 'project', 'ug');
  const other = path.join(roots, 'other', 'ug');
  const from = path.join(section, 'index.rst');
  const to = path.join(other, 'different-file.rst');
  const configs = [path.join(section, 'conf.py'), path.join(other, 'conf.py')];
  try {
   await fs.mkdir(section, { recursive: true });
   await fs.mkdir(other, { recursive: true });
   await Promise.all(configs.map(file => fs.writeFile(file, '')));
   await fs.writeFile(from, [
    ':ref:`Documentation <other__ug:setup__verify>`',
    ':ref:`Missing <other__ug:setup__missing>` :ref:`absent__ug:setup__verify`',
    ':ref:`Empty <>` :ref:`!suppressed`', '', '.. code-block:: rst', '', '   :ref:`code__example`'
   ].join('\n'));
   await fs.writeFile(to, '\n.. _setup__verify:\n\nVerify installation\n===================\n');
   const doc = await vscode.languages.setTextDocumentLanguage(
    await vscode.workspace.openTextDocument(vscode.Uri.file(from)), 'restructuredtext'
   );
   await vscode.window.showTextDocument(doc);
   await vscode.extensions.getExtension('dsshamshin.rsttools')?.activate();
   const position = new vscode.Position(0, 7);
   const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', doc.uri, position);
   assert.match(hoverText(hovers), /Verify installation/);
   const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
    'vscode.executeDefinitionProvider', doc.uri, position
   );
   assert.ok(definitions.some(definition => definition.uri.toString() === vscode.Uri.file(to).toString() &&
    definition.range.start.line === 1));

   const diagnostics = await waitForRefDiagnostics(doc.uri, 2);
   assert.deepEqual(diagnostics.map(diagnostic => [diagnostic.code, doc.getText(diagnostic.range), diagnostic.severity]), [
    ['anchor-not-found', 'other__ug:setup__missing', vscode.DiagnosticSeverity.Error],
    ['unknown-section', 'absent__ug:setup__verify', vscode.DiagnosticSeverity.Error]
   ]);

   const target = await vscode.languages.setTextDocumentLanguage(
    await vscode.workspace.openTextDocument(vscode.Uri.file(to)), 'restructuredtext'
   );
   const targetEditor = await vscode.window.showTextDocument(target);
   try {
    await targetEditor.edit(edit => edit.insert(new vscode.Position(target.lineCount - 1, 0), '\n.. _setup__missing:\n'));
    const remaining = await waitForRefDiagnostics(doc.uri, 1);
    assert.equal(remaining[0].code, 'unknown-section');
   } finally {
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
   }
  } finally {
   await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
   await Promise.all([from, to, ...configs].map(file => fs.rm(file, { force: true })));
   for (const directory of [section, other, path.dirname(section), path.dirname(other), roots,
    path.dirname(roots), path.join(temp, 'source'), temp]) {
    await fs.rmdir(directory);
   }
  }
 });
});
