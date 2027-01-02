import fs from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { MAX_DOWNLOAD_BYTES, readArchive } from './source-archive.ts';
import {
  checkedUrl,
  DESTINATIONS,
  MAX_JSON_BYTES,
  MAX_MEMBER_BYTES,
  MAX_SOURCE_BYTES,
  manifestForBundle,
  masterVersion,
  type PublicationIdentity,
  parseJsonObject,
  SOURCE_ROOT,
  type SourceManifest,
  validateManifest,
} from './source-manifest.ts';

export const INDEX_URL = 'https://axllm.dev/typescript/.well-known/agent-skills/index.json';
export const NPM_URL = 'https://registry.npmjs.org/@ax-llm/ax/{version}';
const MAX_REDIRECTS = 5;
const REVIEW_REQUIRED =
  'Downstream implementation/design integration and fresh semantic audit review are required; downloaded sources are not semantic acceptance.';

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function fetchBytes(url: string, maxBytes: number): Promise<Buffer> {
  const signal = AbortSignal.timeout(30_000);
  let current = url;
  try {
    for (let redirects = 0; ; redirects++) {
      const response = await fetch(checkedUrl(current), {
        signal,
        redirect: 'manual',
        headers: { 'Accept-Encoding': 'identity', 'User-Agent': 'ax-skills-source-sync/2' },
      });
      try {
        const length = response.headers.get('Content-Length');
        if (length !== null) {
          if (!/^\d+$/.test(length)) throw new Error('invalid Content-Length');
          if (Number(length) > maxBytes) throw new Error(`response exceeds ${maxBytes} bytes`);
        }
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          if (redirects >= MAX_REDIRECTS) throw new Error('too many redirects');
          const location = response.headers.get('Location');
          if (!location) throw new Error('redirect lacks a Location');
          current = checkedUrl(new URL(location, current).href);
          continue;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (!response.body) return Buffer.alloc(0);
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return Buffer.concat(chunks, size);
            size += value.byteLength;
            if (size > maxBytes) throw new Error(`response exceeds ${maxBytes} bytes`);
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
      } finally {
        // Cancel redirects, rejected headers and oversized streams without draining them.
        await response.body?.cancel().catch(() => {});
      }
    }
  } catch (error) {
    throw new Error(`${current}: ${message(error)}`, { cause: error });
  }
}

function selectArchive(index: Buffer, indexUrl: string): { archiveUrl: string; digest: string } {
  const { skills } = parseJsonObject(index, 'skill index');
  if (!Array.isArray(skills)) throw new Error('skill index: skills must be an array');
  const matches = skills.filter(
    (entry): entry is Record<string, unknown> =>
      typeof entry === 'object' && entry !== null && entry.name === 'ax-llm',
  );
  const [entry] = matches;
  if (matches.length !== 1 || entry?.type !== 'archive') {
    throw new Error('skill index: expected exactly one ax-llm archive');
  }
  if (typeof entry.digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(entry.digest)) {
    throw new Error('skill index: ax-llm requires a SHA-256 archive digest');
  }
  if (typeof entry.url !== 'string' || !entry.url) {
    throw new Error('skill index: ax-llm requires an archive URL');
  }
  return {
    archiveUrl: checkedUrl(new URL(entry.url, checkedUrl(indexUrl)).href),
    digest: entry.digest.slice(7),
  };
}

function bundleVersion(members: ReadonlyMap<string, Buffer>): string {
  const master = members.get('SKILL.md');
  if (!master) throw new Error('bundle is missing SKILL.md');
  return masterVersion(master);
}

export function publicationIdentity(
  metadata: Record<string, unknown>,
  members: ReadonlyMap<string, Buffer>,
  indexUrl: string,
  archiveUrl: string,
  archiveSha256: string,
): PublicationIdentity {
  const version = bundleVersion(members);
  if (metadata.name !== '@ax-llm/ax' || metadata.version !== version) {
    throw new Error('npm package identity/version does not match the archive master');
  }
  const revision = metadata.gitHead;
  if (typeof revision !== 'string' || !/^[0-9a-f]{40}$/.test(revision)) {
    throw new Error('npm publication lacks a full gitHead revision');
  }
  if (typeof archiveSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(archiveSha256)) {
    throw new Error('invalid archive SHA-256');
  }
  return {
    package: '@ax-llm/ax',
    version,
    git_commit: revision,
    index_url: checkedUrl(indexUrl),
    archive_url: checkedUrl(archiveUrl),
    archive_sha256: archiveSha256,
  };
}

