import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEMO_COUNTERPARTY,
  DEMO_MAKER,
  claimCalldata,
  claimSwap,
  generateHtlc,
  generateNote,
  hashPreimage,
  isWord,
  openCalldata,
  openSwap,
  parseAmount,
  parseOpen,
  refundCalldata,
  refundSwap,
} from '../src/swap.js';

const zeros = '0x' + '00'.repeat(32);
const word = (n) => n.toString(16).padStart(64, '0');

test('SHA-256 hashes raw binary bytes; generated HTLC material is 32 bytes each', async () => {
  assert.equal(
    await hashPreimage(zeros),
    '0x66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925',
  );
  await assert.rejects(hashPreimage('0x12'), /64 hex/);
  const h = await generateHtlc();
  assert.ok([h.preimage, h.hashlock, h.nullifier].every(isWord));
  assert.equal(await hashPreimage(h.preimage), h.hashlock);
});

test('Demo note is salted, emits no raw memo and caps UTF-8 size', async () => {
  const a = await generateNote('0.1', 'private text');
  const b = await generateNote('0.1', 'private text');
  assert.match(a.mockAddress, /^u1demo-/);
  assert.ok(isWord(a.commitment));
  assert.notEqual(a.commitment, b.commitment);
  assert.deepEqual(Object.keys(a), ['mockAddress', 'commitment']);
  await assert.rejects(generateNote('0.1', '🌒'.repeat(129)), /512 UTF-8/);
  await assert.rejects(generateNote('21000001', ''), /out of range/);
});

test('ABI selectors and words match reference cast calldata', () => {
  assert.equal(
    openCalldata(
      `0x${word(1)}`,
      `0x${word(2)}`,
      1_700_000_000,
      DEMO_COUNTERPARTY,
    ),
    `0xa3d3d81c${word(1)}${word(2)}${word(1_700_000_000)}${'0'.repeat(24)}${DEMO_COUNTERPARTY.slice(2)}`,
  );
  assert.equal(
    claimCalldata(1, `0x${word(1)}`, `0x${word(2)}`),
    `0x82e010a7${word(1)}${word(1)}${word(2)}`,
  );
  assert.equal(refundCalldata(1), `0x6463d7bd${word(1)}`);
  assert.equal(parseAmount('0.05', 18), 50_000_000_000_000_000n);
  assert.throws(() => parseAmount('1e-8', 8));
});

test('Escrow claim, refund, replay rejection and expiry boundary', async () => {
  const h = await generateHtlc();
  const terms = parseOpen({
    commitment: `0x${word(1)}`,
    hashlock: h.hashlock,
    counterparty: DEMO_COUNTERPARTY,
    amount: '0.05',
    minutes: '1',
    now: 100,
  });
  assert.equal(terms.expiry, 160);
  const funds = openSwap(1, terms);
  const used = new Set();
  assert.throws(() => refundSwap(funds, 159), /timelock/);
  await assert.rejects(
    claimSwap(funds, zeros, h.nullifier, used, 159),
    /does not match/,
  );
  await assert.rejects(
    claimSwap(funds, h.preimage, h.nullifier, used, 160),
    /expired/,
  );
  const claimed = await claimSwap(funds, h.preimage, h.nullifier, used, 159);
  assert.equal(claimed.recipient, DEMO_COUNTERPARTY);
  assert.equal(claimed.revealed, h.preimage);
  assert.throws(() => refundSwap(claimed, 160), /open swap/);
  used.add(claimed.nullifier);
  await assert.rejects(
    claimSwap(
      openSwap(2, terms),
      h.preimage,
      h.nullifier.toUpperCase(),
      used,
      159,
    ),
    /already been used/,
  );
  const refunded = refundSwap(openSwap(3, terms), 160);
  assert.equal(refunded.recipient, DEMO_MAKER);
  assert.equal(refunded.revealed, undefined);
  await assert.rejects(
    claimSwap(refunded, h.preimage, h.nullifier, new Set(), 159),
    /open swap/,
  );
});
