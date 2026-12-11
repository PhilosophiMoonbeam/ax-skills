import { decodeHTML } from 'entities';
import { isAlias, isMap, isNode, isScalar, parseDocument, visit } from 'yaml';
import { TOPICS } from './source-manifest.ts';

const WORD = '\\p{L}\\p{N}_';
const SPECIALISTS = [...TOPICS, 'llm'].sort((a, b) => b.length - a.length).join('|');
const OLD_NAMES = `(?<![${WORD}@/.-])ax-(?:${SPECIALISTS})(?![${WORD}/-]|\\.[${WORD}])`;
const OLD_PATH =
  `(?<![${WORD}@.-])(?:skill://ax-[${WORD}-]+(?![${WORD}-])|` +
  `(?:\\.agents/)?skills/ax-[${WORD}-]+/SKILL\\.md(?![${WORD}-]|\\.[${WORD}]))`;
const OLD_LOADING = new RegExp(
  String.raw`\b(?:load|read|use|open|consult|install|invoke|activate|see)\s+` +
    String.raw`(?:(?:the|an?|original|installed|standalone|separate)\s+)*` +
    String.raw`(?:skill\s+)?` +
    OLD_NAMES +
    String.raw`(?:\s+skill)?`,
  'giu',
);
const NAME = new RegExp(`^(?:${OLD_NAMES})$`, 'iu');
const PATH = new RegExp(`^(?:${OLD_PATH})$`, 'iu');
const PATH_SEARCH = new RegExp(OLD_PATH, 'iu');
const PATH_MATCHES = new RegExp(OLD_PATH, 'giu');
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const INLINE_CODE = /(`+)(?!`)(.*?)(?<!`)\1(?!`)/gs;

export function isOldSkillName(name: string): boolean {
  return NAME.test(name);
}

export function hasOldSkillPath(path: string): boolean {
  return PATH_SEARCH.test(path);
}

export function originalLoadingInstruction(line: string): boolean {
  // Skill operands in code spans still count; code expressions and API arguments do not.
  const prose = line.replace(INLINE_CODE, (full: string, _ticks: string, code: string) =>
    isOldSkillName(code) || PATH.test(code) ? code : ' '.repeat(full.length),
  );
  for (const clause of prose.split(/[;!?]|\.(?=\s|$)|\b(?:but|however|instead)\b/i)) {
    for (const pattern of [PATH_MATCHES, OLD_LOADING]) {
      for (const match of clause.matchAll(pattern)) {
        const operand = match[0];
        const before = clause.slice(0, match.index);
        const after = clause.slice(match.index + operand.length);
        if (
          /\b(?:not|never|no|without|avoid|rather\s+than)\b[^,:\n]{0,100}$|(?:don't|doesn't|isn't|aren't|needn't)\s*$/i.test(
            before,
          )
        )
          continue;
        if (/\b(?:not|never|without)\b/i.test(operand)) continue;
        if (
          /^\s*(?:skill\s+)?(?:is|are|was|were)?\s*(?:not\s+(?:required|needed|necessary|used)|(?:isn't|aren't)\s+(?:required|needed|necessary|used))\b/i.test(
            after,
          )
        )
          continue;
        return true;
      }
    }
  }
  return false;
}

export function frontmatter(lines: readonly string[]): {
  metadata: Record<string, unknown>;
  start: number;
} {
  if (lines[0] !== '---')
    throw new Error("SKILL.md must start with YAML frontmatter delimiter '---'");
  const end = lines.indexOf('---', 1);
  if (end < 0) throw new Error("missing closing YAML frontmatter delimiter '---'");

  const document = parseDocument(`${lines.slice(1, end).join('\n')}\n`, {
    strict: true,
    uniqueKeys: true,
  });
  const error = document.errors[0];
  if (error) {
    const line = (error.linePos?.[0]?.line ?? 1) + 1;
    const message = error.message.split(/ at line \d+, column \d+:/, 1)[0];
    throw new Error(
      `frontmatter line ${line}: ${error.code === 'DUPLICATE_KEY' ? 'duplicate frontmatter key: ' : ''}${message}`,
    );
  }
  if (document.warnings.some((warning) => warning.code === 'TAG_RESOLVE_FAILED')) {
    throw new Error('YAML anchors, aliases and tags are unsupported; use literal values');
  }
  visit(document, (key, node) => {
    if (
      isNode(node) &&
      (isAlias(node) || ('anchor' in node && node.anchor !== undefined) || node.tag !== undefined)
    ) {
      throw new Error('YAML anchors, aliases and tags are unsupported; use literal values');
    }
    if (key === 'key' && (!isScalar(node) || typeof node.value !== 'string')) {
      throw new Error('YAML mapping keys must be unique strings');
    }
  });
  if (!isMap(document.contents))
    throw new Error('frontmatter must be a top-level key/value mapping');
  return { metadata: document.toJS(), start: end + 1 };
}

export function proseLines(lines: readonly string[], label: string, errors: string[]): string[] {
  let active = '';
  let opened = 0;
  const prose = lines.map((line, index) => {
    const match = FENCE.exec(line);
    if (active) {
      if (
        match &&
        match[1][0] === active[0] &&
        match[1].length >= active.length &&
        !match[2].trim()
      )
        active = '';
      return '';
    }
    if (!match || (match[1][0] === '`' && match[2].includes('`'))) return line;
    active = match[1];
    opened = index + 1;
    return '';
  });
  if (active) errors.push(`${label}:${opened}: unclosed ${active[0]} fence`);
  return prose;
}

