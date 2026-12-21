export const ABI = {
  open: {
    signature: 'openSwap(bytes32,bytes32,uint64,address)',
    selector: 'a3d3d81c',
  },
  claim: {
    signature: 'claimSwap(uint256,bytes32,bytes32)',
    selector: '82e010a7',
  },
  refund: { signature: 'refundSwap(uint256)', selector: '6463d7bd' },
};

const UINT256_MAX = 2n ** 256n - 1n;
const ZERO_ADDRESS = '0x' + '0'.repeat(40);
const ZERO_WORD = '0x' + '0'.repeat(64);
export const DEMO_MAKER = '0x' + '11'.repeat(20);
export const DEMO_COUNTERPARTY = '0x' + '22'.repeat(20);
export const isAddress = (s) =>
  typeof s === 'string' && /^0x[0-9a-f]{40}$/i.test(s);
export const isWord = (s) =>
  typeof s === 'string' && /^0x[0-9a-f]{64}$/i.test(s);
const hex = (bytes) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export const memoByteLength = (memo) => new TextEncoder().encode(memo).length;

function webCrypto() {
  if (!globalThis.crypto?.subtle)
    throw new Error('Web Crypto requires HTTPS or localhost.');
  return globalThis.crypto;
}

async function sha256(bytes) {
  return (
    '0x' +
    hex(new Uint8Array(await webCrypto().subtle.digest('SHA-256', bytes)))
  );
}

export async function hashPreimage(preimage) {
  if (!isWord(preimage))
    throw new Error('Use 0x followed by exactly 64 hex characters.');
  return sha256(
    Uint8Array.from(preimage.slice(2).match(/../g), (b) => parseInt(b, 16)),
  );
}

export function parseAmount(value, decimals) {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match || (match[2]?.length ?? 0) > decimals) {
    throw new Error(
      `Enter a positive decimal amount with at most ${decimals} decimal places.`,
    );
  }
  const units = BigInt(match[1] + (match[2] ?? '').padEnd(decimals, '0'));
  if (units === 0n || units > UINT256_MAX)
    throw new Error('Amount is out of range.');
  return units;
}

const randomWord = () =>
  '0x' + hex(webCrypto().getRandomValues(new Uint8Array(32)));

export async function generateNote(amount, memo) {
  const zatoshis = parseAmount(amount, 8);
  if (zatoshis > 2_100_000_000_000_000n)
    throw new Error('ZEC amount is out of range.');
  if (memoByteLength(memo) > 512)
    throw new Error('Use at most 512 UTF-8 bytes for the memo.');
  // Intentionally invalid ZIP 316 address; it must never receive funds.
  const mockAddress = `u1demo-${randomWord().slice(2)}`;
  const commitmentInput = JSON.stringify([
    'ShadeZEC:demo-note:v1',
    randomWord(),
    zatoshis.toString(),
    mockAddress,
    memo,
  ]);
  return {
    mockAddress,
    commitment: await sha256(new TextEncoder().encode(commitmentInput)),
  };
}

export async function generateHtlc() {
  const preimage = randomWord();
  let nullifier;
  do {
    nullifier = randomWord();
  } while (nullifier === ZERO_WORD);
  return { preimage, hashlock: await hashPreimage(preimage), nullifier };
}

function bytes32(s) {
  if (!isWord(s)) throw new Error('Expected a bytes32 hex value.');
  return s.slice(2).toLowerCase();
}

function uint256(n) {
  if (typeof n === 'number' && !Number.isSafeInteger(n))
    throw new Error('Unsafe integer.');
  const b = BigInt(n);
  if (b < 0n || b > UINT256_MAX) throw new Error('Expected a uint256.');
  return b.toString(16).padStart(64, '0');
}

export function openCalldata(hashlock, commitment, expiry, counterparty) {
  if (!isAddress(counterparty))
    throw new Error('Enter a valid 20-byte BNB address.');
  if (!Number.isSafeInteger(expiry) && typeof expiry !== 'bigint')
    throw new Error('Expected an integer timelock.');
  if (BigInt(expiry) < 0n || BigInt(expiry) >= 2n ** 64n)
    throw new Error('Expected a uint64 timelock.');
  return (
    '0x' +
    ABI.open.selector +
    bytes32(hashlock) +
    bytes32(commitment) +
    uint256(expiry) +
    counterparty.slice(2).toLowerCase().padStart(64, '0')
  );
}

export function claimCalldata(id, preimage, nullifier) {
  return (
    '0x' +
    ABI.claim.selector +
    uint256(id) +
    bytes32(preimage) +
    bytes32(nullifier)
  );
}

export function refundCalldata(id) {
  return '0x' + ABI.refund.selector + uint256(id);
}

export function parseOpen({
  commitment,
  hashlock,
  counterparty,
  amount,
  minutes,
  now,
}) {
  if (!isWord(commitment) || commitment === ZERO_WORD)
    throw new Error('Generate the demo note commitment in step 01.');
  if (!isWord(hashlock) || hashlock === ZERO_WORD)
    throw new Error('Generate a hashlock in step 02.');
  if (
    !isAddress(counterparty) ||
    counterparty.toLowerCase() === ZERO_ADDRESS ||
    counterparty.toLowerCase() === DEMO_MAKER
  ) {
    throw new Error(
      'Enter a nonzero 20-byte counterparty address different from the demo maker.',
    );
  }
  if (!/^\d+$/.test(minutes) || Number(minutes) < 1 || Number(minutes) > 1440) {
    throw new Error('Set a timelock from 1 to 1,440 whole minutes.');
  }
  return {
    commitment,
    hashlock,
    counterparty: counterparty.toLowerCase(),
    amount: amount.trim(),
    value: parseAmount(amount, 18),
    expiry: now + Number(minutes) * 60,
  };
}

export function openSwap(id, terms) {
  return { ...terms, id, status: 'open' };
}

export async function claimSwap(swap, preimage, nullifier, used, now) {
  if (swap?.status !== 'open')
    throw new Error('Only an open swap can be claimed.');
  if (now >= swap.expiry)
    throw new Error('Timelock expired. Only a refund is available.');
  if (!isWord(nullifier) || nullifier.toLowerCase() === ZERO_WORD)
    throw new Error('A nonzero bytes32 nullifier is required.');
  const normalized = nullifier.toLowerCase();
  if (used.has(normalized))
    throw new Error('This nullifier has already been used in this session.');
  if ((await hashPreimage(preimage)) !== swap.hashlock)
    throw new Error('SHA-256(preimage) does not match the locked hash.');
  return {
    ...swap,
    status: 'claimed',
    recipient: swap.counterparty,
    revealed: preimage.toLowerCase(),
    nullifier: normalized,
  };
}

export function refundSwap(swap, now) {
  if (swap?.status !== 'open')
    throw new Error('Only an open swap can be refunded.');
  if (now < swap.expiry)
    throw new Error('Advance the demo clock to the timelock first.');
  return { ...swap, status: 'refunded', recipient: DEMO_MAKER };
}
