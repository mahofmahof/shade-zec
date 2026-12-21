import { useEffect, useRef, useState } from 'react';
import { SHADE_ZEC_CONFIG as config } from './config.js';
import {
  ABI,
  DEMO_COUNTERPARTY,
  DEMO_MAKER,
  claimCalldata,
  claimSwap,
  generateHtlc,
  generateNote,
  hashPreimage,
  isAddress,
  isWord,
  memoByteLength,
  openCalldata,
  openSwap,
  parseOpen,
  refundCalldata,
  refundSwap,
} from './swap.js';

const shapes = {
  shield: (
    <>
      <path d="M12 22s7-3.5 7-10V5l-7-3-7 3v7c0 6.5 7 10 7 10Z" />
      <path d="M9 10h6l-6 5h6" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3" />
    </>
  ),
  arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
  external: <path d="M8 5h11v11M19 5 5 19" />,
  key: (
    <>
      <circle cx="8" cy="15" r="5" />
      <path d="m12 11 7-7 2 2m-5 1 2 2" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5" />
    </>
  ),
  code: <path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-14-4 16" />,
  test: (
    <path d="M9 3h6m-5 0v7l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3M8 15h8" />
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 4H6a2 2 0 0 0-2 2v10" />
    </>
  ),
};
function Icon({ name, size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {shapes[name]}
    </svg>
  );
}

function Field({ label, children, hint }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
function Output({
  label,
  value,
  placeholder = 'Not generated yet',
  privateValue = false,
}) {
  const [copied, setCopied] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
    } catch {
      setCopied('failed');
    }
  }
  return (
    <div className="output">
      <div className="output-label">
        {label}
        {value && !privateValue && (
          <button
            type="button"
            className="copy"
            aria-label={`Copy ${label}`}
            onClick={copy}
          >
            <Icon name="copy" size={14} />
            {copied === value
              ? 'Copied'
              : copied === 'failed'
                ? 'Select to copy'
                : 'Copy'}
          </button>
        )}
      </div>
      <code className={value ? '' : 'placeholder'}>{value || placeholder}</code>
    </div>
  );
}
function Step({ number, title, description, icon, children }) {
  return (
    <section className="step" aria-labelledby={`title-${number}`}>
      <div className="step-heading">
        <div className="step-icon">
          <Icon name={icon} size={22} />
        </div>
        <div>
          <span className="eyebrow">STEP {number}</span>
          <h3 id={`title-${number}`}>{title}</h3>
          <p>{description}</p>
        </div>
      </div>
      <div className="step-body">{children}</div>
    </section>
  );
}
function HeroArt() {
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="art-grid" />
      <svg className="diagram" viewBox="0 0 420 240" fill="none">
        <defs>
          <linearGradient
            id="wire"
            x1="0"
            y1="0"
            x2="420"
            y2="0"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#f4b728" />
            <stop offset="1" stopColor="#10b981" />
          </linearGradient>
        </defs>
        <circle
          cx="210"
          cy="119"
          r="84"
          stroke="#2a2d2c"
          strokeDasharray="3 6"
        />
        <circle cx="210" cy="119" r="64" stroke="#34322a" />
        <path
          d="M12 76h44l45 43h55m108 0h55l45-43h44M12 163h44l45-44m218 0 45 44h44"
          stroke="url(#wire)"
          opacity=".5"
        />
        <g fill="#121215" stroke="url(#wire)">
          <circle cx="54" cy="119" r="23" />
          <circle cx="366" cy="119" r="23" />
          <circle cx="101" cy="119" r="4" />
          <circle cx="319" cy="119" r="4" />
        </g>
        <path
          d="M48 112h12l-12 14h12m-6-16v2m0 14v2"
          stroke="#f4b728"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="m357 119 9-9 9 9-9 9-9-9Zm6 0 3-3 3 3-3 3-3-3Z"
          stroke="#10b981"
          strokeWidth="1.6"
        />
        <path
          d="M210 76 247 91v28c0 23-15 39-37 49-22-10-37-26-37-49V91l37-15Z"
          fill="#181710"
          stroke="#f4b728"
          strokeWidth="1.6"
        />
        <rect
          x="198"
          y="115"
          width="24"
          height="19"
          rx="4"
          stroke="#f4b728"
          strokeWidth="1.6"
        />
        <path
          d="M203 114v-5a7 7 0 0 1 14 0v5m-7 8v4"
          stroke="#f4b728"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
      <div className="art-labels">
        <span>01 / ORCHARD</span>
        <span>02 / SHA-256</span>
        <span>03 / BNB TESTNET</span>
      </div>
    </div>
  );
}

