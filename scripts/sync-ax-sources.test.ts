import { describe, expect, spyOn, test } from 'bun:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { MAX_DOWNLOAD_BYTES, readArchive } from './source-archive.ts';
import {
  DESTINATIONS,
  MAX_JSON_BYTES,
  MAX_MEMBER_BYTES,
  manifestForBundle,
  SOURCE_ROOT,
  type SourceManifest,
} from './source-manifest.ts';
import {
  compareSnapshot,
  fetchPublication,
  INDEX_URL,
  localSnapshot,
  main,
  publicationIdentity,
  updateSnapshot,
} from './sync-ax-sources.ts';

const VERSION = '25.4.13';
const REVISION = 'a'.repeat(40);
const QUICKSTART = 'references/quickstart.md';
const TRAIN = 'references/ax-train.md';
const MANIFEST = 'skills/ax-skills/assets/source-manifest.json';
const CURATED = Buffer.from('curated; must remain unchanged\n');
const BLOCK_BYTES = 512;
const MAX_TAR_BYTES = 16 * 1024 * 1024;

function sourceMembers(): Map<string, Buffer> {
  const members = new Map(
    Object.keys(DESTINATIONS).map((name) => [name, Buffer.from(`# ${name}\nSource fixture.\n`)]),
  );
  members.set('SKILL.md', Buffer.from(`---\nname: ax-llm\nversion: "${VERSION}"\n---\n# Ax\n`));
  members.set(
    QUICKSTART,
    Buffer.from('# Quickstart\r\n\r\nExact UTF-8 fixture: café, no final newline'),
  );
  return members;
}

type TarEntry = { name: string; content?: Buffer; type?: string; link?: string };

function tarMembers(members: ReadonlyMap<string, Buffer>): TarEntry[] {
  return Array.from(members, ([name, content]) => ({ name, content }));
}

function rawTar(entries: readonly TarEntry[], minimumBytes = 0): Buffer {
  const padded = (size: number) => Math.ceil(size / BLOCK_BYTES) * BLOCK_BYTES;
  const length = entries.reduce(
    (size, entry) => size + BLOCK_BYTES + padded(entry.content?.length ?? 0),
    2 * BLOCK_BYTES,
  );
  const raw = Buffer.alloc(Math.max(length, minimumBytes));
  let offset = 0;
  for (const { name, content, type = '0', link = '' } of entries) {
    const size = content?.length ?? 0;
    const header = raw.subarray(offset, offset + BLOCK_BYTES);
    const octal = (at: number, width: number, value: number) => {
      header.write(value.toString(8).padStart(width - 1, '0'), at, width - 1, 'ascii');
    };
    header.write(name, 0, 100, 'utf8');
    octal(100, 8, type === '5' ? 0o755 : 0o644);
    octal(108, 8, 0);
    octal(116, 8, 0);
    octal(124, 12, size);
    octal(136, 12, 0);
    header.fill(0x20, 148, 156);
    header.write(type, 156, 1, 'ascii');
    header.write(link, 157, 100, 'utf8');
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    octal(329, 8, 0);
    octal(337, 8, 0);
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
    content?.copy(raw, offset + BLOCK_BYTES);
    offset += BLOCK_BYTES + padded(size);
  }
  return raw;
}

function archiveBytes(
  members: ReadonlyMap<string, Buffer>,
  extras: readonly TarEntry[] = [],
): Buffer {
  return gzipSync(rawTar([...tarMembers(members), ...extras]));
}

function digest(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function readVerified(archive: Buffer) {
  return readArchive(archive, digest(archive));
}

function npmMetadata() {
  return { name: '@ax-llm/ax', version: VERSION, gitHead: REVISION };
}

function identity(
  members: ReadonlyMap<string, Buffer>,
  indexUrl = 'https://fixture.invalid/index.json',
) {
  return publicationIdentity(
    npmMetadata(),
    members,
    indexUrl,
    new URL('skill.tar.gz', indexUrl).href,
    digest(archiveBytes(members)),
  );
}

type PublicationOptions = { archive?: Buffer; index?: (body: string) => Response };

async function withPublication(
  members: ReadonlyMap<string, Buffer>,
  run: (indexUrl: string, npmUrl: string) => Promise<void>,
  options: PublicationOptions = {},
): Promise<void> {
  const archive = archiveBytes(members);
  const index = JSON.stringify({
    skills: [
      { name: 'ax-llm', type: 'archive', url: 'skill.tar.gz', digest: `sha256:${digest(archive)}` },
    ],
  });
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      switch (new URL(request.url).pathname) {
        case '/index.json':
          return options.index ? options.index(index) : new Response(index);
        case '/skill.tar.gz':
          return new Response((options.archive ?? archive) as Buffer<ArrayBuffer>);
        case `/npm/${VERSION}`:
          return Response.json(npmMetadata());
        default:
          return new Response(null, { status: 404 });
      }
    },
  });
  try {
    await run(
      new URL('index.json', server.url).href,
      `${new URL('npm/', server.url).href}{version}`,
    );
  } finally {
    await server.stop(true);
  }
}

