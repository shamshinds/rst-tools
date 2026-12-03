import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

import { browseDocCommand, browseDocLabel } from '../doc/docFilePicker';
import { discoverProjects } from '../doc/projectRegistry';
import { findRoleTarget } from '../parsing/rstRole';
import { getEffectiveFilePath } from '../utils/contextResolver';
import { resolveWorkspaceRoot } from '../utils/workspaceResolver';

function stripRstExt(name: string): string {
 if (name.endsWith('.rsti')) return name.slice(0, -5);
 if (name.endsWith('.rst')) return name.slice(0, -4);
 return name;
}

function getQuerySegment(typed: string): string {
 if (!typed || typed.endsWith('/')) return '';
 const idx = typed.lastIndexOf('/');
 return idx === -1 ? typed : typed.slice(idx + 1);
}

function normalizeQuery(q: string): string {
 return q.replace(/^(\.\.\/)+/, '').toLowerCase();
}

function getFsDirFromTyped(typed: string): string {
 if (!typed) return '.';
 const idx = typed.lastIndexOf('/');
 return idx === -1 ? '.' : typed.slice(0, idx + 1);
}

function getInsertBase(typed: string): string {
 if (!typed || !typed.includes('/')) return '';
 if (typed.endsWith('/')) return typed;
 return typed.slice(0, typed.lastIndexOf('/') + 1);
}

function readDirectory(directory: string): fs.Dirent[] {
 try {
  return fs.readdirSync(directory, { withFileTypes: true });
 } catch {
  return [];
 }
}

export function registerDocCompletionProvider(context: vscode.ExtensionContext) {
 const provider = vscode.languages.registerCompletionItemProvider(
  { language: 'restructuredtext', scheme: 'file' },
  {
   provideCompletionItems(doc, pos) {
    const target = findRoleTarget(doc.lineAt(pos.line).text, pos.character, 'doc');
    if (!target) {
     return;
    }
    const range = new vscode.Range(new vscode.Position(pos.line, target.start), pos);
    const browse = new vscode.CompletionItem(browseDocLabel, vscode.CompletionItemKind.Folder);
    browse.range = new vscode.Range(pos, pos);
    browse.insertText = '';
    browse.sortText = '!browse';
    browse.command = { command: browseDocCommand, title: browseDocLabel };
    const items = [browse];

    const typed = target.query;
    const effectivePath = getEffectiveFilePath(doc);
    const rawQuery = getQuerySegment(typed);
    const query = normalizeQuery(rawQuery);
    const workspaceRoot = resolveWorkspaceRoot(effectivePath, doc);
    if (!workspaceRoot) {
     return new vscode.CompletionList(items, true);
    }

    /* ------------------- PROJECT ID ------------------- */

    if (/^[a-z0-9_-]*$/i.test(typed)) {
     const allProjects = discoverProjects(workspaceRoot);
     for (const { id } of [...allProjects].sort((a, b) => a.id.localeCompare(b.id))) {
      if (typed && !id.toLowerCase().startsWith(typed.toLowerCase())) continue;

      const item = new vscode.CompletionItem(id, vscode.CompletionItemKind.Module);
      item.range = range;
      item.insertText = id + ':';
      item.filterText = id;
      item.command = { command: 'editor.action.triggerSuggest', title: 'Trigger Suggest' };
      items.push(item);
     }

     return new vscode.CompletionList(items, true);
    }

    /* ------------------- EXTERNAL ------------------- */

    if (typed.includes(':')) {
     const [projectId, rest = ''] = typed.split(':', 2);

     const project = discoverProjects(workspaceRoot).find(p => p.id === projectId);
     if (!project) {
      return new vscode.CompletionList(items, true);
     }

     const fsDir = path.resolve(project.root, getFsDirFromTyped(rest));
     const insertBase = getInsertBase(rest);
     const localQuery = normalizeQuery(getQuerySegment(rest));
     for (const entry of readDirectory(fsDir)) {
      const name = entry.name;
      const base = stripRstExt(name);

      if (localQuery && !base.toLowerCase().startsWith(localQuery)) continue;

      if (entry.isDirectory()) {
       const item = new vscode.CompletionItem(name + '/', vscode.CompletionItemKind.Folder);
       item.range = range;
       item.insertText = `${projectId}:${insertBase}${name}/`;
       item.filterText = typed;
       item.command = { command: 'editor.action.triggerSuggest', title: 'Continue' };
       items.push(item);
      }

      if (entry.isFile() && (name.endsWith('.rst') || name.endsWith('.rsti'))) {
       const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.File);
       item.range = range;
       item.insertText = `${projectId}:${insertBase}${stripRstExt(name)}`;
       item.filterText = typed;
       items.push(item);
      }
     }

     return new vscode.CompletionList(items, true);
    }

    /* ------------------- LOCAL ------------------- */

    const baseDir = path.dirname(doc.fileName);
    const fsDir = path.resolve(baseDir, getFsDirFromTyped(typed));
    const insertBase = getInsertBase(typed);
    for (const entry of readDirectory(fsDir)) {
     const name = entry.name;
     const base = stripRstExt(name);

     if (query && !base.toLowerCase().includes(query)) continue;

     if (entry.isDirectory()) {
      const item = new vscode.CompletionItem(name + '/', vscode.CompletionItemKind.Folder);
      item.range = range;
      item.insertText = insertBase + name + '/';
      item.filterText = typed;
      item.command = { command: 'editor.action.triggerSuggest', title: 'Continue' };
      items.push(item);
     }

     if (entry.isFile() && name.endsWith('.rst')) {
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.File);
      item.range = range;
      item.insertText = insertBase + base;
      item.filterText = typed;
      items.push(item);
     }
    }

    return new vscode.CompletionList(items, false);
   }
  },
  '/', '.', ':', '`', '<'
 );

 context.subscriptions.push(provider);
}
