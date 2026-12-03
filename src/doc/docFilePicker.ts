import * as path from 'node:path';
import * as vscode from 'vscode';
import { findRoleTarget } from '../parsing/rstRole';
import { findConfPy } from '../project/projectResolver';
import { getEffectiveFilePath } from '../utils/contextResolver';
import { resolveWorkspaceRoot } from '../utils/workspaceResolver';
import { browsePages } from './pageBrowser';
import { discoverProjects, findContainingProject, ProjectInfo } from './projectRegistry';

export const browseDocCommand = 'rstTools.browseDocFiles';
export const browseDocLabel = 'Выбрать страницу…';

export function selectedDocTarget(source: string, file: string, projects: ProjectInfo[]): string {
 const current = findContainingProject(source, projects);
 const destination = findContainingProject(file, projects);
 const crossSection = destination && (!current || path.relative(current.root, destination.root) !== '');
 const base = crossSection ? destination.root : path.dirname(source);
 const relative = path.relative(base, file).replace(/\.rst$/i, '').split(path.sep).join('/');
 return crossSection ? `${destination.id}:${relative}` : relative;
}

async function pickDocFile(document: vscode.TextDocument): Promise<string | undefined> {
 const source = getEffectiveFilePath(document);
 const directory = path.dirname(source);
 const workspaceRoot = resolveWorkspaceRoot(source, document);
 const projects = workspaceRoot ? discoverProjects(workspaceRoot) : [];
 const current = findContainingProject(source, projects);
 const conf = current ? null : findConfPy(source);
 const relative = workspaceRoot ? path.relative(workspaceRoot, directory) : '..';
 const workspaceLimit = workspaceRoot && relative !== '..' && !relative.startsWith(`..${path.sep}`) &&
  !path.isAbsolute(relative) ? workspaceRoot : directory;
 const limit = conf ? path.dirname(conf) : workspaceLimit;

 for await (const page of browsePages({ directory, current, workspaceRoot, projects, limit, title: 'Ссылка doc' })) {
  return selectedDocTarget(source, page.path, projects);
 }
}

export function registerDocFilePicker(context: vscode.ExtensionContext): void {
 context.subscriptions.push(vscode.commands.registerCommand(browseDocCommand, async () => {
  const editor = vscode.window.activeTextEditor;
  if (editor?.document.languageId !== 'restructuredtext' || editor.document.uri.scheme !== 'file') {
   return;
  }
  const { document, selection } = editor;
  const { line, character } = selection.active;
  const target = findRoleTarget(document.lineAt(line).text, character, 'doc');
  if (!target) {
   return;
  }
  const version = document.version;

  let chosen: string | undefined;
  try {
   chosen = await pickDocFile(document);
  } catch {
   void vscode.window.showWarningMessage('Не удалось прочитать папку для выбора страницы.');
   return;
  }
  if (chosen === undefined || vscode.window.activeTextEditor !== editor) {
   return;
  }
  if (document.version !== version || !editor.selection.isEqual(selection)) {
   void vscode.window.showInformationMessage('Позиция ссылки изменилась. Откройте выбор страницы снова.');
   return;
  }

  const range = new vscode.Range(line, target.start, line, target.end);
  const insertion = `${chosen}${target.explicit ? '>' : ''}\``;
  if (await editor.edit(edit => edit.replace(range, insertion))) {
   const end = range.start.translate(0, insertion.length);
   editor.selection = new vscode.Selection(end, end);
  }
 }));
}
