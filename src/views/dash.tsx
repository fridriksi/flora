// Einingar á yfirlitssíðu vefumsjónar: fyrirsögn dagsins, kaflaheiti, smálínurit og súlurit
import type { Child, FC } from 'hono/jsx';
import { fmtNum } from '../lib';
import { Icon } from './icons';

const DAYS = ['sunnudagur', 'mánudagur', 'þriðjudagur', 'miðvikudagur', 'fimmtudagur', 'föstudagur', 'laugardagur'];
export const MONTHS = ['janúar', 'febrúar', 'mars', 'apríl', 'maí', 'júní', 'júlí', 'ágúst', 'september', 'október', 'nóvember', 'desember'];
export const MONTHS_SHORT = ['jan.', 'feb.', 'mars', 'apr.', 'maí', 'júní', 'júlí', 'ág.', 'sept.', 'okt.', 'nóv.', 'des.'];

/** Dagurinn í dag á Íslandi (UTC), t.d. „miðvikudagur 9. desember“. */
export function todayLabel(d = new Date()) {
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()}. ${MONTHS[d.getUTCMonth()]}`;
}

/** Kveðja eftir tíma dags. */
export function greeting(name: string | null | undefined, d = new Date()) {
  const h = d.getUTCHours();
  const first = (name ?? '').trim().split(/\s+/)[0];
  const g = h < 5 || h >= 18 ? 'Gott kvöld' : 'Góðan dag';
  return first ? `${g}, ${first}` : g;
}

/** Haus yfirlitssíðu: dagsetning, kveðja, staða og valfrjálst spjald til hægri. */
export const DashHead: FC<{ title: string; lead: Child; aside?: Child }> = ({ title, lead, aside }) => (
  <header class="dash-head">
    <div>
      <p class="admin-kicker">{todayLabel()}</p>
      <h1>{title}</h1>
      <p class="dash-lead">{lead}</p>
    </div>
    {aside}
  </header>
);

/** Kaflaheiti með númeri og tengli til hægri: „01 —— Bíður þín … Öll mál“. */
export const DashSection: FC<{ n: number; title: string; link?: { href: string; label: string }; children?: Child }> = ({ n, title, link, children }) => (
  <section class="dash-sec">
    <div class="dash-sec-head">
      <span class="dash-n">{String(n).padStart(2, '0')}</span>
      <h2>{title}</h2>
      {link && <a class="dash-more" href={link.href}>{link.label}<Icon name="arrowRight" /></a>}
    </div>
    {children}
  </section>
);

/** Smálínurit (sparkline) úr röð talna. */
export const Spark: FC<{ values: number[]; label: string; w?: number; h?: number }> = ({ values, label, w = 72, h = 28 }) => {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1), min = Math.min(...values, 0);
  const x = (i: number) => (i / (values.length - 1)) * w;
  const y = (v: number) => h - 2 - ((v - min) / (max - min || 1)) * (h - 4);
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const last = values.length - 1;
  return (
    <svg class="spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" aria-label={label}>
      <polyline points={pts} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" />
      <circle cx={x(last)} cy={y(values[last])} r="2.5" fill="currentColor" />
    </svg>
  );
};

/** Súlurit eftir mánuðum með gildi ofan á hverri súlu. */
export const MonthBars: FC<{ data: { label: string; n: number }[]; label: string }> = ({ data, label }) => {
  const W = 720, H = 180, top = 22, bottom = 26, gap = 14;
  const max = Math.max(...data.map((d) => d.n), 1);
  const bw = (W - gap * (data.length - 1)) / data.length;
  const peak = data.reduce((a, d) => (d.n > a ? d.n : a), 0);
  return (
    <svg class="month-bars" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} preserveAspectRatio="xMidYMid meet">
      <line x1="0" x2={W} y1={H - bottom} y2={H - bottom} class="mb-axis" />
      {data.map((d, i) => {
        const bh = ((H - top - bottom) * d.n) / max;
        const x = i * (bw + gap);
        return (
          <g>
            <rect x={x} y={H - bottom - bh} width={bw} height={Math.max(bh, d.n ? 2 : 0)} class={d.n === peak && peak > 0 ? 'mb-bar peak' : 'mb-bar'} />
            {d.n > 0 && <text x={x + bw / 2} y={H - bottom - bh - 6} class="mb-val">{fmtNum(d.n)}</text>}
            <text x={x + bw / 2} y={H - 8} class="mb-lbl">{d.label}</text>
          </g>
        );
      })}
    </svg>
  );
};

/** Iðkendaspjald efst á yfirliti: heildarfjöldi og stærstu einingar (deildir eða hópar) sem súlur. */
export const IdkendurCard: FC<{ total: number; sub: string; rows: { name: string; n: number }[]; href?: string; max?: number; restLabel?: string }> = ({ total, sub, rows, href, max = 5, restLabel = 'Aðrar' }) => {
  const shown = rows.slice(0, max);
  const rest = rows.slice(max).reduce((x, r) => x + r.n, 0);
  const top = Math.max(1, ...shown.map((r) => r.n));
  const body = (
    <>
      <span class="dash-card-k">Iðkendur</span>
      <strong>{fmtNum(total)}</strong>
      <span class="dash-card-s">{sub}</span>
      {shown.length > 0 && (
        <ul class="dash-card-bars">
          {shown.map((r) => (
            <li><span>{r.name}</span><span class="dash-card-bar"><i style={`width:${Math.max(4, Math.round((r.n / top) * 100))}%`} /></span><b>{fmtNum(r.n)}</b></li>
          ))}
          {rest > 0 && <li class="rest"><span>{restLabel}</span><span /><b>{fmtNum(rest)}</b></li>}
        </ul>
      )}
      <img src="/img/flora-takn.png" alt="" width="34" class="dash-card-logo" />
    </>
  );
  return href ? <a class="dash-card dash-card-idk" href={href}>{body}</a> : <div class="dash-card dash-card-idk">{body}</div>;
};
