import { NoirZcashWalletAdapter } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import { DEMO_UA } from './swap.js';

export const NOIR_MAINNET = 'zcash:mainnet';
export const MEMO_LIMIT = 512;
export const memoBytes = memo => new TextEncoder().encode(memo).length;
export const hasNoirExtension = (host = globalThis.window) => typeof host?.noirwallet?.zcash?.request === 'function';
export const SANDBOX_PAYMENT = { to: 'sandbox-noir-recipient', amount: '0.01', memo: '' };
const SANDBOX_ACCOUNT = { shielded: 'sandbox-noir-shielded-account', transparent: 'sandbox-noir-transparent-account' };

export function prepareNoirPayment({ to, amount, memo = '' }, mode) {
  to = to.trim();
  amount = amount.trim();
  if (!to || (mode === 'extension' && (!/^(?:u|zs)1[023456789acdefghjklmnpqrstuvwxyz]+$/i.test(to) || to.toLowerCase() === DEMO_UA))) {
    throw new Error('Enter a mainnet Unified or Sapling recipient address. Never use the demo QR.');
  }
  if (!/^(?:0|[1-9]\d{0,7})(?:\.\d{1,8})?$/.test(amount) || BigInt(amount.replace('.', '')) === 0n) {
    throw new Error('Enter a positive ZEC amount with up to 8 decimal places.');
  }
  if (memoBytes(memo) > MEMO_LIMIT) throw new Error(`Zcash memo must not exceed ${MEMO_LIMIT} UTF-8 bytes.`);
  return { to, amount, memo, fundingSource: 'shielded' };
}

export function createNoirClient(adapter, {
  mode, onRpc = () => {}, connect = () => adapter.connect(), disconnect = () => adapter.disconnect(),
  available = () => mode === 'sandbox' || hasNoirExtension(),
}) {
  const requireAvailable = () => {
    if (!available()) throw new Error('NoirWallet extension is unavailable. No Sandbox fallback was used for this request.');
  };
  const requireAccount = () => {
    requireAvailable();
    if (!adapter.isConnected) throw new Error('Connect Noir Wallet first.');
    if (adapter.chainId !== NOIR_MAINNET) throw new Error('Switch NoirWallet to Zcash mainnet first.');
  };
  const track = async (method, run, option) => {
    const entry = { mode, method, option, id: globalThis.crypto.randomUUID(), at: Date.now() };
    onRpc({ ...entry, status: 'pending' });
    try {
      const result = await run();
      onRpc({ ...entry, status: 'ok' });
      return result;
    } catch (error) {
      onRpc({ ...entry, status: 'failed' });
      throw error;
    }
  };
  return {
    async connect() {
      requireAvailable();
      return track('zcash_requestAccounts', async () => {
        await connect();
        return { shieldedAddress: adapter.shieldedAddress, transparentAddress: adapter.transparentAddress };
      });
    },
    disconnect,
    async getBalance() {
      requireAccount();
      return track('zcash_getBalance', async () => {
        const { shielded, available } = await adapter.getBalance();
        return { shielded, available };
      });
    },
    async signMessage(intentMessage) {
      requireAccount();
      return track('zcash_signMessage', async () => {
        const result = await adapter.signMessage(intentMessage, { signingMode: 'derived' });
        if (result.signingMode !== 'derived' || !result.signature) throw new Error('NoirWallet did not return a derived signature.');
        return result.signature;
      }, 'derived');
    },
    async signAndSendTransaction(draft) {
      requireAccount();
      const payment = prepareNoirPayment(draft, mode);
      return track('zcash_sendTransaction', async () => {
        const txid = await adapter.signAndSendTransaction(payment);
        if (mode === 'extension' && !/^[a-f0-9]{64}$/i.test(txid ?? '')) {
          throw new Error('NoirWallet did not return a valid txid. Check its activity before retrying.');
        }
        return txid;
      }, 'shielded');
    },
  };
}

const ZATS = 100_000_000n;
const toZats = amount => {
  const [whole, decimal = ''] = amount.split('.');
  return BigInt(whole) * ZATS + BigInt(decimal.padEnd(8, '0'));
};
const toZec = zats => `${zats / ZATS}.${String(zats % ZATS).padStart(8, '0')}`;

// An in-memory RPC endpoint passed to the official adapter. Never installed on window.
export function createSandboxNoirProvider() {
  let authorized = false, shielded = 5n * ZATS;
  return {
    on() {},
    async request({ method, params = [] }) {
      if (method === 'zcash_requestAccounts') { authorized = true; return SANDBOX_ACCOUNT; }
      if (method === 'zcash_getAccounts') return authorized ? SANDBOX_ACCOUNT : null;
      if (method === 'zcash_disconnect') { authorized = false; return; }
      if (!authorized) throw Object.assign(new Error('Sandbox wallet is not connected.'), { code: 4100 });
      if (method === 'zcash_getBalance') return { transparent: '0', shielded: toZec(shielded), available: toZec(shielded) };
      if (method === 'zcash_signMessage' && params[1]?.signingMode === 'derived') {
        return { signingMode: 'derived', signature: `sandbox-signature-${globalThis.crypto.randomUUID()}` };
      }
      if (method === 'zcash_sendTransaction' && params[0]?.fundingSource === 'shielded') {
        const amount = toZats(params[0].amount);
        if (amount > shielded) throw new Error('Insufficient simulated shielded balance.');
        shielded -= amount;
        return `sandbox-txid-${globalThis.crypto.randomUUID()}`;
      }
      throw new Error(`Unsupported Sandbox Noir RPC: ${method}`);
    },
  };
}

export const createSandboxNoirAdapter = () => new NoirZcashWalletAdapter({ network: 'mainnet', provider: createSandboxNoirProvider() });
