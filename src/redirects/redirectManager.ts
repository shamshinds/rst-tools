import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { browsePages } from '../doc/pageBrowser';
import { getRedirectsConfigDir } from '../utils/settings';
import { formatRedirectConfig, parseRedirectConfig, Redirect, RedirectConfig, redirectProject, sortRedirects } from './redirectConfig';
import { redirectDestination, redirectRelativeTarget, redirectSource, redirectTargetForPage, validateRedirects } from './redirectValidation';
import { isFile, redirectConfigFiles } from './redirectWorkspace';

const manageCommand = 'rstTools.manageRedirects';

type ManagerItem = vscode.QuickPickItem & (
 { action: 'add' | 'sort' | 'open' | 'toggle-project' } | { action: 'entry'; entry: Redirect } | { action: 'separator' }
);

async function chooseConfig(active?: vscode.TextDocument): Promise<string | undefined> {
 const configs = await redirectConfigFiles(active);
 if (!configs.length) {
  const configured = getRedirectsConfigDir(active?.uri);
  void vscode.window.showWarningMessage(`Не найден общий файл conf.py в каталоге «${configured}»`);
  return;
 }
 if (configs.length === 1) {
  return configs[0];
 }
 const choice = await vscode.window.showQuickPick(configs, { title: 'Редиректы · Выберите общий conf.py' });
 return choice;
}

function fromError(value: string, entries: Redirect[]): string | undefined {
 const from = redirectSource(value);
 if (!from) {
  return 'Введите путь страницы относительно каталога с общим conf.py';
 }
 if (entries.some(entry => redirectSource(entry.from) === from)) {
  return 'Редирект с таким путем from уже существует';
 }
}

async function enterSource(entries: Redirect[], value?: string): Promise<string | undefined> {
 const source = await vscode.window.showInputBox({
  title: 'Редирект · Исходная страница', prompt: 'Путь from от каталога с общим conf.py',
  value, ignoreFocusOut: true, validateInput: input => fromError(input, entries)
 });
 if (source !== undefined && !fromError(source, entries)) {
  return redirectSource(source);
 }
}

async function pageDirectory(root: string, page?: string): Promise<string> {
 let directory = page ? path.join(root, path.posix.dirname(page)) : root;
 while (directory !== root) {
  const stat = await fs.stat(directory).catch(() => undefined);
  if (stat?.isDirectory()) {
   return directory;
  }
  directory = path.dirname(directory);
 }
 return root;
}

async function pickSource(root: string, entries: Redirect[], activePage?: string): Promise<string | undefined> {
 const directory = await pageDirectory(root, activePage);
 for await (const page of browsePages({
  title: 'Редирект · Исходная страница', directory, workspaceRoot: null, limit: root, showSections: false,
  manualEntry: {
   label: '$(edit) Ввести путь исходной страницы вручную…',
   pick: async () => {
    const source = await enterSource(entries, activePage);
    return source ? path.join(root, `${source}.rst`) : undefined;
   }
  }
 })) {
  const relative = path.relative(root, page.path);
  const error = fromError(relative, entries);
  if (!error) {
   return redirectSource(relative);
  }
  void vscode.window.showWarningMessage(error);
 }
}

async function addRedirect(config: RedirectConfig, root: string, activePage?: string): Promise<Redirect[] | undefined> {
 const from = await pickSource(root, config.entries, activePage);
 if (!from) {
  return;
 }
 const directory = await pageDirectory(root, from);
 for await (const page of browsePages({
  title: 'Редирект · Целевая страница', directory, workspaceRoot: null, limit: root, showSections: false
 })) {
  const to = redirectTargetForPage(from, path.relative(root, page.path));
  const target = to && redirectDestination(from, to);
  if (to && target && await isFile(path.join(root, target))) {
   return [...config.entries, { from, to }];
  }
  void vscode.window.showWarningMessage('Выбранная целевая страница недоступна. Выберите другой файл.');
 }
}

async function editRedirect(config: RedirectConfig, root: string, current: Redirect): Promise<Redirect[] | undefined> {
 const other = config.entries.filter(entry => entry !== current);
 const from = await enterSource(other, current.from);
 if (!from) {
  return;
 }
 const toError = async (value: string): Promise<string | undefined> => {
  const target = redirectDestination(from, value);
  if (!target) {
   return 'Введите путь к странице относительно каталога from. Цель должна находиться внутри каталога документации';
  }
  if (!await isFile(path.join(root, target))) {
   return `Файл цели не найден: ${target}`;
  }
 };
 const value = await vscode.window.showInputBox({
  title: 'Редирект · Целевая страница', prompt: `Путь to относительно каталога «${path.posix.dirname(from)}»`,
  value: current.to, ignoreFocusOut: true, validateInput: toError
 });
 if (value === undefined) {
  return;
 }
 const error = await toError(value);
 if (error) {
  void vscode.window.showWarningMessage(error);
  return;
 }
 const replacement = { ...current, from, to: redirectRelativeTarget(value)! };
 return config.entries.map(entry => entry === current ? replacement : entry);
}

function removeRedirect(config: RedirectConfig, entry: Redirect): Redirect[] {
 const index = config.entries.indexOf(entry);
 const entries = config.entries.filter(item => item !== entry);
 const next = entries[index];
 if (next) {
  entries[index] = { ...next, leading: [...(entry.leading ?? []), ...(next.leading ?? [])] };
 } else {
  config.footer.unshift(...(entry.leading ?? []));
 }
 return entries;
}

