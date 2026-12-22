import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  ABI, DEMO_MAKER, DEMO_UA, LOCAL_SOLVER, ORCHARD, ZERO_ADDRESS, ZERO_WORD,
  advance, auditPayload, bondFor, claimCalldata, claimSwap, encode, freeBond, hashPreimage, initialState,
  makeReceipt, mutateByte, openCalldata, openSwap, parseAmount, paymentUri, prepare, quote, randomHex,
  readCalldata, refundCalldata, refundSwap, registerCalldata, solverAction, units, verifyReceipt, withdrawCalldata,
} from '../src/swap.js';

const h = '0x' + 'ab'.repeat(32), n = '0x' + 'cd'.repeat(32), a = '0x' + 'ef'.repeat(32);
const recipient = '0x' + '12'.repeat(20);
const w = (n) => BigInt(n).toString(16).padStart(64, '0');
const addr = (s) => s.slice(2).padStart(64, '0');
const hash = (input) => '0x' + createHash('sha256').update(input).digest('hex');
const terms = (state, override = {}) => prepare({ ...quote('1.00', false), maker: DEMO_MAKER, stealthRecipient: recipient, solver: ORCHARD, expiry: state.now + 300, domain: state.domain, ...override });
const start = () => initialState(1_800_000_000);
const row = (state, address = ORCHARD) => state.solvers.find(s => s.address === address);

test('v2 openSwap selector and all six ABI words match static Solidity layout', () => {
  const calldata = openCalldata(h, n, a, 0x12345678n, recipient, ORCHARD);
  assert.equal(calldata, '0x9165da4f' + h.slice(2) + n.slice(2) + a.slice(2) + w(0x12345678) + addr(recipient) + addr(ORCHARD));
  assert.equal(calldata.length, 10 + 6 * 64);
  assert.equal(ABI.open.signature, 'openSwap(bytes32,bytes32,bytes32,uint64,address,address)');
  assert.throws(() => openCalldata(h, n, a, 2n ** 64n, recipient, ORCHARD), /uint64/);
  assert.throws(() => openCalldata(h, n, a, 2n, '0x1234', ORCHARD), /address/);
});

test('registerSolver dynamic string offset, UTF-8 byte length and multiword padding', () => {
  assert.equal(registerCalldata(25, 'é🛡'), '0x166e7c4c' + w(25) + w(64) + w(6) + 'c3a9f09f9ba1'.padEnd(64, '0'));
  assert.equal(registerCalldata(0, ''), '0x166e7c4c' + w(0) + w(64) + w(0));
  assert.equal(registerCalldata(500, 'x'.repeat(33)), '0x166e7c4c' + w(500) + w(64) + w(33) + '78'.repeat(33).padEnd(128, '0'));
  assert.throws(() => registerCalldata(65536, 'over'), /uint16/);
});

test('claim, refund, solver operations and vault view selectors', () => {
  assert.equal(claimCalldata(7n, h, n), '0x82e010a7' + w(7) + h.slice(2) + n.slice(2));
  assert.equal(refundCalldata(7n), '0x6463d7bd' + w(7));
  assert.equal(withdrawCalldata(2n), '0x8d3c5481' + w(2));
  assert.equal(encode('topUp'), '0x93560ebc');
  assert.equal(readCalldata('verifyPreimage', 7n, h), '0xb8c1720a' + w(7) + h.slice(2));
  assert.equal(readCalldata('verifyAudit', 7n, a), '0x5d90b9a0' + w(7) + a.slice(2));
  assert.deepEqual(['count','escrow','bonds'].map(k => readCalldata(k)), ['0x68eb5155','0x71e780f3','0x5f7929ab']);
  assert.throws(() => claimCalldata(1n, 'bad', n), /bytes32/);
});

test('SHA-256 uses raw preimage bytes and independently matches note and audit digests', async () => {
  assert.equal(await hashPreimage(ZERO_WORD), '0x66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925');
  const s = await terms(start());
  assert.equal(s.hashlock, hash(Buffer.from(s.preimage.slice(2), 'hex')));
  assert.equal(s.noteCommitment, hash(s.notePreimage));
  assert.equal(s.auditCommitment, hash(auditPayload(s.receiptData)));
  assert.notEqual(await hashPreimage(mutateByte(s.preimage)), s.hashlock);
  assert.match(randomHex(20), /^0x[0-9a-f]{40}$/);
  assert.throws(() => hashPreimage('abc'), /32-byte/);
});