export async function fetchPublication(
  indexUrl = INDEX_URL,
  npmUrl = NPM_URL,
): Promise<{
  members: Map<string, Buffer>;
  upstream: PublicationIdentity;
}> {
  const { archiveUrl, digest } = selectArchive(
    await fetchBytes(indexUrl, MAX_JSON_BYTES),
    indexUrl,
  );
  const members = readArchive(await fetchBytes(archiveUrl, MAX_DOWNLOAD_BYTES), digest);
  const metadata = parseJsonObject(
    await fetchBytes(npmUrl.replaceAll('{version}', bundleVersion(members)), MAX_JSON_BYTES),
    'npm publication',
  );
  return {
    members,
    upstream: publicationIdentity(metadata, members, indexUrl, archiveUrl, digest),
  };
}

function safePath(repo: string, path: string): string {
  const absolute = resolve(path);
  const inside = relative(repo, absolute);
  if (
    path.split(sep).includes('..') ||
    inside === '..' ||
    inside.startsWith(`..${sep}`) ||
    isAbsolute(inside)
  ) {
    throw new Error(`managed path escapes repository: ${path}`);
  }
  let cursor = repo;
  const parts = inside ? inside.split(sep) : [];
  for (const [index, part] of parts.entries()) {
    cursor = join(cursor, part);
    const stat = fs.lstatSync(cursor);
    if (stat.isSymbolicLink()) throw new Error(`managed path contains a symlink: ${cursor}`);
    if (index < parts.length - 1 && !stat.isDirectory()) {
      throw new Error(`managed path ancestor is not a directory: ${cursor}`);
    }
  }
  return absolute;
}

function readBounded(path: string, maxBytes: number, label: string): Buffer {
  if (!fs.lstatSync(path).isFile()) throw new Error(`${label} is not a regular file: ${path}`);
  const fd = fs.openSync(
    path,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) throw new Error(`${label} is not a regular file: ${path}`);
    if (stat.size > maxBytes) throw new Error(`${label} exceeds size limit: ${path}`);
    const content = Buffer.allocUnsafe(stat.size + 1);
    let size = 0;
    while (size < content.length) {
      const count = fs.readSync(fd, content, size, content.length - size, null);
      if (count === 0) break;
      size += count;
    }
    if (size > maxBytes) throw new Error(`${label} exceeds size limit: ${path}`);
    if (size !== stat.size) throw new Error(`${label} changed while reading: ${path}`);
    return content.subarray(0, size);
  } finally {
    fs.closeSync(fd);
  }
}

export function localSnapshot(
  repo: string,
  manifestPath: string,
): {
  members: Map<string, Buffer>;
  manifest: SourceManifest;
  manifestBytes: Buffer;
} {
  repo = fs.realpathSync(repo);
  const path = safePath(repo, manifestPath);
  const manifestBytes = readBounded(path, MAX_JSON_BYTES, 'local manifest');
  let manifest: SourceManifest;
  try {
    manifest = validateManifest(parseJsonObject(manifestBytes, 'source manifest'));
  } catch (error) {
    throw new Error(`${path}: ${message(error)}`, { cause: error });
  }
  const root = safePath(repo, join(repo, SOURCE_ROOT));
  if (!fs.lstatSync(root).isDirectory())
    throw new Error(`managed source root is not a directory: ${root}`);
  const members = new Map<string, Buffer>();
  let total = 0;
  function visit(directory: string, prefix: string): void {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const name = `${prefix}${entry.name}`;
      const target = safePath(repo, join(directory, entry.name));
      if (entry.isDirectory() && name === 'references') {
        visit(target, 'references/');
        continue;
      }
      if (!entry.isFile() || !Object.hasOwn(DESTINATIONS, name)) {
        throw new Error(`managed source tree contains unexpected path/type: ${name}`);
      }
      const content = readBounded(target, MAX_MEMBER_BYTES, 'managed source');
      total += content.length;
      if (total > MAX_SOURCE_BYTES)
        throw new Error(`managed source tree exceeds size limit: ${root}`);
      members.set(name, content);
    }
  }
  visit(root, '');
  const expected = Object.keys(DESTINATIONS);
  const missing = expected.filter((name) => !members.has(name)).sort();
  if (missing.length) {
    throw new Error(
      `managed source tree does not contain the exact ${expected.length}-source inventory: missing ${missing.join(', ')}`,
    );
  }
  return { members, manifest, manifestBytes };
}

function pinsMatch(members: ReadonlyMap<string, Buffer>, manifest: SourceManifest): boolean {
  const pins = manifestForBundle(members, manifest.upstream).sources;
  const recorded = [...manifest.sources].sort((a, b) =>
    a.source < b.source ? -1 : a.source > b.source ? 1 : 0,
  );
  return isDeepStrictEqual(pins, recorded);
}

