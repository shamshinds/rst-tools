import { posix } from 'node:path';
import { Redirect } from './redirectConfig';

export interface RedirectIssue {
 field: 'from' | 'to';
 code: 'invalid-from' | 'invalid-to' | 'missing-target' | 'duplicate-from' | 'duplicate-to';
 message: string;
}

function pathInput(value: string): string | undefined {
 const clean = value.trim().replace(/\\/g, '/');
 if (!clean || clean.startsWith('/') || clean.endsWith('/') || /[\u0000-\u001f\u007f:#?<>|*]/.test(clean)) {
  return;
 }
 return clean;
}

function withoutExtension(value: string): string {
 return value.replace(/\.(?:rst|html)$/i, '');
}

function insideRoot(value: string): boolean {
 return !!value && value !== '.' && value !== '..' && !value.startsWith('../') && !value.startsWith('/');
}

export function redirectSource(value: string): string | undefined {
 const clean = pathInput(value);
 const normalized = clean && withoutExtension(posix.normalize(clean));
 return normalized && insideRoot(normalized) ? normalized : undefined;
}

export function redirectRelativeTarget(value: string): string | undefined {
 const clean = pathInput(value);
 return clean && withoutExtension(posix.normalize(clean));
}

export function redirectTargetForPage(from: string, pageFromRoot: string): string | undefined {
 const source = redirectSource(from);
 const page = redirectSource(pageFromRoot);
 if (source && page) {
  return withoutExtension(posix.relative(posix.dirname(source), `${page}.rst`));
 }
}

export function redirectDestination(from: string, to: string): string | undefined {
 const source = redirectSource(from);
 const relative = redirectRelativeTarget(to);
 if (!source || !relative || relative === '.' || relative === '..') {
  return;
 }
 const target = posix.join(posix.dirname(source), relative);
 return insideRoot(target) ? `${target}.rst` : undefined;
}

export async function validateRedirects(entries: Redirect[], exists: (file: string) => Promise<boolean>):
 Promise<Map<Redirect, RedirectIssue[]>> {
 const results = new Map<Redirect, RedirectIssue[]>();
 const sources = new Map<string, Redirect[]>();
 const destinations = new Map<string, Redirect[]>();
 function collect(map: Map<string, Redirect[]>, key: string, entry: Redirect) {
  const matches = map.get(key);
  if (matches) {
   matches.push(entry);
  } else {
   map.set(key, [entry]);
  }
 }
 function report(entry: Redirect, issue: RedirectIssue) {
  const issues = results.get(entry);
  if (issues) {
   issues.push(issue);
  } else {
   results.set(entry, [issue]);
  }
 }

 for (const entry of entries) {
  const source = redirectSource(entry.from);
  if (!source) {
   report(entry, { field: 'from', code: 'invalid-from', message: 'Путь from должен указывать на страницу внутри каталога документации' });
   continue;
  }
  collect(sources, source, entry);
  const target = redirectDestination(source, entry.to);
  if (!target) {
   report(entry, { field: 'to', code: 'invalid-to', message: 'Путь to задается относительно from и должен оставаться внутри каталога документации' });
   continue;
  }
  collect(destinations, target, entry);
 }

 for (const [source, matches] of sources) {
  if (matches.length > 1) {
   for (const entry of matches) {
    report(entry, { field: 'from', code: 'duplicate-from', message: `Повторяется исходная страница «${source}»` });
   }
  }
 }

 await Promise.all([...destinations].map(async ([target, matches]) => {
  const found = await exists(target);
  for (const entry of matches) {
   if (!found) {
    report(entry, { field: 'to', code: 'missing-target', message: `Файл цели не найден: ${target}` });
   }
   if (matches.length > 1) {
    report(entry, { field: 'to', code: 'duplicate-to', message: `На «${target}» ведут несколько редиректов (${matches.length})` });
   }
  }
 }));
 return results;
}
