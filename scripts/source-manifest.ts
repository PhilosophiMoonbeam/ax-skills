import { createHash } from 'node:crypto';
import { visit } from 'jsonc-parser';

export const SOURCE_ROOT = 'upstream/ax-llm';
export const TOPICS: readonly string[] = [
  'agent',
  'agent-context',
  'agent-memory-skills',
  'agent-observability',
  'agent-optimize',
  'agent-rlm',
  'ai',
  'audio',
  'event-runtime',
  'flow',
  'gen',
  'gepa',
  'improve',
  'mcp',
  'playbook',
  'refine',
  'signature',
  'train',
  'typesafe',
];
export const DESTINATIONS: Readonly<Record<string, readonly string[]>> = {
  'SKILL.md': ['SKILL.md', 'references/llm.md'],
  'references/quickstart.md': ['references/llm.md'],
  ...Object.fromEntries(
    TOPICS.map((topic) => [`references/ax-${topic}.md`, [`references/${topic}.md`]]),
  ),
};
export const AUTHORED_REFERENCES: readonly string[] = ['references/architecture.md'];
export const MAX_JSON_BYTES = 1024 * 1024;
export const MAX_MEMBER_BYTES = 2 * 1024 * 1024;
export const MAX_SOURCE_BYTES = 8 * 1024 * 1024;

export type PublicationIdentity = {
  package: '@ax-llm/ax';
  version: string;
  git_commit: string;
  index_url: string;
  archive_url: string;
  archive_sha256: string;
};

type SourceEntry = {
  source: string;
  destinations: string[];
  sha256: string;
  original_bytes: number;
  original_lines: number;
};

export type SourceManifest = {
  schema_version: 2;
  source_root: typeof SOURCE_ROOT;
  upstream: PublicationIdentity;
  sources: SourceEntry[];
  authored_references: string[];
};

const INVENTORY = Object.entries(DESTINATIONS).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
const SOURCE_PREFIX = `${SOURCE_ROOT}/`;
const MANIFEST_FIELDS = [
  'schema_version',
  'source_root',
  'upstream',
  'sources',
  'authored_references',
];
const IDENTITY_FIELDS = [
  'package',
  'version',
  'git_commit',
  'index_url',
  'archive_url',
  'archive_sha256',
];
const ENTRY_FIELDS = ['source', 'destinations', 'sha256', 'original_bytes', 'original_lines'];
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/;
const GIT_COMMIT = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
// Preserve a leading BOM as input instead of silently dropping it.
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function countSourceLines(bytes: Uint8Array): number {
  let lines = 0;
  for (let index = 0; index < bytes.length; index++) {
    const byte = bytes[index];
    if (byte === 0x0d) {
      lines++;
      if (bytes[index + 1] === 0x0a) index++;
    } else if (byte === 0x0a) {
      lines++;
    }
  }
  const last = bytes[bytes.length - 1];
  return lines + (last !== undefined && last !== 0x0a && last !== 0x0d ? 1 : 0);
}

export function decodeUtf8(bytes: Uint8Array): string {
  return UTF8.decode(bytes);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseJsonObject(bytes: Uint8Array, label: string): Record<string, unknown> {
  let text: string;
  try {
    text = decodeUtf8(bytes);
  } catch (cause) {
    throw new Error(`${label}: invalid UTF-8`, { cause });
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw new Error(`${label}: invalid JSON`, { cause });
  }
  if (!isObject(value)) throw new Error(`${label}: expected a JSON object`);

  // JSON.parse enforces syntax; the visitor checks decoded keys before duplicates can be lost.
  const objects: Set<string>[] = [];
  visit(text, {
    onObjectBegin() {
      objects.push(new Set());
    },
    onObjectProperty(key, _offset, _length, line, column) {
      const keys = objects[objects.length - 1];
      if (keys.has(key)) {
        throw new Error(
          `${label}: duplicate JSON key ${JSON.stringify(key)} at ${line + 1}:${column + 1}`,
        );
      }
      keys.add(key);
    },
    onObjectEnd() {
      objects.pop();
    },
  });
  return value;
}

export function checkedUrl(value: unknown, label = 'invalid publication URL'): string {
  if (typeof value === 'string') {
    const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
    // Check the literal authority and URL before WHATWG parsing can repair them.
    if (
      authority &&
      !authority.includes('@') &&
      !/[\\#\s\p{Cc}]/u.test(value) &&
      URL.canParse(value)
    ) {
      return value;
    }
  }
  throw new Error(
    `${label}: expected an absolute HTTP(S) URL with a hostname and without credentials or fragment`,
  );
}

export function splitDocumentLines(text: string): string[] {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Preserve splitlines delimiters and diagnostic line numbers.
  const lines = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

export function masterVersion(bytes: Uint8Array): string {
  let text: string;
  try {
    text = decodeUtf8(bytes);
  } catch (cause) {
    throw new Error('archive master: invalid UTF-8', { cause });
  }
  const lines = splitDocumentLines(text);
  const end = lines.indexOf('---', 1);
  if (lines[0] !== '---' || end < 0) throw new Error('archive master: missing frontmatter');

  let name: string | undefined;
  let version: string | undefined;
  const identityError = 'archive master: expected one ax-llm name and version';
  for (const line of lines.slice(1, end)) {
    if (line.startsWith('name:')) {
      if (name !== undefined) throw new Error(identityError);
      name = line;
    } else if (line.startsWith('version:')) {
      if (version !== undefined) throw new Error(identityError);
      version = line.slice('version:'.length).replace(/^[\t\p{Zs}]+|[\t\p{Zs}]+$/gu, '');
    }
  }
  if (name !== 'name: ax-llm' || version === undefined) throw new Error(identityError);
  if (
    version.length >= 2 &&
    (version[0] === '"' || version[0] === "'") &&
    version.endsWith(version[0])
  ) {
    version = version.slice(1, -1);
  }
  if (!VERSION.test(version)) throw new Error('archive master: invalid package version');
  return version;
}

export function manifestForBundle(
  members: ReadonlyMap<string, Buffer>,
  upstream: PublicationIdentity,
): SourceManifest {
  if (members.size !== INVENTORY.length)
    throw new Error('cannot pin an incomplete or unexpected source inventory');
  let total = 0;
  const sources: SourceEntry[] = [];
  for (const [name, destinations] of INVENTORY) {
    const content = members.get(name);
    if (content === undefined) throw new Error(`source inventory is missing ${name}`);
    if (!Buffer.isBuffer(content) || content.length > MAX_MEMBER_BYTES) {
      throw new Error(`invalid or oversized source member: ${name}`);
    }
    total += content.length;
    if (total > MAX_SOURCE_BYTES) throw new Error(`source payload exceeds size limit at ${name}`);
    try {
      decodeUtf8(content);
    } catch (cause) {
      throw new Error(`source member is not UTF-8: ${name}`, { cause });
    }
    sources.push({
      source: `${SOURCE_PREFIX}${name}`,
      destinations: [...destinations],
      sha256: sha256(content),
      original_bytes: content.length,
      original_lines: countSourceLines(content),
    });
  }
  return {
    schema_version: 2,
    source_root: SOURCE_ROOT,
    upstream: {
      package: upstream.package,
      version: upstream.version,
      git_commit: upstream.git_commit,
      index_url: upstream.index_url,
      archive_url: upstream.archive_url,
      archive_sha256: upstream.archive_sha256,
    },
    sources,
    authored_references: [...AUTHORED_REFERENCES],
  };
}

function exactFields(
  value: unknown,
  fields: readonly string[],
  label: string,
): Record<string, unknown> {
  if (!isObject(value)) throw new Error(`${label}: expected an object`);
  for (const field of fields) {
    if (!Object.hasOwn(value, field)) throw new Error(`${label}: missing field ${field}`);
  }
  for (const field of Object.keys(value)) {
    if (!fields.includes(field)) throw new Error(`${label}: unexpected field ${field}`);
  }
  return value;
}

function samePaths(value: unknown, expected: readonly string[]): boolean {
  return (
    Array.isArray(value) &&
    value.length === expected.length &&
    expected.every((path, index) => value[index] === path)
  );
}

function pathList(paths: readonly string[]): string {
  return `[${paths.map((path) => `'${path.replace(/[\\']/g, '\\$&')}'`).join(', ')}]`;
}