export default function App() {
  const [zec, setZec] = useState('0.1');
  const [memo, setMemo] = useState('');
  const [note, setNote] = useState(null);
  const [htlc, setHtlc] = useState(null);
  const [preimage, setPreimage] = useState('');
  const [visible, setVisible] = useState(false);
  const [check, setCheck] = useState(null);
  const [amount, setAmount] = useState('0.05');
  const [minutes, setMinutes] = useState('30');
  const [counterparty, setCounterparty] = useState(DEMO_COUNTERPARTY);
  const [clock, setClock] = useState(() => Math.floor(Date.now() / 1000));
  const [swap, setSwap] = useState(null);
  const [nextId, setNextId] = useState(0);
  const [tab, setTab] = useState('open');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState(null);
  const usedNullifiers = useRef(new Set());
  const opened = swap?.status === 'open';
  const settled = swap && !opened;
  const expired = opened && clock >= swap.expiry;
  const expectedHash = swap?.hashlock ?? htlc?.hashlock;
  const preimageStatus = !expectedHash
    ? 'Generate a hashlock to begin.'
    : !isWord(preimage)
      ? 'Invalid format: expected 32 hex bytes.'
      : check?.input !== preimage || check?.expected !== expectedHash
        ? 'Checking SHA-256…'
        : check.error ||
          (check.match
            ? 'SHA-256 matches the hashlock.'
            : 'SHA-256 does not match the hashlock.');
  useEffect(() => {
    if (!expectedHash || !isWord(preimage)) return;
    let current = true;
    hashPreimage(preimage)
      .then((digest) => {
        if (current)
          setCheck({
            input: preimage,
            expected: expectedHash,
            match: digest === expectedHash,
          });
      })
      .catch((error) => {
        if (current)
          setCheck({
            input: preimage,
            expected: expectedHash,
            error: error.message,
          });
      });
    return () => {
      current = false;
    };
  }, [preimage, expectedHash]);

  const deployed =
    config.isDeployed &&
    isAddress(config.vaultAddress) &&
    !/^0x0+$/i.test(config.vaultAddress);
  const explorer = (route, value) =>
    `${config.explorerBaseUrl}/${route}/${value}`;
  const getTerms = () =>
    parseOpen({
      commitment: note?.commitment,
      hashlock: htlc?.hashlock,
      counterparty,
      amount,
      minutes,
      now: clock,
    });
  let terms = swap;
  if (!terms) {
    try {
      terms = getTerms();
    } catch {
      /* incomplete draft */
    }
  }
  let calldata = '';
  let previewHint = 'Complete the swap inputs to preview calldata.';
  if (tab === 'open' && terms)
    calldata = openCalldata(
      terms.hashlock,
      terms.commitment,
      terms.expiry,
      terms.counterparty,
    );
  if (tab === 'claim') {
    previewHint = !swap
      ? 'Open a swap first.'
      : !visible
        ? 'Preimage hidden. Reveal it in step 02 to preview the exact calldata.'
        : 'A valid 32-byte preimage and nullifier are required.';
    if (swap?.revealed)
      calldata = claimCalldata(swap.id, swap.revealed, swap.nullifier);
    else if (swap && visible && isWord(preimage) && htlc?.nullifier)
      calldata = claimCalldata(swap.id, preimage, htlc.nullifier);
  }
  if (tab === 'refund') {
    previewHint = 'Open a swap first.';
    if (swap) calldata = refundCalldata(swap.id);
  }

  async function run(key, action) {
    setBusy(key);
    setNotice(null);
    try {
      setNotice({ key, message: await action() });
    } catch (error) {
      setNotice({ key, message: error.message, error: true });
    } finally {
      setBusy('');
    }
  }
  function message(key) {
    return (
      notice?.key === key && (
        <p
          className={`notice ${notice.error ? 'error' : ''}`}
          role={notice.error ? 'alert' : 'status'}
        >
          {notice.message}
        </p>
      )
    );
  }
  const setNewZec = (value) => {
    setZec(value);
    setNote(null);
  };
  const setNewMemo = (value) => {
    setMemo(value);
    setNote(null);
  };
  const matching =
    check?.input === preimage &&
    check?.expected === expectedHash &&
    check.match;
  const mismatch =
    expectedHash &&
    (!isWord(preimage) ||
      (check?.input === preimage &&
        check?.expected === expectedHash &&
        !check.match));

  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <a className="brand" href="#top">
            <span className="brand-icon">
              <Icon name="shield" size={20} />
            </span>
            Shade<span>ZEC</span>
          </a>
          <nav aria-label="Main">
            <a href="#console">Swap console</a>
            <a href="#verification">Verification</a>
          </nav>
          <span className="badge header-badge">
            <i /> SIMULATION MODE
          </span>
        </div>
      </header>
      <main className="container" id="top">
        <div className="status-bar" aria-label="Integration status">
          <span>
            <i className="dot green" />
            <b>{config.networkName}</b> <small>Chain {config.chainId}</small>
          </span>
          <span title={config.adapterName}>
            <i className="dot gold" />
            <b>NoirWallet Zcash Adapter</b> <small>Mock · local only</small>
          </span>
          <span>
            <i className={`dot ${deployed ? 'green' : ''}`} />
            <b>Vault Contract</b>
            {deployed ? (
              <a
                target="_blank"
                rel="noreferrer"
                href={explorer('address', config.vaultAddress)}
              >
                {config.vaultAddress.slice(0, 8)}…
                {config.vaultAddress.slice(-4)}{' '}
                <Icon name="external" size={12} />
              </a>
            ) : (
              <small>Not configured</small>
            )}
          </span>
        </div>
        <section className="hero">
          <div className="hero-content">
            <span className="eyebrow gold-text">
              BNB CHAIN PRIVACY HACKATHON
            </span>
            <h1>
              Shielded ZEC <span>↔</span> BNB
              <br />
              Atomic Swap Vault
            </h1>
            <p>
              See what a cross-chain swap reveals, what stays local, and how a
              shared hashlock controls escrow on BNB Chain.
            </p>
            <a className="button primary" href="#console">
              Open swap console <Icon name="arrow" size={16} />
            </a>
            <span className="track">Shielded Labs × NoirWallet Track</span>
          </div>
          <HeroArt />
        </section>

        <div className="section-heading" id="console">
          <div>
            <span className="eyebrow gold-text">INTERACTIVE DEMO</span>
            <h2>Atomic swap console</h2>
          </div>
          <p>
            Runs in your browser. No wallet connection, funds, or transactions.
          </p>
        </div>
        <Step
          number="01"
          title="NoirWallet shielded note"
          description="Generate a mock Orchard address and a demo commitment with Web Crypto."
          icon="shield"
        >
          <div className="split">
            <div className="stack">
              <Field label="Shielded amount (ZEC)">
                <input
                  inputMode="decimal"
                  value={zec}
                  maxLength={30}
                  disabled={!!busy || !!swap}
                  onChange={(e) => setNewZec(e.target.value)}
                />
              </Field>
              <Field
                label="Private Orchard memo (optional)"
                hint={`${memoByteLength(memo)} / 512 UTF-8 bytes · use sample text only`}
              >
                <textarea
                  rows="2"
                  placeholder="Add a demo memo…"
                  maxLength={512}
                  value={memo}
                  disabled={!!busy || !!swap}
                  onChange={(e) => setNewMemo(e.target.value)}
                />
              </Field>
              <div>
                <button
                  className="button primary"
                  disabled={!!busy || !!swap}
                  onClick={() =>
                    run('note', async () => {
                      setNote(await generateNote(zec, memo));
                      return 'Demo address and commitment generated locally.';
                    })
                  }
                >
                  <Icon name="shield" size={16} /> Generate commitment
                </button>
              </div>
              {message('note')}
            </div>
            <div className="stack boundaries">
              <div className="boundary private">
                <span className="eyebrow">
                  <Icon name="lock" size={14} /> STAYS PRIVATE · MOCK NOIRWALLET
                </span>
                <Output
                  privateValue
                  label="Simulated Unified Address (not payable)"
                  value={note?.mockAddress}
                />
                <p>
                  Raw ZEC amount, memo, mock address, and random salt are never
                  included in calldata.
                </p>
              </div>
              <div className="boundary public">
                <span className="eyebrow">
                  <Icon name="arrow" size={14} /> PUBLIC IN A BNB SWAP
                </span>
                <Output label="zecNoteCommitment" value={note?.commitment} />
                <p>
                  Real SHA-256 digest of demo inputs, not an Orchard protocol
                  commitment or proof of payment.
                </p>
              </div>
            </div>
          </div>
        </Step>
        <Step
          number="02"
          title="SHA-256 secret & hashlock"
          description="Hash the raw 32-byte preimage, not the characters of its hex representation."
          icon="key"
        >
          <div className="split">
            <div className="stack">
              <div>
                <button
                  className="button primary"
                  disabled={!!busy || !!swap}
                  onClick={() =>
                    run('htlc', async () => {
                      const next = await generateHtlc();
                      setHtlc(next);
                      setPreimage(next.preimage);
                      setVisible(false);
                      return 'Random preimage and replay nullifier generated.';
                    })
                  }
                >
                  <Icon name="key" size={16} /> Generate HTLC material
                </button>
              </div>
              <Field
                label="Preimage (bytes32)"
                hint="Keep it hidden until claim. Editing it tests against the existing hashlock."
              >
                <input
                  type={visible ? 'text' : 'password'}
                  className="mono"
                  autoComplete="off"
                  spellCheck="false"
                  maxLength={66}
                  placeholder="0x…"
                  value={preimage}
                  disabled={!htlc || !visible || !!busy || !!settled}
                  onChange={(e) => setPreimage(e.target.value)}
                />
              </Field>
              <div className="inline">
                <button
                  className="button secondary"
                  disabled={!htlc}
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? 'Hide preimage' : 'Reveal / edit preimage'}
                </button>
                <span
                  className={`check ${matching ? 'success' : mismatch ? 'error' : ''}`}
                  role="status"
                >
                  {preimageStatus}
                </span>
              </div>
              {message('htlc')}
            </div>
            <div className="stack">
              <Output
                label="hashlock · SHA-256(preimage)"
                value={htlc?.hashlock}
              />
              <Output
                label="Demo replay nullifier · public on claim"
                value={htlc?.nullifier}
              />
              <p className="muted">
                The nullifier is a random replay marker, not a Zcash note
                nullifier.
              </p>
            </div>
          </div>
        </Step>
        <Step
          number="03"
          title="Atomic swap lifecycle"
          description="Open escrow, then claim before expiry or refund at or after expiry. Only one can succeed."
          icon="layers"
        >
          <fieldset disabled={!!swap || !!busy} className="terms">
            <legend className="sr-only">Swap terms</legend>
            <Field label="Escrow (tBNB)">
              <input
                inputMode="decimal"
                maxLength={100}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Field label="Timelock (minutes)">
              <input
                inputMode="numeric"
                maxLength={4}
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
              />
            </Field>
            <Field label="Counterparty (BNB address)">
              <input
                className="mono"
                spellCheck="false"
                maxLength={42}
                value={counterparty}
                onChange={(e) => setCounterparty(e.target.value)}
              />
            </Field>
          </fieldset>
          <div className="escrow" aria-live="polite">
            <div>
              <span className="eyebrow">
                SWAP STATE {swap ? ` / #${swap.id}` : ''}
              </span>
              <strong
                className={opened ? 'gold-text' : settled ? 'success' : ''}
              >
                {!swap
                  ? 'Draft'
                  : expired
                    ? 'Open · refundable'
                    : opened
                      ? 'Open · locked'
                      : swap.status === 'claimed'
                        ? 'Claimed · paid to counterparty'
                        : 'Refunded · returned to maker'}
              </strong>
            </div>
            <div>
              <span className="eyebrow">IN ESCROW</span>
              <strong className="mono">
                {opened ? swap.amount : '0'} tBNB
              </strong>
            </div>
            <div>
              <span className="eyebrow">DEMO CLOCK (UTC)</span>
              <time
                className="mono"
                dateTime={new Date(clock * 1000).toISOString()}
              >
                {new Date(clock * 1000).toISOString().slice(11, 19)} UTC
              </time>
            </div>
            <div>
              <span className="eyebrow">EXPIRY (UNIX)</span>
              <strong className="mono">{terms?.expiry ?? '—'}</strong>
            </div>
          </div>
          <div className="actions">
            <button
              className="button primary"
              disabled={!!swap || !!busy}
              onClick={() =>
                run('swap', () => {
                  const draft = getTerms();
                  setSwap(openSwap(nextId, draft));
                  setNextId(nextId + 1);
                  setTab('open');
                  return `${draft.amount} tBNB locked in demo escrow.`;
                })
              }
            >
              Open swap
            </button>
            <button
              className="button secondary"
              disabled={!opened || expired || !!busy}
              onClick={() =>
                run('swap', async () => {
                  const result = await claimSwap(
                    swap,
                    preimage,
                    htlc?.nullifier,
                    usedNullifiers.current,
                    clock,
                  );
                  usedNullifiers.current.add(result.nullifier);
                  setSwap(result);
                  setTab('claim');
                  return 'Counterparty paid in the demo. The preimage is now public; no ZEC was redeemed.';
                })
              }
            >
              Claim swap
            </button>
            <button
              className="button secondary"
              disabled={!expired || !!busy}
              onClick={() =>
                run('swap', () => {
                  setSwap(refundSwap(swap, clock));
                  setTab('refund');
                  return 'Demo escrow returned to the maker. This swap can no longer be claimed.';
                })
              }
            >
              Refund swap
            </button>
            <button
              className="button secondary"
              disabled={!opened || expired || !!busy}
              onClick={() => {
                setClock(swap.expiry);
                setTab('refund');
                setNotice({
                  key: 'swap',
                  message:
                    'Demo clock advanced to expiry. Claim is disabled; refund is available.',
                });
              }}
            >
              Advance to expiry
            </button>
            {settled && (
              <button
                className="button secondary"
                disabled={!!busy}
                onClick={() => {
                  setSwap(null);
                  setNote(null);
                  setHtlc(null);
                  setPreimage('');
                  setCheck(null);
                  setVisible(false);
                  setTab('open');
                  setNotice(null);
                }}
              >
                New swap
              </button>
            )}
          </div>
          {message('swap')}
          {swap?.recipient && (
            <Output label="Simulated payout recipient" value={swap.recipient} />
          )}
          <div className="calldata">
            <div className="calldata-head">
              <span className="eyebrow">
                <Icon name="code" size={16} /> SOLIDITY CALLDATA
              </span>
              <div className="tabs" aria-label="Calldata preview method">
                {Object.keys(ABI).map((key) => (
                  <button
                    key={key}
                    aria-pressed={key === tab}
                    onClick={() => setTab(key)}
                  >
                    {key}
                  </button>
                ))}
              </div>
            </div>
            <Output
              label={ABI[tab].signature}
              value={calldata}
              placeholder={previewHint}
              privateValue={tab === 'claim' && !swap?.revealed}
            />
            <p>
              <code>
                msg.value:{' '}
                {tab === 'open'
                  ? terms
                    ? `${terms.value} wei`
                    : '—'
                  : '0 wei'}
              </code>{' '}
              · Encoded for the checked-in vault ABI. IDs and timestamps are
              simulated.
            </p>
          </div>
          <p className="muted">
            The clock moves only when you advance it. The demo maker (
            <code>{DEMO_MAKER.slice(0, 8)}…</code>) opens the swap. The vault
            pays its stored counterparty on claim or its maker on refund,
            regardless of who submits. Nothing is signed or broadcast.
          </p>
        </Step>

        <div className="section-heading" id="verification">
          <div>
            <span className="eyebrow gold-text">
              ARCHITECTURE &amp; VERIFICATION
            </span>
            <h2>What to verify</h2>
          </div>
          <p>
            Solidity tests and a Lean model verify different parts of the
            design.
          </p>
        </div>
        <section className="verification" aria-label="Verification targets">
          <article>
            <Icon name="shield" />
            <h3>
              <code>ShadeZECVault.sol</code>
            </h3>
            <p>
              SHA-256 precompile <code>0x02</code>, checks-effects-interactions
              and a custom <code>nonReentrant</code> guard.
            </p>
            <span>SOLIDITY VAULT</span>
          </article>
          <article>
            <Icon name="test" />
            <h3>Foundry unit &amp; fuzz</h3>
            <p>
              Exercise claim and refund boundaries, wrong preimages, replay
              protection, and escrow accounting.
            </p>
            <span>CONTRACT TEST SUITE</span>
          </article>
          <article>
            <Icon name="code" />
            <h3>Lean 4 formal verification</h3>
            <p>
              Six checked properties, zero <code>sorry</code> placeholders.
              Covers the abstract escrow model, not the bytecode.
            </p>
            <span>LEAN MODEL</span>
          </article>
        </section>
        {deployed &&
          (isWord(config.deployTxHash) || isWord(config.sampleSwapTxHash)) && (
            <div className="receipts">
              {isWord(config.deployTxHash) && (
                <a
                  href={explorer('tx', config.deployTxHash)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Deployment transaction <Icon name="external" size={14} />
                </a>
              )}
              {isWord(config.sampleSwapTxHash) && (
                <a
                  href={explorer('tx', config.sampleSwapTxHash)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Sample swap transaction <Icon name="external" size={14} />
                </a>
              )}
            </div>
          )}
        <footer>
          <a className="brand" href="#top">
            <Icon name="shield" size={18} /> Shade<span>ZEC</span>
          </a>
          <span>Hackathon prototype · {config.zcashNetwork}</span>
        </footer>
      </main>
    </>
  );
}
