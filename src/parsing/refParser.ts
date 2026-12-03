import { buildLiteralLineSet } from '../utils/rstTextUtils';

export interface RefAnchor {
 name: string;
 line: number;
 title?: string;
}

const adornment = /^([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])\1*$/;

function readAdornment(line: string | undefined): string | undefined {
 return line?.trimEnd().match(adornment)?.[0];
}

export function readHeading(lines: string[], start: number): string | undefined {
 const overline = readAdornment(lines[start]);
 const titleLine = start + (overline ? 1 : 0);
 const title = lines[titleLine]?.trimEnd();
 const underline = readAdornment(lines[titleLine + 1]);
 if (!title || /^\s|^\.\.(?:\s|$)/.test(title) || readAdornment(title)) {
  return;
 }
 if (!underline || underline.length < [...title].length) {
  return;
 }
 if (overline && overline !== underline) {
  return;
 }
 return title;
}

function anchorName(line: string): string | undefined {
 const name = line.match(/^\s*\.\.\s+_(`[^`]+`|[^:]+):\s*$/)?.[1];
 if (name && name !== '_') {
  return name.replace(/^`|`$/g, '').trim() || undefined;
 }
}

function readAnchorTitle(lines: string[], start: number): string | undefined {
 const line = lines[start];
 const table = line.match(/^\s*\.\.\s+(?:table|list-table|csv-table)::\s*(\S.*)$/);
 if (table) {
  return table[1].trimEnd();
 }
 const figure = line.match(/^(\s*)\.\.\s+figure::/);
 if (!figure) {
  return readHeading(lines, start);
 }

 // A figure's caption starts after the blank line that separates it from the options.
 let body = start + 1;
 while (lines[body]?.trim()) {
  body++;
 }
 while (lines[body]?.trim() === '') {
  body++;
 }
 const caption = lines[body];
 if (caption && caption.length - caption.trimStart().length > figure[1].length &&
     !/^\s*\.\.(?:\s|$)/.test(caption)) {
  return caption.trim();
 }
}

export function parseRefAnchors(text: string): RefAnchor[] {
 const lines = text.split(/\r?\n/);
 const literals = buildLiteralLineSet(text);
 const anchors: RefAnchor[] = [];
 let commentIndent: number | undefined;
 let pending: RefAnchor[] = [];

 for (const [line, content] of lines.entries()) {
  const trimmed = content.trimStart();
  if (!trimmed) {
   continue;
  }
  const indent = content.length - trimmed.length;
  if (commentIndent !== undefined && indent > commentIndent) {
   continue;
  }
  commentIndent = undefined;

  const name = !literals.has(line) && anchorName(content);
  if (name) {
   const anchor = { name, line };
   anchors.push(anchor);
   pending.push(anchor);
   continue;
  }

  if (pending.length) {
   const title = !literals.has(line) && readAnchorTitle(lines, line);
   if (title) {pending.forEach(anchor => { anchor.title = title; });}
   pending = [];
  }

  if (/^\.\.(?:\s|$)/.test(trimmed) && !/^\.\.\s+(?:[\w-]+::|[_|\[])/.test(trimmed)) {
   commentIndent = indent;
  }
 }
 return anchors;
}

const transliteration: Record<string, string> = {
 а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', '\u0451': 'yo', ж: 'zh', з: 'z',
 и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's',
 т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
 ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function slug(text: string, fallback: string): string {
 return text.normalize('NFC').toLowerCase()
  .replace(/[а-я\u0451]/g, letter => transliteration[letter])
  .normalize('NFKD').replace(/\p{Mark}/gu, '')
  .replace(/["'«»‘’“”`]/g, '')
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '') || fallback;
}

export function refPageName(topic: string): string {
 return slug(topic, 'page');
}

function headingStartAt(lines: string[], cursorLine: number): number {
 let start = cursorLine;
 while (lines[start]?.trim() === '') {
  start++;
 }
 if (start !== cursorLine) {
  return start;
 }

 // A cursor on the title or an adornment line belongs to the same heading.
 for (let line = Math.max(0, cursorLine - 2); line < cursorLine; line++) {
  const lastLine = line + (readAdornment(lines[line]) ? 2 : 1);
  if (cursorLine <= lastLine && readHeading(lines, line)) {
   return line;
  }
 }
 return start;
}

export function findHeadingAnchor(text: string, cursorLine: number, topic: string):
 { name: string; insertionLine: number; existingLine?: number } | undefined {
 const lines = text.split(/\r?\n/);
 const start = headingStartAt(lines, cursorLine);
 const title = readHeading(lines, start);
 if (!title) {
  return;
 }

 const anchors = parseRefAnchors(text);
 const beforeHeading = lines[start - 1]?.trim() === '' ? start - 1 : start;
 const insertionLine = lines[cursorLine]?.trim() === '' ? cursorLine : beforeHeading;
 let previous = start - 1;
 while (previous >= 0 && !lines[previous].trim()) {
  previous--;
 }
 const existing = anchors.find(anchor => anchor.line === previous);
 if (existing) {
  return { name: existing.name, insertionLine, existingLine: existing.line };
 }

 const base = `${refPageName(topic)}__${slug(title, 'section')}`;
 const used = new Set(anchors.map(anchor => anchor.name.toLowerCase()));
 let name = base;
 for (let index = 2; used.has(name); index++) {name = `${base}-${index}`;}
 return { name, insertionLine };
}
