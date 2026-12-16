// Fork Fôlego: dashboard de campanhas por cliente, num link público (/painel/<token>), só leitura.
// Só mostra números de campanha e criativos — nunca dados de contatos. O único script da página troca o período sem recarregar.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Module } from '../core/app.js';
import { parseJson } from '../core/db.js';
import { bad, html, notFound, redirect, str, type Ctx, type RawResult } from '../core/http.js';
import { ymdInTz } from '../core/time.js';
import { hashPassword, id, now, token, verifyPassword } from '../core/util.js';
import { metaApi } from '../services/ads-meta.js';
import { allAdAccounts } from './folego-meta-accounts.js';
import { META_ADS_VERSION, fetcherOf } from '../services/ads-store.js';
import { METRICS, collectCampaigns, formatters, linkedMeta, metaGet, periodOf, rowFromMeta, totalsOf, type CampaignRow, type Totals } from './folego-wa-report.js';

export const SECTIONS = [
  ['funnel', 'Funil das campanhas'],
  ['chart', 'Gráficos por dia'],
  ['active', 'Campanhas ativas'],
  ['table', 'Tabela de desempenho por campanha'],
  ['creatives', 'Conjuntos de anúncios e criativos em destaque'],
  ['crm', 'Funil de vendas (CRM)'],
] as const;
const PERIODS: [string, string][] = [['today', 'Hoje'], ['yesterday', 'Ontem'], ['7d', '7 dias'], ['14d', '14 dias'], ['30d', '30 dias'], ['month', 'Este mês'], ['last_month', 'Mês passado']];
const KEYS = METRICS.map((m) => m[0]) as string[];

