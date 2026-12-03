import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { formatRedirectConfig, parseRedirectConfig, RedirectSyntaxError } from '../redirects/redirectConfig';
import { redirectDestination, redirectSource, redirectTargetForPage, validateRedirects } from '../redirects/redirectValidation';

suite('Словарь редиректов', () => {
 test('Сортирует записи по проектам и сохраняет остальные настройки и комментарии', () => {
  const source = [
   'redirection_example = """', 'redirects = {"not/the/assignment": "example"}', '"""',
   'redirects = {', '   # Project B', '   "project-b/ug/old": "guide",',
   "   'project-a/ug/old': 'guide', # Keep this", '   "project-a/ag/old": "guide"',
   '   # Footer', '}  # Keep this too', 'extensions = []', ''
  ].join('\r\n');
  const config = parseRedirectConfig(source);
  const formatted = formatRedirectConfig(config, config.entries, source);
  const expected = [
   '{', '   "project-a/ag/old": "guide",', '   "project-a/ug/old": "guide",  # Keep this', '',
   '   # Project B', '   "project-b/ug/old": "guide"', '   # Footer', '}'
  ].join('\r\n');
  assert.equal(formatted, expected);
  const updated = source.slice(0, config.start) + formatted + source.slice(config.end);
  assert.ok(updated.endsWith('}  # Keep this too\r\nextensions = []\r\n'));
  assert.equal(parseRedirectConfig(updated).entries.length, 3);
 });

 test('Понимает пустые и однострочные словари и отказывается менять вычисляемый параметр', () => {
  assert.deepEqual(parseRedirectConfig('redirects = {}').entries, []);
  assert.equal(parseRedirectConfig('redirects={"from":"a", "from":"b"}').entries.length, 2);
  assert.throws(() => parseRedirectConfig('redirects = make_redirects()'), RedirectSyntaxError);
  assert.throws(() => parseRedirectConfig('redirects = {"from":"to" "another":"file"}'), RedirectSyntaxError);
  assert.throws(() => parseRedirectConfig('redirects = {}\nredirects = {}'), RedirectSyntaxError);
  assert.throws(() => parseRedirectConfig('redirects: dict = {}'), RedirectSyntaxError);
  assert.throws(() => parseRedirectConfig('redirects = {}\nredirects.update(extra)'), RedirectSyntaxError);
  assert.equal(parseRedirectConfig('redirects = {"example/\\157ld": "\\x6eew"}').entries[0].from, 'example/old');
  const source = 'extensions = []\n';
  const config = parseRedirectConfig(source);
  assert.equal(formatRedirectConfig(config, [{ from: 'example/old', to: 'new' }], source),
   '\nredirects = {\n   "example/old": "new"\n}\n');
 });

 test('Рассчитывает цель относительно каталога исходной страницы', () => {
  assert.equal(redirectDestination('project-1/ug/readme', '../ag/main'), 'project-1/ag/main.rst');
  assert.equal(redirectDestination('project-2/ug/index', '../../project-6/ug/security/overview'),
   'project-6/ug/security/overview.rst');
  assert.equal(redirectSource('.\\project-1\\ug\\old.html'), 'project-1/ug/old');
  assert.equal(redirectDestination('project-1/ug/readme', '../../../outside'), undefined);
  assert.equal(redirectDestination('project-1/ug/readme', 'C:/outside.rst'), undefined);
 });

 test('Строит относительный путь к выбранному файлу, даже если исходная страница удалена', () => {
  const cases = [
   ['project-1/ug/removed', 'project-1/ug/main.rst', 'main'],
   ['project-1/ug/readme', 'project-1/ag/main.rst', '../ag/main'],
   ['project-2/ug/index', 'project-6/ug/security/overview.rst', '../../project-6/ug/security/overview'],
   ['project-1/ug/removed', 'project-1/ug.rst', '../ug']
  ];
  for (const [from, page, expected] of cases) {
   assert.equal(redirectTargetForPage(from, page), expected);
   assert.equal(redirectDestination(from, expected), page);
  }
  assert.equal(redirectTargetForPage('project-1/ug/removed', '../outside.rst'), undefined);
 });

 test('Проверяет исходные повторы и совпадения по конечному файлу', async () => {
  const first = { from: 'project-a/ug/removed', to: 'main' };
  const repeatedFrom = { from: './project-a/ug/removed.html', to: 'absent' };
  const sameTarget = { from: 'project-a/ag/old', to: '../ug/main' };
  const anotherMain = { from: 'project-b/ug/old', to: 'main' };
  const checked: string[] = [];
  const issues = await validateRedirects([first, repeatedFrom, sameTarget, anotherMain], async file => {
   checked.push(file);
   return file.endsWith('/main.rst');
  });
  assert.deepEqual(checked, ['project-a/ug/main.rst', 'project-a/ug/absent.rst', 'project-b/ug/main.rst']);
  assert.deepEqual(issues.get(first)?.map(issue => issue.code), ['duplicate-from', 'duplicate-to']);
  assert.deepEqual(issues.get(repeatedFrom)?.map(issue => issue.code), ['duplicate-from', 'missing-target']);
  assert.deepEqual(issues.get(sameTarget)?.map(issue => issue.code), ['duplicate-to']);
  assert.equal(issues.get(anotherMain), undefined);
 });

 test('Диагностика общего conf.py различает ошибки и предупреждения', async function () {
  this.timeout(10000);
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'rsttools-redirects-'));
  const root = path.join(temp, 'source', 'ru', 'ru');
  const conf = path.join(root, 'conf.py');
  const main = path.join(root, 'main.rst');
  try {
   await fs.mkdir(root, { recursive: true });
   await fs.writeFile(main, 'Page');
   await fs.writeFile(conf, 'redirects = {"old": "main", "old": "absent", "another": "main"}\n');
   const document = await vscode.workspace.openTextDocument(vscode.Uri.file(conf));
   await vscode.extensions.getExtension('dsshamshin.rsttools')?.activate();
   for (let attempt = 0; attempt < 50; attempt++) {
    const diagnostics = vscode.languages.getDiagnostics(document.uri).filter(diagnostic => diagnostic.source === 'rst-redirects');
    if (diagnostics.length) {
     assert.deepEqual(diagnostics.filter(diagnostic => diagnostic.severity === vscode.DiagnosticSeverity.Error)
      .map(diagnostic => document.getText(diagnostic.range)).sort(), ['absent', 'old', 'old']);
     assert.deepEqual(diagnostics.filter(diagnostic => diagnostic.severity === vscode.DiagnosticSeverity.Warning)
      .map(diagnostic => document.getText(diagnostic.range)), ['main', 'main']);
     return;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
   }
   assert.fail('Expected diagnostics in the shared conf.py');
  } finally {
   await Promise.all([conf, main].map(file => fs.rm(file, { force: true })));
   for (const directory of [root, path.dirname(root), path.join(temp, 'source'), temp]) {
    await fs.rmdir(directory);
   }
  }
 });
});
