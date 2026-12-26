import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

export const SHADEZEC_VAULT_V2 = '0xd0bE5D6d19A66b0d7594E6aF6FFE6AeBF921AD0F';
export const CHAIN_ID = 97;
export const LIVE_DOMAIN = `eip155:${CHAIN_ID}:${SHADEZEC_VAULT_V2.toLowerCase()}`;
export const MEMO_LIMIT = 512;
export const WEI_PER_ZAT = 12_800_000_000n; // Demo quote: 1.28 BNB/ZEC, not an oracle.
// The published test-vector receiver used in app V2 demo receipts. Never fund it.
const DEMO_RECEIVER = 'u1ay3aawlldjrmxqnjf5medr5ma6p3acnet464ht8lmwplq5cd3ugytcmlf96rrmtgwldc75x94qn4n8pgen36y8tywlq6yjk7lkf3fa8wzjrav8z2xpxqnrnmjxh8tmz6jhfh425t7f3vy6p4pd3zmqayq49efl2c4xydc0gszg660q9p';
const MAX_ZATS = 2_100_000_000_000_000n;
const UINT256_LIMIT = 1n << 256n;
const ZERO_WORD = `0x${'0'.repeat(64)}`;

export type Bytes32 = `0x${string}`;
export type QuoteDirection = 'ZEC_TO_BNB' | 'BNB_TO_ZEC';

export function solverBond(valueWei: bigint): bigint {
  if (typeof valueWei !== 'bigint' || valueWei <= 0n || valueWei >= UINT256_LIMIT) {
    throw new RangeError('Escrow must be a positive uint256 bigint in wei.');
  }
  return valueWei / 10n || 1n;
}

/** Matches the app's fixed demo quote. Reverse quotes round down to whole zats. */
export function quote(amount: string, direction: QuoteDirection = 'ZEC_TO_BNB') {
  if (direction !== 'ZEC_TO_BNB' && direction !== 'BNB_TO_ZEC') throw new TypeError('Invalid quote direction.');
  const reverse = direction === 'BNB_TO_ZEC';
  const decimals = reverse ? 18 : 8;
  const match = typeof amount === 'string' && /^(\d{1,78})(?:\.(\d+))?$/.exec(amount.trim());
  const fraction = match ? match[2] ?? '' : '';
  if (!match || fraction.length > decimals) throw new TypeError(`Expected a decimal string with up to ${decimals} decimal places.`);
  const atomic = BigInt(match[1] + fraction.padEnd(decimals, '0'));
  const amountZats = reverse ? atomic / WEI_PER_ZAT : atomic;
  if (amountZats <= 0n || amountZats > MAX_ZATS) throw new RangeError('Quoted ZEC amount is out of range.');
  const valueWei = reverse ? atomic : atomic * WEI_PER_ZAT;
  return { valueWei, amountZats, solverBondWei: solverBond(valueWei) };
}

function isWord(value: unknown): value is Bytes32 {
  return typeof value === 'string' && value.length === 66 && /^0x[\da-f]{64}$/.test(value.toLowerCase());
}

function wordBytes(value: string): Buffer {
  if (!isWord(value)) throw new TypeError('Expected a 32-byte, 0x-prefixed hex string.');
  return Buffer.from(value.slice(2), 'hex');
}

function sha256(data: Uint8Array | string): Bytes32 {
  return `0x${createHash('sha256').update(data).digest('hex')}`;
}

/** SHA-256 over 32 raw bytes (not hex text), compatible with the Solidity vault. */
export function hashlock(preimage: string): Bytes32 {
  return sha256(wordBytes(preimage));
}

/** Optional app-side derivation from an independent random 32-byte seed, not an Orchard nullifier. */
export function deriveNullifier(seed: string): Bytes32 {
  const digest = sha256(Buffer.concat([Buffer.from('ShadeZEC:nullifier:v2\0'), wordBytes(seed)]));
  if (!isNullifier(digest)) throw new RangeError('Derived a zero nullifier; use another seed.');
  return digest;
}

export function isNullifier(value: unknown): value is Bytes32 {
  return isWord(value) && value.toLowerCase() !== ZERO_WORD;
}

export function memoByteLength(memo: string): number {
  if (typeof memo !== 'string') throw new TypeError('Expected a memo string.');
  return Buffer.byteLength(memo, 'utf8');
}

export function isValidMemo(memo: unknown): memo is string {
  return typeof memo === 'string' && memoByteLength(memo) <= MEMO_LIMIT;
}

export interface AuditReceipt {
  version: 2;
  domain: string;
  amountZats: string;
  recipient: string;
  memo: string;
  salt: Bytes32;
  noteCommitment: Bytes32;
  viewingKey: Bytes32; // The app's demo disclosure token, not a real wallet viewing key.
  hashlock: Bytes32;
  swapId: string;
  auditCommitment: Bytes32;
}

export interface ClaimedSwapAnchor {
  domain: string;
  id: string | bigint;
  status: 'claimed';
  hashlock: string;
  noteCommitment: string;
  auditCommitment: string;
}

const receiptKeys = [
  'version', 'domain', 'amountZats', 'recipient', 'memo', 'salt',
  'noteCommitment', 'viewingKey', 'hashlock', 'swapId', 'auditCommitment',
] as const satisfies readonly (keyof AuditReceipt)[];

/** Checks the exact JSON shape and value ranges of app-generated V2 demo receipts. */
export function isAuditReceipt(value: unknown): value is AuditReceipt {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  if (Object.keys(r).length !== receiptKeys.length || !receiptKeys.every(key => Object.hasOwn(r, key))) return false;
  return r.version === 2
    && typeof r.domain === 'string' && (r.domain === LIVE_DOMAIN || /^sandbox:0x[\da-f]{32}$/.test(r.domain))
    && typeof r.swapId === 'string' && /^(0|[1-9]\d{0,77})$/.test(r.swapId) && BigInt(r.swapId) < UINT256_LIMIT
    && typeof r.amountZats === 'string' && /^[1-9]\d{0,15}$/.test(r.amountZats) && BigInt(r.amountZats) <= MAX_ZATS
    && r.recipient === DEMO_RECEIVER && isValidMemo(r.memo)
    && [r.salt, r.viewingKey, r.noteCommitment, r.hashlock, r.auditCommitment].every(isWord);
}

/** Recompute both commitments and compare with an independently trusted claimed swap. */
export function verifyAuditReceipt(value: unknown, anchor: ClaimedSwapAnchor): boolean {
  if (!isAuditReceipt(value) || anchor?.status !== 'claimed'
    || (typeof anchor.id !== 'string' && typeof anchor.id !== 'bigint')) return false;
  const r = value;
  if (r.domain !== anchor.domain || r.swapId !== String(anchor.id)
    || r.hashlock !== anchor.hashlock || r.noteCommitment !== anchor.noteCommitment
    || r.auditCommitment !== anchor.auditCommitment) return false;
  const note = JSON.stringify(['ShadeZEC:demo-note:v2', r.domain, r.amountZats, r.recipient, r.memo, r.salt]);
  const audit = JSON.stringify(['ShadeZEC:audit:v2', r.domain, r.amountZats, r.recipient, r.memo, r.salt,
    r.noteCommitment, r.viewingKey, r.hashlock]);
  return sha256(note) === r.noteCommitment && sha256(audit) === r.auditCommitment;
}
