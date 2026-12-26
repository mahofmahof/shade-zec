import { useEffect, useState } from 'react';
import { runJudgeDemo } from './judgeDemo.js';
import { Action, Badge, short } from './ui.jsx';
import { units } from './swap.js';

const steps = ['Compare privacy', 'Lock escrow', 'Claim payout', 'Verify & reject replay'];
const tBnb = amount => `${units(amount)} tBNB`;

const scenes = [
  demo => <><p>A transparent bridge can expose both sides of a payment: who sent it, who received it, and how much. A shielded Zcash payment hides those details from public observers.</p><dl><div><dt>Transparent example</dt><dd>Alice → Bob · 1 ZEC</dd></div><div><dt>ShadeZEC on BSC</dt><dd><code title={demo.commitment}>{short(demo.commitment, 8)}</code> · mock note commitment</dd></div></dl><p>BSC addresses and tBNB amounts are still public; the commitment does not prove a Zcash payment.</p></>,
  demo => <><p>The maker opens escrow in the <strong>ShadeZECVault V2</strong> sandbox model. The solver puts 10% of the escrow amount at risk until settlement.</p><dl><div><dt>Maker escrow</dt><dd>{tBnb(demo.escrow)}</dd></div><div><dt>Solver bond locked</dt><dd>{tBnb(demo.bondLock)}</dd></div></dl></>,
  demo => <><p>The sandbox reveals a secret (the preimage). Its SHA-256 hash matches the public hashlock, so the vault pays the stored recipient and frees the solver’s bond.</p><dl><div><dt>Preimage revealed</dt><dd><code title={demo.preimage}>{short(demo.preimage, 8)}</code></dd></div><div><dt>Paid to recipient</dt><dd>{tBnb(demo.paid)}</dd></div><div><dt>Bond released</dt><dd>{tBnb(demo.released)}</dd></div></dl></>,
  demo => <><p>Only the intended auditor gets the receipt. Its details must match the public commitments. A second claim with a valid preimage but the same one-time claim ID (nullifier) is rejected.</p><dl><div><dt>Audit receipt</dt><dd>{demo.verified ? 'Verified' : 'Rejected'}</dd></div><div><dt>Changed amount</dt><dd>{demo.tamperedVerified ? 'Accepted' : 'Rejected'}</dd></div><div><dt>Nullifier replay</dt><dd>Blocked · second swap stays {demo.replayStatus} <code title={demo.replayError}>({demo.replayError})</code></dd></div></dl></>,
];

export default function JudgeDemo() {
  const [demo, setDemo] = useState(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const last = step === steps.length - 1;

  useEffect(() => {
    if (!playing || last) return;
    const timer = setTimeout(() => {
      setStep(step + 1);
      if (step === steps.length - 2) setPlaying(false);
    }, 5000);
    return () => clearTimeout(timer);
  }, [step, last, playing]);

  async function start() {
    setPlaying(false); setLoading(true); setDemo(null); setStep(0); setError('');
    try {
      setDemo(await runJudgeDemo());
      setPlaying(!window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch {
      setError('The walkthrough could not run. Retry in a browser with Web Crypto on HTTPS or localhost.');
    } finally { setLoading(false); }
  }

  function go(next) { setPlaying(false); setStep(next); }

  return <section className="judge-demo" aria-labelledby="judge-demo-title">
    <div className="judge-head">
      <div><Badge tone="gold">GUIDED WALKTHROUGH · SANDBOX</Badge><h2 id="judge-demo-title">See what’s public, what stays private</h2><p>Four steps. No wallet, funds, or live transactions.</p></div>
      <Action className="primary" icon="play" onClick={start} disabled={loading}>{loading ? 'Preparing demo…' : demo ? 'Restart 15s Judge Demo' : 'Run 15s Judge Demo'}</Action>
    </div>
    {error && <p role="alert">{error}</p>}
    <ol className="judge-steps" aria-label="Walkthrough steps">
      {steps.map((label, index) => <li key={label}>
        <button type="button" disabled={!demo} aria-current={demo && step === index ? 'step' : undefined} onClick={() => go(index)}><span>{index + 1}</span>{label}</button>
      </li>)}
    </ol>
    {demo && <>
      <div className="judge-scene" aria-live="polite" aria-atomic="true"><h3>{step + 1}. {steps[step]}</h3>{scenes[step](demo)}</div>
      <div className="judge-controls">
        <Action onClick={() => go(step - 1)} disabled={step === 0}>Previous</Action>
        <Action onClick={() => go(step + 1)} disabled={last}>Next step</Action>
        {!last && <Action onClick={() => setPlaying(p => !p)}>{playing ? 'Pause auto-play' : 'Auto-play'}</Action>}
        {last && <Badge tone="success">DEMO COMPLETE</Badge>}
      </div>
    </>}
  </section>;
}
