import { useState } from 'react';
import JudgeDemo from './JudgeDemo.jsx';
import { Action, Badge, Circuit, Coin, Copy, Icon, Panel, QR, idLabel, short, stamp } from './ui.jsx';
import { ABI, RATE, ZERO_ADDRESS, bondFor, claimCalldata, freeBond, hashPreimage, openCalldata, paymentUri, quote, refundCalldata, units } from './swap.js';
import { MEMO_LIMIT, memoBytes, NOIR_MAINNET } from './noirAdapter.js';
import { SHADE_ZEC_CONFIG as C } from './config.js';

const stages = [
  ['lock', 'Escrow locked', 'Principal secured in the BNB vault'],
  ['shield', 'Shielded note committed', 'An opaque Orchard demo commitment anchors the intent'],
  ['key', 'Preimage revealed & verified', 'SHA-256 preimage checks against the hashlock'],
  ['check', 'Stealth payout & receipt', 'Principal paid to the recipient; bond released'],
];
const presets = [
  ['happy', 'play', 'Run Happy Path', 'Settle an end-to-end swap', 'gold'],
  ['bad', 'warning', 'Bad Preimage', 'Reject an invalid SHA-256 secret', 'rose'],
  ['timeout', 'timer', 'Solver Timeout', 'Refund principal & slash bond', 'amber'],
  ['replay', 'repeat', 'Nullifier Replay', 'Reject a reused nullifier', 'mint'],
];
export const formatBnb = (n) => `${units(n, 18, 6)} tBNB`;
const statusText = s => s.status === 'refunded' && s.bondLock ? 'Refunded / slashed' : ({ open: 'Open', claimed: 'Claimed', refunded: 'Refunded' }[s.status] || 'Unknown');
const statusTone = s => ({ open: 'gold', claimed: 'success', refunded: 'danger' }[s.status]);
const link = (kind, value) => `${C.explorerBaseUrl}/${kind}/${value}`;
const demoMemo = reverse => reverse ? 'ShadeZEC v2 · shielded delivery' : 'ShadeZEC v2 · shielded settlement';

