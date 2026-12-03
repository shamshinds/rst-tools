export interface Redirect {
 from: string;
 to: string;
 leading?: string[];
 comment?: string;
 fromOffset?: number;
 toOffset?: number;
 fromLength?: number;
 toLength?: number;
}

export interface RedirectConfig {
 entries: Redirect[];
 start: number;
 end: number;
 indent: string;
 eol: string;
 footer: string[];
 trailingComma: boolean;
 missing?: boolean;
}

export class RedirectSyntaxError extends Error {
 constructor(message: string, readonly offset: number) {
  super(message);
 }
}

const assignment = /#[^\r\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|(?<assignment>^\uFEFF?redirects[ \t]*=(?!=))|(?<dynamic>^\uFEFF?redirects[ \t]*(?::|[+|]=|\.(?:update|setdefault)\s*\(|\[[^\r\n]+?\][ \t]*=(?!=)))/gm;
const string = /"((?:\\.|[^"\\\r\n])*)"|'((?:\\.|[^'\\\r\n])*)'/y;
const trivia = /[ \t\r\n]*(?:#[^\r\n]*(?:\r?\n|$)[ \t\r\n]*)*/y;

export function parseRedirectConfig(text: string): RedirectConfig {
 const declarations = [...text.matchAll(assignment)].filter(match => match.groups?.assignment || match.groups?.dynamic);
 const dynamic = declarations.find(match => match.groups?.dynamic);
 if (dynamic) {
  throw new RedirectSyntaxError('Редиректы должны быть заданы одним словарем redirects', dynamic.index);
 }
 const eol = text.includes('\r\n') ? '\r\n' : '\n';
 const entries: Redirect[] = [];
 if (declarations.length > 1) {
  throw new RedirectSyntaxError('В файле несколько присваиваний redirects', declarations[1].index);
 }
 const declaration = declarations[0];
 if (!declaration) {
  return { entries, start: text.length, end: text.length, indent: '   ', eol, footer: [], trailingComma: false,
   missing: true };
 }

 let cursor = declaration.index + declaration[0].length;
 function skipWhitespace() {
  while (/\s/.test(text[cursor] ?? '')) {
   cursor++;
  }
 }
 function expect(char: string, message: string) {
  if (text[cursor] !== char) {
   throw new RedirectSyntaxError(message, cursor);
  }
  cursor++;
 }
 function readString() {
  string.lastIndex = cursor;
  const match = string.exec(text);
  if (!match) {
   throw new RedirectSyntaxError('В redirects ожидается строка в кавычках', cursor);
  }
  const offset = cursor + 1;
  cursor = string.lastIndex;
  const value = (match[1] ?? match[2]).replace(/\\(?:x[\da-fA-F]{2}|u[\da-fA-F]{4}|U[\da-fA-F]{8}|[0-7]{1,3}|.)/g,
   escape => {
    const key = escape[1];
    if (/^[0-7]/.test(key) || escape.length > 2) {
     const octal = /^[0-7]/.test(key);
     const codePoint = Number.parseInt(escape.slice(octal ? 1 : 2), octal ? 8 : 16);
     if (codePoint > 0x10ffff) {
      throw new RedirectSyntaxError('В строке redirects указан недопустимый символ', offset);
     }
     return String.fromCodePoint(codePoint);
    }
    if ('NxuU'.includes(key)) {
     throw new RedirectSyntaxError('В строке redirects использована неизвестная форма записи символа', offset);
    }
    return ({ '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t',
     v: '\v' } as Record<string, string>)[key] ?? escape;
   });
  return { value, offset, length: cursor - offset - 1 };
 }

 skipWhitespace();
 const start = cursor;
 expect('{', 'Значение redirects должно быть словарем с путями в кавычках');
 let indent: string | undefined;
 let trailingComma = false;
 while (true) {
  trivia.lastIndex = cursor;
  const leading = trivia.exec(text)![0].match(/#[^\r\n]*/g) ?? [];
  cursor = trivia.lastIndex;
  if (text[cursor] === '}') {
   const end = cursor + 1;
   if (!/^[ \t]*(?:#[^\r\n]*)?(?:\r?\n|$)/.test(text.slice(end))) {
    throw new RedirectSyntaxError('В redirects ожидается отдельный словарь', end);
   }
   return { entries, start, end, indent: indent || '   ', eol, footer: leading, trailingComma };
  }

  const firstOnLine = text.slice(text.lastIndexOf('\n', cursor - 1) + 1, cursor);
  if (indent === undefined && firstOnLine && /^[ \t]+$/.test(firstOnLine)) {
   indent = firstOnLine;
  }
  const from = readString();
  skipWhitespace();
  expect(':', 'Между путями from и to должно быть двоеточие');
  skipWhitespace();
  const to = readString();
  cursor += text.slice(cursor).match(/^[ \t]*/)?.[0].length ?? 0;
  trailingComma = text[cursor] === ',';
  if (trailingComma) {
   cursor++;
  }
  const comment = text.slice(cursor).match(/^[ \t]*(#[^\r\n]*)/)?.[1];
  if (comment) {
   cursor = text.indexOf(comment, cursor) + comment.length;
  }
  entries.push({ from: from.value, to: to.value, fromOffset: from.offset, toOffset: to.offset,
   fromLength: from.length, toLength: to.length, leading, comment });
  if (!trailingComma) {
   trivia.lastIndex = cursor;
   trivia.exec(text);
   if (text[trivia.lastIndex] !== '}') {
    throw new RedirectSyntaxError('Между записями redirects должна быть запятая', cursor);
   }
  }
 }
}

function quote(value: string): string {
 return JSON.stringify(value);
}

export function redirectProject(from: string): string {
 return from.replace(/\\/g, '/').replace(/^\.\//, '').split('/')[0];
}

function compare(a: string, b: string): number {
 return a < b ? -1 : a > b ? 1 : 0;
}

export function sortRedirects(entries: Redirect[]): Redirect[] {
 return [...entries].sort((a, b) => compare(redirectProject(a.from), redirectProject(b.from)) || compare(a.from, b.from));
}

export function formatRedirectConfig(config: RedirectConfig, entries: Redirect[], original: string): string {
 const sorted = sortRedirects(entries);
 const lines = ['{'];
 let previous: string | undefined;
 for (const [index, entry] of sorted.entries()) {
  const project = redirectProject(entry.from);
  if (previous !== undefined && previous !== project) {
   lines.push('');
  }
  const comma = index < sorted.length - 1 || config.trailingComma ? ',' : '';
  lines.push(...(entry.leading ?? []).map(comment => config.indent + comment));
  lines.push(`${config.indent}${quote(entry.from)}: ${quote(entry.to)}${comma}${entry.comment ? `  ${entry.comment}` : ''}`);
  previous = project;
 }
 lines.push(...config.footer.map(comment => config.indent + comment), '}');
 const dictionary = lines.join(config.eol);
 if (!config.missing) {
  return dictionary;
 }
 const separator = original.length && !original.endsWith(config.eol + config.eol) ?
  (original.endsWith(config.eol) ? config.eol : config.eol + config.eol) : '';
 return `${separator}redirects = ${dictionary}${config.eol}`;
}