function putFile(path: string, content: Buffer | string): void {
  fs.mkdirSync(dirname(path), { recursive: true });
  fs.writeFileSync(path, content);
}

function snapshotTree(root: string) {
  const entries: Record<string, Buffer | { symlink: string } | 'directory'> = {};
  function visit(dir: string, prefix: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const name = prefix + entry.name;
      if (entry.isDirectory()) {
        entries[name] = 'directory';
        visit(path, `${name}/`);
      } else {
        entries[name] = entry.isSymbolicLink()
          ? { symlink: fs.readlinkSync(path) }
          : fs.readFileSync(path);
      }
    }
  }
  visit(root, '');
  return entries;
}

async function withSnapshot(
  run: (fixture: {
    repo: string;
    manifestPath: string;
    members: Map<string, Buffer>;
    manifest: SourceManifest;
  }) => void | Promise<void>,
): Promise<void> {
  const repo = fs.mkdtempSync(join(tmpdir(), 'ax-sync-test-'));
  try {
    const members = sourceMembers();
    const manifest = manifestForBundle(members, identity(members));
    const manifestPath = join(repo, MANIFEST);
    putFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    for (const [name, content] of members) putFile(join(repo, SOURCE_ROOT, name), content);
    for (const name of [
      'skills/ax-skills/SKILL.md',
      'skills/ax-skills/references/architecture.md',
      'skills/ax-skills/assets/coverage-audit.json',
      'skills-lock.json',
    ])
      putFile(join(repo, name), CURATED);
    await run({ repo, members, manifest, manifestPath });
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

function quickstart(members: ReadonlyMap<string, Buffer>): Buffer {
  const content = members.get(QUICKSTART);
  assert(content);
  return content;
}

function nextMembers(current: ReadonlyMap<string, Buffer>): Map<string, Buffer> {
  const members = new Map(current);
  members.set(
    QUICKSTART,
    Buffer.concat([quickstart(current), Buffer.from('\r\nNew official source.\n')]),
  );
  return members;
}

describe('archive integrity', () => {
  test('digest verification preserves exact member bytes', () => {
    const members = sourceMembers();
    const archive = archiveBytes(members, [{ name: 'references/', type: '5' }]);
    expect(readVerified(archive)).toEqual(members);
    expect(() => readArchive(archive, '0'.repeat(64))).toThrow();
  });

  for (const name of [
    '../outside.md',
    '/outside.md',
    'references/../../outside.md',
    'references\\outside.md',
    './SKILL.md',
    'unmanaged.md',
  ]) {
    test(`rejects an unexpected or aliased archive path: ${name}`, () => {
      const archive = archiveBytes(sourceMembers(), [{ name, content: Buffer.from('x') }]);
      expect(() => readVerified(archive)).toThrow();
    });
  }

  test('rejects duplicate regular members', () => {
    const archive = archiveBytes(sourceMembers(), [
      { name: 'SKILL.md', content: Buffer.from('x') },
    ]);
    expect(() => readVerified(archive)).toThrow();
  });

  for (const [label, type] of [
    ['symlink', '2'],
    ['hard link', '1'],
    ['FIFO', '6'],
    ['character device', '3'],
    ['directory', '5'],
  ] as const) {
    test(`rejects a ${label} in place of a required file`, () => {
      const members = sourceMembers();
      members.delete(QUICKSTART);
      const archive = archiveBytes(members, [
        { name: QUICKSTART, type, link: type === '1' || type === '2' ? '../outside' : '' },
      ]);
      expect(() => readVerified(archive)).toThrow();
    });
  }

  test('rejects a valid PAX header even when it leaves source paths unchanged', () => {
    const raw = rawTar([
      { name: 'PaxHeader', type: 'x', content: Buffer.from('14 comment=ok\n') },
      ...tarMembers(sourceMembers()),
    ]);
    expect(() => readVerified(gzipSync(raw))).toThrow();
  });

  for (const source of [QUICKSTART, TRAIN]) {
    test(`rejects missing ${source}`, () => {
      const members = sourceMembers();
      members.delete(source);
      expect(() => readVerified(archiveBytes(members))).toThrow();
    });

    test(`rejects invalid UTF-8 in ${source}`, () => {
      const members = sourceMembers();
      members.set(source, Buffer.from([0xff]));
      expect(() => readVerified(archiveBytes(members))).toThrow();
    });
  }

  test('rejects a digest-matching archive with a bad tar header checksum', () => {
    const raw = rawTar(tarMembers(sourceMembers()));
    raw[148] = raw[148] === 0x31 ? 0x32 : 0x31;
    expect(() => readVerified(gzipSync(raw))).toThrow();
  });

  test('rejects nonzero tar data after the end markers', () => {
    const raw = rawTar(tarMembers(sourceMembers()));
    const trailing = Buffer.alloc(BLOCK_BYTES);
    trailing[0] = 0x78;
    expect(() => readVerified(gzipSync(Buffer.concat([raw, trailing])))).toThrow();
  });

  test('rejects a compressed download one byte above its limit', () => {
    expect(() => readVerified(Buffer.alloc(MAX_DOWNLOAD_BYTES + 1))).toThrow(
      /compressed size limit/i,
    );
  });

  test('limits decompression even for a small gzip input', () => {
    const archive = gzipSync(rawTar(tarMembers(sourceMembers()), MAX_TAR_BYTES + 1));
    expect(() => readVerified(archive)).toThrow(/decompressed size limit/i);
  });

  test('rejects a member one byte above its payload limit', () => {
    const members = sourceMembers();
    members.set(QUICKSTART, Buffer.alloc(MAX_MEMBER_BYTES + 1, 0x78));
    expect(() => readVerified(archiveBytes(members))).toThrow(/member.*size limit/i);
  });

  test('requires the exact npm package, version, and full revision', () => {
    const members = sourceMembers();
    for (const overrides of [
      { name: 'wrong-package' },
      { version: `${VERSION}-fixture` },
      { gitHead: 'short' },
    ]) {
      const metadata = { ...npmMetadata(), ...overrides };
      expect(() =>
        publicationIdentity(metadata, members, INDEX_URL, INDEX_URL, 'b'.repeat(64)),
      ).toThrow();
    }
  });

  test('limits a streamed HTTP index that has no Content-Length', async () => {
    await withPublication(
      sourceMembers(),
      async (indexUrl, npmUrl) => {
        await assert.rejects(fetchPublication(indexUrl, npmUrl), /response exceeds.*bytes/i);
      },
      {
        index(body) {
          const bytes = Buffer.from(body);
          const whitespace = Buffer.alloc(MAX_JSON_BYTES + 1 - bytes.length, 0x20);
          return new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(bytes);
                controller.enqueue(whitespace);
                controller.close();
              },
            }),
          );
        },
      },
    );
  });
});