export function SwapView(p) {
  const { live, active, terms, setTerms, solvers, busy, runScenario, fresh, open, claim, advance, refund, account, connect, now, setView } = p;
  const { reverse, amount, recipient, solver } = terms;
  const selectedSolver = solvers.find(s => s.address === solver);
  let q; try { q = quote(amount, reverse); } catch { /* invalid draft */ }
  const lock = solver !== ZERO_ADDRESS && q ? bondFor(q.value) : 0n;
  const uri = active?.receiptData ? paymentUri(active.zats, active.receiptData.memo) : q ? paymentUri(q.zats, demoMemo(reverse)) : '';
  const [uriOpen, setUriOpen] = useState(false);
  const [inputPreimage, setInputPreimage] = useState('');
  const [inputNullifier, setInputNullifier] = useState('');
  const [claimInputs, setClaimInputs] = useState(false);
  const flip = (direction) => setTerms({ ...terms, reverse: direction, amount: q ? direction ? units(q.value) : units(q.zats, 8) : amount });
  const step = active?.status === 'claimed' ? 4 : active ? 2 : 0;
  return <>
    <section className="hero"><Circuit/><div className="hero-content"><div className="eyebrow"><span className="tiny-dot"/> SHADEZEC PROTOCOL <span className="eyebrow-rule"/> BNB CHAIN PRIVACY TRACK</div><h1>Private liquidity.<br/><span>Verifiable settlement.</span></h1><p>Swap shielded ZEC and BNB with bonded solvers, hash-locked escrow, and selective disclosure.</p><div className="hero-tags"><Badge tone="success" dot>{live ? 'BSC TESTNET 97' : 'SANDBOX READY'}</Badge><span><Icon name="lock" size={13}/> Non-custodial escrow</span></div></div></section>
    {!live && <JudgeDemo/>}
    {!live ? <section className="scenarios" aria-label="One-click scenarios"><div className="section-label"><h2><Icon name="bolt" size={15}/> ONE-CLICK SCENARIOS</h2><span>Run a complete protocol flow — no wallet required</span></div><div className="scenario-grid">{presets.map(([key, icon, title, sub, tone]) => <button key={key} className={`scenario ${tone}`} title={{ happy: 'Run Happy Path', bad: 'Simulate Bad Preimage', timeout: 'Simulate Solver Timeout & Slash', replay: 'Simulate Nullifier Replay' }[key]} disabled={busy} onClick={() => runScenario(key)}><span className="scenario-icon"><Icon name={icon} size={18}/></span><span className="scenario-desc"><strong>{title}</strong><small>{sub}</small></span><Icon name="chevron" className="scenario-arrow" size={15}/></button>)}</div></section> : <div className="live-banner"><Icon name="warning" size={19}/><div><strong>Testnet only · BNB leg executes on-chain</strong><p>Escrow does not verify or initiate Zcash payments. Quotes and note data are demonstrations. Never fund the demo QR.</p></div>{!account && <Action icon="wallet" onClick={connect} disabled={busy}>Connect wallet</Action>}</div>}
    <div className="main-grid">
      <Panel title="Private Swap" icon="swap" hint="Configure a shielded liquidity order" action={<Badge tone="gold">{live ? 'BSC 97' : 'SANDBOX'}</Badge>}>
        <div className="segmented direction" aria-label="Swap direction"><button aria-pressed={!reverse} className={!reverse ? 'selected' : ''} onClick={() => reverse && flip(false)}>ZEC <Icon name="arrow" size={13}/> BNB</button><button aria-pressed={reverse} className={reverse ? 'selected' : ''} onClick={() => !reverse && flip(true)}>BNB <Icon name="arrow" size={13}/> ZEC</button></div>
        <div className="amounts"><label className="amount-box"><span className="field-kicker">YOU SEND</span><span className="amount-row"><input type="text" aria-label="Amount to send" inputMode="decimal" value={amount} onChange={e => setTerms({ ...terms, amount: e.target.value })}/><span className="token"><Coin bnb={reverse}/>{reverse ? 'tBNB' : 'ZEC'}</span></span><small>{reverse ? 'BNB Smart Chain Testnet' : 'Zcash · Shielded pool'}</small></label>
        <button className="flip" type="button" onClick={() => flip(!reverse)} aria-label="Reverse direction"><Icon name="down" size={17}/></button>
        <div className="amount-box receive"><span className="field-kicker">YOU RECEIVE <em>EST.</em></span><span className="amount-row"><output>{q ? reverse ? units(q.zats, 8, 6) : units(q.value, 18, 6) : '—'}</output><span className="token"><Coin bnb={!reverse}/>{reverse ? 'ZEC' : 'tBNB'}</span></span><small>{reverse ? 'Zcash · Shielded pool' : 'BNB Smart Chain Testnet'}</small></div></div>
        <div className="rate"><span><Icon name="pulse" size={14}/> Indicative demo rate</span><strong>1 ZEC ≈ {RATE} tBNB</strong></div>
        <div className="field"><label htmlFor="recipient">Stealth recipient <span>BNB ADDRESS</span></label><div className="input-combo"><input id="recipient" className="mono" spellCheck="false" value={recipient} placeholder="0x… controlled BNB address" onChange={e => setTerms({ ...terms, recipient: e.target.value })}/>{!live && <Action icon="bolt" title="Generate Fresh Stealth Address" aria-label="Generate Fresh Stealth Address" onClick={fresh}>Generate</Action>}</div>{live && <small>Use a separate wallet address you control; it cannot be the maker address.</small>}</div>
        <div className="field"><label htmlFor="solver-quote">Solver quote</label><select id="solver-quote" value={solver} onChange={e => setTerms({ ...terms, solver: e.target.value })}>{solver !== ZERO_ADDRESS && !selectedSolver && <option value={solver}>Loading solver…</option>}{solvers.filter(s => s.active || s.address === solver).map(s => <option key={s.address} value={s.address}>{s.metadata || short(s.address)} · {(s.feeBps / 100).toFixed(2)}% quote · {formatBnb(freeBond(s))} free</option>)}<option value={ZERO_ADDRESS}>Direct P2P · 0.00% · No bond</option></select></div>
        <div className="bond-line"><span><Icon name="lock" size={14}/> {solver === ZERO_ADDRESS ? 'No solver collateral' : 'Required solver lock · 10%'}</span><strong>{formatBnb(lock)}</strong></div>
        <Action className="primary wide" icon="lock" disabled={busy || !q} onClick={open}>{live ? 'Open Testnet Escrow' : 'Open Private Swap'}<Icon name="chevron" className="end-icon" size={16}/></Action>
      </Panel>
      <div className="stack">
        <Panel title="Settlement Timeline" icon="solvers" hint={active ? `Swap ${idLabel(active.id)} · SHA-256 HTLC` : 'Follow the lifecycle of a private swap'} action={<Badge dot tone={active ? statusTone(active) : ''}>{active ? statusText(active) : 'Awaiting swap'}</Badge>}>
          <ol className="timeline">{stages.map(([icon, title, sub], i) => <li key={title} className={i < step ? 'done' : i === step && active?.status !== 'refunded' ? 'current' : ''}><span className="step-icon"><Icon name={i < step ? 'check' : icon} size={17}/></span><div><strong>{title}</strong><small>{sub}</small></div><span className="step-number">0{i + 1}</span></li>)}</ol>
          {active && <div className="swap-summary"><span>Timelock <b>{stamp(active.expiry)}</b></span><span>Remaining <b>{now == null ? '—' : `${Math.max(0, active.expiry - now)}s`}</b></span>{active.status === 'refunded' && <span>Maker payout <b>{formatBnb(active.value + active.bondLock)}</b></span>}{active.status === 'claimed' && active.receiptData && <button className="text-btn" onClick={() => setView('Compliance')}>Open audit receipt <Icon name="arrow" size={14}/></button>}</div>}
          {live && active?.status === 'open' && <><button className="text-btn" onClick={() => setClaimInputs(v => !v)}>{claimInputs ? 'Hide claim inputs' : 'Enter preimage & nullifier manually'}</button>{claimInputs && <div className="field claim-inputs"><input aria-label="Claim preimage" className="mono" placeholder="bytes32 preimage" value={inputPreimage} onChange={e => setInputPreimage(e.target.value)}/><input aria-label="Claim nullifier" className="mono" placeholder="bytes32 nullifier" value={inputNullifier} onChange={e => setInputNullifier(e.target.value)}/></div>}</>}
          <div className="manual"><Action icon="key" onClick={() => claim(active?.id, inputPreimage, inputNullifier)} disabled={busy || active?.status !== 'open' || (live && !active?.preimage && (!inputPreimage || !inputNullifier))}>Reveal / Claim</Action>{!live && <Action icon="clock" onClick={advance} disabled={busy}>Advance Clock</Action>}<Action icon="reset" onClick={() => refund(active?.id)} disabled={busy || active?.status !== 'open'}>Refund</Action></div>
        </Panel>
        <Panel title="Shielded Payment Request" icon="qr" className="payment" hint="ZIP-321 · Orchard demo receiver" action={<Action icon="qr" disabled={!uri} onClick={() => setUriOpen(v => !v)} aria-expanded={uriOpen}>{uriOpen ? 'Hide QR' : 'Show QR'}</Action>}>
          <div className="payment-body">{uriOpen && uri && <QR text={uri}/>}<div><div className="field-kicker">ZCASH PAYMENT URI <Badge tone="gold">DO NOT FUND</Badge></div><code className="uri" title={uri}>{uri || 'Enter an amount to preview the URI'}</code><small>Uses a public test vector. It is not a payment destination.</small></div></div><Copy value={uri} label="Copy URI"/>
        </Panel>
      </div>
    </div>
    <NoirPayment noir={p.noir} busy={busy} inspect={() => setView('Inspector')}/>
  </>;
}