test('quotes and ZIP-321 amounts use integer units and memo base64url', () => {
  const q = quote('0.015625', false);
  assert.equal(q.value, parseAmount('0.020'));
  assert.deepEqual(quote('0.020', true), q);
  assert.equal(units(q.zats, 8), '0.015625');
  assert.equal(paymentUri(q.zats, 'é?'), `zcash:${DEMO_UA}?amount=0.015625&memo=w6k_`);
  assert.equal(paymentUri(q.zats, ''), `zcash:${DEMO_UA}?amount=0.015625`);
  assert.throws(() => paymentUri(q.zats, '🤫'.repeat(129)), /512/);
  assert.throws(() => parseAmount('0.000000001', 8), /8 decimal/);
  assert.throws(() => quote('0.000000000000000001', true), /out of range/);
});

test('bonded open locks collateral; successful claim pays recipient and releases only its lock', async () => {
  const empty = start(), first = await terms(empty), second = await terms(empty);
  const one = openSwap(empty, first), two = openSwap(one, second);
  assert.equal(empty.escrow, 0n); assert.equal(row(empty).lockedBond, 0n);
  assert.equal(two.escrow, first.value + second.value);
  assert.equal(row(two).lockedBond, 2n * bondFor(first.value));
  const claimed = await claimSwap(two, 0n, first.preimage, first.nullifier);
  assert.equal(claimed.escrow, second.value);
  assert.equal(claimed.settled, first.value);
  assert.equal(row(claimed).lockedBond, bondFor(second.value));
  assert.equal(row(claimed).totalBond, row(empty).totalBond);
  assert.equal(row(claimed).completedSwaps, 1n);
  const s = claimed.swaps.find(s => s.id === 0n);
  assert.equal(s.paid, first.value); assert.equal(s.paidTo, recipient);
  assert.equal(s.relayQuote, first.value * 25n / 10_000n);
  assert.throws(() => refundSwap(claimed, 0n), /SwapNotOpen/);
});

test('timeout at the exact boundary slashes selected bond and refunds maker; other locks survive', async () => {
  let state = start(); const first = await terms(state), second = await terms(state, { expiry: state.now + 500 });
  state = openSwap(openSwap(state, first), second);
  assert.throws(() => refundSwap(state, 0n), /RefundTooEarly/);
  state = advance(state, 300);
  await assert.rejects(claimSwap(state, 0n, first.preimage, first.nullifier), /ClaimExpired/);
  const after = refundSwap(state, 0n);
  assert.equal(row(after).lockedBond, bondFor(second.value));
  assert.equal(row(after).totalBond, row(state).totalBond - bondFor(first.value));
  assert.equal(row(after).slashedCount, 1n);
  assert.equal(after.escrow, second.value);
  const refunded = after.swaps.find(s => s.id === 0n);
  assert.equal(refunded.paid, first.value + bondFor(first.value)); assert.equal(refunded.paidTo, DEMO_MAKER);
  await assert.rejects(claimSwap(after, 0n, first.preimage, first.nullifier), /SwapNotOpen/);
});

test('P2P has no lock, bonded dust uses 1 wei, invalid assignments and recipients are rejected', async () => {
  const state = start(), s = await terms(state, { value: 1n });
  assert.equal(openSwap(state, s).swaps[0].bondLock, 1n);
  const peer = openSwap(state, { ...s, solver: ZERO_ADDRESS });
  assert.equal(peer.swaps[0].bondLock, 0n);
  assert.equal(refundSwap(advance(peer, 300), 0n).swaps[0].paid, 1n);
  assert.throws(() => openSwap(state, { ...s, solver: DEMO_MAKER }), /InvalidSolver/);
  assert.throws(() => openSwap(state, { ...s, solver: LOCAL_SOLVER }), /SolverNotActive/);
  assert.throws(() => openSwap(state, { ...s, stealthRecipient: DEMO_MAKER }), /InvalidStealthRecipient/);
  assert.throws(() => openSwap(state, { ...s, value: parseAmount('16') }), /InsufficientFreeBond/);
});