async function checkOutput(repo: string, indexUrl: string, npmUrl: string, ...flags: string[]) {
  const child = Bun.spawn(
    [
      process.execPath,
      '--no-env-file',
      '--no-install',
      join(import.meta.dir, 'sync-ax-sources.ts'),
      '--repo',
      repo,
      '--index-url',
      indexUrl,
      '--npm-url',
      npmUrl,
      ...flags,
    ],
    { stderr: 'pipe' },
  );
  const stderr = await new Response(child.stderr).text();
  return { stderr, status: await child.exited };
}

describe('source drift previews', () => {
  test('shows escaped local-to-published context only on request without writing', () =>
    withSnapshot(async ({ repo, members }) => {
      const before = snapshotTree(repo);
      members.set(
        TRAIN,
        Buffer.from(`# ${TRAIN}\nUpdated café.\n::warning::notice\r##[error]bad\x1b[2J\u202e\n`),
      );
      await withPublication(members, async (indexUrl, npmUrl) => {
        const plain = await checkOutput(repo, indexUrl, npmUrl, '--check');
        expect(plain.status).toBe(1);
        expect(plain.stderr).toContain(TRAIN);
        expect(plain.stderr).not.toContain('Updated café.');
        expect(plain.stderr).not.toContain('@@');

        const { status, stderr } = await checkOutput(repo, indexUrl, npmUrl, '--check', '--diff');
        expect(status).toBe(1);
        expect(stderr).toContain(`|  # ${TRAIN}`);
        expect(stderr).toContain('| -Source fixture.');
        expect(stderr).toContain('| +Updated café.');
        expect(stderr).toContain('\\u{1b}[2J\\u{202e}');
        for (const marker of ['::', '##[', '\r', '\x1b', '\u202e']) {
          expect(stderr).not.toContain(marker);
        }
        expect(snapshotTree(repo)).toEqual(before);
      });
    }));

  test('limits member size, edit distance and escaped output without hiding drift', () =>
    withSnapshot(async ({ repo, members }) => {
      members.set(TRAIN, Buffer.alloc(128 * 1024 + 1, 0x78));
      members.set(QUICKSTART, Buffer.from('replacement\n'.repeat(200)));
      members.set('references/ax-ai.md', Buffer.from(`first\n${'界'.repeat(2000)}\nlast\n`));
      await withPublication(members, async (indexUrl, npmUrl) => {
        const { status, stderr } = await checkOutput(repo, indexUrl, npmUrl, '--diff');
        expect(status).toBe(1);
        expect(stderr).toContain('member exceeds 128 KiB');
        expect(stderr).toContain('more than 128 line edits');
        expect(stderr).toContain('| +first');
        expect(stderr).toContain('[diff truncated]');
        expect(stderr).not.toContain('| +last');
        expect(Buffer.byteLength(stderr)).toBeLessThan(5000);
      });
    }));

  test('reports revision-only drift without a source patch', () =>
    withSnapshot(({ repo, manifestPath, manifest, members }) =>
      withPublication(members, async (indexUrl, npmUrl) => {
        const upstream = { ...identity(members, indexUrl), git_commit: 'b'.repeat(40) };
        putFile(manifestPath, JSON.stringify({ ...manifest, upstream }));
        const { status, stderr } = await checkOutput(repo, indexUrl, npmUrl, '--diff');
        expect(status).toBe(1);
        expect(stderr).toContain('identity differs');
        expect(stderr).not.toContain('Published source bytes');
        expect(stderr).not.toContain('@@');
      }),
    ));

  test('rejects --diff with --update without writing', () =>
    withSnapshot(({ repo, members }) =>
      withPublication(nextMembers(members), async (indexUrl, npmUrl) => {
        const before = snapshotTree(repo);
        const result = await checkOutput(repo, indexUrl, npmUrl, '--update', '--diff');
        expect(result.status).toBe(2);
        expect(result.stderr).toContain('--diff and --update are mutually exclusive');
        expect(snapshotTree(repo)).toEqual(before);
      }),
    ));
});

