import * as vscode from 'vscode';

import { discoverProjects, findContainingProject } from '../doc/projectRegistry';
import { DocUrlParts, buildRelativeDocPath } from '../doc/urlToDoc';
import { resolveWorkspaceRoot } from '../utils/workspaceResolver';

/** Границы URL: пробелы и символы, которыми URL обычно обрамляют в RST. */
export const URL_REGEX = /https?:\/\/[^\s<>`"'()[\]]+/;

export interface DocTargetResult {
 /** Готовая цель для роли: путь от файла либо `проект__раздел:путь`. */
 target: string;
 /** Сообщение, которое стоит показать автору, если цель не проверена. */
 warning?: string;
}

/**
 * Раздел документации, которому принадлежит открытый файл.
 * Нужен, чтобы ссылку внутри своего раздела записать относительным путем.
 *
 * Ищем по вхождению пути, а не по conf.py: у раздела, опознанного
 * по наличию .rst, собственного conf.py может не быть.
 */
function findCurrentProject(
 effectivePath: string,
 doc: vscode.TextDocument
): { id: string; root: string } | null {
 const workspaceRoot = resolveWorkspaceRoot(effectivePath, doc);
 if (!workspaceRoot) return null;

 return findContainingProject(effectivePath, discoverProjects(workspaceRoot)) ?? null;
}

/**
 * Превращает разобранный URL в цель роли `:doc:`.
 *
 * Ссылка на свой же раздел записывается относительным путем: префикс
 * проекта для своего проекта в Sphinx не работает.
 */
export function resolveDocTarget(
 parts: DocUrlParts,
 effectivePath: string,
 doc: vscode.TextDocument
): DocTargetResult {
 const current = findCurrentProject(effectivePath, doc);

 if (current && current.id === parts.projectId) {
  return {
   target: buildRelativeDocPath(current.root, parts.docPath, effectivePath)
  };
 }

 const target = `${parts.projectId}:${parts.docPath}`;
 const workspaceRoot = resolveWorkspaceRoot(effectivePath, doc);
 const known = workspaceRoot
  ? discoverProjects(workspaceRoot).some(p => p.id === parts.projectId)
  : false;

 return known
  ? { target }
  : {
   target,
   warning: `Проект "${parts.projectId}" не найден локально — ссылка вставлена, но не проверена`
  };
}
