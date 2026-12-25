// SPDX-License-Identifier: LicenseRef-Orchestrum-Personal-Use-1.0
/**
 * Encoders and decoders for the two status-list formats the registry
 * publishes attestation acceptance in.
 *
 * - Token Status List, draft-ietf-oauth-status-list-21. §4.1: each entry is
 *   `bits` wide, entries are packed from the least significant bit of each
 *   byte, and the byte array is compressed with DEFLATE (RFC 1951) in the
 *   ZLIB format (RFC 1950). §4.2: `lst` is the base64url encoding of that.
 * - Bitstring Status List v1.0, W3C Recommendation. §2.2: `encodedList` is
 *   the multibase base64url (no padding, prefix `u`) encoding of the GZIP
 *   (RFC 1952) compressed bitstring, with index 0 at the left-most bit, and
 *   the uncompressed bitstring is at least 16 KB. §3.2: a list shorter than
 *   131,072 entries is refused.
 *
 * The bit orders are opposite. Nothing here converts one format into the
 * other: each encoder takes the statuses themselves, so a mistake in one
 * cannot propagate into the other.
 *
 * Every decoder throws rather than guessing. A caller deciding whether an
 * attestation is accepted must never read "not set" out of a list it could
 * not decode.
 */
import { promisify } from 'node:util';
import { deflate, deflateSync, gunzip, gunzipSync, gzip, gzipSync, inflate, inflateSync } from 'node:zlib';

const deflateAsync = promisify(deflate);
const inflateAsync = promisify(inflate);
const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/** draft-ietf-oauth-status-list-21 §7.1 status type values. */
export const TOKEN_STATUS = Object.freeze({ VALID: 0x00, INVALID: 0x01, SUSPENDED: 0x02 } as const);

/**
 * Entries in each acceptance list. Bitstring Status List §3.2 sets the
 * minimum at 131,072; a multiple of 8 so both byte arrays end on a byte
 * boundary (draft-ietf-oauth-status-list-21 §13.4).
 */
export const ACCEPTANCE_LIST_CAPACITY = 131_072;

/** Bitstring Status List v1.0 §3.2 `minimumNumberOfEntries`. */
export const BITSTRING_MIN_ENTRIES = 131_072;

/** draft-ietf-oauth-status-list-21 §4.1 step 1: the allowed widths. */
export type TokenStatusBits = 1 | 2 | 4 | 8;

const TOKEN_STATUS_BITS: readonly number[] = [1, 2, 4, 8];

/** Bitstring Status List v1.0 §2.2: multibase prefix for base64url, no padding. */
const MULTIBASE_BASE64URL = 'u';

/** Upper bound on an inflated list, so a hostile list cannot exhaust memory. */
const MAX_DECODED_BYTES = 16 * 1024 * 1024;

export class StatusListCodecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StatusListCodecError';
  }
}

export interface StatusEntry {
  idx: number;
  status: number;
}

function assertIndex(idx: number, size: number): void {
  if (!Number.isInteger(idx) || idx < 0 || idx >= size) {
    throw new StatusListCodecError(`index ${idx} is outside a list of ${size} entries`);
  }
}

function assertBits(bits: number): asserts bits is TokenStatusBits {
  if (!TOKEN_STATUS_BITS.includes(bits)) {
    throw new StatusListCodecError(`bits must be 1, 2, 4 or 8, not ${bits}`);
  }
}

function packTokenStatusBytes(
  entries: Iterable<StatusEntry>,
  options: { bits: TokenStatusBits; size: number },
): Buffer {
  const { bits, size } = options;
  assertBits(bits);
  if (!Number.isInteger(size) || size <= 0) throw new StatusListCodecError(`size must be a positive integer, not ${size}`);
  const perByte = 8 / bits;
  const bytes = Buffer.alloc(Math.ceil(size / perByte));
  const max = (1 << bits) - 1;
  for (const { idx, status } of entries) {
    assertIndex(idx, size);
    if (!Number.isInteger(status) || status < 0 || status > max) {
      throw new StatusListCodecError(`status ${status} does not fit in ${bits} bit(s)`);
    }
    const byte = Math.floor(idx / perByte);
    const shift = (idx % perByte) * bits;
    // §4.1 step 3: blocks are packed from the least significant bit.
    bytes[byte] = (bytes[byte]! & ~(max << shift)) | (status << shift);
  }
  return bytes;
}