describe('snapshot maintenance', () => {
  test('detects HTTP drift read-only, then imports exact sources and changes only their pins', () =>
    withSnapshot(async ({ repo, manifestPath, members }) => {
      const next = nextMembers(members);
      const before = snapshotTree(repo);
      await withPublication(next, async (indexUrl, npmUrl) => {
        const args = ['--repo', repo, '--index-url', indexUrl, '--npm-url', npmUrl];
        const { members: published, upstream } = await fetchPublication(indexUrl, npmUrl);
        expect(published).toEqual(next);
        const local = localSnapshot(repo, manifestPath);
        expect(
          compareSnapshot(local.members, local.manifest, published, upstream).join('\n'),
        ).toContain(QUICKSTART);
        expect(await main(['--check', ...args])).toBe(1);
        expect(snapshotTree(repo)).toEqual(before);
        expect(await main(['--update', ...args])).toBe(0);
        const updated = localSnapshot(repo, manifestPath);
        expect(updated.members).toEqual(next);
        expect(updated.manifest.upstream).toEqual(upstream);
        expect(compareSnapshot(updated.members, updated.manifest, published, upstream)).toEqual([]);
        const source = `${SOURCE_ROOT}/${QUICKSTART}`;
        const content = quickstart(next);
        expect(updated.manifest.sources).toEqual(
          local.manifest.sources.map((entry) =>
            entry.source === source
              ? {
                  ...entry,
                  sha256: digest(content),
                  original_bytes: content.length,
                  original_lines: 4,
                }
              : entry,
          ),
        );
        expect(snapshotTree(repo)).toEqual({
          ...before,
          [MANIFEST]: updated.manifestBytes,
          [source]: content,
        });
      });
    }));

  test('leaves an identical publication and noncanonical manifest bytes untouched', () =>
    withSnapshot(({ repo, manifestPath, members, manifest }) => {
      fs.writeFileSync(manifestPath, JSON.stringify(manifest));
      const before = snapshotTree(repo);
      expect(updateSnapshot(repo, manifestPath, members, manifest.upstream)).toBe(false);
      expect(snapshotTree(repo)).toEqual(before);
    }));

  test('preserves sibling specialist sources', () =>
    withSnapshot(({ repo, manifestPath, members }) => {
      putFile(join(repo, 'upstream/ax-gen/SKILL.md'), 'supplied specialist source\n');
      const before = snapshotTree(repo);
      const next = nextMembers(members);
      expect(updateSnapshot(repo, manifestPath, next, identity(next))).toBe(true);
      expect(snapshotTree(repo)).toEqual({
        ...before,
        [MANIFEST]: fs.readFileSync(manifestPath),
        [`${SOURCE_ROOT}/${QUICKSTART}`]: quickstart(next),
      });
    }));

  test('an invalid HTTP archive cannot modify a snapshot', () =>
    withSnapshot(async ({ repo, members }) => {
      const before = snapshotTree(repo);
      await withPublication(
        nextMembers(members),
        async (indexUrl, npmUrl) => {
          expect(
            await main(['--update', '--repo', repo, '--index-url', indexUrl, '--npm-url', npmUrl]),
          ).toBe(1);
        },
        { archive: Buffer.from('not the indexed archive') },
      );
      expect(snapshotTree(repo)).toEqual(before);
    }));

  test('rejects simultaneous check and update before requesting the publication', () =>
    withSnapshot(async ({ repo, members }) => {
      const before = snapshotTree(repo);
      let requested = false;
      await withPublication(
        members,
        async (indexUrl, npmUrl) => {
          const result = await main([
            '--update',
            '--check',
            '--repo',
            repo,
            '--index-url',
            indexUrl,
            '--npm-url',
            npmUrl,
          ]);
          expect(result).not.toBe(0);
        },
        {
          index: (body) => {
            requested = true;
            return new Response(body);
          },
        },
      );
      expect(requested).toBe(false);
      expect(snapshotTree(repo)).toEqual(before);
    }));

  test('refuses to overwrite local source edits', () =>
    withSnapshot(({ repo, manifestPath, members }) => {
      fs.appendFileSync(join(repo, SOURCE_ROOT, QUICKSTART), '\nlocal edit\n');
      const before = snapshotTree(repo);
      const next = nextMembers(members);
      expect(() => updateSnapshot(repo, manifestPath, next, identity(next))).toThrow();
      expect(snapshotTree(repo)).toEqual(before);
    }));

  test('refuses an update with a missing training pin or missing training source', () =>
    withSnapshot(({ repo, manifestPath, members, manifest }) => {
      const next = nextMembers(members);
      const upstream = identity(next);
      const manifestBytes = fs.readFileSync(manifestPath);
      fs.writeFileSync(
        manifestPath,
        JSON.stringify({
          ...manifest,
          sources: manifest.sources.filter((entry) => entry.source !== `${SOURCE_ROOT}/${TRAIN}`),
        }),
      );
      const beforeMissingPin = snapshotTree(repo);
      expect(() => updateSnapshot(repo, manifestPath, next, upstream)).toThrow(
        /missing .*references\/ax-train\.md/i,
      );
      expect(snapshotTree(repo)).toEqual(beforeMissingPin);

      fs.writeFileSync(manifestPath, manifestBytes);
      fs.unlinkSync(join(repo, SOURCE_ROOT, TRAIN));
      const beforeMissingSource = snapshotTree(repo);
      expect(() => updateSnapshot(repo, manifestPath, next, upstream)).toThrow(
        /missing .*references\/ax-train\.md/i,
      );
      expect(snapshotTree(repo)).toEqual(beforeMissingSource);
    }));

  test('refuses malformed manifests, including duplicate keys hidden by JSON escapes', () =>
    withSnapshot(({ repo, manifestPath, members, manifest }) => {
      const next = nextMembers(members);
      const upstream = identity(next);
      const original = JSON.stringify(manifest);
      const duplicate = original.replace(
        '"git_commit":',
        `"git_\\u0063ommit":"${REVISION}","git_commit":`,
      );
      for (const [invalid, error] of [
        [duplicate, /duplicate.*git_commit/i],
        [original.slice(0, -1), /JSON/i],
        [JSON.stringify({ ...manifest, sources: {} }), /sources.*array/i],
      ] as const) {
        fs.writeFileSync(manifestPath, invalid);
        const before = snapshotTree(repo);
        expect(() => updateSnapshot(repo, manifestPath, next, upstream)).toThrow(error);
        expect(snapshotTree(repo)).toEqual(before);
      }
    }));

  test('refuses unmanaged files and symlinks without touching their contents', () =>
    withSnapshot(({ repo, manifestPath, members }) => {
      const next = nextMembers(members);
      const upstream = identity(next);
      const extra = join(repo, SOURCE_ROOT, 'local.txt');
      fs.writeFileSync(extra, 'user data');
      const beforeExtra = snapshotTree(repo);
      expect(() => updateSnapshot(repo, manifestPath, next, upstream)).toThrow();
      expect(snapshotTree(repo)).toEqual(beforeExtra);

      fs.unlinkSync(extra);
      const target = join(repo, SOURCE_ROOT, QUICKSTART);
      fs.unlinkSync(target);
      fs.symlinkSync(join(repo, 'skills-lock.json'), target);
      const beforeLink = snapshotTree(repo);
      expect(() => updateSnapshot(repo, manifestPath, next, upstream)).toThrow();
      expect(snapshotTree(repo)).toEqual(beforeLink);
    }));

  for (const failure of [1, 2, 3, 4]) {
    test(`restores all original bytes after commit rename ${failure} fails`, () =>
      withSnapshot(({ repo, manifestPath, members, manifest }) => {
        fs.writeFileSync(manifestPath, JSON.stringify(manifest));
        const before = snapshotTree(repo);
        const next = nextMembers(members);
        const upstream = identity(next);
        const message = `injected commit rename failure ${failure}`;
        let calls = 0;
        expect(() =>
          updateSnapshot(repo, manifestPath, next, upstream, (from, to) => {
            if (++calls === failure) throw new Error(message);
            fs.renameSync(from, to);
          }),
        ).toThrow(message);
        expect(snapshotTree(repo)).toEqual(before);
      }));
  }

  test('a partial staged write cannot alter the original snapshot', () =>
    withSnapshot(({ repo, manifestPath, members }) => {
      const before = snapshotTree(repo);
      const next = nextMembers(members);
      const upstream = identity(next);
      const stagePrefix = join(fs.realpathSync(repo), dirname(SOURCE_ROOT), '.ax-source-sync-');
      const stagedMember = join('bundle', QUICKSTART);
      const writeFileSync = fs.writeFileSync;
      const spy = spyOn(fs, 'writeFileSync').mockImplementation((path, data, options) => {
        if (
          typeof path === 'string' &&
          path.startsWith(stagePrefix) &&
          path.endsWith(stagedMember)
        ) {
          writeFileSync(path, 'incomplete stage');
          throw new Error('injected staging failure');
        }
        writeFileSync(path, data, options);
      });
      try {
        expect(() => updateSnapshot(repo, manifestPath, next, upstream)).toThrow(
          'injected staging failure',
        );
      } finally {
        spy.mockRestore();
      }
      expect(snapshotTree(repo)).toEqual(before);
    }));

  test('detects revision-only and local pin drift with unchanged sources', () =>
    withSnapshot(({ members, manifest }) => {
      const changedIdentity = { ...manifest.upstream, git_commit: 'b'.repeat(40) };
      expect(compareSnapshot(members, manifest, members, changedIdentity)).not.toEqual([]);

      const changedPin = {
        ...manifest,
        sources: manifest.sources.map((entry, index) =>
          index === 0 ? { ...entry, sha256: '0'.repeat(64) } : entry,
        ),
      };
      expect(compareSnapshot(members, changedPin, members, manifest.upstream)).not.toEqual([]);
    }));
});
