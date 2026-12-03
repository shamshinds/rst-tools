import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { discoverProjects } from '../doc/projectRegistry';
import { parseRefAnchors, refPageName, RefAnchor } from '../parsing/refParser';
import { resolveWorkspaceRoot } from '../utils/workspaceResolver';

export interface RefSection {
 root: string;
 id: string;
}

const openCache = new WeakMap<vscode.TextDocument, { version: number; anchors: RefAnchor[] }>();
const fileCache = new Map<string, { mtime: number; ctime: number; size: number; anchors: RefAnchor[] }>();
const maxCachedFiles = 256;

export function refAnchorsIn(document: vscode.TextDocument): RefAnchor[] {
 const cached = openCache.get(document);
 if (cached?.version === document.version) {
  return cached.anchors;
 }
 const anchors = parseRefAnchors(document.getText());
 openCache.set(document, { version: document.version, anchors });
 return anchors;
}

export async function readRefAnchors(uri: vscode.Uri): Promise<RefAnchor[]> {
 const open = vscode.workspace.textDocuments.find(doc => doc.uri.scheme === 'file' &&
  path.relative(doc.fileName, uri.fsPath) === '');
 if (open) {
  return refAnchorsIn(open);
 }

 const file = uri.fsPath;
 const stat = await fs.stat(file);
 const cached = fileCache.get(file);
 if (cached?.mtime === stat.mtimeMs && cached.ctime === stat.ctimeMs && cached.size === stat.size) {
  fileCache.delete(file);
  fileCache.set(file, cached);
  return cached.anchors;
 }
 const anchors = parseRefAnchors(await fs.readFile(file, 'utf8'));
 fileCache.set(file, { mtime: stat.mtimeMs, ctime: stat.ctimeMs, size: stat.size, anchors });
 if (fileCache.size > maxCachedFiles) {
  for (const oldest of fileCache.keys()) {
   fileCache.delete(oldest);
   break;
  }
 }
 return anchors;
}

export async function findRefSection(directory: string): Promise<RefSection | undefined> {
 while (true) {
  const parent = path.dirname(directory);
  if (parent === directory) {
   return;
  }
  const conf = await fs.stat(path.join(directory, 'conf.py')).catch(() => undefined);
  if (conf?.isFile()) {
   return { root: directory, id: `${path.basename(parent)}__${path.basename(directory)}` };
  }
  directory = parent;
 }
}

const excludedDirectories = new Set(['_build', '_static', 'node_modules']);

async function* pagesIn(directory: string, token: vscode.CancellationToken, isRoot = true): AsyncIterable<string> {
 if (token.isCancellationRequested) {
  return;
 }
 const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
 if (!isRoot && entries.some(entry => entry.name === 'conf.py' && entry.isFile())) {
  return;
 }
 for (const entry of entries) {
  if (token.isCancellationRequested) {
   return;
  }
  const entryPath = path.join(directory, entry.name);
  if (entry.isFile() && /\.rst$/i.test(entry.name)) {
   yield entryPath;
  }
  if (entry.isDirectory() && !entry.name.startsWith('.') && !excludedDirectories.has(entry.name)) {
   yield* pagesIn(entryPath, token, false);
  }
 }
}

interface RefDestination {
 uri: vscode.Uri;
 anchor: RefAnchor;
}

function normalizeAnchorName(name: string): string {
 return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function splitTarget(target: string) {
 const separator = target.indexOf(':');
 return {
  sectionId: separator < 0 ? undefined : target.slice(0, separator),
  name: normalizeAnchorName(target.slice(separator + 1))
 };
}

export async function resolveRefAnchors(document: vscode.TextDocument, targets: Iterable<string>,
 token: vscode.CancellationToken): Promise<{ found: Map<string, RefDestination>; unknownSections: Map<string, string> }> {
 const found = new Map<string, RefDestination>();
 const unknownSections = new Map<string, string>();
 const result = { found, unknownSections };
 const local = new Map(refAnchorsIn(document).map(anchor => [normalizeAnchorName(anchor.name), anchor]));
 const unresolved = [];
 for (const target of targets) {
  const { sectionId, name } = splitTarget(target);
  const anchor = sectionId === undefined ? local.get(name) : undefined;
  if (anchor) {
   found.set(target, { uri: document.uri, anchor });
  } else {
   unresolved.push({ target, sectionId, name });
  }
 }
 if (!unresolved.length || document.uri.scheme !== 'file' || token.isCancellationRequested) {
  return result;
 }

 const current = await findRefSection(path.dirname(document.fileName));
 const sections = new Map<string, RefSection>();
 if (unresolved.some(({ sectionId }) => sectionId && sectionId !== current?.id)) {
  const workspace = resolveWorkspaceRoot(document.fileName, document);
  if (workspace) {
   for (const project of discoverProjects(workspace)) {
    if (project.confPath) {
     sections.set(project.id, project);
    }
   }
  }
 }

 const pendingByRoot = new Map<string, Map<string, string[]>>();
 for (const { target, sectionId, name } of unresolved) {
  const section = !sectionId || sectionId === current?.id ? current : sections.get(sectionId);
  if (!section) {
   if (sectionId) {
    unknownSections.set(target, sectionId);
   }
   continue;
  }
  let pending = pendingByRoot.get(section.root);
  if (!pending) {
   pending = new Map();
   pendingByRoot.set(section.root, pending);
  }
  const aliases = pending.get(name) ?? [];
  aliases.push(target);
  pending.set(name, aliases);
 }

 for (const [root, pending] of pendingByRoot) {
  await findInSection(root, pending, found, token);
 }
 return result;
}

async function findInSection(root: string, pending: Map<string, string[]>, found: Map<string, RefDestination>,
 token: vscode.CancellationToken): Promise<void> {
 async function read(file: string): Promise<void> {
  const uri = vscode.Uri.file(file);
  const anchors = await readRefAnchors(uri).catch(() => []);
  for (const anchor of anchors) {
   const name = normalizeAnchorName(anchor.name);
   const targets = pending.get(name);
   if (targets) {
    targets.forEach(target => found.set(target, { uri, anchor }));
    pending.delete(name);
   }
  }
 }

 // The page prefix prioritizes likely matches without excluding handwritten labels.
 const pages = new Set([...pending.keys()].map(name => name.includes('__') ? name.split('__', 1)[0] : ''));
 const remaining: string[] = [];
 for await (const file of pagesIn(root, token)) {
  if (!pages.has('') && !pages.has(refPageName(path.basename(file, path.extname(file))))) {
   remaining.push(file);
   continue;
  }
  await read(file);
  if (!pending.size) {
   return;
  }
 }
 for (const file of remaining) {
  if (!pending.size || token.isCancellationRequested) {
   return;
  }
  await read(file);
 }
}

export async function resolveRefAnchor(document: vscode.TextDocument, target: string,
 token: vscode.CancellationToken): Promise<RefDestination | undefined> {
 const { found } = await resolveRefAnchors(document, [target], token);
 return found.get(target);
}
