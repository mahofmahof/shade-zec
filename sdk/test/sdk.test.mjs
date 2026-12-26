import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHAIN_ID, LIVE_DOMAIN, SHADEZEC_VAULT_V2, deriveNullifier, hashlock, isAuditReceipt,
  isNullifier, isValidMemo, memoByteLength, quote, solverBond, verifyAuditReceipt,
} from '@shadezec/sdk';

const word = byte => `0x${byte.repeat(32)}`;
// Reference vector generated with the app's Web Crypto note and audit serializers.
const receipt = Object.freeze({
  version: 2,
  domain: `sandbox:0x${'00'.repeat(16)}`,
  amountZats: '100000000',
  recipient: 'u1ay3aawlldjrmxqnjf5medr5ma6p3acnet464ht8lmwplq5cd3ugytcmlf96rrmtgwldc75x94qn4n8pgen36y8tywlq6yjk7lkf3fa8wzjrav8z2xpxqnrnmjxh8tmz6jhfh425t7f3vy6p4pd3zmqayq49efl2c4xydc0gszg660q9p',
  memo: 'Demo · 🛡', salt: word('11'), viewingKey: word('22'), swapId: '0',
  hashlock: '0x66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925',
  noteCommitment: '0x5a9f20bd46cca2709cc2f7d2441f4408e98d3636a8cb188fc34f1745afbe8392',
  auditCommitment: '0x8410ff51d9d727c964fa214be99a1df8da242f7815214b2d76cfe84a3579e8a1',
});
const { domain, hashlock: committedHashlock, noteCommitment, auditCommitment } = receipt;
const anchor = Object.freeze({ domain, id: 0n, status: 'claimed', hashlock: committedHashlock, noteCommitment, auditCommitment });

test('exports the BSC Testnet 97 deployment', () => {
  assert.equal(CHAIN_ID, 97);
  assert.equal(SHADEZEC_VAULT_V2, '0xd0bE5D6d19A66b0d7594E6aF6FFE6AeBF921AD0F');
  assert.equal(LIVE_DOMAIN, `eip155:97:${SHADEZEC_VAULT_V2.toLowerCase()}`);
});

test('quotes both directions exactly, including fractional wei-to-zat rounding', () => {
  assert.deepEqual(quote('1.00000001'), {
    valueWei: 1_280_000_012_800_000_000n, amountZats: 100_000_001n, solverBondWei: 128_000_001_280_000_000n,
  });
  assert.deepEqual(quote('1.280000000000000009', 'BNB_TO_ZEC'), {
    valueWei: 1_280_000_000_000_000_009n, amountZats: 100_000_000n, solverBondWei: 128_000_000_000_000_000n,
  });
  assert.equal(quote('21000000').amountZats, 2_100_000_000_000_000n);
});

test('rejects invalid quotes and reproduces collateral minimum and floor', () => {
  for (const amount of [0, '0', '-1', '1e2', '1.000000001', '21000000.00000001']) assert.throws(() => quote(amount));
  assert.throws(() => quote('0.000000012799999999', 'BNB_TO_ZEC'), RangeError);
  assert.throws(() => quote('1', 'bad'), TypeError);
  for (const value of [0n, -1n, 1, 1n << 256n]) assert.throws(() => solverBond(value), RangeError);
  assert.equal(solverBond(1n), 1n);
  assert.equal(solverBond(19n), 1n);
  assert.equal(solverBond(29n), 2n);
});

test('hashes raw bytes and derives a deterministic, domain-separated nullifier', () => {
  assert.equal(hashlock(word('00')), committedHashlock);
  const nullifier = deriveNullifier(word('ab'));
  assert.equal(nullifier, deriveNullifier(word('AB')));
  assert.notEqual(nullifier, hashlock(word('ab')));
  assert.notEqual(nullifier, deriveNullifier(word('ac')));
  assert.equal(isNullifier(nullifier), true);
  for (const bad of [word('00'), '', '0x1234', word('gg'), null]) assert.equal(isNullifier(bad), false);
  assert.throws(() => hashlock('0x1234'), TypeError);
  assert.throws(() => deriveNullifier(word('gg')), TypeError);
});

test('memo budget counts UTF-8 bytes, not UTF-16 code units', () => {
  assert.equal(memoByteLength('🛡'.repeat(128)), 512);
  assert.equal(isValidMemo('🛡'.repeat(128)), true);
  assert.equal(isValidMemo('🛡'.repeat(128) + 'a'), false);
  assert.equal(isValidMemo(''), true);
  assert.equal(isValidMemo(null), false);
});

test('validates a V2 receipt without confusing schema validity with authenticity', () => {
  assert.equal(isAuditReceipt(receipt), true);
  assert.equal(isAuditReceipt({ ...receipt, domain: LIVE_DOMAIN }), true);
  const { memo: _, ...missing } = receipt;
  for (const bad of [null, [], {}, missing, { ...receipt, extra: true }, { ...receipt, version: '2' },
    { ...receipt, domain: 'eip155:1:unknown' }, { ...receipt, amountZats: '2100000000000001' },
    { ...receipt, amountZats: '01' }, { ...receipt, recipient: 'other' }, { ...receipt, salt: '0x12' },
    { ...receipt, swapId: `${1n << 256n}` }, { ...receipt, memo: 'é'.repeat(257) }]) {
    assert.equal(isAuditReceipt(bad), false);
  }
});

test('verifies against a trusted claimed anchor and rejects tampering and replay across anchors', () => {
  assert.equal(verifyAuditReceipt(receipt, anchor), true);
  assert.equal(verifyAuditReceipt(receipt, { ...anchor, id: '0' }), true);
  for (const change of [{ amountZats: '100000001' }, { viewingKey: word('33') }, { memo: 'Edited' },
    { hashlock: word('33') }, { noteCommitment: word('33') }, { auditCommitment: word('33') }, { swapId: '1' }, { domain: LIVE_DOMAIN }]) {
    const tampered = { ...receipt, ...change };
    assert.equal(isAuditReceipt(tampered), true);
    assert.equal(verifyAuditReceipt(tampered, anchor), false);
  }
  assert.equal(verifyAuditReceipt(receipt, { ...anchor, id: 1n }), false);
  assert.equal(verifyAuditReceipt(receipt, { ...anchor, domain: LIVE_DOMAIN }), false);
  assert.equal(verifyAuditReceipt(receipt, { ...anchor, status: 'open' }), false);
  assert.equal(verifyAuditReceipt(null, anchor), false);
});
