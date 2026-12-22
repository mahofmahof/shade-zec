import { useCallback, useEffect, useRef, useState } from 'react';
import { useNoirWallet } from './useNoirWallet.js';
import { Action, Badge, BrandMark, Flash, Icon, short, stamp } from './ui.jsx';
import { ComplianceView, InspectorView, SecurityView, SolversView, SwapView, formatBnb } from './views.jsx';
import { SHADE_ZEC_CONFIG as C } from './config.js';
import { DEMO_MAKER, LOCAL_SOLVER, ORCHARD, ZERO_ADDRESS, advance, claimCalldata, claimSwap, encode, freeBond, initialState, isAddress, isWord, makeReceipt, mutateByte, openCalldata, openSwap, parseAmount, prepare, quote, randomHex, refundCalldata, refundSwap, registerCalldata, solverAction, verifyReceipt, withdrawCalldata } from './swap.js';
import { LIVE_DOMAIN, connectWallet, openedId, readSolver, readSwap, readTelemetry, rpc, sendTx, verifyLiveAudit } from './live.js';

const nav = [['Swap','swap'], ['Inspector','inspect'], ['Solvers','solvers'], ['Compliance','file'], ['Security','shield']];
const draft = (live) => ({ reverse: false, amount: '1.00', recipient: live ? '' : C.demoPayout, solver: live ? ZERO_ADDRESS : ORCHARD });
const selection = x => x == null || x === '' ? null : BigInt(x);
const openData = s => openCalldata(s.hashlock, s.noteCommitment, s.auditCommitment, s.expiry, s.stealthRecipient, s.solver);
const hhmm = s => stamp(s).replace(' UTC', '');
const makeDemoTerms = (state, quoteValues, params = {}) => prepare({ ...quoteValues, stealthRecipient: randomHex(20), solver: ORCHARD, maker: DEMO_MAKER, expiry: state.now + 300, reverse: false, domain: state.domain, ...params });
const validId = (id) => { if (!/^\d{1,78}$/.test(String(id)) || BigInt(id) >= 2n ** 256n) throw Error('Enter a valid numeric swap ID.'); return BigInt(id); };