function wrapDecodedTokenStatus(bits: TokenStatusBits, bytes: Buffer): DecodedTokenStatusList {
  const perByte = 8 / bits;
  const size = bytes.length * perByte;
  const max = (1 << bits) - 1;
  return {
    bits,
    size,
    statusAt(idx: number): number {
      assertIndex(idx, size);
      const byte = bytes[Math.floor(idx / perByte)]!;
      return (byte >> ((idx % perByte) * bits)) & max;
    },
  };
}

/**
 * Build `lst` (draft-ietf-oauth-status-list-21 §4.1, §4.2) for `size`
 * entries of `bits` each. Entries not given are 0x00 VALID (§13.3).
 */
export function encodeTokenStatusList(
  entries: Iterable<StatusEntry>,
  options: { bits: TokenStatusBits; size: number },
): string {
  const bytes = packTokenStatusBytes(entries, options);
  // §4.1 step 4: DEFLATE with the ZLIB format, highest compression level.
  return deflateSync(bytes, { level: 9 }).toString('base64url');
}

/** Async non-blocking variant of `encodeTokenStatusList` running zlib on libuv's thread pool. */
export async function encodeTokenStatusListAsync(
  entries: Iterable<StatusEntry>,
  options: { bits: TokenStatusBits; size: number },
): Promise<string> {
  const bytes = packTokenStatusBytes(entries, options);
  const compressed = await deflateAsync(bytes, { level: 9 });
  return compressed.toString('base64url');
}

export interface DecodedTokenStatusList {
  bits: TokenStatusBits;
  /** Number of entries the byte array holds. */
  size: number;
  /** §8.3 step 6: throws for an index out of bounds rather than answering. */
  statusAt(idx: number): number;
}

/** Read a §4.2 StatusList object. Throws on anything malformed. */
export function decodeTokenStatusList(statusList: { bits: number; lst: string }): DecodedTokenStatusList {
  const { bits, lst } = statusList;
  assertBits(bits);
  if (typeof lst !== 'string' || !/^[A-Za-z0-9_-]+$/.test(lst)) {
    throw new StatusListCodecError('lst must be a base64url string');
  }
  let bytes: Buffer;
  try {
    // §8.3 step 5: a decompressor compatible with DEFLATE and ZLIB.
    bytes = inflateSync(Buffer.from(lst, 'base64url'), { maxOutputLength: MAX_DECODED_BYTES });
  } catch (err) {
    throw new StatusListCodecError(`lst is not ZLIB data: ${(err as Error).message}`);
  }
  return wrapDecodedTokenStatus(bits, bytes);
}

/** Async non-blocking variant of `decodeTokenStatusList` running zlib on libuv's thread pool. */
export async function decodeTokenStatusListAsync(
  statusList: { bits: number; lst: string },
): Promise<DecodedTokenStatusList> {
  const { bits, lst } = statusList;
  assertBits(bits);
  if (typeof lst !== 'string' || !/^[A-Za-z0-9_-]+$/.test(lst)) {
    throw new StatusListCodecError('lst must be a base64url string');
  }
  let bytes: Buffer;
  try {
    bytes = await inflateAsync(Buffer.from(lst, 'base64url'), { maxOutputLength: MAX_DECODED_BYTES });
  } catch (err) {
    throw new StatusListCodecError(`lst is not ZLIB data: ${(err as Error).message}`);
  }
  return wrapDecodedTokenStatus(bits, bytes);
}

