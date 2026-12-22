import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { WalletStore } from '@rhea-finance/zcash-wallet-adapter/core';
import { NoirZcashWalletAdapter } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import { WalletProvider, useWallet } from '@rhea-finance/zcash-wallet-adapter/react';
import { createNoirClient, createSandboxNoirAdapter, hasNoirExtension, memoBytes, SANDBOX_PAYMENT } from '../src/noirAdapter.js';
import { DEMO_UA } from '../src/swap.js';

const account = { shielded: 'mock-shielded-address', transparent: 'mock-transparent-address' };
// Address-shaped fixture only; the real wallet checks the full destination before approval.
const payment = { to: `zs1${'q'.repeat(75)}`, amount: '0.125', memo: '🛡'.repeat(128) };
const txid = 'ab'.repeat(32);

function mockWindow(t) {
  const calls = [], listeners = new Map();
  const restore = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const host = new EventTarget();
  host.noirwallet = { isNoirWallet: true, zcash: {
    on: (event, callback) => listeners.set(event, callback),
    removeListener: (event) => listeners.delete(event),
    async request(args) {
      calls.push(args);
      switch (args.method) {
        case 'zcash_requestAccounts': case 'zcash_getAccounts': return account;
        case 'zcash_getBalance': return { transparent: '0', shielded: '1.25', available: '1.20' };
        case 'zcash_signMessage': return { signature: 'derived-signature', pubkey: 'derived-key', address: 'derived-address', signingMode: 'derived' };
        case 'zcash_sendTransaction': return txid;
        case 'zcash_disconnect': return;
        default: throw new Error(`Unexpected RPC ${args.method}`);
      }
    },
  } };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: host });
  t.after(() => restore ? Object.defineProperty(globalThis, 'window', restore) : delete globalThis.window);
  return { host, calls, listeners };
}

test('WalletProvider and useWallet load from the official React entry point', () => {
  function Probe() { return createElement('p', null, useWallet().isConnected ? 'Connected' : 'Disconnected'); }
  const adapters = [new NoirZcashWalletAdapter({ network: 'mainnet' })];
  assert.equal(renderToString(createElement(WalletProvider, { adapters, autoConnect: true }, createElement(Probe))), '<p>Disconnected</p>');
});

test('official adapter connects through the injected Noir provider, derives intent, and sends shielded', async t => {
  const { calls, listeners } = mockWindow(t);
  const adapter = new NoirZcashWalletAdapter({ network: 'mainnet' });
  const store = new WalletStore({ storage: null });
  store.registerAdapters([adapter]);
  const log = [];
  const client = createNoirClient(adapter, { mode: 'extension', onRpc: entry => log.push(entry),
    connect: () => store.connect(adapter.name), disconnect: () => store.disconnect() });
  assert.equal(hasNoirExtension(), true);
  assert.deepEqual(await client.connect(), { shieldedAddress: account.shielded, transparentAddress: account.transparent });
  assert.equal(store.getSnapshot().shieldedAddress, account.shielded);
  assert.deepEqual(await client.getBalance(), { shielded: '1.25', available: '1.20' });
  assert.equal(await client.signMessage('ShadeZEC intent'), 'derived-signature');
  assert.equal(memoBytes(payment.memo), 512);
  assert.equal(await client.signAndSendTransaction(payment), txid);
  await assert.rejects(client.signAndSendTransaction({ ...payment, memo: `${payment.memo}x` }), /512 UTF-8 bytes/);
  await assert.rejects(client.signAndSendTransaction({ ...payment, to: DEMO_UA }), /Never use the demo QR/);
  await client.disconnect();
  assert.equal(store.getSnapshot().isConnected, false);
  assert.equal(listeners.size, 0);
  assert.deepEqual(calls, [
    { method: 'zcash_requestAccounts' },
    { method: 'zcash_getBalance', params: [] },
    { method: 'zcash_signMessage', params: ['ShadeZEC intent', { signingMode: 'derived' }] },
    { method: 'zcash_sendTransaction', params: [{ ...payment, fundingSource: 'shielded' }] },
    { method: 'zcash_disconnect' },
  ]);
  assert.deepEqual(log.filter(row => row.status === 'ok').map(row => [row.mode, row.method, row.option]), [
    ['extension', 'zcash_requestAccounts', undefined], ['extension', 'zcash_getBalance', undefined],
    ['extension', 'zcash_signMessage', 'derived'], ['extension', 'zcash_sendTransaction', 'shielded'],
  ]);
  assert.equal(JSON.stringify(log).includes('derived-signature'), false);
});

