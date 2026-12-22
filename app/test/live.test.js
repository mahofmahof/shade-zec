import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeSwap, decodeSolver, readTelemetry, openedId, OPEN_TOPIC, connectWallet, sendTx } from '../src/live.js';
import { SHADE_ZEC_CONFIG as C } from '../src/config.js';
import { ZERO_ADDRESS, ZERO_WORD, refundCalldata } from '../src/swap.js';
const word = (n) => BigInt(n).toString(16).padStart(64, '0');
const addr = (s) => s.toLowerCase().slice(2).padStart(64, '0');
const hash = '53'.repeat(32);
const swap = `0x${addr(C.genesisSolver)}${addr(C.demoPayout)}${addr(ZERO_ADDRESS)}${word(123)}${word(0)}${hash}${hash}${hash}${word(999)}${word(1)}${ZERO_WORD.slice(2)}`;
const metadata = Buffer.from('Relay 🛡');
const solver = '0x' + [32,1,25,500,12,3,2,224,metadata.length].map(word).join('') + metadata.toString('hex').padEnd(64, '0');
const success = { status: '0x1', logs: [{ address: C.vaultAddress, topics: [OPEN_TOPIC, '0x' + word(42)] }] };

test('decode live static Swap tuple and dynamic Solver tuple', () => {
  const s = decodeSwap(42n, swap);
  assert.equal(s.stealthRecipient, C.demoPayout.toLowerCase());
  assert.equal(s.value, 123n); assert.equal(s.expiry, 999); assert.equal(s.status, 'open');
  const r = decodeSolver(C.genesisSolver, solver);
  assert.deepEqual([r.active, r.feeBps, r.totalBond, r.lockedBond, r.completedSwaps, r.slashedCount, r.metadata], [true,25,500n,12n,3n,2n,'Relay 🛡']);
  assert.throws(() => decodeSwap(0, '0x'), /Incomplete/);
});

test('opened swap ID comes from matching vault log, not nextSwapId', () => {
  assert.equal(openedId(success), 42n);
  assert.throws(() => openedId({ logs: [{ address: ZERO_ADDRESS, topics: success.logs[0].topics }] }), /missing SwapOpened/);
});

test('live telemetry uses configured endpoint and coherent block-tagged eth_call reads', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, C.rpcUrl);
    const { id, method, params } = JSON.parse(options.body);
    let result = { eth_chainId: '0x61', eth_getBlockByNumber: { number: '0xaa', timestamp: '0xbb' } }[method];
    if (method === 'eth_call') {
      assert.equal(params[0].to, C.vaultAddress); assert.equal(params[1], '0xaa');
      result = ({ '0x68eb5155': '0x' + word(1), '0x71e780f3': '0x' + word(123), '0x5f7929ab': '0x' + word(500), '0x4a0d89ba': swap, '0x1cf8e951': solver })[params[0].data.slice(0, 10)];
    }
    return Response.json({ jsonrpc: '2.0', id, result });
  });
  const data = await readTelemetry({ orders: true });
  assert.deepEqual([data.count, data.escrow, data.bonds, data.block, data.timestamp], [1n,123n,500n,170n,187]);
  assert.equal(data.swaps[0].id, 0n); assert.equal(data.solvers[0].metadata, 'Relay 🛡');
});

test('MetaMask adds/switches BSC 97, sends encoded vault tx, and returns confirmed receipt', async (t) => {
  const calls = []; const account = C.genesisSolver.toLowerCase(); let chain = '0x1', added = false;
  globalThis.window = { ethereum: { async request({ method, params }) {
    calls.push(method);
    if (method === 'eth_chainId') return chain;
    if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [account];
    if (method === 'wallet_switchEthereumChain') { if (!added) throw Object.assign(Error('Unknown chain'), { code: 4902 }); chain = params[0].chainId; }
    if (method === 'wallet_addEthereumChain') { assert.equal(params[0].chainId, '0x61'); assert.equal(params[0].rpcUrls[0], C.rpcUrl); added = true; }
    if (method === 'eth_sendTransaction') {
      assert.deepEqual(params[0], { from: account, to: C.vaultAddress, data: refundCalldata(42), value: '0x0', chainId: '0x61' });
      return '0x' + hash;
    }
  } } };
  t.after(() => { delete globalThis.window; });
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { id, method, params } = JSON.parse(options.body);
    assert.equal(method, 'eth_getTransactionReceipt'); assert.equal(params[0], '0x' + hash);
    return Response.json({ jsonrpc: '2.0', id, result: success });
  });
  assert.equal(await connectWallet(), account);
  let broadcast;
  assert.deepEqual(await sendTx(account, refundCalldata(42), 0n, h => { broadcast = h; }), success);
  assert.equal(broadcast, '0x' + hash); assert.ok(calls.includes('wallet_addEthereumChain'));
  await assert.rejects(sendTx(C.demoPayout, refundCalldata(42)), /account changed/);
});
