import { SHADE_ZEC_CONFIG as C } from './config.js';
import { isAddress, isWord, readCalldata, ZERO_ADDRESS, ZERO_WORD } from './swap.js';

export const LIVE_DOMAIN = `eip155:${C.chainId}:${C.vaultAddress.toLowerCase()}`;
const CHAIN = '0x61';
export const OPEN_TOPIC = '0xf4bc0f614ba0b4552c4c11f21414b31d8be442e27650c0d482536cfb0827ce91';
let sequence = 0;
export async function rpc(method, params = []) {
  const id = ++sequence;
  const res = await fetch(C.rpcUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }), signal: AbortSignal.timeout(9000) });
  if (!res.ok) throw Error(`Testnet RPC HTTP ${res.status}`);
  const payload = await res.json();
  if (payload.error) throw Error(payload.error.message);
  if (payload.id !== id || !('result' in payload)) throw Error('Invalid RPC response.');
  return payload.result;
}
const wallet = () => {
  if (!window.ethereum?.request) throw Error('MetaMask not detected. Install it to sign, or continue with read-only Testnet access.');
  return window.ethereum;
};
async function ensureChain(provider) {
  if (await provider.request({ method: 'eth_chainId' }) === CHAIN) return;
  try { await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN }] }); }
  catch (e) {
    if (e.code !== 4902 && e.data?.originalError?.code !== 4902) throw e;
    await provider.request({ method: 'wallet_addEthereumChain', params: [{ chainId: CHAIN, chainName: C.networkName, nativeCurrency: { name: 'Testnet BNB', symbol: 'tBNB', decimals: 18 }, rpcUrls: [C.rpcUrl], blockExplorerUrls: [C.explorerBaseUrl] }] });
    if (await provider.request({ method: 'eth_chainId' }) !== CHAIN) await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN }] });
  }
  if (await provider.request({ method: 'eth_chainId' }) !== CHAIN) throw Error('Switch to BSC Testnet (97) to continue.');
}
export async function connectWallet() {
  const provider = wallet();
  const [account] = await provider.request({ method: 'eth_requestAccounts' });
  if (!isAddress(account)) throw Error('No wallet account authorized.');
  await ensureChain(provider);
  return account.toLowerCase();
}
const quantity = (n) => `0x${BigInt(n).toString(16)}`;
const wordAt = (data, i) => {
  const word = '0x' + data.slice(2 + i * 64, 66 + i * 64);
  if (!isWord(word)) throw Error('Incomplete ABI response.');
  return word;
};
const addressAt = (data, i) => '0x' + wordAt(data, i).slice(-40).toLowerCase();
const numAt = (data, i) => BigInt(wordAt(data, i));
export function decodeSwap(id, data) {
  const status = ['none', 'open', 'claimed', 'refunded'][Number(numAt(data, 9))];
  const claimedNullifier = wordAt(data, 10);
  return { id: BigInt(id), maker: addressAt(data, 0), stealthRecipient: addressAt(data, 1), solver: addressAt(data, 2), value: numAt(data, 3), bondLock: numAt(data, 4), hashlock: wordAt(data, 5), noteCommitment: wordAt(data, 6), auditCommitment: wordAt(data, 7), expiry: Number(numAt(data, 8)), status, ...(claimedNullifier !== ZERO_WORD && { claimedNullifier }) };
}
export function decodeSolver(address, data) {
  const offset = Number(numAt(data, 0)) / 32;
  const index = offset + Number(numAt(data, offset + 6)) / 32;
  const length = Number(numAt(data, index));
  const start = 2 + (index + 1) * 64;
  if (!Number.isSafeInteger(length) || start + 2 * length > data.length) throw Error('Malformed solver metadata.');
  const metadata = new TextDecoder().decode(Uint8Array.from(data.slice(start, start + 2 * length).match(/../g) ?? [], v => parseInt(v, 16)));
  return { address, active: numAt(data, offset) === 1n, feeBps: Number(numAt(data, offset + 1)), totalBond: numAt(data, offset + 2), lockedBond: numAt(data, offset + 3), completedSwaps: numAt(data, offset + 4), slashedCount: numAt(data, offset + 5), metadata };
}
const call = (method, args = [], block = 'latest') => rpc('eth_call', [{ to: C.vaultAddress, data: readCalldata(method, ...args) }, block]);
export const readSwap = async (id, block) => decodeSwap(id, await call('getSwap', [id], block));
export const readSolver = async (address, block) => decodeSolver(address.toLowerCase(), await call('getSolver', [address], block));
export const verifyLiveAudit = async (id, commitment) => numAt(await call('verifyAudit', [id, commitment]), 0) === 1n;
export async function readTelemetry({ orders = false, account, trackedIds = [], trackedSolvers = [] } = {}) {
  const [chain, block] = await Promise.all([rpc('eth_chainId'), rpc('eth_getBlockByNumber', ['latest', false])]);
  if (chain !== CHAIN || !block?.number) throw Error('RPC did not return a BSC Testnet block.');
  const [count, escrow, bonds] = await Promise.all(['count', 'escrow', 'bonds'].map(async method => numAt(await call(method, [], block.number), 0)));
  const result = { count, escrow, bonds, block: BigInt(block.number), timestamp: Number(BigInt(block.timestamp)), readAt: Date.now() };
  if (!orders) return result;
  const ids = new Set(trackedIds.map(BigInt));
  for (let i = 0n; i < 16n && i < count; i++) ids.add(count - i - 1n);
  const swaps = (await Promise.all([...ids].sort((a, b) => a > b ? -1 : 1).map(id => readSwap(id, block.number)))).filter(s => s.status && s.status !== 'none');
  const addresses = [C.genesisSolver, account, ...trackedSolvers, ...swaps.map(s => s.solver)].filter(a => isAddress(a) && a !== ZERO_ADDRESS).map(a => a.toLowerCase());
  result.swaps = swaps;
  result.solvers = await Promise.all([...new Set(addresses)].map(a => readSolver(a, block.number)));
  return result;
}
export async function sendTx(account, data, value = 0n, onBroadcast) {
  const provider = wallet();
  await ensureChain(provider);
  const [current] = await provider.request({ method: 'eth_accounts' });
  if (current?.toLowerCase() !== account?.toLowerCase() || !isAddress(current)) throw Error('Wallet account changed. Reconnect before signing.');
  const hash = await provider.request({ method: 'eth_sendTransaction', params: [{ to: C.vaultAddress, from: current, data, value: quantity(value), chainId: CHAIN }] });
  onBroadcast?.(hash);
  for (let i = 0; i < 40; i++) {
    // Wallet RPC is usable even when the public browser endpoint is briefly unavailable.
    let receipt;
    try { receipt = await rpc('eth_getTransactionReceipt', [hash]); }
    catch { if (await provider.request({ method: 'eth_chainId' }) === CHAIN) receipt = await provider.request({ method: 'eth_getTransactionReceipt', params: [hash] }); }
    if (receipt) {
      if (receipt.status !== '0x1') throw Error('Transaction reverted. Check the explorer receipt.');
      return receipt;
    }
    await new Promise(resolve => setTimeout(resolve, 2500));
  }
  throw Error('Still waiting for confirmation. Use the explorer link; do not resubmit blindly.');
}
export function openedId(receipt) {
  const log = receipt.logs.find(l => l.address.toLowerCase() === C.vaultAddress.toLowerCase() && l.topics[0] === OPEN_TOPIC);
  if (!log || !isWord(log.topics[1])) throw Error('Receipt missing SwapOpened event.');
  return BigInt(log.topics[1]);
}