export function decodeHtml(text: string): string {
  return decodeHTML(text);
}

export function headingIds(lines: readonly string[]): Set<string> {
  const identifiers = new Set<string>();
  const counts = new Map<string, number>();
  let previous = '';
  for (const line of lines) {
    for (const match of line.matchAll(/\b(?:id|name)\s*=\s*(["'])(.*?)\1/gi)) {
      identifiers.add(decodeHtml(match[2]));
    }
    const atx = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    const title = atx?.[1] ?? (/^ {0,3}(?:=+|-+)\s*$/.test(line) ? previous : undefined);
    if (title !== undefined) {
      const slug = decodeHtml(title.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, ''))
        .toLowerCase()
        .trim()
        .replace(/[^\p{L}\p{N}_ -]/gu, '')
        .replaceAll(' ', '-');
      const suffix = counts.get(slug) ?? 0;
      counts.set(slug, suffix + 1);
      identifiers.add(suffix === 0 ? slug : `${slug}-${suffix}`);
    }
    previous = line.trim();
  }
  return identifiers;
}

function destinationAt(text: string, start: number): { target: string; end: number } {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i++;
  if (text[i] === '<') {
    const end = text.indexOf('>', i + 1);
    if (end < 0) throw new Error('unterminated angle-bracket link destination');
    return { target: text.slice(i + 1, end), end: end + 1 };
  }
  let depth = 0;
  let segment = i;
  let target = '';
  while (i < text.length) {
    const char = text[i];
    if (char === '\\' && i + 1 < text.length) {
      target += text.slice(segment, i) + text[i + 1];
      i += 2;
      segment = i;
      continue;
    }
    if (char === '(') depth++;
    else if (char === ')') {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0 && /\s/.test(char)) break;
    i++;
  }
  if (depth) throw new Error('unbalanced parentheses in link destination');
  return { target: target + text.slice(segment, i), end: i };
}

function referenceKey(text: string): string {
  // Fold per code point to avoid contextual lowercasing of Greek sigma.
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[A-Z]|[^\p{ASCII}]/gu, (char) => {
      if (char === 'ı') return char;
      if (/\p{Script=Cherokee}/u.test(char)) return char.toUpperCase();
      return char.toLowerCase().toUpperCase().toLowerCase();
    });
}

export function markdownLinks(
  lines: readonly string[],
  label: string,
  errors: string[],
): { target: string; line: number }[] {
  const text = lines.join('\n').replace(INLINE_CODE, (code) => code.replace(/[^\n]/g, ' '));
  const definitions = new Map<string, string>();
  const links: { target: string; line: number }[] = [];
  const lineStarts = [0];
  const definition = /^ {0,3}\[([^\]]+)\]:\s*(.*)$/;
  for (let start = 0; start <= text.length; ) {
    const newline = text.indexOf('\n', start);
    const match = definition.exec(text.slice(start, newline < 0 ? text.length : newline));
    if (match) {
      const line = lineStarts.length;
      try {
        const { target } = destinationAt(match[2], 0);
        definitions.set(referenceKey(match[1]), target);
        links.push({ target, line });
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        errors.push(`${label}:${line}: ${error.message}`);
      }
    }
    if (newline < 0) break;
    start = newline + 1;
    lineStarts.push(start);
  }
  // Each scanner moves forward, so it can advance its own line cursor as needed.
  let line = 1;
  function lineAt(index: number): number {
    while (line < lineStarts.length && lineStarts[line] <= index) line++;
    return line;
  }
  const linkTail = /\s*(?:(?:"[^"]*"|'[^']*'|\([^)]*\))\s*)?\)/y;
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2;
      continue;
    }
    if (text[i] !== '[') {
      i++;
      continue;
    }
    const start = i++;
    let depth = 1;
    while (i < text.length && depth) {
      const char = text[i++];
      if (char === '\\') i++;
      else if (char === '[') depth++;
      else if (char === ']') depth--;
    }
    if (depth) break;
    const number = lineAt(start);
    if (text[i] === '(') {
      try {
        const { target, end } = destinationAt(text, i + 1);
        linkTail.lastIndex = end;
        if (!linkTail.test(text)) throw new Error('unterminated or malformed Markdown link');
        links.push({ target, line: number });
        i = linkTail.lastIndex;
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        errors.push(`${label}:${number}: ${error.message}`);
      }
    } else if (text[i] === '[') {
      const end = text.indexOf(']', i + 1);
      if (end >= 0) {
        const key = referenceKey(text.slice(i + 1, end) || text.slice(start + 1, i - 1));
        const target = definitions.get(key);
        if (target === undefined) {
          const quote = key.includes("'") && !key.includes('"') ? '"' : "'";
          const escaped = key.replaceAll('\\', '\\\\').replaceAll(quote, `\\${quote}`);
          errors.push(`${label}:${number}: undefined link reference ${quote}${escaped}${quote}`);
        } else links.push({ target, line: number });
        i = end + 1;
      }
    } else if (definitions.size) {
      const target = definitions.get(referenceKey(text.slice(start + 1, i - 1)));
      if (target !== undefined) links.push({ target, line: number });
    }
  }
  line = 1;
  for (const match of text.matchAll(/<([^<>\s]+)>|\b(?:href|src)\s*=\s*(["'])(.*?)\2/gi)) {
    const target = match[1] ?? match[3];
    if (match[1] && !/^(?:[A-Za-z][\p{L}\p{N}_+.-]*:|references\/|assets\/|#)/u.test(target))
      continue;
    links.push({ target: decodeHtml(target), line: lineAt(match.index) });
  }
  return links;
}