function SwapPicker({ swaps, active, select, label = 'Selected swap' }) {
  return <label className="swap-picker"><span>{label}</span><select value={active ? String(active.id) : ''} onChange={e => select(e.target.value)}><option value="">{swaps.length ? 'Choose a swap' : 'No swaps yet'}</option>{swaps.map(s => <option key={String(s.id)} value={String(s.id)}>{idLabel(s.id)} · {statusText(s)} · {formatBnb(s.value)}</option>)}</select></label>;
}
export function ViewHead({ label, title, text, children }) { return <header className="view-head"><div><div className="eyebrow"><span className="tiny-dot"/>{label}</div><h1>{title}</h1><p>{text}</p></div>{children}</header>; }
const kv = (rows) => <dl className="kv">{rows.map(([key, value, tone]) => <div key={key}><dt>{key}</dt><dd className={tone}>{value ?? '—'}</dd></div>)}</dl>;
function NoirMode({ noir }) {
  return <Badge dot tone={noir.detected ? 'success' : 'gold'}>{noir.detected ? 'Zcash Mainnet' : 'Sandbox · No Broadcast'}</Badge>;
}

function NoirPayment({ noir, busy, inspect }) {
  const { draft, setDraft, detected, connection, balance } = noir;
  const bytes = memoBytes(draft.memo);
  const wrongNetwork = connection && noir.chainId !== NOIR_MAINNET;
  return <Panel title="NoirWallet Shielded Payment" icon="wallet" hint="Shielded Labs × NoirWallet · separate from BSC escrow" action={<NoirMode noir={noir}/>}>
    <div className="live-banner"><Icon name={detected ? 'warning' : 'shield'}/><div>
      <strong>{detected ? 'Live Zcash mainnet · real funds' : 'Interactive Sandbox · no wallet required'}</strong>
      <p>{detected ? 'Enter a verified shielded destination. Sending requests a real transfer plus network fees after explicit confirmation and wallet approval. Do not fund the demo QR.' : 'Sign and send against an in-memory NoirWallet provider. No keys, proof, fees, or chain broadcast.'}</p>
    </div></div>
    {connection && <div className="noir-balances" role="status">
      {wrongNetwork ? 'Switch NoirWallet to Zcash mainnet before signing or sending.' : balance?.error ? 'NoirWallet balance unavailable.' : balance?.value ? <><span>Shielded <b>{balance.value.shielded ?? '—'} ZEC</b></span><span>Available <b>{balance.value.available ?? '—'} ZEC</b></span></> : 'Reading NoirWallet balance…'}
    </div>}
    <div className="noir-fields">
      <div className="field"><label htmlFor="noir-to">Zcash recipient</label><input id="noir-to" value={draft.to} className="mono" spellCheck="false" placeholder={detected ? 'Mainnet Unified or Sapling address' : 'Sandbox recipient'} onChange={e => setDraft('to', e.target.value)} disabled={busy}/></div>
      <div className="field"><label htmlFor="noir-amount">Amount (ZEC)</label><input id="noir-amount" value={draft.amount} inputMode="decimal" placeholder="0.00" onChange={e => setDraft('amount', e.target.value)} disabled={busy}/></div>
    </div>
    <div className="field"><label htmlFor="noir-memo">Memo (optional) <span className={bytes > MEMO_LIMIT ? 'noir-error' : undefined}>{bytes} / {MEMO_LIMIT} UTF-8 BYTES</span></label><textarea id="noir-memo" rows="2" value={draft.memo} aria-invalid={bytes > MEMO_LIMIT} onChange={e => setDraft('memo', e.target.value)} disabled={busy}/></div>
    <div className="manual">
      {!connection && <Action icon="wallet" disabled={busy || !noir.ready} onClick={noir.toggle}>Connect Noir Wallet</Action>}
      <Action icon="key" disabled={busy || !connection || wrongNetwork || bytes > MEMO_LIMIT} onClick={noir.sign}>Sign Intent (Derived)</Action>
      <Action className="primary" icon="shield" disabled={busy || !noir.canSend} onClick={noir.send}>Send Shielded ZEC via NoirWallet</Action>
      <Action icon="inspect" onClick={inspect}>View in Inspector</Action>
    </div>
    <p className="fine">Signing does not move funds. Re-sign after changing payment details or reconnecting. The Zcash transfer does not redeem or release BSC escrow.</p>
  </Panel>;
}

