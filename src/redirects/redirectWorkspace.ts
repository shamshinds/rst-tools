import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { getRedirectsConfigDir } from '../utils/settings';

export async function isFile(file: string): Promise<boolean> {
 const stat = await fs.stat(file).catch(() => undefined);
 return stat?.isFile() ?? false;
}

function configPath(root: string, resource?: vscode.Uri): string {
 return path.resolve(root, getRedirectsConfigDir(resource), 'conf.py');
}

export async function redirectConfigFiles(document?: vscode.TextDocument): Promise<string[]> {
 if (document?.uri.scheme === 'file') {
  const setting = getRedirectsConfigDir(document.uri);
  if (path.isAbsolute(setting)) {
   const config = path.join(setting, 'conf.py');
   return await isFile(config) ? [config] : [];
  }
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (folder) {
   const config = configPath(folder.uri.fsPath, document.uri);
   if (await isFile(config)) {
    return [config];
   }
  }
  let directory = path.dirname(document.fileName);
  while (true) {
   const config = configPath(directory, document.uri);
   if (await isFile(config)) {
    return [config];
   }
   const parent = path.dirname(directory);
   if (parent === directory) {
    break;
   }
   directory = parent;
  }
 }

 const folders = vscode.workspace.workspaceFolders ?? [];
 const candidates = folders.map(folder => configPath(folder.uri.fsPath, folder.uri));
 if (path.isAbsolute(getRedirectsConfigDir())) {
  candidates.push(configPath('', undefined));
 }
 const existing = await Promise.all([...new Set(candidates)].map(async file => await isFile(file) ? file : undefined));
 return existing.filter(file => file !== undefined);
}

export async function isRedirectConfig(document: vscode.TextDocument): Promise<boolean> {
 if (document.uri.scheme !== 'file' || path.basename(document.fileName) !== 'conf.py') {
  return false;
 }
 return (await redirectConfigFiles(document)).some(file => path.relative(file, document.fileName) === '');
}
