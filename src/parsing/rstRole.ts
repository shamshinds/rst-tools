export interface RoleTarget {
 start: number;
 end: number;
 explicit: boolean;
 query: string;
}

interface InlineRole {
 start: number;
 end: number;
 closed: boolean;
}

type LinkRole = 'doc' | 'ref';

function* scanRoles(line: string, opener: string): Iterable<InlineRole> {
 const tokens = /\\.|``|(?<![\p{L}\p{N}_:]):(?:ref|doc):`|`/gu;
 let open: string | undefined;
 let start = 0;

 for (const token of line.matchAll(tokens)) {
  const [value] = token;
  if (value.startsWith('\\')) {
   continue;
  }
  if (open === opener) {
   if (value !== '`') {
    continue;
   }
   yield { start, end: token.index, closed: true };
   open = undefined;
  } else if (open) {
   if (value === open) {
    open = undefined;
   }
  } else if (value === opener) {
   start = token.index + value.length;
   open = opener;
  } else {
   open = value.endsWith(':`') ? '`' : value;
  }
 }
 if (open === opener) {
  yield { start, end: line.length, closed: false };
 }
}

function findRoleAt(line: string, cursor: number, opener: string): InlineRole | undefined {
 for (const role of scanRoles(line, opener)) {
  if (cursor < role.start - opener.length) {
   return;
  }
  if (cursor <= role.end) {
   return role;
  }
 }
}

function targetBounds(line: string, role: InlineRole): { start: number; end: number; explicit: boolean; closed: boolean } {
 const raw = line.slice(role.start, role.end);
 const angles = [...raw.matchAll(/\\.|[<>]/g)].filter(match => match[0].length === 1);
 const opening = angles.filter(match => match[0] === '<').at(-1);
 const closing = angles.find(match => match[0] === '>' && match.index > (opening?.index ?? -1));
 return {
  start: opening ? role.start + opening.index + 1 : role.start,
  end: opening && closing ? role.start + closing.index : role.end,
  explicit: !!opening,
  closed: !opening || !!closing
 };
}

export function findRoleTarget(line: string, cursor: number, kind: LinkRole): RoleTarget | undefined {
 const role = findRoleAt(line, cursor, `:${kind}:\``);
 if (!role) {
  return;
 }
 const { start, end, explicit, closed } = targetBounds(line, role);
 if (cursor < start || cursor > end) {
  return;
 }
 const replacementEnd = !role.closed && explicit && closed ? end + 1 : role.end + Number(role.closed);
 return { start, end: replacementEnd, explicit, query: line.slice(start, cursor) };
}

export function findRoleLink(line: string, cursor: number, kind: LinkRole):
 { start: number; end: number; target: string } | undefined {
 const opener = `:${kind}:\``;
 const role = findRoleAt(line, cursor, opener);
 const target = role && readLinkTarget(line, role);
 if (role && target) {
  return { start: role.start - opener.length, end: role.end + 1, target: target.target };
 }
}

function readLinkTarget(line: string, role: InlineRole): { start: number; end: number; target: string } | undefined {
 if (!role.closed || line[role.start] === '!') {
  return;
 }
 const { start, end, closed } = targetBounds(line, role);
 const target = line.slice(start, end).trim();
 if (closed && target) {
  return { start, end, target };
 }
}

export function* scanRoleTargets(line: string, kind: LinkRole): Iterable<{ start: number; end: number; target: string }> {
 for (const role of scanRoles(line, `:${kind}:\``)) {
  const target = readLinkTarget(line, role);
  if (target) {
   yield target;
  }
 }
}

export function escapeRefCaption(text: string): string {
 return text.replace(/\s*\r?\n\s*/g, ' ').replace(/[\\`<>]/g, '\\$&');
}
