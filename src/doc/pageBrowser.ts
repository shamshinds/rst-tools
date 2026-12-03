import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { discoverProjects, ProjectInfo } from './projectRegistry';

export type DocumentationSection = Pick<ProjectInfo, 'id' | 'root'>;

interface PageBrowserOptions {
 title: string;
 directory: string;
 workspaceRoot: string | null;
 current?: DocumentationSection;
 projects?: ProjectInfo[];
 requireConf?: boolean;
 limit?: string;
 showSections?: boolean;
 manualEntry?: { label: string; pick: () => Promise<string | undefined> };
}

type FileChoice = vscode.QuickPickItem & (
 { kindOfEntry: 'sections' | 'manual' } | { kindOfEntry: 'directory' | 'file'; path: string }
);

async function pickSection(options: PageBrowserOptions): Promise<DocumentationSection | undefined> {
 const { current, title, workspaceRoot, requireConf } = options;
 const projects = options.projects ?? (workspaceRoot ? discoverProjects(workspaceRoot) : []);
 const sections: DocumentationSection[] = projects.filter(project => !requireConf || project.confPath);
 if (current && !sections.some(section => path.relative(section.root, current.root) === '')) {
  sections.unshift(current);
 }
 const items = sections.map(section => ({
  label: section.id,
  description: workspaceRoot ? path.relative(workspaceRoot, section.root) : section.root,
  section
 }));
 const choice = await vscode.window.showQuickPick(items, {
  title: `${title} · Выберите раздел документации`, matchOnDescription: true
 });
 return choice?.section;
}

async function readEntries(directory: string, root: string, options: PageBrowserOptions): Promise<FileChoice[]> {
 const items: FileChoice[] = [];
 if (options.manualEntry) {
  items.push({ label: options.manualEntry.label, kindOfEntry: 'manual', alwaysShow: true });
 }
 if (options.showSections !== false) {
  items.push({ label: '$(folder-library) Разделы документации…', kindOfEntry: 'sections', alwaysShow: true });
 }
 if (path.relative(directory, root) !== '') {
  items.push({ label: '$(arrow-up) На уровень выше', kindOfEntry: 'directory', path: path.dirname(directory),
   alwaysShow: true });
 }
 const entries = await fs.readdir(directory, { withFileTypes: true });
 entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
 for (const entry of entries) {
  const entryPath = path.join(directory, entry.name);
  if (entry.isDirectory() && !entry.name.startsWith('.')) {
   items.push({ label: `$(folder) ${entry.name}`, kindOfEntry: 'directory', path: entryPath });
  } else if (entry.isFile() && /\.rst$/i.test(entry.name)) {
   items.push({ label: `$(file) ${entry.name}`, kindOfEntry: 'file', path: entryPath });
  }
 }
 return items;
}

function displayPath(filePath: string, section: DocumentationSection | undefined): string {
 if (!section) {
  return filePath;
 }
 const projectRoot = path.dirname(path.dirname(section.root));
 return path.relative(projectRoot, filePath).split(path.sep).join('/');
}

export async function* browsePages(options: PageBrowserOptions): AsyncIterable<{ path: string; label: string }> {
 let directory = options.directory;
 let section = options.current;
 while (true) {
  const root = section?.root ?? options.limit ?? options.directory;
  const items = await readEntries(directory, root, options);
  const choice = await vscode.window.showQuickPick(items, {
   title: `${options.title} · ${displayPath(directory, section)}`,
   placeHolder: 'Выберите папку или файл'
  });
  if (!choice) {
   return;
  }
  if (choice.kindOfEntry === 'sections') {
   const selected = await pickSection(options);
   if (selected) {
    section = selected;
    directory = selected.root;
   }
  } else if (choice.kindOfEntry === 'directory') {
   directory = choice.path;
  } else if (choice.kindOfEntry === 'file') {
   yield { path: choice.path, label: displayPath(choice.path, section) };
  } else {
   const manual = await options.manualEntry?.pick();
   if (manual) {
    yield { path: manual, label: displayPath(manual, section) };
   }
  }
 }
}