test('official WalletStore silently reconnects without requesting approval again', async t => {
  const { calls, host } = mockWindow(t);
  const adapter = new NoirZcashWalletAdapter({ network: 'mainnet' });
  const store = new WalletStore({ storage: { getItem: () => adapter.name } });
  store.registerAdapters([adapter]);
  assert.equal(await store.autoConnect(), adapter);
  assert.deepEqual(calls, [{ method: 'zcash_getAccounts' }]);
  host.noirwallet = undefined;
  const client = createNoirClient(adapter, { mode: 'extension' });
  await assert.rejects(client.signAndSendTransaction(payment), /No Sandbox fallback/);
  assert.equal(calls.length, 1);
});

test('live requests reject wallet network changes and report provider rejection without falling back', async t => {
  const { calls, listeners, host } = mockWindow(t);
  const adapter = new NoirZcashWalletAdapter({ network: 'mainnet' });
  const log = [];
  const client = createNoirClient(adapter, { mode: 'extension', onRpc: entry => log.push(entry) });
  await client.connect();
  listeners.get('chainChanged')({ network: 'testnet' });
  await assert.rejects(client.signAndSendTransaction(payment), /Switch NoirWallet to Zcash mainnet/);
  assert.equal(calls.length, 1);
  listeners.get('chainChanged')({ network: 'mainnet' });
  t.mock.method(host.noirwallet.zcash, 'request', async () => { throw Object.assign(new Error('User rejected'), { code: 4001 }); });
  await assert.rejects(client.signMessage('intent'));
  assert.deepEqual(log.slice(-2).map(row => row.status), ['pending', 'failed']);
  assert.equal(adapter.isConnected, true);
});

test('Sandbox runs the same adapter lifecycle without an injected provider or broadcast', async () => {
  const adapter = createSandboxNoirAdapter();
  const log = [];
  const client = createNoirClient(adapter, { mode: 'sandbox', onRpc: entry => log.push(entry) });
  await assert.rejects(client.signMessage('intent'), /Connect Noir Wallet/);
  const addresses = await client.connect();
  assert.match(addresses.shieldedAddress, /^sandbox-/);
  assert.deepEqual(await client.getBalance(), { shielded: '5.00000000', available: '5.00000000' });
  assert.match(await client.signMessage('intent'), /^sandbox-signature-/);
  await assert.rejects(client.signAndSendTransaction({ ...SANDBOX_PAYMENT, memo: '🛡'.repeat(129) }), /512 UTF-8 bytes/);
  assert.match(await client.signAndSendTransaction(SANDBOX_PAYMENT), /^sandbox-txid-/);
  assert.deepEqual(await client.getBalance(), { shielded: '4.99000000', available: '4.99000000' });
  await client.disconnect();
  assert.equal(adapter.isConnected, false);
  assert.equal(hasNoirExtension(), false);
  assert.deepEqual(log.filter(row => row.status === 'ok').map(row => [row.mode, row.method, row.option]), [
    ['sandbox', 'zcash_requestAccounts', undefined], ['sandbox', 'zcash_getBalance', undefined],
    ['sandbox', 'zcash_signMessage', 'derived'], ['sandbox', 'zcash_sendTransaction', 'shielded'], ['sandbox', 'zcash_getBalance', undefined],
  ]);
});