/** Datas escolhidas pela pessoa que vê o link: "AAAA-MM-DD_AAAA-MM-DD", no máximo 366 dias, nunca depois de hoje. */
const ymdOk = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;
export function customRange(from: string, to: string, today: string): string {
  if (!ymdOk(from) || !ymdOk(to)) return '';
  const end = to > today ? today : to;
  if (from > end || Date.parse(`${end}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`) > 366 * 864e5) return '';
  return `${from}_${end}`;
}
const rangeOf = (period: string, today: string) => {
  const m = /^(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/.exec(period);
  return m ? { from: m[1], to: m[2] } : periodOf(period, today);
};

interface Config {
  name: string;
  account_id: string;
  account_name: string;
  metrics: string[];
  sections: string[];
  pipeline_id: string;
  period: string;
  intro: string;
}

export interface AdItem extends Totals {
  id: string;
  name: string;
  image: string;
}
export interface Creatives {
  top: AdItem[];
  adsets: { id: string; name: string; total: Totals; ads: AdItem[] }[];
}
export interface PlatformData {
  key: 'meta' | 'google';
  total: Totals;
  rows: CampaignRow[];
  daily: { date: string; spend_cents: number; conversations: number }[];
  active: { name: string; daily_budget_cents: number; spend_cents: number; conversations: number; leads: number }[];
  creatives: Creatives | null;
}
export interface PageData {
  from: string;
  to: string;
  currency: string;
  total: Totals;
  platforms: PlatformData[];
  crm: { name: string; stages: { name: string; count: number }[]; won: number } | null;
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const br = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;

const LOGOS: Record<string, { label: string; svg: string }> = {
  meta: {
    label: 'Meta Ads',
    svg: '<svg class="plogo" viewBox="0 0 40 24" aria-hidden="true"><path d="M7.5 12c0-4 2.1-7.6 5-7.6 5.2 0 8.2 15.2 15.9 15.2 3 0 5.1-3.5 5.1-7.6s-2.1-7.6-5.1-7.6C20.700 4.400 17.700 19.600 12.500 19.600 9.600 19.600 7.500 16 7.500 12z" fill="none" stroke="#0866ff" stroke-width="3.2" stroke-linejoin="round"/></svg>',
  },
  google: {
    label: 'Google Ads',
    svg: '<svg class="plogo" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75z"/></svg>',
  },
};

const CSS = `
:root{color-scheme:light}*{box-sizing:border-box;margin:0}
body{font:15px/1.45 'Helvetica Neue',Helvetica,'Nimbus Sans',Arial,sans-serif;background:#eef2f9;color:#12151b;padding:16px}
main{max-width:1040px;margin:0 auto;display:grid;gap:14px;grid-template-columns:minmax(0,1fr);transition:opacity .15s}main.busy{opacity:.5;pointer-events:none}
.hero{position:relative;overflow:hidden;border-radius:22px;padding:28px 32px;color:#e9ebf0;display:flex;align-items:center;gap:28px;border:1px solid rgba(4,89,207,.38);box-shadow:0 22px 48px -30px rgba(4,30,90,.75);background:linear-gradient(118deg,#0d2552 0%,#131b2c 38%,#12151b 66%,#131313 100%)}
.hero .mark{position:absolute;right:-30px;top:-40px;width:340px;height:340px;opacity:.22;pointer-events:none}
.hero .hl{position:relative;z-index:1;padding-right:28px;border-right:1px solid rgba(255,255,255,.16);flex:none}.hero .logo{display:block;width:170px;height:auto}
.hero .ht{position:relative;z-index:1;flex:1;min-width:0}.hero small{color:#a9afbb;display:block;font-size:14px}
.hero h1{font-weight:400;font-size:clamp(26px,4vw,40px);line-height:1.08;letter-spacing:-.035em;margin:6px 0 8px;color:#f1f2f5}.hero h1 b{color:#2b7bff}
.hero p{color:#c6cbd6;white-space:pre-wrap;margin-top:8px;font-size:14px}
nav{position:relative;z-index:1;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:2px;padding:3px;border-radius:999px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.14);backdrop-filter:blur(12px);align-self:flex-start}
nav a{color:#d7dae2;text-decoration:none;padding:5px 13px;border-radius:999px;font-size:12.5px;white-space:nowrap}
nav a.on{background:#0450c8;color:#fff;font-weight:600}
@media(max-width:760px){.hero{flex-direction:column;align-items:flex-start;gap:16px;padding:22px}.hero .hl{border-right:0;padding-right:0}.hero .logo{width:140px}nav{align-self:flex-start;justify-content:flex-start}}
.range{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;padding:10px 16px;font-size:13.5px}.range label{display:flex;align-items:center;gap:8px;color:#5b6475}.range input{font:inherit;padding:6px 8px;border:1px solid #cfd7e6;border-radius:8px;color:#12151b}.range button{font:inherit;font-weight:600;border:0;border-radius:8px;background:#0445af;color:#fff;padding:7px 16px;cursor:pointer}
.kpis{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.card{background:#fff;border:1px solid #dfe5f1;border-radius:16px;padding:16px;min-width:0}
.kpis .card small{color:#5b6475;font-size:12.5px}.kpis .card strong{display:block;font-size:22px;letter-spacing:-.02em;margin-top:2px}
h2{font-size:15px;margin-bottom:12px}.muted{color:#5b6475;font-size:13px}
.two{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))}
.step{margin:0 auto 6px;border-radius:10px;padding:9px 12px;color:#fff;background:#0445af;display:flex;justify-content:space-between;gap:10px;font-size:13.5px;min-width:190px}
.step b{font-size:15px}.rate{text-align:center;color:#5b6475;font-size:11.5px;margin:-2px 0 4px}
svg.bars{width:100%;height:130px;display:block}rect{fill:#0450c8}rect:hover{fill:#2b7bff}.axis{display:flex;justify-content:space-between;color:#5b6475;font-size:11px;margin-top:4px}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13.5px}
th,td{text-align:right;padding:9px 10px;border-bottom:1px solid #e8ecf5;white-space:nowrap}
th:first-child,td:first-child{text-align:left;white-space:normal;min-width:180px}th{color:#5b6475;font-weight:600;font-size:12px}
tfoot td{font-weight:700;border-bottom:0}.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#2fbf8f;margin-right:7px}
.plat{display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}
.phead{display:flex;align-items:center;gap:10px;background:#fff;border:1px solid #dfe5f1;border-radius:16px;padding:12px 16px}.phead h2{margin:0;font-size:17px}.phead .muted{margin-left:auto;text-align:right}
.plogo{width:34px;height:34px;flex:none}
.ads{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(190px,1fr))}
.ad{border:1px solid #e3e8f3;border-radius:14px;overflow:hidden;background:#fff;display:flex;flex-direction:column;position:relative}
.thumb{aspect-ratio:1/1;background:#eef2f9;display:grid;place-items:center;color:#9aa3b5;font-size:12px}.thumb img{width:100%;height:100%;object-fit:cover;display:block}
.adb{padding:10px 12px;display:grid;gap:2px;font-size:12.5px;color:#3a4252}.adb b{font-size:13px;color:#12151b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.star{position:absolute;top:8px;left:8px;background:#0450c8;color:#fff;font-size:11.5px;font-weight:600;padding:3px 9px;border-radius:999px}
details.set{border:1px solid #e3e8f3;border-radius:14px;padding:0 14px;margin-top:10px;background:#fafbfe}
details.set summary{cursor:pointer;padding:12px 0;display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;list-style:none}
details.set summary::-webkit-details-marker{display:none}details.set summary::before{content:'▸';color:#5b6475}details.set[open] summary::before{content:'▾'}
details.set summary strong{flex:1;min-width:160px}details.set summary span{font-size:12.5px;color:#3a4252}details.set .ads{padding-bottom:14px}
footer{text-align:center;color:#7a8294;font-size:12px;padding:6px}
.login{max-width:360px;margin:12vh auto;text-align:center}.login input{width:100%;padding:11px 12px;border:1px solid #cfd7e6;border-radius:10px;font:inherit;margin:12px 0}
.login button{width:100%;padding:11px;border:0;border-radius:10px;background:#0445af;color:#fff;font:inherit;font-weight:600;cursor:pointer}.err{color:#c0392b;font-size:13px}
`;

/** Troca o período sem recarregar: busca a página e substitui só o conteúdo; sem script, os links continuam funcionando. */
const SCRIPT = `(function(){var m=document.querySelector('main');if(!m||!window.fetch||!window.DOMParser)return;function go(u){m.classList.add('busy');fetch(u,{credentials:'same-origin',headers:{'x-partial':'1'}}).then(function(r){if(!r.ok)throw 0;return r.text()}).then(function(t){var d=new DOMParser().parseFromString(t,'text/html');var n=d.querySelector('main');if(!n)throw 0;m.innerHTML=n.innerHTML;history.replaceState(null,'',u);document.title=d.title;m.classList.remove('busy')}).catch(function(){location.href=u})}document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('nav a');if(!a||e.metaKey||e.ctrlKey||e.shiftKey||e.button)return;e.preventDefault();go(a.href)});document.addEventListener('submit',function(e){var f=e.target;if(!f.classList||!f.classList.contains('range'))return;e.preventDefault();go(f.action.split('?')[0]+'?'+new URLSearchParams(new FormData(f)).toString())})})();`;

const shell = (title: string, body: string, nonce = '') =>
  `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}${nonce ? `<script nonce="${nonce}">${SCRIPT}</script>` : ''}</body></html>`;

const bars = (title: string, points: { date: string; v: number }[], label: (v: number) => string) => {
  const max = Math.max(1, ...points.map((p) => p.v));
  const w = 600 / Math.max(1, points.length);
  const rects = points.map((p, i) => `<rect x="${(i * w + w * 0.15).toFixed(1)}" y="${(130 - (p.v / max) * 126).toFixed(1)}" width="${(w * 0.7).toFixed(1)}" height="${((p.v / max) * 126).toFixed(1)}" rx="3"><title>${br(p.date)}: ${esc(label(p.v))}</title></rect>`).join('');
  return `<section class="card"><h2>${title}</h2><svg class="bars" viewBox="0 0 600 130" preserveAspectRatio="none" role="img" aria-label="${title}">${rects}</svg><div class="axis"><span>${points.length ? br(points[0].date) : ''}</span><span>pico: ${esc(label(max))}</span><span>${points.length ? br(points[points.length - 1].date) : ''}</span></div></section>`;
};

const funnel = (title: string, steps: { label: string; value: number; text: string }[]) => {
  const out = steps.map((s, i) => {
    const width = 100 - (i * 55) / Math.max(1, steps.length - 1);
    const prev = steps[i - 1];
    const rate = prev?.value ? `<div class="rate">↓ ${((s.value / prev.value) * 100).toFixed(1).replace('.', ',')}%</div>` : '';
    return `${rate}<div class="step" style="width:${width.toFixed(0)}%"><span>${esc(s.label)}</span><b>${esc(s.text)}</b></div>`;
  });
  return `<section class="card"><h2>${esc(title)}</h2>${out.join('')}</section>`;
};

const safeImage = (u: string) => (/^https:\/\//.test(u) ? u : '');

export function renderPage(c: Config, d: PageData, base: string, period: string, nonce = ''): string {
  const f = formatters(d.currency);
  const has = (s: string) => c.sections.includes(s);
  const chosen = METRICS.filter(([k]) => c.metrics.includes(k));
  const money = (cents: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: d.currency }).format(cents / 100);
  const parts: string[] = [];
  parts.push(
    `<header class="hero"><img class="mark" src="/brand/folego-mark.svg" alt="" aria-hidden="true"><div class="hl"><img class="logo" src="/brand/folego-logo-white.svg" alt="Fôlego Marketing"></div><div class="ht"><small>Resultados das campanhas</small><h1><b>${esc(c.name)}</b></h1><small>${d.from === d.to ? br(d.from) : `${br(d.from)} a ${br(d.to)}`}</small>${c.intro ? `<p>${esc(c.intro)}</p>` : ''}</div><nav aria-label="Período">${PERIODS.map(([k, label]) => `<a class="${k === period ? 'on' : ''}" href="${base}?p=${k}">${label}</a>`).join('')}</nav></header>`,
  );
  parts.push(`<form class="range card" method="get" action="${base}"><label>De <input type="date" name="from" value="${esc(d.from)}" required></label><label>até <input type="date" name="to" value="${esc(d.to)}" required></label><button>Ver período</button></form>`);
  parts.push(`<div class="kpis">${chosen.map(([k, label]) => `<div class="card"><small>${label}</small><strong>${esc(f[k](d.total))}</strong></div>`).join('')}</div>`);

  const blocks: string[] = [];
  if (has('funnel')) {
    const t = d.total;
    const all: [string, string, number][] = [['impressions', 'Impressões', t.impressions], ['clicks', 'Cliques', t.clicks], ['conversations', 'Conversas', t.conversations], ['leads', 'Leads', t.leads], ['sales', 'Vendas', t.sales]];
    const steps = all.filter(([k, , v]) => v > 0 && (c.metrics.includes(k) || k === 'impressions' || k === 'clicks')).map(([k, label, value]) => ({ label, value, text: f[k](t) }));
    if (steps.length > 1) blocks.push(funnel('Funil das campanhas', steps));
  }
  if (has('crm') && d.crm) {
    const steps = [...d.crm.stages.map((s) => ({ label: s.name, value: 0, text: s.count.toLocaleString('pt-BR') })), { label: 'Ganhos', value: 0, text: d.crm.won.toLocaleString('pt-BR') }];
    blocks.push(funnel(`Funil de vendas · ${d.crm.name}`, steps));
  }
  if (blocks.length) parts.push(`<div class="two">${blocks.join('')}</div>`);

  const adCard = (a: AdItem, star: boolean) => {
    const img = safeImage(a.image);
    const lines = [`Investido: <b style="display:inline">${esc(f.spend(a))}</b>`];
    if (a.leads) lines.push(`Leads: ${a.leads.toLocaleString('pt-BR')} · CPL ${esc(f.cpl(a))}`);
    if (a.conversations) lines.push(`Conversas: ${a.conversations.toLocaleString('pt-BR')} · ${esc(f.cost_conversation(a))}`);
    lines.push(`CTR ${esc(f.ctr(a))}`);
    return `<div class="ad">${star ? '<span class="star">★ Destaque</span>' : ''}<div class="thumb">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : 'sem imagem'}</div><div class="adb"><b title="${esc(a.name)}">${esc(a.name)}</b>${lines.map((l) => `<span>${l}</span>`).join('')}</div></div>`;
  };

  for (const p of d.platforms) {
    const logo = LOGOS[p.key];
    const t = p.total;
    const inner: string[] = [];
    if (has('chart') && p.daily.length) {
      const charts = [bars('Investimento por dia', p.daily.map((x) => ({ date: x.date, v: x.spend_cents })), money)];
      if (p.daily.some((x) => x.conversations)) charts.push(bars('Conversas iniciadas por dia', p.daily.map((x) => ({ date: x.date, v: x.conversations })), (v) => String(v)));
      inner.push(`<div class="two">${charts.join('')}</div>`);
    }
    if (has('active') && p.key === 'meta') {
      const rows = p.active
        .map((a) => `<tr><td><span class="dot"></span>${esc(a.name)}</td><td>${a.daily_budget_cents ? money(a.daily_budget_cents) : 'por conjunto'}</td><td>${money(a.spend_cents)}</td><td>${a.conversations.toLocaleString('pt-BR')}</td><td>${a.leads.toLocaleString('pt-BR')}</td></tr>`)
        .join('');
      inner.push(`<section class="card"><h2>Campanhas ativas agora (${p.active.length})</h2>${rows ? `<div class="scroll"><table><thead><tr><th>Campanha</th><th>Orçamento/dia</th><th>Investido no período</th><th>Conversas</th><th>Leads</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="muted">Nenhuma campanha ativa no momento.</p>'}</section>`);
    }
    if (has('table')) {
      const line = (x: Totals) => chosen.map(([k]) => `<td>${esc(f[k](x))}</td>`).join('');
      const rows = p.rows.map((r) => `<tr><td>${esc(r.name)}</td>${line(r)}</tr>`).join('');
      inner.push(`<section class="card"><h2>Desempenho por campanha</h2>${rows ? `<div class="scroll"><table><thead><tr><th>Campanha</th>${chosen.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>${rows}</tbody><tfoot><tr><td>Total</td>${line(t)}</tr></tfoot></table></div>` : '<p class="muted">Sem anúncios neste período.</p>'}</section>`);
    }
    if (has('creatives') && p.creatives) {
      const cr = p.creatives;
      const top = cr.top.length ? `<h2>Criativos em destaque</h2><div class="ads">${cr.top.map((a) => adCard(a, true)).join('')}</div>` : '';
      const sets = cr.adsets
        .map(
          (s, i) =>
            `<details class="set"${i === 0 ? ' open' : ''}><summary><strong>${esc(s.name)}</strong><span>Investido ${esc(f.spend(s.total))}</span>${s.total.leads ? `<span>${s.total.leads.toLocaleString('pt-BR')} leads · CPL ${esc(f.cpl(s.total))}</span>` : ''}${s.total.conversations ? `<span>${s.total.conversations.toLocaleString('pt-BR')} conversas · ${esc(f.cost_conversation(s.total))}</span>` : ''}<span>${s.ads.length} anúncio(s)</span></summary><div class="ads">${s.ads.map((a) => adCard(a, false)).join('')}</div></details>`,
        )
        .join('');
      inner.push(`<section class="card">${top}<h2${top ? ' style="margin-top:18px"' : ''}>Conjuntos de anúncios</h2>${sets || '<p class="muted">Sem anúncios neste período.</p>'}</section>`);
    }
    const summary = [`Investido ${f.spend(t)}`, t.leads ? `${t.leads.toLocaleString('pt-BR')} leads` : '', t.conversations ? `${t.conversations.toLocaleString('pt-BR')} conversas` : ''].filter(Boolean).join(' · ');
    parts.push(`<div class="plat"><div class="phead">${logo.svg}<h2>${logo.label}</h2><span class="muted">${esc(summary)}</span></div>${inner.join('')}</div>`);
  }
  parts.push('<footer>Dados atualizados a cada 10 minutos · Fôlego Marketing</footer>');
  return shell(c.name, `<main>${parts.join('')}</main>`, nonce);
}

const hits = new Map<string, { n: number; until: number }>();
function tooMany(key: string, max: number): boolean {
  const t = Date.now();
  if (hits.size > 5000) hits.clear();
  const h = hits.get(key);
  if (!h || h.until < t) return hits.set(key, { n: 1, until: t + 60_000 }), false;
  return ++h.n > max;
}

export const folegoClientDashModule: Module = {
  name: 'folego-client-dash',
  migrations: [
    [
      '001-init',
      `CREATE TABLE folego_dashboards (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        token TEXT NOT NULL UNIQUE, config TEXT NOT NULL, password TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1, views INTEGER NOT NULL DEFAULT 0, last_view_at TEXT, created_at TEXT NOT NULL
      );`,
    ],
  ],
  register(app) {
    const { db, router } = app;
    const tzOf = (loc: string) => app.location(loc)?.timezone || 'America/Sao_Paulo';
    const baseUrl = () => String(app.services.publicBaseUrl?.() || app.baseUrl()).replace(/\/+$/, '');
    const urlOf = (t: string) => `${baseUrl()}/painel/${t}`;
    const cache = new Map<string, { at: number; data: PageData }>();

    app.services.dashLink = (loc: string, did: string) => {
      const r = db.get<{ token: string }>('SELECT token FROM folego_dashboards WHERE id = ? AND location_id = ? AND active = 1', did, loc);
      return r ? urlOf(r.token) : '';
    };

    /** Criativos: anúncios do período agrupados por conjunto, com a imagem e os melhores em destaque. */
    const creativesOf = async (token: string, account: string, range: string): Promise<Creatives> => {
      const raw = await metaGet(app, token, account, 'insights', { level: 'ad', fields: 'ad_id,ad_name,adset_id,adset_name,spend,impressions,clicks,actions,account_currency', time_range: range, limit: '500' });
      const ads = raw
        .map((r: any) => {
          const m = rowFromMeta(r);
          const item: AdItem & { adset_id: string; adset_name: string } = { id: String(r.ad_id), name: String(r.ad_name || r.ad_id), image: '', adset_id: String(r.adset_id || ''), adset_name: String(r.adset_name || 'Sem conjunto'), spend_cents: m.spend_cents, impressions: m.impressions, clicks: m.clicks, conversations: m.conversations, leads: m.leads, sales: 0, revenue_cents: 0 };
          return item;
        })
        .filter((a) => a.spend_cents || a.impressions)
        .sort((x, y) => y.spend_cents - x.spend_cents);
      const result = (a: AdItem) => a.leads || a.conversations;
      const top = ads.filter((a) => result(a) > 0).sort((x, y) => result(y) - result(x) || x.spend_cents / result(x) - y.spend_cents / result(y)).slice(0, 6);
      const ids = [...new Set([...top, ...ads.slice(0, 40)].map((a) => a.id))].slice(0, 50);
      if (ids.length) {
        // Duas tentativas: miniaturas grandes e, se a Meta recusar essa sintaxe, o pedido simples. O motivo vai para o log.
        const tries = ['creative.thumbnail_width(480).thumbnail_height(480){thumbnail_url,image_url}', 'creative{thumbnail_url,image_url}'];
        let lastError = '';
        // A Meta aposentou o pedido em lote (?ids=) na v26: um pedido por anúncio, poucos ao mesmo tempo.
        const api = metaApi(fetcherOf(app), META_ADS_VERSION, token, 30_000);
        for (const fields of tries) {
          const found = new Map<string, string>();
          let next = 0;
          const worker = async () => {
            while (next < ids.length) {
              const adId = ids[next++];
              try {
                const r = await api.call<any>('GET', `${encodeURIComponent(adId)}?${new URLSearchParams({ fields })}`);
                const cr = r?.creative;
                const url = String(cr?.thumbnail_url || cr?.image_url || '');
                if (url) found.set(adId, url);
              } catch (e) {
                lastError = (e as Error).message;
              }
            }
          };
          await Promise.all(Array.from({ length: 8 }, worker));
          for (const a of ads) a.image = found.get(a.id) ?? '';
          if (found.size) {
            lastError = '';
            break;
          }
          lastError ||= 'a Meta respondeu sem nenhuma imagem';
        }
        if (lastError) console.warn(`[painel] imagens dos criativos indisponíveis (conta ${account}): ${lastError}`);
      }
      const sets = new Map<string, { id: string; name: string; ads: AdItem[] }>();
      for (const a of ads) {
        const s = sets.get(a.adset_id) ?? { id: a.adset_id, name: a.adset_name, ads: [] };
        s.ads.push(a);
        sets.set(a.adset_id, s);
      }
      const pick = (a: AdItem): AdItem => ({ id: a.id, name: a.name, image: a.image, spend_cents: a.spend_cents, impressions: a.impressions, clicks: a.clicks, conversations: a.conversations, leads: a.leads, sales: 0, revenue_cents: 0 });
      return {
        top: top.map(pick),
        adsets: [...sets.values()]
          .map((s) => ({ id: s.id, name: s.name, total: totalsOf(s.ads), ads: s.ads.slice(0, 8).map(pick) }))
          .sort((x, y) => y.total.spend_cents - x.total.spend_cents)
          .slice(0, 12),
      };
    };

    const collect = async (loc: string, c: Config, period: string): Promise<PageData> => {
      const { from, to } = rangeOf(period, ymdInTz(new Date(), tzOf(loc)));
      const { rows, linked, account } = await collectCampaigns(app, loc, c.account_id, from, to);
      if (!linked.token || !account) throw bad('Nenhuma conta de anúncios conectada nesta subconta (Anúncios → Conexões)');
      const range = JSON.stringify({ since: from, until: to });
      const metaRows = rows.filter((r) => r.platform !== 'google');
      const googleRows = rows.filter((r) => r.platform === 'google');
      const daily = c.sections.includes('chart')
        ? (await metaGet(app, linked.token, account, 'insights', { level: 'account', fields: 'spend,impressions,clicks,actions,account_currency', time_increment: '1', time_range: range, limit: '100' })).map(rowFromMeta).map((r) => ({ date: r.date, spend_cents: r.spend_cents, conversations: r.conversations }))
        : [];
      let active: PlatformData['active'] = [];
      if (c.sections.includes('active')) {
        const list = await metaGet(app, linked.token, account, 'campaigns', { fields: 'id,name,daily_budget', effective_status: '["ACTIVE"]', limit: '100' });
        active = list.map((x: any) => {
          const r = metaRows.find((row) => row.id === String(x.id));
          return { name: String(x.name ?? x.id), daily_budget_cents: Number(x.daily_budget) || 0, spend_cents: r?.spend_cents ?? 0, conversations: r?.conversations ?? 0, leads: r?.leads ?? 0 };
        });
      }
      const creatives = c.sections.includes('creatives') ? await creativesOf(linked.token, account, range).catch(() => null) : null;
      let crm: PageData['crm'] = null;
      if (c.sections.includes('crm') && c.pipeline_id) {
        const p = db.get<{ name: string; stages: string }>('SELECT name, stages FROM pipelines WHERE id = ? AND location_id = ?', c.pipeline_id, loc);
        if (p) {
          const count = (sql: string, ...v: string[]) => Number(db.get(`SELECT COUNT(*) AS n FROM opportunities WHERE location_id = ? AND pipeline_id = ? ${sql}`, loc, c.pipeline_id, ...v)!.n);
          crm = { name: p.name, stages: (JSON.parse(p.stages) as { id: string; name: string }[]).map((s) => ({ name: s.name, count: count(`AND status = 'open' AND stage_id = ?`, s.id) })), won: count(`AND status = 'won'`) };
        }
      }
      // Cada plataforma ganha o seu bloco; o Google só aparece quando há dados dele.
      const platforms: PlatformData[] = [{ key: 'meta', total: totalsOf(metaRows), rows: metaRows.slice(0, 50), daily, active, creatives }];
      if (googleRows.length) platforms.push({ key: 'google', total: totalsOf(googleRows), rows: googleRows.slice(0, 50), daily: [], active: [], creatives: null });
      return { from, to, currency: rows[0]?.currency || 'BRL', total: totalsOf(rows), platforms, crm };
    };

    // --- configuração ---------------------------------------------------------------------
    const rowOf = (loc: string, did: string) => {
      const r = db.get('SELECT * FROM folego_dashboards WHERE id = ? AND location_id = ?', did, loc);
      if (!r) throw notFound('Dashboard não encontrado');
      return parseJson(r, ['config']) as any;
    };
    const out = (r: any) => ({ id: r.id, active: !!r.active, url: urlOf(r.token), has_password: !!r.password, views: r.views, last_view_at: r.last_view_at, ...r.config });
    const clean = (ctx: Ctx): Config => {
      const b = ctx.body ?? {};
      const name = str(b.name, 'name', { max: 120 });
      if (!name) throw bad('Dê um nome ao dashboard (o cliente vê esse nome)');
      const metrics = KEYS.filter((k) => Array.isArray(b.metrics) && b.metrics.includes(k));
      if (!metrics.length) throw bad('Marque pelo menos um dado');
      const accountId = str(b.account_id, 'account_id', { max: 40 }).replace(/^act_/, '');
      if (accountId && !/^\d+$/.test(accountId)) throw bad('Conta de anúncios inválida');
      if (accountId && ctx.user?.role !== 'admin' && accountId !== linkedMeta(app, ctx.locationId).account) throw bad('Só um administrador pode escolher outra conta de anúncios');
      const pipelineId = str(b.pipeline_id, 'pipeline_id', { max: 64 });
      return {
        name,
        account_id: accountId,
        account_name: accountId ? str(b.account_name, 'account_name', { max: 200 }) : '',
        metrics,
        sections: SECTIONS.map((s) => s[0] as string).filter((s) => Array.isArray(b.sections) && b.sections.includes(s)),
        pipeline_id: pipelineId && db.get('SELECT id FROM pipelines WHERE id = ? AND location_id = ?', pipelineId, ctx.locationId) ? pipelineId : '',
        period: PERIODS.some((p) => p[0] === b.period) ? String(b.period) : '30d',
        intro: str(b.intro, 'intro', { max: 600 }),
      };
    };
    const passwordOf = (v: unknown) => {
      const pw = str(v, 'password', { max: 100 });
      if (pw && pw.length < 6) throw bad('A senha precisa ter pelo menos 6 caracteres');
      return pw ? hashPassword(pw) : '';
    };

    router.get('/api/settings/dashboards', 'location', (ctx) => ({
      dashboards: db.all('SELECT * FROM folego_dashboards WHERE location_id = ? ORDER BY created_at', ctx.locationId).map((r) => out(parseJson(r, ['config']))),
      metrics: METRICS.map(([key, label]) => ({ key, label })),
      sections: SECTIONS.map(([key, label]) => ({ key, label })),
      pipelines: db.all('SELECT id, name FROM pipelines WHERE location_id = ?', ctx.locationId),
    }));
    router.get('/api/settings/dashboards/accounts', 'location', async (ctx) => {
      const linked = linkedMeta(app, ctx.locationId);
      if (!linked.token) return { accounts: [] };
      if (ctx.user?.role !== 'admin') return { accounts: linked.account ? [{ id: linked.account, name: linked.name || linked.account }] : [] };
      return { accounts: (await allAdAccounts(app, linked.token)).map((a) => ({ id: a.id, name: a.business ? `${a.name} · ${a.business}` : a.name })) };
    });
    router.post('/api/settings/dashboards', 'location', (ctx) => {
      const c = clean(ctx);
      const did = id();
      db.insert('folego_dashboards', { id: did, location_id: ctx.locationId, token: token(24), config: JSON.stringify(c), password: passwordOf(ctx.body?.password), created_at: now() });
      return out(rowOf(ctx.locationId, did));
    });
    router.put('/api/settings/dashboards/:id', 'location', (ctx) => {
      const r = rowOf(ctx.locationId, ctx.params.id);
      const b = ctx.body ?? {};
      // Só ligar/desligar, ou o formulário completo.
      const c: Config = b.metrics === undefined ? r.config : clean(ctx);
      const password = b.remove_password ? '' : b.password ? passwordOf(b.password) : r.password;
      const active = b.active === undefined ? r.active : b.active ? 1 : 0;
      db.run('UPDATE folego_dashboards SET config = ?, password = ?, active = ? WHERE id = ?', JSON.stringify(c), password, active, r.id);
      cache.clear();
      return out(rowOf(ctx.locationId, r.id));
    });
    router.post('/api/settings/dashboards/:id/new-link', 'location', (ctx) => {
      const r = rowOf(ctx.locationId, ctx.params.id);
      db.run('UPDATE folego_dashboards SET token = ? WHERE id = ?', token(24), r.id);
      return out(rowOf(ctx.locationId, r.id));
    });
    router.delete('/api/settings/dashboards/:id', 'location', (ctx) => {
      db.run('DELETE FROM folego_dashboards WHERE id = ?', rowOf(ctx.locationId, ctx.params.id).id);
      return { ok: true };
    });

    // --- página pública -------------------------------------------------------------------
    const page = (body: string, status = 200, nonce = ''): RawResult => ({
      ...html(body, status),
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex',
        'referrer-policy': 'no-referrer',
        'content-security-policy': `default-src 'none'; img-src 'self' https: data:; style-src 'unsafe-inline'; script-src ${nonce ? `'nonce-${nonce}'` : "'none'"}; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      },
    });
    const message = (title: string, text: string, status: number) => page(shell(title, `<div class="card login"><h2>${esc(title)}</h2><p class="muted">${esc(text)}</p></div>`), status);
    const find = (t: string) => {
      const r = db.get('SELECT * FROM folego_dashboards WHERE token = ? AND active = 1', t);
      return r ? (parseJson(r, ['config']) as any) : null;
    };
    /** Assinatura do acesso: muda junto com o link e com a senha. */
    const pass = (r: any) => createHmac('sha256', app.config.secret).update(`${r.token}:${r.password}`).digest('base64url');
    const cookie = (r: any) => `painel_${r.id}`;
    const unlocked = (ctx: Ctx, r: any) => {
      if (!r.password) return true;
      const a = Buffer.from(ctx.cookies[cookie(r)] ?? '');
      const b = Buffer.from(pass(r));
      return a.length === b.length && timingSafeEqual(a, b);
    };
    const login = (r: any, error = '', status = 200) =>
      page(shell(r.config.name, `<form class="card login" method="post" action="/painel/${esc(r.token)}"><h2>${esc(r.config.name)}</h2><p class="muted">Digite a senha para ver os resultados.</p><input type="password" name="password" aria-label="Senha" required autofocus>${error ? `<p class="err">${esc(error)}</p>` : ''}<button>Entrar</button></form>`), status);
    const gone = () => message('Link indisponível', 'Este link não existe ou foi desativado.', 404);

    router.get('/painel/:token', 'public', async (ctx) => {
      if (tooMany(`view:${ctx.ip}`, 120)) return message('Aguarde um instante', 'Muitos acessos seguidos. Tente de novo em um minuto.', 429);
      const r = find(ctx.params.token);
      if (!r) return gone();
      if (!unlocked(ctx, r)) return login(r);
      const asked = ctx.query.get('p') ?? '';
      const custom = customRange(ctx.query.get('from') ?? '', ctx.query.get('to') ?? '', ymdInTz(new Date(), tzOf(r.location_id)));
      const period = custom || (PERIODS.some((p) => p[0] === asked) ? asked : r.config.period);
      const key = `${r.id}|${period}`;
      let hit = cache.get(key);
      if (!hit || Date.now() - hit.at > 600_000) {
        if (custom && tooMany(`range:${ctx.ip}`, 20)) return message('Aguarde um instante', 'Muitas consultas de datas seguidas. Tente de novo em um minuto.', 429);
        try {
          hit = { at: Date.now(), data: await collect(r.location_id, r.config, period) };
        } catch {
          return message('Dados indisponíveis', 'Não foi possível buscar os números agora. Tente de novo em alguns minutos.', 503);
        }
        if (cache.size > 500) cache.clear();
        cache.set(key, hit);
      }
      // Troca de período feita pelo script não conta como nova visita.
      if (!ctx.req.headers['x-partial']) db.run('UPDATE folego_dashboards SET views = views + 1, last_view_at = ? WHERE id = ?', now(), r.id);
      const nonce = randomBytes(16).toString('base64url');
      return page(renderPage(r.config, hit.data, `/painel/${r.token}`, period, nonce), 200, nonce);
    });
    router.post('/painel/:token', 'public', (ctx) => {
      const r = find(ctx.params.token);
      if (!r) return gone();
      if (tooMany(`pw:${ctx.ip}:${r.id}`, 8)) return message('Aguarde um instante', 'Muitas tentativas. Tente de novo em um minuto.', 429);
      if (r.password && !verifyPassword(String(ctx.body?.password ?? ''), r.password)) return login(r, 'Senha incorreta.', 401);
      ctx.setCookie(cookie(r), pass(r), { maxAge: 30 * 86400 });
      return redirect(`/painel/${r.token}`, 303);
    });
  },
};
