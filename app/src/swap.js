export const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;
export const ZERO_WORD = `0x${'0'.repeat(64)}`;
export const DEMO_MAKER = `0x${'11'.repeat(20)}`;
export const LOCAL_SOLVER = `0x${'c3'.repeat(20)}`;
export const ORCHARD = `0x${'a1'.repeat(20)}`;
export const DESK = `0x${'b2'.repeat(20)}`;
// Published ZIP 316 test vector with an Orchard receiver and public test seed. Never fund.
export const DEMO_UA = 'u1ay3aawlldjrmxqnjf5medr5ma6p3acnet464ht8lmwplq5cd3ugytcmlf96rrmtgwldc75x94qn4n8pgen36y8tywlq6yjk7lkf3fa8wzjrav8z2xpxqnrnmjxh8tmz6jhfh425t7f3vy6p4pd3zmqayq49efl2c4xydc0gszg660q9p';
export const RATE = '1.28'; // sandbox quote only, BNB per ZEC
export const isAddress = (s) => typeof s === 'string' && /^0x[\da-f]{40}$/i.test(s);
export const isWord = (s) => typeof s === 'string' && /^0x[\da-f]{64}$/i.test(s);
const utf8 = (s) => new TextEncoder().encode(s);
const hex = (a) => Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
const bytes = (s) => Uint8Array.from(s.match(/../g) ?? [], v => parseInt(v, 16));
const cryptoApi = () => {
  if (!globalThis.crypto?.subtle) throw Error('Web Crypto requires HTTPS or localhost.');
  return globalThis.crypto;
};
export const randomHex = (n) => '0x' + hex(cryptoApi().getRandomValues(new Uint8Array(n)));
export const sha256 = async (data) => '0x' + hex(new Uint8Array(await cryptoApi().subtle.digest('SHA-256', data)));
export const hashText = (s) => sha256(utf8(s));
export const hashPreimage = (s) => {
  if (!isWord(s)) throw Error('Enter a 32-byte preimage (0x + 64 hex digits).');
  return sha256(bytes(s.slice(2)));
};
export const mutateByte = (s) => '0x' + (parseInt(s.slice(2, 4), 16) ^ 1).toString(16).padStart(2, '0') + s.slice(4);
const LIMIT = 2n ** 256n;
export function parseAmount(value, decimals = 18) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(value).trim());
  if (!m || (m[2]?.length ?? 0) > decimals) throw Error(`Enter a decimal amount with up to ${decimals} decimal places.`);
  const n = BigInt(m[1] + (m[2] ?? '').padEnd(decimals, '0'));
  if (n <= 0n || n >= LIMIT) throw Error('Amount out of range.');
  return n;
}
export function units(value = 0n, decimals = 18, precision = decimals) {
  const padded = BigInt(value).toString().padStart(decimals + 1, '0');
  return decimals ? padded.slice(0, -decimals) + ('.' + padded.slice(-decimals, padded.length - decimals + precision)).replace(/\.?0+$/, '').replace(/\.$/, '') : padded;
}
export const bondFor = (value) => value / 10n || 1n;
export function quote(amount, reverse) {
  const value = reverse ? parseAmount(amount) : parseAmount(amount, 8) * 12_800_000_000n;
  const zats = reverse ? value / 12_800_000_000n : parseAmount(amount, 8);
  if (zats === 0n || zats > 2_100_000_000_000_000n) throw Error('Quoted ZEC amount is out of range.');
  return { value, zats };
}
export function paymentUri(zats, memo) {
  const b = utf8(memo);
  if (b.length > 512) throw Error('ZIP-321 memo limit is 512 UTF-8 bytes.');
  const encoded = btoa(String.fromCharCode(...b)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `zcash:${DEMO_UA}?amount=${units(zats, 8)}${encoded ? `&memo=${encoded}` : ''}`;
}
export function auditPayload(r) {
  return JSON.stringify(['ShadeZEC:audit:v2', r.domain, r.amountZats, r.recipient, r.memo, r.salt, r.noteCommitment, r.viewingKey, r.hashlock]);
}
export async function prepare({ value, zats, stealthRecipient, solver, maker, expiry, reverse, domain }) {
  const preimage = randomHex(32), salt = randomHex(32), viewingKey = randomHex(32), nullifier = randomHex(32);
  const memo = reverse ? 'ShadeZEC v2 · shielded delivery' : 'ShadeZEC v2 · shielded settlement';
  const domainId = domain;
  const notePreimage = JSON.stringify(['ShadeZEC:demo-note:v2', domainId, zats.toString(), DEMO_UA, memo, salt]);
  const [hashlock, noteCommitment] = await Promise.all([hashPreimage(preimage), hashText(notePreimage)]);
  const receiptData = { version: 2, domain: domainId, amountZats: String(zats), recipient: DEMO_UA, memo, salt, noteCommitment, viewingKey, hashlock };
  const auditCommitment = await hashText(auditPayload(receiptData));
  return { value, zats, stealthRecipient, solver, maker, expiry, preimage, nullifier, hashlock, noteCommitment, auditCommitment, notePreimage, receiptData, reverse };
}
export async function makeReceipt(s) {
  if (s?.status !== 'claimed' || !s.receiptData) throw Error('Select a claimed swap with local note data.');
  const commitment = await hashText(auditPayload(s.receiptData));
  if (commitment !== s.auditCommitment) throw Error('Local receipt data does not match the vault commitment.');
  return { ...s.receiptData, swapId: String(s.id), auditCommitment: commitment };
}
export async function verifyReceipt(r, s, domain) {
  const keys = ['version', 'domain', 'amountZats', 'recipient', 'memo', 'salt', 'noteCommitment', 'viewingKey', 'hashlock', 'swapId', 'auditCommitment'];
  if (!r || Object.keys(r).length !== keys.length || !keys.every(k => Object.hasOwn(r, k))) return false;
  if (!s || r.version !== 2 || r.domain !== domain || r.swapId !== String(s.id) || s.status !== 'claimed') return false;
  if (typeof r.amountZats !== 'string' || !/^[1-9]\d{0,15}$/.test(r.amountZats) || BigInt(r.amountZats) > 2_100_000_000_000_000n || r.recipient !== DEMO_UA || typeof r.memo !== 'string' || utf8(r.memo).length > 512
    || ![r.salt, r.viewingKey, r.noteCommitment, r.hashlock, r.auditCommitment].every(isWord)) return false;
  const note = await hashText(JSON.stringify(['ShadeZEC:demo-note:v2', r.domain, r.amountZats, r.recipient, r.memo, r.salt]));
  return note === r.noteCommitment && note === s.noteCommitment && r.hashlock === s.hashlock && r.auditCommitment === s.auditCommitment && await hashText(auditPayload(r)) === s.auditCommitment;
}

// Selectors derived from the canonical Solidity signatures with Foundry cast sig.
export const ABI = Object.fromEntries([
  ['open', 'openSwap(bytes32,bytes32,bytes32,uint64,address,address)', '9165da4f'],
  ['claim', 'claimSwap(uint256,bytes32,bytes32)', '82e010a7'], ['refund', 'refundSwap(uint256)', '6463d7bd'],
  ['register', 'registerSolver(uint16,string)', '166e7c4c'], ['topUp', 'topUpSolverBond()', '93560ebc'],
  ['withdraw', 'withdrawSolverBond(uint256)', '8d3c5481'], ['verifyPreimage', 'verifyPreimage(uint256,bytes32)', 'b8c1720a'],
  ['verifyAudit', 'verifyAuditReceipt(uint256,bytes32)', '5d90b9a0'], ['count', 'nextSwapId()', '68eb5155'],
  ['escrow', 'totalEscrowedBalance()', '71e780f3'], ['bonds', 'totalSolverBonds()', '5f7929ab'],
  ['getSwap', 'getSwap(uint256)', '4a0d89ba'], ['getSolver', 'getSolver(address)', '1cf8e951'],
].map(([key, signature, selector]) => [key, { signature, selector }]));
function uint(n, size = 256) {
  if ((typeof n === 'number' && !Number.isSafeInteger(n)) || (typeof n === 'string' && !/^\d+$/.test(n))) throw Error('Expected an integer.');
  const x = BigInt(n);
  if (x < 0n || x >= 2n ** BigInt(size)) throw Error(`Expected uint${size}.`);
  return x.toString(16).padStart(64, '0');
}
function word(s) { if (!isWord(s)) throw Error('Expected bytes32.'); return s.slice(2).toLowerCase(); }
function address(s) { if (!isAddress(s)) throw Error('Enter a valid 20-byte BNB address.'); return s.slice(2).toLowerCase().padStart(64, '0'); }
export const encode = (method, ...words) => '0x' + ABI[method].selector + words.join('');
export const openCalldata = (h, n, a, t, p, s) => encode('open', word(h), word(n), word(a), uint(t, 64), address(p), address(s));
export const claimCalldata = (id, p, n) => encode('claim', uint(id), word(p), word(n));
export const refundCalldata = (id) => encode('refund', uint(id));
export const registerCalldata = (fee, metadata) => { const data = utf8(metadata); return encode('register', uint(fee, 16), uint(64), uint(data.length), hex(data).padEnd(Math.ceil(data.length / 32) * 64, '0')); };
export const withdrawCalldata = (n) => encode('withdraw', uint(n));
export const readCalldata = (method, arg, commitment) => encode(method, ...(method === 'getSolver' ? [address(arg)] : method === 'getSwap' ? [uint(arg)] : ['verifyPreimage', 'verifyAudit'].includes(method) ? [uint(arg), word(commitment)] : []));

export function initialState(now = Math.floor(Date.now() / 1000)) {
  return { domain: `sandbox:${randomHex(16)}`, now, nextId: 0n, escrow: 0n, settled: 0n, used: new Set(), swaps: [], feed: [],
    solvers: [solverRow(ORCHARD, 'OrchardRelay Pro', 25, parseAmount('1.5')), solverRow(DESK, 'ShieldedDesk', 35, parseAmount('0.8'))] };
}
const solverRow = (address, metadata, feeBps, totalBond) => ({ address, metadata, feeBps, totalBond, lockedBond: 0n, completedSwaps: 0n, slashedCount: 0n, active: true });
const lookup = (state, address) => state.solvers.find(s => s.address === address);
const locate = (state, id) => state.swaps.find(s => s.id === BigInt(id));
const fail = (condition, error) => { if (condition) throw Error(error); };
export const freeBond = (s) => s.totalBond - s.lockedBond;
function event(state, title, id, zec) {
  const n = state.feed.length + 1;
  state.feed.unshift({ n, title, id, zec, now: state.now });
}
export function advance(state, seconds) {
  fail(!Number.isSafeInteger(seconds) || seconds < 0, 'Invalid clock delta.');
  const next = structuredClone(state);
  next.now += seconds;
  event(next, `Clock advanced +${seconds}s`, null, 'Simulated shielded pool tick');
  return next;
}
export function solverAction(state, action, { address = LOCAL_SOLVER, value, metadata, feeBps }) {
  const next = structuredClone(state), row = lookup(next, address);
  fail(value < 0n || value >= LIMIT, 'InvalidAmount');
  if (action === 'register') {
    fail(row?.active, 'SolverAlreadyActive');
    fail(!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 500, 'InvalidFeeBps');
    fail(value + (row?.totalBond ?? 0n) < parseAmount('0.001'), 'InsufficientSolverBond');
    if (row) Object.assign(row, { active: true, feeBps, metadata, totalBond: row.totalBond + value });
    else next.solvers.push(solverRow(address, metadata, feeBps, value));
  } else if (action === 'topUp') {
    fail(!row?.active, 'SolverNotActive'); fail(value === 0n, 'InvalidAmount'); row.totalBond += value;
  } else if (action === 'withdraw') {
    fail(value === 0n, 'InvalidAmount'); fail(!row || value > freeBond(row), 'InsufficientFreeBond'); row.totalBond -= value;
  } else throw Error('Unknown solver action.');
  event(next, { register: 'Solver registered', topUp: 'Bond topped up', withdraw: 'Free bond withdrawn' }[action], null, 'No Zcash write');
  return next;
}
export function openSwap(state, terms) {
  const next = structuredClone(state);
  const maker = terms.maker.toLowerCase(), stealthRecipient = terms.stealthRecipient.toLowerCase(), solver = terms.solver.toLowerCase();
  fail(terms.value <= 0n || terms.value >= LIMIT, 'InvalidAmount');
  fail(!isWord(terms.hashlock) || terms.hashlock === ZERO_WORD, 'InvalidHashlock');
  fail(!isWord(terms.noteCommitment) || terms.noteCommitment === ZERO_WORD, 'InvalidNoteCommitment');
  fail(!isAddress(stealthRecipient) || stealthRecipient === ZERO_ADDRESS || stealthRecipient === maker, 'InvalidStealthRecipient');
  fail(!Number.isSafeInteger(terms.expiry) || terms.expiry <= next.now, 'InvalidTimelock');
  let bondLock = 0n;
  if (solver !== ZERO_ADDRESS) {
    fail(solver === maker, 'InvalidSolver');
    const row = lookup(next, solver);
    fail(!row?.active, 'SolverNotActive');
    bondLock = bondFor(terms.value);
    fail(bondLock > freeBond(row), 'InsufficientFreeBond');
    row.lockedBond += bondLock;
  }
  const s = { ...terms, maker, stealthRecipient, solver, id: next.nextId++, status: 'open', bondLock };
  next.swaps.unshift(s); next.escrow += s.value;
  event(next, 'Escrow opened', s.id, 'Simulated Orchard note committed');
  return next;
}
export async function claimSwap(state, id, preimage, nullifier) {
  const next = structuredClone(state), s = locate(next, id);
  fail(s?.status !== 'open', 'SwapNotOpen');
  fail(next.now >= s.expiry, 'ClaimExpired');
  fail(!isWord(nullifier) || nullifier.toLowerCase() === ZERO_WORD, 'InvalidNullifier');
  const n = nullifier.toLowerCase();
  fail(next.used.has(n), 'NullifierAlreadyUsed');
  fail(await hashPreimage(preimage) !== s.hashlock, 'InvalidPreimage');
  next.used.add(n); next.escrow -= s.value; next.settled += s.value;
  Object.assign(s, { status: 'claimed', revealed: preimage, claimedNullifier: n, paid: s.value, paidTo: s.stealthRecipient });
  const row = lookup(next, s.solver);
  if (row) { row.lockedBond -= s.bondLock; row.completedSwaps++; s.relayQuote = s.value * BigInt(row.feeBps) / 10_000n; }
  event(next, 'Stealth payout finalized', s.id, 'Simulated preimage relayed');
  return next;
}
export function refundSwap(state, id) {
  const next = structuredClone(state), s = locate(next, id);
  fail(s?.status !== 'open', 'SwapNotOpen'); fail(next.now < s.expiry, 'RefundTooEarly');
  next.escrow -= s.value;
  Object.assign(s, { status: 'refunded', paid: s.value + s.bondLock, paidTo: s.maker });
  const row = lookup(next, s.solver);
  if (row) { row.lockedBond -= s.bondLock; row.totalBond -= s.bondLock; row.slashedCount++; }
  event(next, s.bondLock ? 'Refund + solver slash' : 'Principal refunded', s.id, 'Simulated intent expired');
  return next;
}