function packBitstringBytes(setIndices: Iterable<number>, length: number): Buffer {
  if (!Number.isInteger(length) || length < BITSTRING_MIN_ENTRIES || length % 8 !== 0) {
    throw new StatusListCodecError(
      `a bitstring status list holds a multiple of 8 and at least ${BITSTRING_MIN_ENTRIES} entries, not ${length}`,
    );
  }
  const bytes = Buffer.alloc(length / 8);
  for (const idx of setIndices) {
    assertIndex(idx, length);
    // §2.2: index 0 is the left-most (most significant) bit.
    bytes[idx >> 3] = bytes[idx >> 3]! | (0x80 >> (idx & 7));
  }
  return bytes;
}

function wrapDecodedBitstring(bytes: Buffer): DecodedBitstringStatusList {
  const length = bytes.length * 8;
  // §3.2 STATUS_LIST_LENGTH_ERROR
  if (length < BITSTRING_MIN_ENTRIES) {
    throw new StatusListCodecError(`status list holds ${length} entries, fewer than ${BITSTRING_MIN_ENTRIES}`);
  }
  return {
    length,
    isSet(idx: number): boolean {
      assertIndex(idx, length);
      return (bytes[idx >> 3]! & (0x80 >> (idx & 7))) !== 0;
    },
  };
}

/**
 * Build `encodedList` (Bitstring Status List v1.0 §2.2, §3.3) of `length`
 * one-bit entries with the given indices set.
 */
export function encodeBitstringStatusList(setIndices: Iterable<number>, length: number): string {
  const bytes = packBitstringBytes(setIndices, length);
  return MULTIBASE_BASE64URL + gzipSync(bytes, { level: 9 }).toString('base64url');
}

/** Async non-blocking variant of `encodeBitstringStatusList` running zlib on libuv's thread pool. */
export async function encodeBitstringStatusListAsync(setIndices: Iterable<number>, length: number): Promise<string> {
  const bytes = packBitstringBytes(setIndices, length);
  const compressed = await gzipAsync(bytes, { level: 9 });
  return MULTIBASE_BASE64URL + compressed.toString('base64url');
}

export interface DecodedBitstringStatusList {
  /** Number of one-bit entries. */
  length: number;
  /** §3.2: throws RANGE_ERROR-style for an index outside the list. */
  isSet(idx: number): boolean;
}

/** Read an `encodedList` (Bitstring Status List v1.0 §3.4). Throws on anything malformed. */
export function decodeBitstringStatusList(encodedList: string): DecodedBitstringStatusList {
  if (typeof encodedList !== 'string' || !encodedList.startsWith(MULTIBASE_BASE64URL)
      || !/^[A-Za-z0-9_-]+$/.test(encodedList.slice(1))) {
    throw new StatusListCodecError('encodedList must be multibase base64url (prefix "u", no padding)');
  }
  let bytes: Buffer;
  try {
    bytes = gunzipSync(Buffer.from(encodedList.slice(1), 'base64url'), { maxOutputLength: MAX_DECODED_BYTES });
  } catch (err) {
    throw new StatusListCodecError(`encodedList is not GZIP data: ${(err as Error).message}`);
  }
  return wrapDecodedBitstring(bytes);
}

/** Async non-blocking variant of `decodeBitstringStatusList` running zlib on libuv's thread pool. */
export async function decodeBitstringStatusListAsync(encodedList: string): Promise<DecodedBitstringStatusList> {
  if (typeof encodedList !== 'string' || !encodedList.startsWith(MULTIBASE_BASE64URL)
      || !/^[A-Za-z0-9_-]+$/.test(encodedList.slice(1))) {
    throw new StatusListCodecError('encodedList must be multibase base64url (prefix "u", no padding)');
  }
  let bytes: Buffer;
  try {
    bytes = await gunzipAsync(Buffer.from(encodedList.slice(1), 'base64url'), { maxOutputLength: MAX_DECODED_BYTES });
  } catch (err) {
    throw new StatusListCodecError(`encodedList is not GZIP data: ${(err as Error).message}`);
  }
  return wrapDecodedBitstring(bytes);
}