function NoirInspector({ noir }) {
  const { rpcLog, records } = noir;
  return <Panel title="NoirWallet Adapter RPC Log" hint="App-initiated calls · wallet payloads omitted" icon="terminal" action={<NoirMode noir={noir}/>}>
    {!rpcLog.length ? <div className="empty">Connect Noir Wallet, sign an intent and send from the Swap tab to see the RPC lifecycle.</div> :
      <ol className="noir-log" aria-label="NoirWallet RPC activity">{rpcLog.map(row => <li key={row.id}>
        <time dateTime={new Date(row.at).toISOString()}>{new Date(row.at).toLocaleTimeString()}</time>
        <code>{row.method}{row.option ? ` [${row.option}]` : ''}</code>
        <Badge tone={row.mode === 'extension' ? 'success' : 'gold'}>{row.mode === 'extension' ? 'Extension' : 'Sandbox'}</Badge>
        <Badge tone={row.status === 'failed' ? 'danger' : ''}>{row.status}</Badge>
      </li>)}</ol>}
    {Object.entries(records).map(([mode, record]) => <section className="noir-artifacts" key={mode}>
      <Badge tone={mode === 'extension' ? 'success' : 'gold'}>{mode === 'extension' ? 'Latest extension intent · mainnet' : 'Latest simulated intent · Sandbox'}</Badge>
      {kv([['Derived signature', <code>{record.signature}</code>], [mode === 'extension' ? 'ZEC txid (not confirmation)' : 'Simulated txid', record.txid ? <code>{record.txid}</code> : 'No txid returned']])}
    </section>)}
    <p className="fine">Shown for this browser session only. Artifacts are not sent to BSC or linked to its selected escrow record. Keep wallet-related artifacts private.</p>
  </Panel>;
}