export default function App({ noirAdapter }) {
  const [view, setView] = useState('Swap'), [live, setLive] = useState(false), [terms, setTerms] = useState(() => draft(false));
  const [state, setState] = useState(initialState), [sandboxId, setSandboxId] = useState(null), [liveId, setLiveId] = useState(null);
  const [account, setAccount] = useState(''), [data, setData] = useState(null), [rpcError, setRpcError] = useState(''), [syncing, setSyncing] = useState(false);
  const [knownOrders, setKnownOrders] = useState({}), [knownSolvers, setKnownSolvers] = useState({}), [local, setLocal] = useState({});
  const trackedIds = useRef(new Set()), trackedSolvers = useRef(new Set()), readSeq = useRef(0);
  const [notice, setNotice] = useState(null), [broadcast, setBroadcast] = useState(''), [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [auditId, setAuditId] = useState(''), [latest, setLatest] = useState(null), [auditor, setAuditorText] = useState(''), [result, setResult] = useState(null);
  const say = (text, tone = 'success') => setNotice({ text, tone });
  const setAuditor = (s) => { setAuditorText(s); setResult(null); };
  const selectedId = live ? liveId : sandboxId;
  const select = (id) => (live ? setLiveId : setSandboxId)(selection(id));
  const solvers = live ? Object.values({ ...Object.fromEntries((data?.solvers ?? []).map(s => [s.address, s])), ...knownSolvers }) : state.solvers;
  const swaps = live ? Object.values({ ...Object.fromEntries((data?.swaps ?? []).map(s => [s.id.toString(), s])), ...knownOrders }).map(s => {
    const payload = local[s.hashlock];
    if (!payload || payload.auditCommitment !== s.auditCommitment || payload.maker !== s.maker) return s;
    return { ...payload, ...s, ...(s.status === 'claimed' && s.claimedNullifier === payload.nullifier ? { revealed: payload.preimage } : {}) };
  }).sort((a, b) => a.id > b.id ? -1 : 1) : state.swaps;
  const active = swaps.find(s => s.id === selectedId);
  const now = live ? data?.timestamp : state.now;

  const refresh = useCallback(async (overrideAccount, forceOrders = live) => {
    const seq = ++readSeq.current;
    setSyncing(true);
    try {
      const snapshot = await readTelemetry({ orders: forceOrders, account: typeof overrideAccount === 'string' ? overrideAccount : account, trackedIds: [...trackedIds.current], trackedSolvers: [...trackedSolvers.current] });
      if (seq === readSeq.current) {
        setData(prev => ({ ...prev, ...snapshot })); setRpcError('');
        if (snapshot.swaps) {
          setLiveId(prev => prev ?? snapshot.swaps[0]?.id ?? null);
          setKnownOrders(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => !snapshot.swaps.some(s => String(s.id) === id))));
        }
        if (snapshot.solvers) setKnownSolvers(prev => Object.fromEntries(Object.entries(prev).filter(([a]) => !snapshot.solvers.some(s => s.address === a))));
      }
      return snapshot;
    } catch (e) { if (seq === readSeq.current) setRpcError(e.message); return null; }
    finally { if (seq === readSeq.current) setSyncing(false); }
  }, [account, live]);

  useEffect(() => {
    if (!live && view !== 'Security') return;
    refresh();
    const interval = setInterval(() => { if (!busyRef.current) refresh(); }, 20_000);
    return () => { clearInterval(interval); readSeq.current++; setSyncing(false); };
  }, [live, view, refresh]);
  useEffect(() => {
    const provider = window.ethereum;
    if (!live || !provider?.on) return;
    const handleAccounts = (accounts) => setAccount(accounts[0]?.toLowerCase() ?? '');
    const handleChain = (chain) => { if (chain !== '0x61') { setAccount(''); say('Wallet left BSC Testnet. Reconnect before signing.', 'info'); } };
    provider.on('accountsChanged', handleAccounts); provider.on('chainChanged', handleChain);
    return () => { provider.removeListener?.('accountsChanged', handleAccounts); provider.removeListener?.('chainChanged', handleChain); };
  }, [live]);
  useEffect(() => { window.scrollTo(0, 0); }, [view]);
  useEffect(() => {
    if (!notice || busy) return;
    const timer = setTimeout(() => setNotice(null), 9000);
    return () => clearTimeout(timer);
  }, [notice, busy]);

  async function task(fn) {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setNotice(null);
    try { await fn(); }
    catch (e) { say(e.message || 'Action failed.', 'danger'); }
    finally { busyRef.current = false; setBusy(false); }
  }
  async function getSigner() {
    const signer = account || await connectWallet();
    setAccount(signer); return signer;
  }
  const connect = () => task(async () => { const a = await connectWallet(); setAccount(a); say(`Connected ${short(a)} on BSC Testnet (97).`); });
  const send = (signer, calldata, value) => { setBroadcast(''); return sendTx(signer, calldata, value, hash => { setBroadcast(hash); say('Transaction broadcast. Waiting for confirmation…', 'info'); }); };
  const resetAudit = () => { setLatest(null); setAuditor(''); setAuditId(''); };
  const switchMode = (value) => {
    if (busyRef.current || live === value) return;
    setLive(value); setTerms(draft(value)); setNotice(null); setBroadcast(''); resetAudit();
    if (value && window.ethereum?.request) connect();
    if (!value) setAccount('');
  };
  const reset = () => { setState(initialState()); setSandboxId(null); setTerms(draft(false)); resetAudit(); say('Sandbox reset. Clock, swaps and collateral returned to initial state.', 'info'); };
  const fresh = () => { setTerms(t => ({ ...t, recipient: randomHex(20) })); say('Fresh random demonstration address generated. It has no spendable key.', 'info'); };
  const updateLiveOrder = async (id) => {
    trackedIds.current.add(id);
    const s = await readSwap(id);
    setKnownOrders(list => ({ ...list, [String(id)]: s }));
    return s;
  };

  const open = () => task(async () => {
    const q = quote(terms.amount, terms.reverse);
    const recipient = terms.recipient.trim().toLowerCase();
    if (!isAddress(recipient) || recipient === ZERO_ADDRESS) throw Error('Enter a nonzero 20-byte BNB recipient address.');
    if (!live) {
      const s = await makeDemoTerms(state, q, { stealthRecipient: recipient, solver: terms.solver, reverse: terms.reverse });
      const next = openSwap(state, s); setState(next); setSandboxId(next.swaps[0].id);
      say(`Swap opened · ${formatBnb(s.value)} escrowed${next.swaps[0].bondLock ? ` · ${formatBnb(next.swaps[0].bondLock)} solver bond locked` : ''}.`);
    } else {
      if (recipient === C.demoPayout.toLowerCase()) throw Error('Use a recipient you control, not the demo payout address.');
      const signer = await getSigner();
      if (recipient === signer) throw Error('The vault requires a recipient different from the maker.');
      if (terms.solver === signer) throw Error('The vault requires a solver different from the maker.');
      const head = await rpc('eth_getBlockByNumber', ['latest', false]);
      const s = await prepare({ ...q, stealthRecipient: recipient, solver: terms.solver, maker: signer, expiry: Number(BigInt(head.timestamp)) + 900, reverse: terms.reverse, domain: LIVE_DOMAIN });
      setLocal(v => ({ ...v, [s.hashlock]: s }));
      say('Confirm the openSwap transaction in MetaMask. Keep this tab open for the local claim secrets.', 'info');
      const receipt = await send(signer, openData(s), s.value);
      const id = openedId(receipt); trackedIds.current.add(id); setLiveId(id);
      await refresh(signer, true); say(`Testnet swap #${id} confirmed. No Zcash funds were sent.`);
    }
  });

  const claim = (id, preimage = '', nullifier = '') => task(async () => {
    const s = swaps.find(x => x.id === id);
    if (!s) throw Error('Select an open swap first.');
    const p = preimage.trim() || s.preimage, n = nullifier.trim() || s.nullifier;
    if (!isWord(p) || !isWord(n)) throw Error('No claim secrets available. Select this swap, then enter bytes32 preimage and nullifier in the Swap timeline.');
    if (!live) {
      const next = await claimSwap(state, id, p, n);
      setState(next); setSandboxId(id);
      setLatest(await makeReceipt(next.swaps.find(x => x.id === id)));
      say(`Claim verified · ${formatBnb(s.value)} paid to ${short(s.stealthRecipient)} · collateral released.`);
    } else {
      const signer = await getSigner(); await send(signer, claimCalldata(id, p, n));
      setLiveId(id); setKnownOrders(rows => ({ ...rows, [String(id)]: { ...s, status: 'claimed', revealed: p, claimedNullifier: n } })); await refresh(signer, true); say(`Claim for testnet swap #${id} confirmed.`);
    }
  });
  const refund = (id) => task(async () => {
    if (id == null) throw Error('Select an open swap first.');
    if (!live) {
      const next = refundSwap(state, id); setState(next);
      const s = next.swaps.find(x => x.id === id);
      say(`Refund executed · ${formatBnb(s.paid)} returned to maker${s.bondLock ? ` including ${formatBnb(s.bondLock)} slashed bond` : ''}.`);
    } else {
      const signer = await getSigner(); await send(signer, refundCalldata(id));
      const s = swaps.find(x => x.id === id);
      if (s) setKnownOrders(rows => ({ ...rows, [String(id)]: { ...s, status: 'refunded' } }));
      await refresh(signer, true); say(`Refund for testnet swap #${id} confirmed.`);
    }
  });
  const advanceTime = () => { const delta = Math.max(60, (active?.status === 'open' ? active.expiry : state.now) - state.now + 1); setState(advance(state, delta)); say(`Sandbox clock advanced ${delta}s${active?.status === 'open' ? ' past the timelock' : ''}.`, 'info'); };

  const runScenario = (kind) => task(async () => {
    const q = quote('1', false);
    const solver = state.solvers.find(s => s.address === ORCHARD && s.active && freeBond(s) >= q.value / 10n)
      ?? state.solvers.find(s => s.active && freeBond(s) >= q.value / 10n);
    if (kind === 'timeout' && !solver) throw Error('No solver has enough free bond for the timeout scenario. Top up a solver or reset the sandbox.');
    const payload = await makeDemoTerms(state, q, { solver: solver?.address ?? ZERO_ADDRESS });
    let next = openSwap(state, payload), s = next.swaps[0];
    if (kind === 'bad') {
      try { await claimSwap(next, s.id, mutateByte(s.preimage), s.nullifier); throw Error('Scenario did not reject bad preimage.'); }
      catch (e) { if (e.message !== 'InvalidPreimage') throw e; say('InvalidPreimage · SHA-256 mismatch. Escrow and collateral remain locked.', 'danger'); }
    } else if (kind === 'timeout') {
      next = refundSwap(advance(next, s.expiry - next.now + 1), s.id);
      say(`Timeout settled · ${formatBnb(s.value)} principal + ${formatBnb(s.bondLock)} slashed bond paid to maker.`);
    } else {
      next = await claimSwap(next, s.id, s.preimage, s.nullifier);
      setLatest(await makeReceipt(next.swaps[0]));
      if (kind === 'replay') {
        const second = await makeDemoTerms(next, q, { solver: solver?.address ?? ZERO_ADDRESS });
        next = openSwap(next, second); s = next.swaps[0];
        try { await claimSwap(next, s.id, s.preimage, payload.nullifier); throw Error('Scenario did not reject replay.'); }
        catch (e) { if (e.message !== 'NullifierAlreadyUsed') throw e; say('NullifierAlreadyUsed · the first payout stands; the second swap remains open.', 'danger'); }
      } else say('Happy path settled · secret verified, principal paid, bond unlocked, and audit receipt generated.');
    }
    setState(next); setSandboxId(s.id);
  });

  const solverMutation = (kind, { fee, metadata, amount }) => task(async () => {
    const value = kind === 'register' && /^0+(?:\.0+)?$/.test(amount.trim()) ? 0n : parseAmount(amount);
    const feeBps = kind === 'register' && /^\d+$/.test(fee) ? Number(fee) : -1;
    if (kind === 'register' && (feeBps < 0 || feeBps > 500)) throw Error('Advertised fee must be 0–500 basis points.');
    if (live) {
      const signer = await getSigner();
      const calldata = kind === 'register' ? registerCalldata(feeBps, metadata) : kind === 'topUp' ? encode('topUp') : withdrawCalldata(value);
      await send(signer, calldata, kind === 'withdraw' ? 0n : value);
      trackedSolvers.current.add(signer); await refresh(signer, true);
    } else setState(solverAction(state, kind, { value, feeBps, metadata }));
    say({ register: 'Solver registered.', topUp: 'Solver bond topped up.', withdraw: 'Free collateral withdrawn.' }[kind]);
  });
  const lookupSwap = (id) => task(async () => { const n = validId(id); const s = await updateLiveOrder(n); if (s.status === 'none') { trackedIds.current.delete(n); setKnownOrders(rows => { const next = { ...rows }; delete next[String(n)]; return next; }); throw Error('No swap exists at that ID.'); } setLiveId(n); say(`Loaded testnet swap #${n}.`); });
  const lookupSolver = (address) => task(async () => { const a = address.trim().toLowerCase(); if (!isAddress(a) || a === ZERO_ADDRESS) throw Error('Enter a valid nonzero BNB address.'); const s = await readSolver(a); trackedSolvers.current.add(a); setKnownSolvers(v => ({ ...v, [a]: s })); say(`Loaded solver ${short(a)}.`); });
  const generateReceipt = (s) => task(async () => { setLatest(await makeReceipt(s)); setAuditId(String(s.id)); say(`Selective disclosure receipt generated for swap #${s.id}.`); });
  const verify = () => task(async () => {
    setResult(null);
    let receipt, id;
    try { receipt = JSON.parse(auditor); id = validId(receipt?.swapId); }
    catch { setResult({ ok: false, text: 'Malformed receipt JSON or swap ID.' }); return; }
    const domain = live ? LIVE_DOMAIN : state.domain;
    if (receipt.domain !== domain) { setResult({ ok: false, text: 'Receipt belongs to another network or sandbox session.' }); return; }
    try {
      const s = live ? await readSwap(id) : swaps.find(s => s.id === id);
      const ok = await verifyReceipt(receipt, s, domain) && (!live || await verifyLiveAudit(id, receipt.auditCommitment));
      setResult({ ok, text: ok ? 'Receipt fields match the note and audit commitments stored for this settled swap.' : 'Receipt fields or commitment do not match this settled swap.' });
    } catch (e) { setResult({ ok: false, unavailable: live, text: e.message }); }
  });
  const noir = useNoirWallet(noirAdapter, task, say);
  const props = { noir, live, view, setView, active, selectedId, swaps, select, state, data, terms, setTerms, solvers, busy, runScenario, fresh, open, claim, advance: advanceTime, refund, account, connect, now, feed: state.feed, solverMutation, lookupSwap, lookupSolver, inspect: id => { select(id); setView('Inspector'); }, refresh: () => refresh(), auditId, setAuditId, generateReceipt, latest, auditor, setAuditor, verify, result };
  return <div className="app">
    <header className="topbar"><div className="nav-shell"><button className="brand" onClick={() => setView('Swap')} aria-label="ShadeZEC home"><BrandMark/><span>Shade<span>ZEC</span></span><Badge tone="gold">v2</Badge></button><nav aria-label="Main navigation">{nav.map(([name, icon]) => <button key={name} type="button" aria-current={view === name ? 'page' : undefined} className={view === name ? 'nav-active' : ''} onClick={() => setView(name)}><Icon name={icon} size={16}/>{name}</button>)}</nav><div className="mode segmented" aria-label="Execution mode"><button title="Interactive Sandbox" aria-pressed={!live} onClick={() => switchMode(false)} disabled={busy} className={!live ? 'selected' : ''}><i/> <span>Sandbox</span></button><button title="Live BSC Testnet (97)" aria-pressed={live} onClick={() => switchMode(true)} disabled={busy} className={live ? 'selected' : ''}><i/> <span>Live BSC&nbsp;97</span></button></div></div><div className="shell noir-topbar"><Badge dot tone={noir.detected ? 'success' : 'gold'}>{noir.detected ? 'NoirWallet Extension Detected' : 'Sandbox Noir Adapter'}</Badge><Action icon="wallet" onClick={noir.toggle} disabled={busy || !noir.ready} aria-label={noir.connection ? 'Disconnect Noir Wallet' : 'Connect Noir Wallet'} title={noir.connection ? 'Disconnect Noir Wallet' : undefined}>{noir.connection ? <>Noir Wallet Connected {noir.connection.shielded && <code>{short(noir.connection.shielded, 5)}</code>}</> : 'Connect Noir Wallet'}</Action></div></header>
    <div className="statusbar"><div className="shell status-inner"><span className="network"><i/>{live ? 'LIVE BSC TESTNET' : 'INTERACTIVE SANDBOX'}<span className="status-dot">/</span><span className="status-muted">{live ? 'CHAIN ID 97' : 'NO WALLET REQUIRED'}</span></span><div className="status-actions">{live ? <><span className="clock"><Icon name="pulse" size={15}/>{data ? `BLOCK ${data.block}` : 'AWAITING RPC'}</span><Action icon="wallet" onClick={connect} disabled={busy}>{account ? short(account, 4) : 'Connect MetaMask'}</Action></> : <><span className="clock"><Icon name="clock" size={15}/><span>Sandbox clock</span><b>{hhmm(state.now)} UTC</b></span><Action className="reset" icon="reset" disabled={busy} onClick={reset}>Reset</Action></>}</div></div></div>
    <main className="shell main-content" aria-busy={busy}>
      {notice && <div className="notice-row"><Flash notice={notice}/><button type="button" className="text-btn" aria-label="Dismiss message" onClick={() => setNotice(null)}>×</button></div>}
      {broadcast && live && <div className="tx-link"><a target="_blank" rel="noreferrer" href={`${C.explorerBaseUrl}/tx/${broadcast}`}>View transaction {short(broadcast)} <Icon name="external" size={13}/></a></div>}
      {live && view !== 'Security' && rpcError && <div className="live-banner" role="status"><Icon name="warning"/><div><strong>Testnet RPC unavailable</strong><p>{data ? 'Last successful snapshot shown. ' : 'Live data is not yet available. '}{rpcError}</p></div><Action icon="reset" disabled={syncing} onClick={() => refresh()}>Retry RPC</Action></div>}
      {view === 'Swap' ? <SwapView key={`${live}-${selectedId ?? 'draft'}`} {...props}/> : view === 'Inspector' ? <InspectorView {...props}/> : view === 'Solvers' ? <SolversView {...props}/> : view === 'Compliance' ? <ComplianceView {...props}/> : <SecurityView noir={noir} data={data} error={rpcError} refresh={() => refresh()} syncing={syncing}/>}
    </main>
    <footer className="shell footer"><div><BrandMark size={23}/> <strong>ShadeZEC</strong><span> / </span> BNB Chain Privacy Hackathon</div><div><span>Shielded Labs × NoirWallet track</span><a target="_blank" rel="noreferrer" href={`${C.explorerBaseUrl}/address/${C.vaultAddress}`}>Testnet Vault <Icon name="external" size={13}/></a></div></footer>
  </div>;
}
