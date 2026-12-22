import { useCallback, useEffect, useMemo, useState } from 'react';
import { useWallet } from '@rhea-finance/zcash-wallet-adapter/react';
import { createNoirClient, createSandboxNoirAdapter, hasNoirExtension, NOIR_MAINNET, prepareNoirPayment, SANDBOX_PAYMENT } from './noirAdapter.js';

export function useNoirWallet(extension, task, say) {
  const wallet = useWallet();
  const { connect, disconnect, isConnected, currentAdapter, adapters } = wallet;
  const [detected, setDetected] = useState(() => hasNoirExtension());
  const [sandbox] = useState(createSandboxNoirAdapter);
  const [sandboxConnection, setSandboxConnection] = useState(null);
  const [rpcLog, setRpcLog] = useState([]);
  const [balances, setBalances] = useState({});
  const [records, setRecords] = useState({});
  const [drafts, setDrafts] = useState({ extension: { to: '', amount: '', memo: '' }, sandbox: SANDBOX_PAYMENT });

  useEffect(() => {
    const update = () => setDetected(hasNoirExtension());
    update();
    window.addEventListener('noirwallet#initialized', update);
    window.addEventListener('focus', update);
    // Some extensions inject asynchronously without dispatching the initialization event.
    const timer = setInterval(update, 1000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('noirwallet#initialized', update);
      window.removeEventListener('focus', update);
    };
  }, []);

  const addRpc = useCallback(entry => setRpcLog(previous => {
    if (entry.status === 'pending') return [entry, ...previous].slice(0, 40);
    return previous.map(row => row.id === entry.id ? entry : row);
  }), []);
  const extensionClient = useMemo(() => createNoirClient(extension, {
    mode: 'extension', onRpc: addRpc, connect: () => connect(extension.name), disconnect,
  }), [extension, addRpc, connect, disconnect]);
  const sandboxClient = useMemo(() => createNoirClient(sandbox, { mode: 'sandbox', onRpc: addRpc }), [sandbox, addRpc]);
  const mode = detected ? 'extension' : 'sandbox';
  const client = detected ? extensionClient : sandboxClient;
  const adapter = detected ? extension : sandbox;
  const connection = detected ? (isConnected && currentAdapter === extension ? extension.connection : null) : sandboxConnection;
  const chainId = detected ? wallet.chainId : sandbox.chainId;
  const draft = drafts[mode], record = records[mode];
  const updateRecord = value => setRecords(prev => ({ ...prev, [mode]: value }));

  useEffect(() => {
    if (!connection || chainId !== NOIR_MAINNET) return;
    let ignore = false;
    client.getBalance().then(value => {
      if (!ignore) setBalances(prev => ({ ...prev, [mode]: { connection, value } }));
    }, () => {
      if (!ignore) setBalances(prev => ({ ...prev, [mode]: { connection, error: true } }));
    });
    return () => { ignore = true; };
  }, [client, connection, chainId, mode, record?.txid]);

  const toggle = () => task(async () => {
    if (connection) {
      await client.disconnect();
      if (!detected) setSandboxConnection(null);
      say('Noir Wallet disconnected.', 'info');
    } else {
      await client.connect();
      if (!detected) setSandboxConnection(sandbox.connection);
      say(detected ? 'Noir Wallet connected.' : 'Sandbox Noir Adapter connected. No extension was contacted.');
    }
  });

  let paymentKey;
  try { paymentKey = JSON.stringify(prepareNoirPayment(draft, mode)); } catch { /* Draft is incomplete or invalid. */ }
  const canSend = Boolean(connection && record?.connection === connection && record?.paymentKey === paymentKey && !record?.sendAttempted && chainId === NOIR_MAINNET);
  const sign = () => task(async () => {
    const payment = prepareNoirPayment(draft, mode);
    const signingConnection = adapter.connection;
    const intent = JSON.stringify({ purpose: 'ShadeZEC NoirWallet transfer intent (not a transaction authorization)',
      origin: window.location.origin, chain: NOIR_MAINNET, mode, nonce: crypto.randomUUID(), ...payment });
    const signature = await client.signMessage(intent);
    updateRecord({ signature, payment, paymentKey: JSON.stringify(payment), connection: signingConnection });
    say('Derived intent signed. No ZEC was sent.');
  });
  const send = () => task(async () => {
    if (!canSend || record.connection !== adapter.connection) throw new Error('Sign the current payment intent with the connected account first.');
    if (detected && !window.confirm(`Request a REAL Zcash mainnet transfer of ${record.payment.amount} ZEC (plus wallet fees) to:\n${record.payment.to}\n\nThis does not settle BSC escrow. Verify the destination and shielded output in NoirWallet before approving.`)) return;
    updateRecord({ ...record, sendAttempted: true });
    try {
      const txid = await client.signAndSendTransaction(record.payment);
      updateRecord({ ...record, txid, sendAttempted: true });
      say(detected ? 'NoirWallet returned a mainnet txid. Confirmation is not tracked here.' : 'Sandbox transfer simulated. Nothing was broadcast.');
    } catch (error) {
      if (detected) throw new Error(`${error.message} Check NoirWallet activity before signing or retrying.`);
      throw error;
    }
  });

  return {
    mode, detected, connection, chainId, toggle, sign, send, canSend, draft, rpcLog, records,
    ready: !detected || adapters.includes(extension),
    balance: balances[mode]?.connection === connection ? balances[mode] : null,
    setDraft: (field, value) => setDrafts(prev => ({ ...prev, [mode]: { ...prev[mode], [field]: value } })),
  };
}
