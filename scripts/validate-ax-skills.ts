import { Buffer } from 'node:buffer';
import {
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { isIPv6 } from 'node:net';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { inspect, parseArgs } from 'node:util';
import {
  decodeHtml,
  frontmatter,
  hasOldSkillPath,
  headingIds,
  isOldSkillName,
  markdownLinks,
  originalLoadingInstruction,
  proseLines,
} from './skill-markdown.ts';
import {
  AUTHORED_REFERENCES,
  countSourceLines,
  DESTINATIONS,
  decodeUtf8,
  masterVersion,
  parseJsonObject,
  SOURCE_ROOT,
  type SourceManifest,
  sha256,
  splitDocumentLines,
  validateManifest,
} from './source-manifest.ts';

const GENERATED_DIRECTORIES: Readonly<Record<string, true>> = {
  node_modules: true,
  '.git': true,
  '.venv': true,
  venv: true,
  __pycache__: true,
  '.pytest_cache': true,
  '.mypy_cache': true,
  '.ruff_cache': true,
  '.cache': true,
  '.tox': true,
  '.nox': true,
  dist: true,
  build: true,
};
const MASTER = 'SKILL.md';
const MANIFEST_PATH = 'assets/source-manifest.json';
const OFFICIAL_MASTER = `${SOURCE_ROOT}/${MASTER}`;
const EXPECTED_SOURCES = new Set(
  Object.keys(DESTINATIONS).map((source) => `${SOURCE_ROOT}/${source}`),
);
const EXPECTED_REFERENCES = new Set([
  ...Object.values(DESTINATIONS).flat(),
  ...AUTHORED_REFERENCES,
]);
EXPECTED_REFERENCES.delete(MASTER);

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function pathUnavailable(error: unknown): boolean {
  return ['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '');
}

function stat(path: string, follow = true) {
  try {
    return (follow ? statSync : lstatSync)(path, { throwIfNoEntry: false });
  } catch (error) {
    if (!pathUnavailable(error)) throw error;
    return undefined;
  }
}

function canonicalRoot(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    if (!pathUnavailable(error)) throw error;
    return resolve(path);
  }
}

function contains(root: string, path: string): boolean {
  const tail = relative(root, path);
  return tail !== '..' && !tail.startsWith(`..${sep}`) && !isAbsolute(tail);
}

function posixRelative(root: string, path: string): string {
  return relative(root, path).split(sep).join('/');
}

function entries(path: string) {
  return readdirSync(path, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
}

// Resolve one component at a time: normalizing `link/..` before inspecting
// the symlink can turn an escaping or missing link into a different local file.
// null means escape; undefined means missing, dangling, or not a regular file.
function confinedFile(root: string, base: string, target: string): string | null | undefined {
  if (!contains(root, resolve(base, target))) return null;
  let directory = base;
  const pending = target.split('/').reverse();
  let followed = 0;
  while (pending.length) {
    const part = pending.pop();
    if (!part || part === '.') continue;
    const path = join(directory, part);
    if (!contains(root, path)) return null;
    if (part === '..') {
      directory = path;
      continue;
    }
    const entry = stat(path, false);
    if (entry?.isSymbolicLink()) {
      if (++followed > 40) return undefined;
      let destination = readlinkSync(path);
      if (isAbsolute(destination)) {
        // An absolute symlink may start from the collection root, not elsewhere.
        if (destination === root) {
          directory = root;
          continue;
        }
        const prefix = root.endsWith(sep) ? root : root + sep;
        if (!destination.startsWith(prefix)) return null;
        directory = root;
        destination = destination.slice(prefix.length);
      }
      pending.push(...destination.split(sep).reverse());
    } else if (entry?.isDirectory()) {
      directory = path;
    } else {
      return entry?.isFile() && pending.length === 0 ? path : undefined;
    }
  }
  return undefined;
}

function percentDecode(text: string): string {
  return text.replace(/(?:%[a-f0-9]{2})+/gi, (escapes) =>
    Buffer.from(escapes.replaceAll('%', ''), 'hex').toString('utf8'),
  );
}

function authorityError(authority: string): string | undefined {
  if (authority.includes('[') || authority.includes(']')) {
    const host = authority.slice(authority.lastIndexOf('@') + 1);
    const address = /^\[([^\]]+)\](?::[^[\]]*)?$/.exec(host)?.[1];
    if (!address || (!isIPv6(address) && !/^v[\da-f]+\..+$/i.test(address)))
      return 'invalid bracketed host';
  }
  if (/[:/?#@]/.test(authority.replace(/[:/?#@]/g, '').normalize('NFKC')))
    return 'invalid authority';
  return undefined;
}

const UPSTREAM_SKILL_URL =
  /https?:\/\/(?:(?:axllm\.dev|ax-llm\.github\.io)\/(?:[^\s<>)]*\/)?(?:skills|\.well-known\/agent-skills)|(?:github\.com|raw\.githubusercontent\.com)\/ax-llm\/ax\/[^\s<>)]*\/skills)(?=\/|[?#\s<>)]|$)/i;

function overLimit(text: string, limit: number): boolean {
  if (text.length <= limit) return false;
  let count = 0;
  for (const _ of text) if (++count > limit) return true;
  return false;
}

export class Validator {
  readonly repo: string;
  readonly collection: string;
  readonly errors: string[] = [];
  readonly documents = new Map<string, readonly string[]>();
  private readonly anchors = new Map<string, Set<string>>();
  private linkCount = 0;
  private sourceBytes = 0;
  private sourceLines = 0;
  private masterLines = 0;

  constructor(repo: string, collection: string) {
    this.repo = canonicalRoot(repo);
    this.collection = canonicalRoot(collection);
  }

  private compareSets(
    label: string,
    expected: ReadonlySet<string>,
    actual: ReadonlySet<string>,
  ): void {
    for (const path of [...expected].sort())
      if (!actual.has(path)) this.errors.push(`${label}: missing ${path}`);
    for (const path of [...actual].sort())
      if (!expected.has(path)) this.errors.push(`${label}: unexpected ${path}`);
  }

  private collectionInventory() {
    const skills = new Set<string>();
    const references = new Set<string>();
    const markdown: string[] = [];
    const visit = (directory: string, prefix: string) => {
      for (const entry of entries(directory)) {
        const path = join(directory, entry.name);
        const label = prefix + entry.name;
        let file = entry.isFile();
        if (entry.isDirectory() || entry.isSymbolicLink()) {
          if (Object.hasOwn(GENERATED_DIRECTORIES, entry.name)) continue;
          if (entry.isDirectory()) {
            visit(path, `${label}/`);
            continue;
          }
          try {
            const target = statSync(path, { throwIfNoEntry: false });
            if (target?.isDirectory()) {
              this.errors.push(`${label}: source directory symlink is not allowed`);
              continue;
            }
            file = target?.isFile() ?? false;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ELOOP') {
              this.errors.push(`${label}: source directory symlink is not allowed`);
              continue;
            }
            if (!pathUnavailable(error)) throw error;
          }
        }
        if (file) {
          if (entry.name === MASTER) skills.add(label);
          if (label.startsWith('references/')) references.add(label);
        }
        if (extname(entry.name) === '.md') markdown.push(label);
      }
    };
    visit(this.collection, '');
    return { skills, references, markdown: markdown.sort() };
  }

  private originalInventory(): Set<string> {
    const files = new Set<string>();
    const sourceRoot = join(this.repo, SOURCE_ROOT);
    for (let path = sourceRoot; path !== this.repo; path = dirname(path)) {
      if (stat(path, false)?.isSymbolicLink()) {
        this.errors.push('original source root and its ancestors must not be symlinks');
        return files;
      }
    }
    const visit = (directory: string, prefix: string) => {
      for (const entry of entries(directory)) {
        const label = `${prefix}/${entry.name}`;
        if (entry.isSymbolicLink()) {
          this.errors.push(`original source inventory: symlink is not allowed: ${label}`);
        } else if (entry.isFile()) {
          files.add(label);
        } else if (entry.isDirectory()) {
          if (label !== `${SOURCE_ROOT}/references`)
            this.errors.push(`original source inventory: unexpected directory ${label}`);
          visit(join(directory, entry.name), label);
        } else {
          this.errors.push(`original source inventory: unsupported file type ${label}`);
        }
      }
    };
    if (stat(sourceRoot, false)?.isDirectory()) visit(sourceRoot, SOURCE_ROOT);
    return files;
  }

  private file(
    target: string,
    context: string,
    missing: string,
    base = this.collection,
  ): string | undefined {
    if (!target || /[\\\0]/.test(target)) {
      this.errors.push(`${context}: expected a nonempty POSIX relative path`);
      return undefined;
    }
    if (target.startsWith('/') || isAbsolute(target)) {
      this.errors.push(`${context}: absolute path is not allowed: ${target}`);
      return undefined;
    }
    const path = confinedFile(this.collection, base, target);
    if (path === null) this.errors.push(`${context}: path escapes allowed root: ${target}`);
    else if (!path) this.errors.push(`${context}: ${missing}`);
    return path ?? undefined;
  }

  private manifest(): SourceManifest | undefined {
    const label = join(this.collection, MANIFEST_PATH);
    const path = this.file(
      MANIFEST_PATH,
      label,
      'cannot read JSON: file does not exist or is not a file',
    );
    if (!path) return undefined;
    let data: Record<string, unknown>;
    try {
      data = parseJsonObject(readFileSync(path), 'source manifest');
    } catch (error) {
      this.errors.push(`${label}: cannot read JSON: ${message(error)}`);
      return undefined;
    }
    try {
      return validateManifest(data);
    } catch (error) {
      this.errors.push(message(error));
      return undefined;
    }
  }

  private checkSources(manifest: SourceManifest | undefined): void {
    const originals = this.originalInventory();
    if (manifest) {
      const checkedDestinations = new Set<string>();
      for (const [index, entry] of manifest.sources.entries()) {
        const label = `source manifest entry ${index + 1}`;
        for (const destination of entry.destinations) {
          if (checkedDestinations.has(destination)) continue;
          this.file(destination, label, `missing destination ${destination}`);
          checkedDestinations.add(destination);
        }
        const source = entry.source;
        if (!originals.has(source)) continue;
        let bytes: Buffer;
        try {
          bytes = readFileSync(join(this.repo, source));
        } catch (error) {
          this.errors.push(`${source}: cannot read original: ${message(error)}`);
          continue;
        }
        const actual = {
          sha256: sha256(bytes),
          original_bytes: bytes.length,
          original_lines: countSourceLines(bytes),
        };
        this.sourceBytes += actual.original_bytes;
        this.sourceLines += actual.original_lines;
        for (const field of ['sha256', 'original_bytes', 'original_lines'] as const) {
          if (entry[field] !== actual[field]) {
            this.errors.push(
              `${source}: source preservation mismatch for ${field}: expected ${inspect(entry[field])}, got ${inspect(actual[field])}`,
            );
          }
        }
        if (source === OFFICIAL_MASTER) {
          try {
            if (masterVersion(bytes) !== manifest.upstream.version) {
              this.errors.push(
                'source manifest upstream version differs from the official master version',
              );
            }
          } catch (error) {
            this.errors.push(`official master has invalid frontmatter: ${message(error)}`);
          }
        }
      }
    }
    this.compareSets('original source inventory', EXPECTED_SOURCES, originals);
  }

  private master(lines: readonly string[]): number {
    this.masterLines = lines.length;
    if (lines.length >= 500)
      this.errors.push(`SKILL.md: must be under 500 lines, got ${lines.length}`);
    let metadata: Record<string, unknown>;
    let start: number;
    try {
      ({ metadata, start } = frontmatter(lines));
    } catch (error) {
      this.errors.push(`SKILL.md: invalid frontmatter: ${message(error)}`);
      return 0;
    }
    const directory = basename(this.collection);
    const name = metadata.name;
    if (typeof name !== 'string' || name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
      this.errors.push(
        'SKILL.md: name must be 1–64 lowercase alphanumeric/hyphen characters, without edge or consecutive hyphens',
      );
    } else if (name !== directory) {
      this.errors.push(
        `SKILL.md: name ${inspect(name)} must match directory ${inspect(directory)}`,
      );
    }
    for (const [field, limit] of [
      ['description', 1024],
      ['compatibility', 500],
    ] as const) {
      if (field === 'compatibility' && !Object.hasOwn(metadata, field)) continue;
      const value = metadata[field];
      if (typeof value !== 'string' || !value.trim() || overLimit(value, limit)) {
        this.errors.push(
          `SKILL.md: ${field} must be a nonempty string of at most ${limit} characters`,
        );
      }
    }
    for (const field of ['license', 'allowed-tools']) {
      if (Object.hasOwn(metadata, field) && typeof metadata[field] !== 'string') {
        this.errors.push(`SKILL.md: ${field} must be a string`);
      }
    }
    if (Object.hasOwn(metadata, 'metadata')) {
      const value = metadata.metadata;
      if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.values(value).some((item) => typeof item !== 'string')
      ) {
        this.errors.push('SKILL.md: metadata must map string keys to string values');
      }
    }
    return start;
  }

  private loadDocuments(labels: readonly string[]) {
    const documents = new Map<string, { path: string; prose: string[] }>();
    for (const label of labels) {
      const path = confinedFile(this.collection, this.collection, label);
      if (path === null) {
        this.errors.push(`${label}: Markdown symlink escapes collection`);
        continue;
      }
      if (!path) {
        this.errors.push(`${label}: cannot read Markdown: file does not exist or is not a file`);
        continue;
      }
      let lines = this.documents.get(path);
      if (!lines) {
        try {
          lines = splitDocumentLines(decodeUtf8(readFileSync(path)));
          this.documents.set(path, lines);
        } catch (error) {
          this.errors.push(`${label}: cannot read Markdown: ${message(error)}`);
          continue;
        }
      }
      let start = 0;
      if (label === MASTER) start = this.master(lines);
      else if (label.startsWith('references/') && lines[0] === '---') {
        this.errors.push(`${label}: reference must not contain YAML frontmatter`);
      }
      const prose = proseLines(start ? [...lines].fill('', 0, start) : lines, label, this.errors);
      documents.set(label, { path, prose });
      if (label === posixRelative(this.collection, path) || !this.anchors.has(path)) {
        this.anchors.set(path, headingIds(prose));
      }
      // README may describe historical provenance, not loading routes.
      if (basename(label).toLowerCase() !== 'readme.md') {
        for (const [index, line] of prose.entries()) {
          if (originalLoadingInstruction(line)) {
            this.errors.push(
              `${label}:${index + 1}: stale original installed-skill link or loading instruction`,
            );
          }
        }
      }
    }
    return documents;
  }

  private checkLinks(
    documents: ReadonlyMap<string, { path: string; prose: readonly string[] }>,
  ): number {
    const direct = new Set<string>();
    for (const [label, { path, prose }] of documents) {
      for (const [index, line] of prose.entries()) {
        if (UPSTREAM_SKILL_URL.test(decodeHtml(line)))
          this.errors.push(
            `${label}:${index + 1}: use a local guide instead of an upstream skill URL`,
          );
      }
      const base = dirname(join(this.collection, label));
      for (const { target, line } of markdownLinks(prose, label, this.errors)) {
        this.linkCount++;
        const context = `${label}:${line}: link ${inspect(target)}`;
        // Split before decoding so encoded delimiters remain part of the path.
        // A WHATWG URL would also normalize traversal and backslashes here.
        // biome-ignore lint/suspicious/noControlCharactersInRegex: Strip leading C0 controls as URL parsers do.
        const href = decodeHtml(target).replace(/^[\x00-\x20]+|[\t\r\n]/g, '');
        const [, scheme, authority, pathname = '', fragment = ''] =
          /^(?:([a-z][a-z\d+.-]*):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?[^#]*)?(?:#([\s\S]*))?$/i.exec(
            href,
          ) as RegExpExecArray;
        if (authority) {
          const error = authorityError(authority);
          if (error) {
            this.errors.push(`${context}: malformed URL: ${error}`);
            continue;
          }
        }
        if (scheme || authority) {
          if (scheme?.toLowerCase() === 'skill' && authority && isOldSkillName(authority)) {
            this.errors.push(`${context}: stale original installed-skill link`);
          }
          continue;
        }
        const local = percentDecode(pathname);
        if (hasOldSkillPath(local)) {
          this.errors.push(`${context}: stale original installed-skill link`);
          continue;
        }
        const resolved = local
          ? this.file(local, context, 'local target does not exist or is not a file', base)
          : path;
        if (!resolved) continue;
        if (fragment) {
          const anchor = percentDecode(fragment);
          if (!this.anchors.get(resolved)?.has(anchor)) {
            this.errors.push(`${context}: unresolved fragment ${inspect(anchor)}`);
            continue;
          }
        }
        if (label === MASTER) direct.add(posixRelative(this.collection, resolved));
      }
    }
    let linked = 0;
    for (const destination of [...EXPECTED_REFERENCES].sort()) {
      if (direct.has(destination)) linked++;
      else
        this.errors.push(`SKILL.md: manifest destination is not directly linked: ${destination}`);
    }
    return linked;
  }

  run(): number {
    let linked = 0;
    if (!stat(this.collection)?.isDirectory()) {
      this.errors.push(`collection directory does not exist: ${this.collection}`);
    } else {
      const { skills, references, markdown } = this.collectionInventory();
      this.compareSets('collection entrypoints', new Set([MASTER]), skills);
      this.checkSources(this.manifest());
      this.compareSets('reference inventory', EXPECTED_REFERENCES, references);
      for (const destination of AUTHORED_REFERENCES) {
        this.file(destination, 'authored reference', `missing destination ${destination}`);
      }
      linked = this.checkLinks(this.loadDocuments(markdown));
    }
    if (this.errors.length) {
      for (const error of this.errors) console.error(`ERROR: ${error}`);
      console.error(
        `Structural validation failed: ${this.errors.length} error(s); ${this.documents.size} Markdown files, ${this.linkCount} links checked.`,
      );
      return 1;
    }
    console.log(
      `Structural validation passed: ${EXPECTED_SOURCES.size} preserved sources, ${EXPECTED_REFERENCES.size} references, ${linked} directly linked references, ${this.documents.size} Markdown files, ${this.linkCount} links, ${this.masterLines} master lines.`,
    );
    console.log(
      `Original inventory: ${this.sourceBytes} bytes, ${this.sourceLines} lines (bytes.splitlines counts).`,
    );
    console.log(
      'Semantic coverage is not tested; it requires the separate orchestrator judge_batch audit.',
    );
    return 0;
  }
}

const USAGE = `Usage: bun scripts/validate-ax-skills.ts [--repo PATH] [--collection PATH]

Validate collection structure and immutable source provenance.
  --repo PATH         Repository containing the preserved original sources.
  --collection PATH   Collection path, relative to --repo unless absolute.
  -h, --help          Show this help.`;

export function main(argv = process.argv.slice(2)): number {
  let options: { repo?: string; collection?: string; help?: boolean };
  try {
    options = parseArgs({
      args: argv,
      options: {
        repo: { type: 'string' },
        collection: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    }).values;
  } catch (error) {
    console.error(`${USAGE}\nERROR: ${message(error)}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const repo = options.repo ?? resolve(import.meta.dir, '..');
  const collection = resolve(repo, options.collection ?? 'skills/ax-skills');
  try {
    return new Validator(repo, collection).run();
  } catch (error) {
    console.error(`ERROR: cannot complete structural validation: ${message(error)}`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = main();