test('invalid hash or nullifier leaves all state unchanged; replay across swaps is rejected', async () => {
  const clean = start(); const one = await terms(clean), two = await terms(clean);
  const state = openSwap(openSwap(clean, one), two);
  const expected = structuredClone(state);
  await assert.rejects(claimSwap(state, 0n, mutateByte(one.preimage), one.nullifier), /InvalidPreimage/);
  await assert.rejects(claimSwap(state, 0n, one.preimage, ZERO_WORD), /InvalidNullifier/);
  assert.deepEqual(state, expected);
  const first = await claimSwap(state, 0n, one.preimage, one.nullifier);
  await assert.rejects(claimSwap(first, 1n, two.preimage, '0x' + one.nullifier.slice(2).toUpperCase()), /NullifierAlreadyUsed/);
  assert.equal(first.escrow, two.value); assert.equal(first.used.size, 1);
  assert.equal((await claimSwap(first, 1n, two.preimage, two.nullifier)).escrow, 0n);
});

test('solver registration, top-up and free withdrawal enforce minimum, fee cap and locked collateral', async () => {
  const base = start(), deposit = { metadata: 'My relay', feeBps: 40, value: parseAmount('0.2') };
  assert.throws(() => solverAction(base, 'register', { ...deposit, value: 1n }), /InsufficientSolverBond/);
  assert.throws(() => solverAction(base, 'register', { ...deposit, feeBps: 501 }), /InvalidFeeBps/);
  const registered = solverAction(base, 'register', deposit);
  assert.throws(() => solverAction(registered, 'register', deposit), /SolverAlreadyActive/);
  const refilled = solverAction(registered, 'topUp', { value: parseAmount('0.1') });
  const s = await terms(refilled, { solver: LOCAL_SOLVER });
  const opened = openSwap(refilled, s);
  assert.throws(() => solverAction(opened, 'withdraw', { value: parseAmount('0.3') }), /InsufficientFreeBond/);
  const withdrawn = solverAction(opened, 'withdraw', { value: freeBond(row(opened, LOCAL_SOLVER)) });
  assert.equal(row(withdrawn, LOCAL_SOLVER).totalBond, bondFor(s.value));
  const done = await claimSwap(withdrawn, 0n, s.preimage, s.nullifier);
  assert.equal(freeBond(row(done, LOCAL_SOLVER)), bondFor(s.value));
});

test('receipt round-trip verifies only for a completed matching note, hashlock, domain and audit commitment', async () => {
  const clean = start(), s = await terms(clean), state = openSwap(clean, s);
  await assert.rejects(makeReceipt(state.swaps[0]), /claimed swap/);
  const done = await claimSwap(state, 0n, s.preimage, s.nullifier), stored = done.swaps[0];
  const receipt = JSON.parse(JSON.stringify(await makeReceipt(stored)));
  assert.equal(receipt.auditCommitment, stored.auditCommitment);
  assert.equal(await verifyReceipt(receipt, stored, state.domain), true);
  for (const patch of [{ amountZats: '2' }, { memo: 'changed' }, { salt: ZERO_WORD }, { viewingKey: ZERO_WORD }, { version: 1 }, { swapId: '1' }, { auditCommitment: ZERO_WORD }, { hashlock: ZERO_WORD }, { extra: 'uncommitted data' }]) {
    assert.equal(await verifyReceipt({ ...receipt, ...patch }, stored, state.domain), false);
  }
  assert.equal(await verifyReceipt(receipt, stored, 'sandbox:other'), false);
  assert.equal(await verifyReceipt(receipt, state.swaps[0], state.domain), false);
  assert.equal(await verifyReceipt(receipt, { ...stored, auditCommitment: ZERO_WORD }, state.domain), false);
});

test('multi-order principal and bond ledger reconcile after mixed outcomes', async () => {
  let state = start(); let slashed = 0n; const principal = state.solvers.reduce((sum, s) => sum + s.totalBond, 0n);
  for (let i = 1n; i <= 12n; i++) {
    const s = await terms(state, { value: i * parseAmount('0.09'), solver: i % 3n === 0n ? ZERO_ADDRESS : ORCHARD });
    state = openSwap(state, s);
    const current = state.swaps[0];
    if (i % 3n === 1n) state = await claimSwap(state, current.id, s.preimage, s.nullifier);
    if (i % 3n === 2n) { state = refundSwap(advance(state, 300), current.id); slashed += current.bondLock; }
    const open = state.swaps.filter(s => s.status === 'open');
    assert.equal(state.escrow, open.reduce((sum, s) => sum + s.value, 0n));
    assert.equal(state.solvers.reduce((sum, s) => sum + s.totalBond, 0n), principal - slashed);
    for (const solver of state.solvers) assert.equal(solver.lockedBond, open.filter(s => s.solver === solver.address).reduce((sum, s) => sum + s.bondLock, 0n));
  }
});