async function manage(document: vscode.TextDocument, active?: vscode.TextDocument): Promise<void> {
 const root = path.dirname(document.fileName);
 const activePath = active?.uri.scheme === 'file' ?
  redirectSource(path.relative(root, active.fileName)) : undefined;
 const activePage = active && /\.rst$/i.test(active.fileName) ? activePath : undefined;
 const currentProject = activePath?.includes('/') ? redirectProject(activePath) : undefined;
 let projectFilter = currentProject;
 while (!document.isClosed) {
  const original = document.getText();
  const version = document.version;
  let config: RedirectConfig;
  try {
   config = parseRedirectConfig(original);
  } catch (error) {
   const open = 'Открыть conf.py';
   if (await vscode.window.showErrorMessage(String((error as Error).message), open) === open) {
    await vscode.window.showTextDocument(document);
   }
   return;
  }

  const items: ManagerItem[] = [
   { label: '$(add) Добавить редирект', action: 'add', alwaysShow: true },
   { label: '$(sort-precedence) Отсортировать редиректы', action: 'sort' },
   { label: '$(go-to-file) Открыть conf.py', action: 'open' }
  ];
  if (currentProject) {
   items.push({
    label: projectFilter ? '$(list-flat) Показать все редиректы' : `$(filter) Показать только ${currentProject}`,
    action: 'toggle-project', alwaysShow: true
   });
  }
  let lastGroup: string | undefined;
  for (const entry of sortRedirects(config.entries)) {
   const group = redirectProject(entry.from);
   if (projectFilter && group !== projectFilter) {
    continue;
   }
   if (!projectFilter && group !== lastGroup) {
    items.push({ label: group || 'Без проекта', kind: vscode.QuickPickItemKind.Separator, action: 'separator' });
    lastGroup = group;
   }
   items.push({
    label: `Откуда: ${entry.from}`,
    detail: `Куда: ${entry.to}`,
    action: 'entry',
    entry
   });
  }

  const selected = await vscode.window.showQuickPick(items, {
   title: `Редиректы · ${projectFilter ?? vscode.workspace.asRelativePath(document.uri, false)}`,
   placeHolder: 'Поиск по исходному или целевому пути', matchOnDetail: true
  });
  if (!selected) {
   return;
  }
  if (selected.action === 'open') {
   await vscode.window.showTextDocument(document);
   return;
  }
  if (selected.action === 'toggle-project') {
   projectFilter = projectFilter ? undefined : currentProject;
   continue;
  }
  let next: Redirect[] | undefined;
  if (selected.action === 'add') {
   next = await addRedirect(config, root, activePage);
  } else if (selected.action === 'sort') {
   next = config.entries;
  } else if (selected.action === 'entry') {
   const issues = await validateRedirects(config.entries, file => isFile(path.join(root, file)));
   const details = issues.get(selected.entry)?.map(issue => issue.message).join(' · ');
   const edit = { label: 'Редактировать', detail: details };
   const remove = { label: 'Удалить' };
   const action = await vscode.window.showQuickPick([edit, remove], {
    title: `Редирект · ${selected.entry.from} → ${selected.entry.to}`
   });
   if (action === edit) {
    next = await editRedirect(config, root, selected.entry);
   } else if (action === remove && await vscode.window.showWarningMessage(
    `Удалить редирект «${selected.entry.from}»?`, { modal: true }, remove.label
   ) === remove.label) {
    next = removeRedirect(config, selected.entry);
   }
  }
  if (!next || (!next.length && config.missing)) {
   continue;
  }
  if (document.isClosed || document.version !== version) {
   void vscode.window.showWarningMessage('Файл conf.py изменился во время выбора. Повторите действие с обновленным списком.');
   continue;
  }
  const replacement = formatRedirectConfig(config, next, original);
  if (replacement === original.slice(config.start, config.end)) {
   continue;
  }
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(document.positionAt(config.start), document.positionAt(config.end)), replacement);
  const wasDirty = document.isDirty;
  if (!await vscode.workspace.applyEdit(edit)) {
   void vscode.window.showErrorMessage('Не удалось изменить список редиректов');
   continue;
  }
  if (!wasDirty && document.version === version + 1) {
   if (!await document.save()) {
    void vscode.window.showWarningMessage('Изменения редиректов внесены в редактор. Сохраните conf.py вручную.');
    await vscode.window.showTextDocument(document);
    return;
   }
  } else {
   void vscode.window.showInformationMessage('Редиректы обновлены в редакторе. Сохраните conf.py вместе с остальными изменениями.');
   await vscode.window.showTextDocument(document, { preserveFocus: true });
  }
 }
}

export function registerRedirectManager(context: vscode.ExtensionContext): void {
 let running = false;
 context.subscriptions.push(vscode.commands.registerCommand(manageCommand, async () => {
  if (running) {
   return;
  }
  running = true;
  try {
   const active = vscode.window.activeTextEditor?.document;
   const config = await chooseConfig(active);
   if (config) {
    await manage(await vscode.workspace.openTextDocument(vscode.Uri.file(config)), active);
   }
  } catch (error) {
   void vscode.window.showErrorMessage(`Не удалось открыть управление редиректами: ${(error as Error).message}`);
  } finally {
   running = false;
  }
 }));
}