function previewDiff(local: Buffer, published: Buffer): string {
  const maxBytes = 128 * 1024;
  if (local.length > maxBytes || published.length > maxBytes) {
    return '\n  [diff omitted: member exceeds 128 KiB]';
  }
  const patch = Bun.diff.createPatch(local.toString(), published.toString(), {
    context: 2,
    maxEditLength: 128,
  });
  if (patch === undefined) return '\n  [diff omitted: more than 128 line edits]';

  // Prefix every line and neutralize terminal controls and CI command markers on both sides.
  const truncated = '\n  [diff truncated]';
  const unsafe = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|:(?=:)|#(?=#(?:vso|teamcity)?\[)/giu;
  let preview = '';
  let remaining = 4096 - truncated.length;
  for (const line of patch.replace(/\n$/, '').split('\n')) {
    if (line.length > remaining) return preview + truncated;
    const safe = line.replace(unsafe, (char) => `\\u{${char.codePointAt(0)?.toString(16)}}`);
    const row = `\n  | ${safe}`;
    remaining -= Buffer.byteLength(row);
    if (remaining < 0) return preview + truncated;
    preview += row;
  }
  return preview;
}

export function compareSnapshot(
  members: ReadonlyMap<string, Buffer>,
  manifest: SourceManifest,
  publishedMembers: ReadonlyMap<string, Buffer>,
  upstream: PublicationIdentity,
  preview = false,
): string[] {
  const messages: string[] = [];
  if (!pinsMatch(members, manifest)) {
    messages.push(
      'Local source bytes/counts differ from manifest pins; downstream review is required.',
    );
  }
  if (bundleVersion(members) !== manifest.upstream.version) {
    messages.push('Local master version differs from the pinned publication.');
  }
  for (const name of [...new Set([...members.keys(), ...publishedMembers.keys()])].sort()) {
    const local = members.get(name);
    const published = publishedMembers.get(name);
    if (!local || !published || !local.equals(published)) {
      const detail = preview && local && published ? previewDiff(local, published) : '';
      messages.push(`Published source bytes/inventory differ: ${name}${detail}`);
    }
  }
  if (!isDeepStrictEqual(manifest.upstream, upstream)) {
    messages.push(
      'Published package/version/revision/archive identity differs from the manifest pin.',
    );
  }
  return messages;
}

function sameMembers(a: ReadonlyMap<string, Buffer>, b: ReadonlyMap<string, Buffer>): boolean {
  if (a.size !== b.size) return false;
  for (const [name, content] of a) {
    const other = b.get(name);
    if (!other || !content.equals(other)) return false;
  }
  return true;
}