export function validateManifest(value: unknown): SourceManifest {
  const manifest = exactFields(value, MANIFEST_FIELDS, 'source manifest');
  if (manifest.schema_version !== 2) throw new Error('source manifest schema_version must be 2');
  if (manifest.source_root !== SOURCE_ROOT)
    throw new Error(`source manifest source_root must be ${SOURCE_ROOT}`);
  if (!samePaths(manifest.authored_references, AUTHORED_REFERENCES)) {
    throw new Error('source manifest authored_references differs from the frozen mapping');
  }

  const upstream = exactFields(manifest.upstream, IDENTITY_FIELDS, 'source manifest upstream');
  if (upstream.package !== '@ax-llm/ax')
    throw new Error('source manifest upstream package must be @ax-llm/ax');
  for (const [field, pattern] of [
    ['version', VERSION],
    ['git_commit', GIT_COMMIT],
    ['archive_sha256', SHA256],
  ] as const) {
    const pin = upstream[field];
    if (typeof pin !== 'string' || !pattern.test(pin))
      throw new Error(`source manifest upstream ${field} is invalid`);
  }
  for (const field of ['index_url', 'archive_url']) {
    checkedUrl(upstream[field], `source manifest upstream ${field}`);
  }

  const entries = manifest.sources;
  if (!Array.isArray(entries)) throw new Error('source manifest sources must be an array');
  const seen = new Set<string>();
  for (const [index, value] of entries.entries()) {
    const label = `source manifest entry ${index + 1}`;
    const entry = exactFields(value, ENTRY_FIELDS, label);
    const source = entry.source;
    const name =
      typeof source === 'string' && source.startsWith(SOURCE_PREFIX)
        ? source.slice(SOURCE_PREFIX.length)
        : '';
    const expected = Object.hasOwn(DESTINATIONS, name) ? DESTINATIONS[name] : undefined;
    if (expected === undefined) {
      throw new Error(
        `${label}: unexpected source${typeof source === 'string' ? ` ${source}` : ' (expected a path string)'}`,
      );
    }
    if (seen.has(name)) throw new Error(`${label}: duplicate source ${source}`);
    seen.add(name);

    const paths = entry.destinations;
    if (!samePaths(paths, expected)) {
      const actual =
        Array.isArray(paths) && paths.every((path): path is string => typeof path === 'string')
          ? pathList(paths)
          : 'a value other than an array of paths';
      throw new Error(`${label}: destinations must be ${pathList(expected)}, got ${actual}`);
    }
    if (typeof entry.sha256 !== 'string' || !SHA256.test(entry.sha256)) {
      throw new Error(`${label}: invalid sha256 for ${source}`);
    }
    for (const field of ['original_bytes', 'original_lines']) {
      const count = entry[field];
      if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
        throw new Error(`${label}: invalid ${field} for ${source}`);
      }
    }
  }
  for (const [name] of INVENTORY) {
    if (!seen.has(name)) throw new Error(`manifest sources: missing ${SOURCE_PREFIX}${name}`);
  }
  return value as SourceManifest;
}