function Feed({ live, feed, data }) {
  return <Panel title="Dual-chain block feed" icon="pulse" hint={live ? 'Live BSC head · no Zcash node connected' : 'Sandbox activity across both simulated chains'}>
    {live ? kv([['BNB Smart Chain', data ? `Block ${data.block} · ${stamp(data.timestamp)}` : 'No RPC snapshot'], ['Zcash shielded pool', 'Simulation only — no live blocks']]) : feed.length ? <div className="feed">{feed.slice(0, 12).map(f => <article key={f.n}><time>{stamp(f.now)}</time><div><b>BNB #{24_180_000 + f.n}</b><span>{f.title}{f.id != null ? ` · ${idLabel(f.id)}` : ''}</span></div><div><b>ZEC #{2_631_000 + f.n}</b><span>{f.zec}</span></div></article>)}</div> : <div className="empty">Run a scenario to advance both simulated block feeds.</div>}
  </Panel>;
}
export function InspectorView({ active, swaps, select, live, feed, data, setView, noir }) {
  const [method, setMethod] = useState('open'), [tester, setTester] = useState(''), [test, setTest] = useState(null);
  const [disclose, setDisclose] = useState(false);
  const s = active, receipt = s?.receiptData;
  let calldata = '';
  if (s) {
    if (method === 'open') calldata = openCalldata(s.hashlock, s.noteCommitment, s.auditCommitment, s.expiry, s.stealthRecipient, s.solver);
    if (method === 'claim' && ((disclose && s.preimage) || s.revealed)) calldata = claimCalldata(s.id, s.revealed ?? s.preimage, s.claimedNullifier ?? s.nullifier);
    if (method === 'refund') calldata = refundCalldata(s.id);
  }
  const runTest = async (input) => { setTester(input); try { const hash = await hashPreimage(input.trim()); setTest({ input, id: s?.id, hashlock: s?.hashlock, hash, match: hash === s?.hashlock }); } catch (e) { setTest({ input, id: s?.id, hashlock: s?.hashlock, error: e.message }); } };
  const current = test?.input === tester && test?.id === s?.id && test?.hashlock === s?.hashlock ? test : null;
  return <><ViewHead label="PRIVACY OBSERVABILITY" title="Dual-Chain Inspector" text="See exactly what the vault publishes and what stays in this browser."><SwapPicker swaps={swaps} active={s} select={select}/></ViewHead>
    {!s && <div className="live-banner"><Icon name="inspect"/><span>No swap selected. Load a swap from the orderbook or run a sandbox scenario.</span><Action onClick={() => setView(live ? 'Solvers' : 'Swap')}>{live ? 'View orderbook' : 'Go to Swap'}</Action></div>}
    <div className="two-grid"><Panel title="What Public Observers See" hint="BSCScan · public ledger" icon="inspect" action={<Badge tone="gold" dot>PUBLIC</Badge>}>{kv([['Hashlock', s?.hashlock], ['ZEC note commitment', s?.noteCommitment], ['Audit commitment', s?.auditCommitment], ['Stealth recipient', s?.stealthRecipient], ['BNB value', s && formatBnb(s.value)], ['ZEC Amount', 'HIDDEN', 'good'], ['Orchard Memo', 'HIDDEN', 'good'], ['ZEC Address', 'HIDDEN', 'good'], ['Main BNB Identity', 'UNLINKED BY ADDRESS GENERATION ONLY', 'gold-text']])}<p className="fine">Maker, solver, timing and BNB value are public. Transaction flows, including payouts, may link addresses. Known quote terms can reveal an estimate of ZEC amount.</p></Panel>
      <Panel title="Local Escrow Demo Data" hint="Simulated Orchard note · separate from NoirWallet" icon="lock" action={<Badge tone="success" dot>LOCAL ONLY</Badge>}>{kv([['Shielded ZEC amount', receipt && `${units(s.zats, 8)} ZEC`], ['Orchard memo', receipt?.memo], ['32-byte salt', receipt?.salt], ['Orchard note preimage', s?.notePreimage], ['Viewing-key demo token', receipt?.viewingKey]])}<p className="fine">These are simulated note fields, not a real Orchard note or a valid viewing key. Local data is available only for swaps prepared in this session.</p></Panel></div>
    <div className="two-grid"><Panel title="ABI Calldata Inspector" hint="Canonical function selector + ABI parameters" icon="terminal" action={<Copy value={calldata}/> }><div className="segmented abi-tabs">{['open', 'claim', 'refund'].map(k => <button key={k} onClick={() => setMethod(k)} aria-pressed={method === k} className={method === k ? 'selected' : ''}>{k}</button>)}</div><div className="signature"><Badge tone="gold">0x{ABI[method].selector}</Badge><code>{ABI[method].signature}</code></div><pre className="payload">{calldata || 'No calldata to display.'}</pre>{method === 'claim' && !s?.revealed && s?.preimage && <Action icon="key" onClick={() => setDisclose(v => !v)}>{disclose ? 'Hide local secret' : 'Preview local claim calldata'}</Action>}<p className="fine">Calldata is reconstructed for the selected record. Broadcast claim data is public.</p></Panel>
    <Panel title="SHA-256 Preimage Tester" hint="Hashes the raw 32-byte value with Web Crypto" icon="key"><div className="field"><label htmlFor="tester">Preimage (bytes32)</label><textarea id="tester" rows="3" spellCheck="false" className="mono" value={tester} onChange={e => runTest(e.target.value)} placeholder="0x…"/></div><div className="manual"><Action icon="key" disabled={!s?.preimage && !s?.revealed} onClick={() => runTest(s.revealed ?? s.preimage)}>Load local preimage</Action><Copy value={current?.hash} label="Copy hash"/></div>{current && <div className="result"><Badge tone={current.error || (s && !current.match) ? 'danger' : 'success'}>{current.error ? 'INVALID INPUT' : !s ? 'HASH COMPUTED' : current.match ? 'MATCH' : 'MISMATCH'}</Badge><code>{current.error || current.hash}</code></div>}</Panel></div>
    <NoirInspector noir={noir}/>
    <Feed live={live} feed={feed} data={data}/></>;
}

export function SolversView({ live, data, swaps, active, selectedId, solvers, state, solverMutation, lookupSwap, lookupSolver, inspect, claim, busy, refresh, account }) {
  const [fee, setFee] = useState('30'), [metadata, setMetadata] = useState('My Shielded Relay'), [amount, setAmount] = useState('0.5'), [lookupId, setLookupId] = useState(''), [lookupAddress, setLookupAddress] = useState('');
  const activeCount = solvers.filter(s => s.active).length;
  const bonded = live ? data?.bonds : solvers.reduce((a, s) => a + s.totalBond, 0n);
  const slashed = solvers.reduce((a, s) => a + s.slashedCount, 0n);
  const settled = live ? swaps.filter(s => s.status === 'claimed').reduce((n, s) => n + s.value, 0n) : state.settled;
  const metric = (v, format = String) => v == null ? '—' : format(v);
  return <><ViewHead label="BONDED LIQUIDITY" title="Solver Network" text="Inspect collateral, relay open orders and track the vault’s settlement activity.">{live && <Action icon="reset" onClick={refresh} disabled={busy}>Refresh RPC</Action>}</ViewHead>
    <div className="metrics">{[['Active solvers', live && !data ? '—' : activeCount], ['Total bonded', metric(bonded, formatBnb)], ['Escrowed principal', metric(live ? data?.escrow : state.escrow, formatBnb)], ['Settled volume', live && !data ? '—' : formatBnb(settled)], ['Slashed events', live && !data ? '—' : String(slashed)]].map(([k, v]) => <div key={k}><span>{k}</span><strong>{v}</strong></div>)}</div>
    {live && <p className="fine">Live collateral and escrow totals are vault-wide. Active solvers and slash counts cover known addresses; settled volume covers loaded orders (latest 16 plus tracked IDs).</p>}
    <Panel title="Solver Registry" icon="solvers" hint="10% of escrow principal is locked when a solver is assigned" action={<Badge tone="gold">{solvers.length} KNOWN</Badge>}>
      {live && <form className="inline-form" onSubmit={e => { e.preventDefault(); lookupSolver(lookupAddress); }}><input aria-label="Solver address" placeholder="Lookup a solver address (0x…)" className="mono" value={lookupAddress} onChange={e => setLookupAddress(e.target.value)}/><button className="action" disabled={busy || !lookupAddress}>Lookup solver</button></form>}
      <div className="table-scroll"><table><thead><tr>{['Solver / Address','Fee','Total bond','Locked','Free','Completed','Slashed','Status'].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{solvers.map(s => <tr key={s.address}><td><strong>{s.metadata || 'Unregistered address'}</strong><code title={s.address}>{short(s.address)}</code></td><td>{s.feeBps} bps</td><td>{formatBnb(s.totalBond)}</td><td>{formatBnb(s.lockedBond)}</td><td>{formatBnb(freeBond(s))}</td><td>{String(s.completedSwaps)}</td><td>{String(s.slashedCount)}</td><td><Badge dot tone={s.active ? 'success' : ''}>{s.active ? 'Active' : 'Inactive'}</Badge></td></tr>)}</tbody></table>{!solvers.length && <div className="empty">No solver data loaded.</div>}</div>
    </Panel>
    <Panel title="Act as a Solver" icon="wallet" hint={live ? account ? `Wallet ${short(account)}` : 'Connect MetaMask to sign a testnet transaction' : 'Manage your simulated solver account'}><div className="solver-fields"><div className="field"><label htmlFor="metadata">Public metadata</label><input id="metadata" maxLength={100} value={metadata} onChange={e => setMetadata(e.target.value)}/></div><div className="field"><label htmlFor="fee">Quote fee (bps)</label><input id="fee" type="number" min="0" max="500" value={fee} onChange={e => setFee(e.target.value)}/></div><div className="field"><label htmlFor="deposit">Bond amount (tBNB)</label><input id="deposit" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)}/></div></div><div className="manual"><Action className="primary" icon="wallet" disabled={busy} onClick={() => solverMutation('register', { fee, metadata, amount })}>Register solver</Action><Action disabled={busy} onClick={() => solverMutation('topUp', { amount })}>Top up bond</Action><Action disabled={busy} onClick={() => solverMutation('withdraw', { amount })}>Withdraw free bond</Action></div><p className="fine">Registration requires ≥ 0.001 tBNB total bond. The fee is an advertised quote only: the vault does not charge or pay it. The vault does not require solver consent for assignment.</p></Panel>
    <Panel title="Swap Orderbook" icon="file" hint="Select a row to inspect commitments, or relay a local preimage" action={<Badge>{swaps.length} LOADED</Badge>}>
      {live && <form className="inline-form" onSubmit={e => { e.preventDefault(); lookupSwap(lookupId); }}><input aria-label="Swap ID" className="mono" inputMode="numeric" placeholder="Lookup swap ID" value={lookupId} onChange={e => setLookupId(e.target.value)}/><button className="action" disabled={busy || !lookupId}>Lookup swap</button></form>}
      <div className="table-scroll"><table><thead><tr>{['Swap','Principal','Solver','Deadline UTC','Status','Action'].map(h => <th key={h}>{h}</th>)}</tr></thead><tbody>{swaps.map(s => <tr className={String(s.id) === String(active?.id ?? selectedId) ? 'active-row' : ''} key={String(s.id)}><td><button className="text-btn" onClick={() => inspect(s.id)}>{idLabel(s.id)} <Icon name="external" size={12}/></button></td><td>{formatBnb(s.value)}</td><td title={s.solver}>{s.solver === ZERO_ADDRESS ? 'Direct P2P' : solvers.find(a => a.address === s.solver)?.metadata || short(s.solver)}</td><td>{stamp(s.expiry)}</td><td><Badge tone={statusTone(s)} dot>{statusText(s)}</Badge></td><td>{s.status === 'open' ? <Action icon="key" disabled={busy} onClick={() => claim(s.id)}>Fill / Relay Preimage</Action> : s.relayQuote !== undefined ? `Quote: ${formatBnb(s.relayQuote)}` : '—'}</td></tr>)}</tbody></table>{!swaps.length && <div className="empty">No orders yet. Open a swap to populate the orderbook.</div>}</div>
    </Panel></>;
}

export function ComplianceView({ swaps, active, auditId, setAuditId, generateReceipt, latest, auditor, setAuditor, verify, result, busy }) {
  const completed = swaps.filter(s => s.status === 'claimed' && s.receiptData);
  const chosen = completed.find(s => String(s.id) === auditId) ?? completed.find(s => s.id === active?.id) ?? completed[0];
  const json = latest ? JSON.stringify(latest, null, 2) : '';
  const tamper = () => { try { const parsed = JSON.parse(auditor || json); parsed.amountZats = String(BigInt(parsed.amountZats) + 1n); setAuditor(JSON.stringify(parsed, null, 2)); } catch { setAuditor('{"invalid":true}'); } };
  const download = () => { const url = URL.createObjectURL(new Blob([json], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = `shadezec-audit-${latest.swapId}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
  return <><ViewHead label="SELECTIVE DISCLOSURE" title="Compliance Workbench" text="Disclose a single settled intent without exposing unrelated wallet activity."/>
    <div className="live-banner"><Icon name="shield"/><div><strong>Commitment verification, not an identity or settlement attestation</strong><p>The receipt intentionally reveals the demo amount, memo and per-swap token. Share it only with the intended auditor.</p></div></div>
    <div className="two-grid"><Panel title="Viewing-Key Audit Receipt" hint="Generate a receipt from local swap data" icon="file"><SwapPicker swaps={completed} active={chosen} select={setAuditId} label="Completed swap"/><div className="manual"><Action className="primary" icon="file" disabled={busy || !chosen} onClick={() => generateReceipt(chosen)}>Generate Viewing-Key Audit Receipt</Action></div><pre className="payload receipt-json">{json || 'No receipt generated yet. Run Happy Path or settle a local swap first.'}</pre><div className="manual"><Copy value={json} label="Copy JSON"/><Action icon="download" onClick={download} disabled={!json}>Download JSON</Action></div></Panel>
    <Panel title="Auditor Verification Portal" hint="Recompute SHA-256 and compare with stored vault commitment" icon="shield"><div className="manual audit-tools"><Action disabled={!json} onClick={() => setAuditor(json)}>Load Latest Receipt</Action><Action disabled={!auditor && !json} onClick={tamper}>Tamper Amount to Test Failure</Action></div><label className="file-pick">Or load a JSON file<input type="file" accept=".json,application/json" onChange={async e => { const f = e.target.files?.[0]; if (f) setAuditor(f.size < 65_536 ? await f.text() : '{"error":"File too large"}'); e.target.value = ''; }}/></label><div className="field"><label htmlFor="audit-json">Audit receipt JSON</label><textarea className="mono" id="audit-json" rows="10" value={auditor} placeholder="Paste receipt JSON here…" onChange={e => setAuditor(e.target.value)}/></div><Action className="primary" icon="shield" disabled={busy || !auditor.trim()} onClick={verify}>Verify against Vault</Action>{result && <div className="result" role="status"><Badge tone={result.ok ? 'success' : 'danger'} dot>{result.ok ? 'VERIFIED' : result.unavailable ? 'RPC UNAVAILABLE' : 'TAMPERED'}</Badge><small>{result.text}</small></div>}</Panel></div>
  </>;
}

const proofs = ['atomic_exclusivity','timelock_refund_safety','preimage_hashlock_soundness','escrow_balance_conservation','nullifier_uniqueness','swap_terminal_stability','solver_bond_conservation','solver_slashing_safety'];
export function SecurityView({ data, error, refresh, syncing, noir }) {
  const evidence = [['Vault V2', 'address', C.vaultAddress], ['Deploy transaction', 'tx', C.deployTxHash], ['Solver registration', 'tx', C.solverTxHash], ['Open swap transaction', 'tx', C.sampleSwapTxHash]];
  return <><ViewHead label="PROTOCOL ASSURANCE" title="Security & Verification" text="Inspect the public testnet deployment, contract tests and formal model."/>
    <Panel title="NoirWallet Trust Boundary" hint="Zcash mainnet extension · separately from BSC Testnet" icon="lock" action={<NoirMode noir={noir}/>}>
      <ul className="checklist">
        <li><Icon name="check" size={16}/> The extension owns the keys, approval and broadcast. ShadeZEC requests derived signing and shielded funding; it never receives spending keys.</li>
        <li><Icon name="check" size={16}/> Verify a shielded receiver and output in the wallet before approval. A returned txid is not confirmation or proof of shielded settlement.</li>
        <li><Icon name="check" size={16}/> The BSC vault does not read NoirWallet signatures or txids and cannot enforce settlement across both chains.</li>
        <li><Icon name="check" size={16}/> Sandbox signatures and txids are fake, session-only values. The Inspector records request metadata locally, not raw RPC payloads.</li>
      </ul>
    </Panel>
    <Panel title="Live BSC Testnet Telemetry" hint="Chain ID 97 · direct JSON-RPC eth_call" icon="pulse" action={<Action icon="reset" onClick={refresh} disabled={syncing}>{syncing ? 'Reading RPC…' : 'Refresh RPC'}</Action>}>
      <div className="telemetry-head"><Badge tone={error ? 'danger' : data ? 'success' : ''} dot>{error ? 'RPC UNAVAILABLE' : data ? 'RPC ONLINE' : 'CONNECTING'}</Badge><code>{C.rpcUrl}</code></div>
      {error && <p className="fine">{data ? 'Showing the last successful snapshot. ' : 'No live snapshot available. '}Explorer links remain usable. {error}</p>}
      <div className="metrics inner">{[['Next swap ID', data?.count?.toString()], ['Escrowed principal', data && formatBnb(data.escrow)], ['Total solver bonds', data && formatBnb(data.bonds)], ['Block height', data?.block?.toLocaleString()]].map(([k, v]) => <div key={k}><span>{k}</span><strong>{v ?? '—'}</strong></div>)}</div>
      {data && <p className="fine">Chain timestamp: {stamp(data.timestamp)} · Snapshot read at {new Date(data.readAt).toISOString()}</p>}
      <div className="evidence">{evidence.map(([name, type, value]) => <a href={link(type, value)} target="_blank" rel="noreferrer" key={name}><div><strong>{name}</strong><code>{short(value, 9)}</code></div><Icon name="external" size={16}/></a>)}</div>
    </Panel>
    <div className="two-grid"><Panel title="Foundry Test Suite" hint="Solidity vault · unit and fuzz coverage" icon="terminal" action={<Badge tone="success" dot>29 / 29 PASSED</Badge>}><ul className="checklist">{['256 fuzz runs for multi-swap accounting','Checks-effects-interactions and custom nonReentrant','Exact claim/refund boundary and nullifier replay protection','Solver collateral locking, release, withdrawal and slashing'].map(t => <li key={t}><Icon name="check" size={16}/>{t}</li>)}</ul><pre className="payload">forge test --root contracts</pre></Panel>
    <Panel title="Lean 4.30.0 Formal Model" hint="Eight protocol properties · abstract state machine" icon="shield" action={<Badge tone="success" dot>8 PROPERTIES · 0 SORRY</Badge>}><ul className="checklist proofs">{proofs.map(t => <li key={t}><Icon name="check" size={15}/><code>{t}</code></li>)}</ul><p className="fine">These proofs model committed transitions; they do not verify deployed bytecode, SHA-256 security, or Zcash settlement.</p></Panel></div>
  </>;
}