// Single-writer transaction: adjacent staging allows rename, but two targets cannot be crash-atomic.
export function updateSnapshot(
  repo: string,
  manifestPath: string,
  members: ReadonlyMap<string, Buffer>,
  upstream: PublicationIdentity,
  replace: (from: string, to: string) => void = fs.renameSync,
): boolean {
  repo = fs.realpathSync(repo);
  manifestPath = safePath(repo, manifestPath);
  const old = localSnapshot(repo, manifestPath);
  if (
    !pinsMatch(old.members, old.manifest) ||
    bundleVersion(old.members) !== old.manifest.upstream.version
  ) {
    throw new Error(
      'refusing to overwrite locally modified managed sources; restore or review them explicitly',
    );
  }
  const next = validateManifest(manifestForBundle(members, upstream));
  if (bundleVersion(members) !== upstream.version)
    throw new Error('new master version differs from publication identity');
  if (sameMembers(old.members, members) && isDeepStrictEqual(old.manifest, next)) return false;

  const root = join(repo, SOURCE_ROOT);
  const sourceStage = fs.mkdtempSync(join(dirname(root), '.ax-source-sync-'));
  const bundle = join(sourceStage, 'bundle');
  const oldRoot = join(sourceStage, 'old');
  let manifestStage: string | undefined;
  let oldManifest: string | undefined;
  let sourceMoved = false;
  let sourceInstalled = false;
  let manifestMoved = false;
  let keepBackups = false;
  try {
    manifestStage = fs.mkdtempSync(join(dirname(manifestPath), '.ax-manifest-sync-'));
    oldManifest = join(manifestStage, 'old.json');
    fs.mkdirSync(bundle);
    for (const [name, content] of members) {
      const target = join(bundle, name);
      fs.mkdirSync(dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
    const stagedManifest = join(manifestStage, 'new.json');
    fs.writeFileSync(stagedManifest, `${JSON.stringify(next, null, 2)}\n`);
    const current = localSnapshot(repo, manifestPath);
    if (
      !sameMembers(current.members, old.members) ||
      !current.manifestBytes.equals(old.manifestBytes)
    ) {
      throw new Error('snapshot changed while staging; no update was applied');
    }
    replace(root, oldRoot);
    sourceMoved = true;
    replace(bundle, root);
    sourceInstalled = true;
    replace(manifestPath, oldManifest);
    manifestMoved = true;
    replace(stagedManifest, manifestPath);
  } catch (error) {
    const failures: string[] = [];
    if (manifestMoved && oldManifest) {
      try {
        fs.renameSync(oldManifest, manifestPath);
      } catch (rollbackError) {
        failures.push(`${manifestPath}: ${message(rollbackError)}`);
      }
    }
    if (sourceMoved) {
      try {
        if (sourceInstalled) fs.renameSync(root, bundle);
        fs.renameSync(oldRoot, root);
      } catch (rollbackError) {
        failures.push(`${root}: ${message(rollbackError)}`);
      }
    }
    if (failures.length) {
      keepBackups = true;
      throw new Error(
        `update failed (${message(error)}); rollback failed (${failures.join('; ')}); recover backups from ${sourceStage} and ${manifestStage}`,
        { cause: error },
      );
    }
    throw error;
  } finally {
    if (!keepBackups) {
      for (const stage of [sourceStage, manifestStage]) {
        if (stage === undefined) continue;
        try {
          fs.rmSync(stage, { recursive: true });
        } catch (error) {
          console.error(
            `WARNING: remove retained staging/backup directory ${stage}: ${message(error)}`,
          );
        }
      }
    }
  }
  return true;
}

const HELP = `Usage: bun scripts/sync-ax-sources.ts [--check | --update] [options]

  --check               Check source and publication drift without writing (default).
  --diff                Preview bounded source changes in check mode only.
  --update              Update only preserved sources and source-manifest.json.
  --repo PATH           Repository root (default: this script's repository).
  --collection PATH     Collection path (default: skills/ax-skills).
  --index-url URL       Override the discovery index for a trusted publication or fixture.
  --npm-url URL         Override npm version metadata; {version} expands to the archive master version.
  -h, --help            Show this help.

Publication or source changes require downstream integration and a fresh semantic audit.`;

interface Options {
  check?: boolean;
  diff?: boolean;
  update?: boolean;
  repo: string;
  collection: string;
  'index-url': string;
  'npm-url': string;
  help?: boolean;
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  let options: Options;
  try {
    options = parseArgs({
      args: argv,
      options: {
        check: { type: 'boolean' },
        diff: { type: 'boolean' },
        update: { type: 'boolean' },
        repo: { type: 'string', default: resolve(import.meta.dir, '..') },
        collection: { type: 'string', default: 'skills/ax-skills' },
        'index-url': { type: 'string', default: INDEX_URL },
        'npm-url': { type: 'string', default: NPM_URL },
        help: { type: 'boolean', short: 'h' },
      },
    }).values;
    if (options.check && options.update)
      throw new Error('--check and --update are mutually exclusive');
    if (options.diff && options.update)
      throw new Error('--diff and --update are mutually exclusive');
  } catch (error) {
    console.error(`ERROR: ${message(error)}\n${HELP}`);
    return 2;
  }
  if (options.help) {
    console.log(HELP);
    return 0;
  }
  try {
    const repo = fs.realpathSync(options.repo);
    const collection = isAbsolute(options.collection)
      ? options.collection
      : `${repo}${sep}${options.collection}`;
    const manifestPath = `${collection}${sep}assets${sep}source-manifest.json`;
    const local = localSnapshot(repo, manifestPath);
    const { members, upstream } = await fetchPublication(options['index-url'], options['npm-url']);
    const drift = compareSnapshot(local.members, local.manifest, members, upstream, options.diff);
    if (options.update) {
      const changed = updateSnapshot(repo, manifestPath, members, upstream);
      console.log(
        changed
          ? 'Updated preserved sources and source manifest only.'
          : 'Preserved sources and publication pins are already current; no files changed.',
      );
      if (changed) console.log(REVIEW_REQUIRED);
      return 0;
    }
    if (drift.length) {
      for (const entry of drift) console.error(`DRIFT: ${entry}`);
      console.error(REVIEW_REQUIRED);
      return 1;
    }
    console.log(
      `Source check passed: ${members.size} exact members; @ax-llm/ax ${upstream.version}, revision ${upstream.git_commit}; archive SHA-256 and member bytes match the manifest.`,
    );
    console.log(
      'This read-only check does not validate curated implementation, architecture, or semantic audit freshness.',
    );
    return 0;
  } catch (error) {
    console.error(`ERROR: ${message(error)}`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await main();
