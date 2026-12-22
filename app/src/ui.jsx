import { useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';

const path = {
  shield: 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11ZM9 12l2 2 4-4',
  swap: 'M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4',
  inspect: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  solvers: 'm12 2 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 17l9 5 9-5',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8m-8 4h6',
  lock: 'M6 11V8a6 6 0 0 1 12 0v3M5 11h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Zm7 4v2',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
  reset: 'M3 12a9 9 0 1 1 3 7M3 5v7h7',
  bolt: 'm13 2-9 12h7l-1 8 10-12h-7l1-8Z',
  play: 'm8 5 12 7-12 7V5Z',
  warning: 'M10 4 2 18a1 1 0 0 0 1 2h18a1 1 0 0 0 1-2L14 4a2.3 2.3 0 0 0-4 0Zm2 5v4m0 3h.01',
  timer: 'M12 7a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 4v3l2 1M9 3h6m3 3 2-2',
  repeat: 'M4 9V6h14l-3-3m3 3-3 3M20 15v3H6l3 3m-3-3 3-3',
  down: 'M12 4v15m-5-5 5 5 5-5',
  chevron: 'm9 6 6 6-6 6',
  check: 'm5 12 4 4L19 6',
  copy: 'M9 9h12v12H9ZM5 15H3V3h12v2',
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  key: 'M16 3a5 5 0 0 0-4.5 7.2L3 18.7V22h4v-3h3v-3l4-4a5 5 0 1 0 2-9Zm1.5 4h.01',
  terminal: 'm4 7 5 5-5 5m8 0h8',
  pulse: 'M2 12h5l3-7 4 14 3-7h5',
  external: 'M13 4h7v7m0-7-9 9m7 0v7H4V6h7',
  wallet: 'M20 8V5H5a2 2 0 0 0 0 4h16v11H5a2 2 0 0 1-2-2V7m18 6h-5v3h5',
  qr: 'M3 3h6v6H3Zm12 0h6v6h-6ZM3 15h6v6H3Zm12 0h3v3h-3Zm6 3v3h-6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
};
export function Icon({ name, size = 18, ...props }) { return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d={path[name]} /></svg>; }
export function BrandMark({ size = 36 }) { return <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="9" fill="#f4b728"/><path d="M18 6.7 27 10v6.6c0 5.2-3.4 9.5-9 12.5-5.6-3-9-7.3-9-12.5V10l9-3.3Z" fill="none" stroke="#151108" strokeWidth="1.5"/><path d="M14.1 14.3h7.8l-7.8 7.2h7.8M18 12.5v1.8m0 7.2v1.9" fill="none" stroke="#151108" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round"/></svg>; }
export function Coin({ bnb }) { return <span className={`coin ${bnb ? 'bnb' : ''}`}>{bnb ? <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 2 4.2 4.2-1.8 1.9L12 5.7 9.6 8.1 7.8 6.2ZM2 12l3.3-3.3 1.8 1.8L5.7 12l1.4 1.5-1.8 1.8Zm20 0-3.3 3.3-1.8-1.8 1.4-1.5-1.4-1.5 1.8-1.8ZM12 22l-4.2-4.2 1.8-1.9 2.4 2.4 2.4-2.4 1.8 1.9Zm0-13.2 3.2 3.2-3.2 3.2L8.8 12Z"/></svg> : 'Ƶ'}</span>; }
export function Panel({ title, hint, icon, action, children, className = '' }) { return <section className={`panel ${className}`}><header className="panel-head"><div className="panel-heading">{icon && <span className="panel-icon"><Icon name={icon}/></span>}<div><h2>{title}</h2>{hint && <p>{hint}</p>}</div></div>{action}</header><div className="panel-body">{children}</div></section>; }
export function Badge({ children, tone = '', dot = false }) { return <span className={`badge ${tone}`}>{dot && <i/>}{children}</span>; }
export function Action({ icon, children, className = '', ...props }) { return <button type="button" className={`action ${className}`} {...props}>{icon && <Icon name={icon} size={16}/>} {children}</button>; }
export function Copy({ value, label = 'Copy', className }) {
  const [status, setStatus] = useState('');
  return <Action className={className} icon={status === 'Copied' ? 'check' : 'copy'} disabled={!value} title="Copy to clipboard" onClick={async () => { try { await navigator.clipboard.writeText(value); setStatus('Copied'); } catch { setStatus('Copy unavailable'); } setTimeout(() => setStatus(''), 1600); }}>{status || label}</Action>;
}
export const short = (s, n = 7) => s ? `${s.slice(0, n + 2)}…${s.slice(-n)}` : '—';
export const stamp = (s) => Number.isFinite(s) ? new Date(s * 1000).toISOString().slice(11, 19) + ' UTC' : '—';
export const idLabel = (id) => `#${String(id).padStart(3, '0')}`;
export function Flash({ notice }) { return notice && <div role="status" className={`flash ${notice.tone}`}><Icon name={notice.tone === 'danger' ? 'warning' : notice.tone === 'success' ? 'check' : 'terminal'} size={16}/>{notice.text}</div>; }
export function QR({ text }) {
  const qr = useMemo(() => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q; }, [text]);
  const count = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
  return <svg className="qr" viewBox={`0 0 ${count + 8} ${count + 8}`} role="img" aria-label="ZIP-321 demonstration payment QR code. Do not fund." shapeRendering="crispEdges"><rect width={count + 8} height={count + 8} fill="#f1ead2"/><path d={d} fill="#090b0e"/></svg>;
}
export function Circuit() {
  return <svg className="circuit" viewBox="0 0 550 230" aria-hidden="true"><defs><linearGradient id="circuit-line"><stop stopColor="#b78026" stopOpacity="0"/><stop offset=".68" stopColor="#d4982b" stopOpacity=".46"/><stop offset="1" stopColor="#e6a83a" stopOpacity=".09"/></linearGradient><radialGradient id="circuit-halo"><stop stopColor="#c99936" stopOpacity=".15"/><stop offset="1" stopColor="#c99936" stopOpacity="0"/></radialGradient></defs><ellipse cx="349" cy="113" rx="172" ry="100" fill="url(#circuit-halo)"/><g fill="none" stroke="url(#circuit-line)"><path d="M4 38h170l37 37h54l58 58h216M13 63h105l64 64h72l44 44h235M50 189h111l38-38h47l54-54h230M17 164h117l50-50h61l55-55h245M56 217h140l41-41h80l42-42h178M91 16h134l28 28h65l32 32h161"/><circle cx="350" cy="116" r="89" strokeDasharray="2 6"/><circle cx="350" cy="116" r="73"/><circle cx="350" cy="116" r="60"/><path d="M350 28v176m-88-88h176" strokeDasharray="3 6"/></g><g fill="#e0a13c" opacity=".55"><circle cx="184" cy="114" r="2.5"/><circle cx="211" cy="75" r="2.2"/><circle cx="199" cy="151" r="2.3"/><circle cx="464" cy="97" r="2.4"/><circle cx="492" cy="133" r="2"/><circle cx="236" cy="177" r="2"/><circle cx="444" cy="171" r="2.3"/></g><path d="M350 70 389 85v28c0 22-15 39-39 52-24-13-39-30-39-52V85Z" fill="#19160f" stroke="#a37529" strokeWidth="1.3"/><path d="M350 78 381 90v23c0 18-12 33-31 44-19-11-31-26-31-44V90Z" fill="none" stroke="#6b532b"/><path d="M336 104h28l-28 25h28m-14-32v7m0 25v7" stroke="#f4b728" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}
