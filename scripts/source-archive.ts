import { isUtf8 } from 'node:buffer';
import { gunzipSync } from 'node:zlib';
import {
  DESTINATIONS,
  MAX_MEMBER_BYTES,
  MAX_SOURCE_BYTES,
  masterVersion,
  sha256,
} from './source-manifest.ts';

export const MAX_DOWNLOAD_BYTES = 4 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;
const BLOCK_BYTES = 512;
const EXPECTED_MEMBERS = Object.keys(DESTINATIONS);

function allZero(bytes: Buffer, start = 0, end = bytes.length): boolean {
  for (let i = start; i < end; i++) {
    if (bytes[i] !== 0) return false;
  }
  return true;
}

function octalField(header: Buffer, start: number, end: number, label: string): number {
  let i = start;
  while (i < end && header[i] === 0x20) i++;
  const firstDigit = i;
  let value = 0;
  // The longest field read here is 12 octal digits, which fits exactly in a number.
  while (i < end) {
    const digit = header[i] - 0x30;
    if (digit < 0 || digit > 7) break;
    value = value * 8 + digit;
    i++;
  }
  if (i === firstDigit) throw new Error(`invalid tar ${label}`);
  while (i < end && (header[i] === 0 || header[i] === 0x20)) i++;
  if (i !== end) throw new Error(`invalid tar ${label}`);
  return value;
}

function verifyChecksum(header: Buffer): void {
  let checksum = 0;
  for (let i = 0; i < BLOCK_BYTES; i++) {
    checksum += i >= 148 && i < 156 ? 0x20 : header[i];
  }
  if (checksum !== octalField(header, 148, 156, 'header checksum')) {
    throw new Error('invalid tar header checksum');
  }
}

function memberName(header: Buffer): string {
  // The inventory fits in the name field. Do not interpret link names, prefixes or extensions.
  if (
    header.toString('latin1', 257, 265) !== 'ustar\x0000' ||
    !allZero(header, 157, 257) ||
    !allZero(header, 345)
  ) {
    throw new Error('archive member must use a plain ustar header without link names or prefixes');
  }
  const field = header.subarray(0, 100);
  const nul = field.indexOf(0);
  const name = nul < 0 ? field : field.subarray(0, nul);
  if ((nul >= 0 && !allZero(field, nul)) || !isUtf8(name)) {
    throw new Error('invalid tar member name: expected a NUL-padded UTF-8 path');
  }
  return name.toString('utf8');
}

function readTar(payload: Buffer): Map<string, Buffer> {
  const members = new Map<string, Buffer>();
  let sawReferences = false;
  let total = 0;
  let offset = 0;
  while (true) {
    const body = offset + BLOCK_BYTES;
    if (offset === payload.length) throw new Error('archive is missing its tar terminator');
    if (body > payload.length) throw new Error('truncated tar header');
    const header = payload.subarray(offset, body);
    if (allZero(header)) {
      if (body + BLOCK_BYTES > payload.length || !allZero(payload, body, body + BLOCK_BYTES)) {
        throw new Error('archive must end with two zero tar records');
      }
      if (!allZero(payload, body + BLOCK_BYTES))
        throw new Error('nonzero data after tar terminator');
      break;
    }
    verifyChecksum(header);
    const type = header[156];
    const directory = type === 0x35; // '5'
    if (!directory && type !== 0x30 && type !== 0) {
      throw new Error('archive member is not an ordinary file or the references directory');
    }
    const name = memberName(header);
    if (
      directory
        ? name !== 'references' && name !== 'references/'
        : !Object.hasOwn(DESTINATIONS, name)
    ) {
      throw new Error(`archive contains unexpected or unsafe path ${JSON.stringify(name)}`);
    }
    if (directory ? sawReferences : members.has(name)) {
      throw new Error(`archive contains duplicate member ${JSON.stringify(name)}`);
    }

    const size = octalField(header, 124, 136, 'member size');
    if (directory && size !== 0) throw new Error('references directory must have zero size');
    if (size > MAX_MEMBER_BYTES) throw new Error(`archive member exceeds size limit: ${name}`);
    const end = body + size;
    offset = body + Math.ceil(size / BLOCK_BYTES) * BLOCK_BYTES;
    if (end > payload.length) throw new Error(`archive member is truncated: ${name}`);
    if (offset > payload.length) throw new Error(`truncated tar member padding: ${name}`);
    if (!allZero(payload, end, offset)) throw new Error(`nonzero tar member padding: ${name}`);

    if (directory) {
      sawReferences = true;
    } else {
      total += size;
      if (total > MAX_SOURCE_BYTES) throw new Error('archive source payload exceeds size limit');
      const value = payload.subarray(body, end);
      if (!isUtf8(value)) throw new Error(`archive member is not valid UTF-8: ${name}`);
      if (name === 'SKILL.md') masterVersion(value);
      members.set(name, value);
    }
  }
  if (members.size !== EXPECTED_MEMBERS.length) {
    const missing = EXPECTED_MEMBERS.filter((name) => !members.has(name)).sort();
    throw new Error(`archive inventory mismatch: missing ${missing.join(', ')}`);
  }
  return members;
}

export function readArchive(content: Buffer, expectedSha256: string): Map<string, Buffer> {
  if (content.length > MAX_DOWNLOAD_BYTES)
    throw new Error('archive download exceeds the compressed size limit');
  if (
    typeof expectedSha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(expectedSha256) ||
    sha256(content) !== expectedSha256
  ) {
    throw new Error('archive SHA-256 does not match the skill index');
  }
  let payload: Buffer;
  try {
    payload = gunzipSync(content, { maxOutputLength: MAX_ARCHIVE_BYTES });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ERR_BUFFER_TOO_LARGE') {
      throw new Error('archive exceeds the decompressed size limit', { cause: error });
    }
    throw new Error('invalid source archive: gzip decompression failed', { cause: error });
  }
  return readTar(payload);
}
