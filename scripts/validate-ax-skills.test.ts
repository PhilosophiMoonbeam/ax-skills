import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import {
  AUTHORED_REFERENCES,
  DESTINATIONS,
  manifestForBundle,
  SOURCE_ROOT,
  type SourceManifest,
} from './source-manifest.ts';
import { Validator } from './validate-ax-skills.ts';

const manifestPath = 'assets/source-manifest.json';
const destinations = [...new Set([...AUTHORED_REFERENCES, ...Object.values(DESTINATIONS).flat()])]
  .filter((path) => path !== 'SKILL.md')
  .sort();
const validMetadata = 'name: ax-skills\ndescription: Collection fixture.\n';
const masterBody = `# Ax\n${destinations.map((path) => `[${path}](${path})\n`).join('')}`;

let repo: string;
let collection: string;
let manifest: SourceManifest;

function writeAt(root: string, path: string, content: string | Buffer): string {
  const target = join(root, path);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, content);
  return target;
}

function write(path: string, content: string): string {
  return writeAt(collection, path, content);
}

function writeMaster(metadata = validMetadata, body = masterBody): void {
  write('SKILL.md', `---\n${metadata}---\n${body}`);
}

beforeEach(() => {
  repo = mkdtempSync(join(realpathSync(tmpdir()), 'validate-ax-skills-'));
  collection = join(repo, 'skills/ax-skills');
  const members = new Map<string, Buffer>();
  for (const path of Object.keys(DESTINATIONS)) {
    const bytes = Buffer.from(
      path === 'SKILL.md'
        ? '---\nname: ax-llm\nversion: "25.4.13"\n---\n# Official\n'
        : '# Official reference\n',
    );
    members.set(path, bytes);
    writeAt(repo, `${SOURCE_ROOT}/${path}`, bytes);
  }
  manifest = manifestForBundle(members, {
    package: '@ax-llm/ax',
    version: '25.4.13',
    git_commit: 'a'.repeat(40),
    index_url: 'https://fixture.invalid/index.json',
    archive_url: 'https://fixture.invalid/skill.tar.gz',
    archive_sha256: 'b'.repeat(64),
  });
  for (const path of destinations) write(path, '# Reference\n');
  writeMaster();
  write(manifestPath, JSON.stringify(manifest));
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

// Match stable parts of each diagnostic on the same line.
function validate(...diagnostics: (string | RegExp)[][]): Validator {
  const validator = new Validator(repo, collection);
  const result = validator.run();
  expect(result, validator.errors.join('\n')).toBe(diagnostics.length ? 1 : 0);
  for (const parts of diagnostics) {
    expect(
      validator.errors.some((error) =>
        parts.every((part) => (typeof part === 'string' ? error.includes(part) : part.test(error))),
      ),
      validator.errors.join('\n'),
    ).toBe(true);
  }
  return validator;
}

function expectNoDependencyDocuments(validator: Validator): void {
  expect(
    [...validator.documents.keys()].filter((path) => path.split(sep).includes('node_modules')),
  ).toEqual([]);
}

test('accepts root master links and pinned manifest paths', () => {
  validate();
});

test('does not discover preserved or sibling skills as curated entrypoints', () => {
  writeAt(
    repo,
    'upstream/ax-gen/SKILL.md',
    '# Supplied specialist\n[Upstream route](missing.md)\n',
  );
  const { documents } = validate();
  expect(
    [...documents.keys()].filter((path) => {
      const pathFromCollection = relative(collection, path);
      return (
        pathFromCollection === '..' ||
        pathFromCollection.startsWith(`..${sep}`) ||
        isAbsolute(pathFromCollection)
      );
    }),
  ).toEqual([]);
});

test('requires direct master links to authored and sourced destinations', () => {
  const paths = ['references/architecture.md', 'references/improve.md', 'references/train.md'];
  for (const path of paths) {
    writeMaster(
      validMetadata,
      masterBody.replace(`[${path}](${path})\n`, '[Indirect](examples/guide.md)\n'),
    );
    write('examples/guide.md', `[Reference](../${path})\n`);
    validate(['SKILL.md: manifest destination is not directly linked', path]);
  }
});

test('pins the training source to the local training reference', () => {
  const source = `${SOURCE_ROOT}/references/ax-train.md`;
  write(
    manifestPath,
    JSON.stringify({
      ...manifest,
      sources: manifest.sources.filter((entry) => entry.source !== source),
    }),
  );
  validate(['missing', source]);
  write(
    manifestPath,
    JSON.stringify({
      ...manifest,
      sources: manifest.sources.map((entry) =>
        entry.source === source ? { ...entry, destinations: ['references/ax-train.md'] } : entry,
      ),
    }),
  );
  validate(['destinations', 'references/train.md', 'references/ax-train.md']);
});

test('requires the local training reference to exist', () => {
  unlinkSync(join(collection, 'references/train.md'));
  validate(['reference inventory: missing references/train.md']);
});

test('rejects original installed specialist routes in prose and links', () => {
  for (const text of ['Load ax-train.', 'Consult the `ax-train` skill.', 'Load ax-improve.']) {
    write('references/train.md', `${text}\n`);
    validate([
      'references/train.md:1:',
      'stale original installed-skill link or loading instruction',
    ]);
  }
  for (const href of ['skill://ax-train', '../skills/ax-train/SKILL.md', 'skill://ax-improve']) {
    write('references/train.md', `[Training](${href})\n`);
    validate(['references/train.md:1:', href, 'stale original installed-skill link']);
  }
});

test('rejects remote Ax skill routes but allows optional API citations', () => {
  for (const text of [
    'Source: https://github.com/ax-llm/ax/blob/main/src/ax/skills/ax-train.md',
    '[Training](https://axllm.dev/python/skills/ax-python-train/)',
    '<https://ax-llm.github.io/ax/typescript/.well-known/agent-skills/index.json>',
  ]) {
    write('references/train.md', `${text}\n`);
    validate(['references/train.md:1:', 'use a local guide instead of an upstream skill URL']);
  }
  write(
    'references/train.md',
    '[API](https://github.com/ax-llm/ax/blob/main/docs/ENVIRONMENTS.md)\n',
  );
  validate();
});

test('resolves nested sibling and same-file fragments, including encoded fragments', () => {
  write('examples/right/target.md', '# Deep Topic\n');
  write(
    'examples/left/guide.md',
    '# Local Heading\n[Sibling](../right/target.md#deep-topic)\n' +
      '[Local](#local-heading)\n[Encoded local](#local%2Dheading)\n',
  );
  validate();
});

test('resolves reference links to examples relative to the referring file', () => {
  write('examples/demo.ts', 'export const example = true;\n');
  write('references/architecture.md', '[Example](../examples/demo.ts)\n');
  validate();
});

test('resolves example links back to reference anchors', () => {
  write('examples/index.md', '[Reference](../references/architecture.md#reference)\n');
  validate();
});

test('does not fall back to the collection root for unresolved relative links', () => {
  write('references/guide.md', '[Reference](references/architecture.md)\n');
  validate(['references/guide.md:1:', 'references/architecture.md', 'local target does not exist']);
});

test('rejects missing fragments in sibling and same-file links', () => {
  write('references/right/target.md', '# Present\n');
  for (const href of ['../right/target.md#missing', '#missing']) {
    write('references/left/guide.md', `# Local\n[Missing](${href})\n`);
    validate(['references/left/guide.md:2:', 'unresolved fragment', 'missing']);
  }
});

test('rejects absolute paths even when the target is inside the collection', () => {
  const target = write('references/target.md', '# Target\n');
  for (const href of [target, target.replaceAll('/', '%2F')]) {
    write('references/guide.md', `[Absolute](<${href}>)\n`);
    validate(['references/guide.md:1:', 'absolute path is not allowed']);
  }
});

test('rejects decoded traversal out of the collection', () => {
  writeAt(repo, 'skills/outside.md', '# Outside\n');
  write('references/nested/guide.md', '[Escape](%2e%2e/%2e%2e/%2e%2e/outside.md)\n');
  validate(['references/nested/guide.md:1:', 'path escapes allowed root']);
});

test('rejects raw and decoded backslashes in local paths', () => {
  write('examples/demo.ts', 'export const example = true;\n');
  for (const href of ['..\\examples\\demo.ts', '..%5Cexamples%5Cdemo.ts']) {
    write('references/guide.md', `[Backslash](<${href}>)\n`);
    validate(['references/guide.md:1:', 'expected a nonempty POSIX relative path']);
  }
});

test('rejects links escaping through non-Markdown symlinks', () => {
  const outside = writeAt(repo, 'outside.ts', 'export const outside = true;\n');
  symlinkSync(outside, join(collection, 'references/escape.ts'));
  write('references/guide.md', '[Escape](escape.ts)\n');
  validate(['references/guide.md:1:', 'path escapes allowed root']);
});

test('ignores links in multiline inline code without shifting diagnostic lines', () => {
  write(
    'references/architecture.md',
    '# Header\n`[Ignored](also-missing.md)\ncontinued`\n[Missing](missing.md)\n',
  );
  const validator = validate([
    'references/architecture.md:4:',
    'missing.md',
    'local target does not exist',
  ]);
  expect(validator.errors.filter((error) => error.includes('also-missing.md'))).toEqual([]);
});

test('prunes dependency entrypoints and broken dependency documents', () => {
  write('examples/node_modules/vendor/SKILL.md', '# Third-party skill\n');
  write('examples/node_modules/vendor/README.md', '[Missing](missing.md)\n');
  write(
    'examples/node_modules/vendor/nested/node_modules/other/broken.md',
    '[Bad](../../outside.md)\n',
  );
  expectNoDependencyDocuments(validate());
});

test('prunes conventional generated environments and caches', () => {
  for (const directory of [
    'node_modules',
    '.git',
    '.venv',
    'venv',
    '__pycache__',
    '.pytest_cache',
    '.mypy_cache',
    '.ruff_cache',
    '.cache',
    '.tox',
    '.nox',
    'dist',
    'build',
  ]) {
    write(`examples/${directory}/dependency/SKILL.md`, '[Missing](missing.md)\n');
  }
  validate();
});

test('still reports genuine reference errors when dependencies are installed', () => {
  write('examples/node_modules/vendor/SKILL.md', '# Dependency\n');
  write('references/architecture.md', '# Architecture\n[Missing](missing.md)\n');
  validate(['references/architecture.md:2:', 'local target does not exist']);
});

test('validates both hidden source directories and examples', () => {
  for (const path of ['.source/guide.md', 'examples/guide.md']) {
    const guide = write(path, '[Missing example](missing.ts)\n');
    validate([`${path}:1:`, 'local target does not exist']);
    unlinkSync(guide);
  }
});

test('rejects extra entrypoints, escaping Markdown symlinks and escaping links', () => {
  write('examples/source/SKILL.md', '# Extra source entrypoint\n');
  const outside = writeAt(repo, 'outside.md', '# Outside\n');
  symlinkSync(outside, join(collection, 'examples/escape.md'));
  write('examples/guide.md', '[Escape](../../../outside.md)\n');
  validate(
    ['collection entrypoints: unexpected examples/source/SKILL.md'],
    ['examples/escape.md', 'Markdown symlink escapes collection'],
    ['examples/guide.md:1:', 'path escapes allowed root'],
  );
});

test('rejects external source directory symlinks and reports errors in real examples', () => {
  writeAt(repo, 'external-source/SKILL.md', '# Hidden entrypoint\n');
  writeAt(repo, 'external-source/broken.md', '[Missing](missing.md)\n');
  write('examples/guide.md', '[Missing](missing.md)\n');
  symlinkSync(join(repo, 'external-source'), join(collection, 'examples/external'), 'dir');
  validate(
    ['examples/external:', 'source directory symlink is not allowed'],
    ['examples/guide.md:1:', 'local target does not exist'],
  );
});

test('rejects internal directory aliases without hiding real entrypoints', () => {
  write('examples/source/SKILL.md', '# Extra entrypoint\n');
  symlinkSync(join(collection, 'examples/source'), join(collection, 'examples/alias'), 'dir');
  validate(
    ['examples/alias:', 'source directory symlink is not allowed'],
    ['collection entrypoints: unexpected examples/source/SKILL.md'],
  );
});

test('rejects directory symlink cycles', () => {
  const examples = join(collection, 'examples');
  mkdirSync(examples);
  symlinkSync(examples, join(examples, 'cycle'), 'dir');
  validate(['examples/cycle:', 'source directory symlink is not allowed']);
});

test('prunes symlinked node_modules directories', () => {
  writeAt(repo, 'installed-dependencies/SKILL.md', '# Dependency entrypoint\n');
  writeAt(repo, 'installed-dependencies/broken.md', '[Missing](missing.md)\n');
  const examples = join(collection, 'examples');
  mkdirSync(examples);
  symlinkSync(join(repo, 'installed-dependencies'), join(examples, 'node_modules'), 'dir');
  expectNoDependencyDocuments(validate());
});

test('ignores links and headings in fences but diagnoses an unclosed fence', () => {
  write(
    'examples/guide.md',
    '# Real heading\n```md\n# Code heading\n[Ignored](missing.md)\n```\n[Real](#real-heading)\n',
  );
  validate();
  write('examples/links.md', '[Missing](guide.md#code-heading)\n');
  validate(['examples/links.md:1:', 'unresolved fragment', 'code-heading']);
  unlinkSync(join(collection, 'examples/links.md'));
  write('examples/guide.md', '# Real heading\n~~~md\n[Ignored](missing.md)\n');
  validate(['examples/guide.md:2:', 'unclosed', 'fence']);
});

test('accepts YAML block scalars and a string-to-string Agent Skills metadata map', () => {
  writeMaster(
    'name: ax-skills\ndescription: >-\n  Use this collection to build Ax programs.\n' +
      '  Start with the reference for your topic.\ncompatibility: |-\n  Requires the Ax package.\n' +
      'metadata:\n  author: "Ax team"\n  version: "25.4.13"\n',
  );
  validate();
});

test('rejects duplicate YAML keys and unsafe YAML tags', () => {
  for (const metadata of [
    `${validMetadata}description: Overwritten description.\n`,
    `${validMetadata}metadata:\n  author: first\n  author: second\n`,
    `${validMetadata}metadata:\n  author: !untrusted "Ax team"\n`,
  ]) {
    writeMaster(metadata);
    validate(['SKILL.md:', 'invalid frontmatter']);
  }
});

test('rejects Agent Skills metadata maps with non-string values', () => {
  writeMaster(`${validMetadata}metadata:\n  version: 25\n`);
  validate(['SKILL.md:', 'metadata must map string keys to string values']);
});

test('rejects invalid Agent Skills names and names that do not match the directory', () => {
  for (const name of ['Ax-Skills', '-ax-skills', 'ax--skills', 'a'.repeat(65)]) {
    writeMaster(`name: ${name}\ndescription: Collection fixture.\n`);
    validate(['SKILL.md: name must be']);
  }
  writeMaster('name: other-skill\ndescription: Collection fixture.\n');
  validate(['SKILL.md: name', 'must match directory']);
});

test('rejects missing, non-string, blank, and oversized descriptions', () => {
  for (const description of [
    '',
    'description: true\n',
    'description: " "\n',
    `description: ${'a'.repeat(1025)}\n`,
  ]) {
    writeMaster(`name: ax-skills\n${description}`);
    validate(['SKILL.md: description must be a nonempty string', '1024']);
  }
});

test('rejects non-string, blank, and oversized compatibility metadata', () => {
  for (const value of ['false', '" "', 'a'.repeat(501)]) {
    writeMaster(`${validMetadata}compatibility: ${value}\n`);
    validate(['SKILL.md: compatibility must be a nonempty string', '500']);
  }
});
