// Fork Fôlego: dashboard de campanhas por cliente, num link público (/painel/<token>), só leitura.
// A página é HTML puro, sem scripts, e mostra apenas números de campanha — nunca dados de contatos.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Module } from '../core/app.js';
import { parseJson } from '../core/db.js';
import { bad, html, notFound, redirect, str, type Ctx, type RawResult } from '../core/http.js';
import { ymdInTz } from '../core/time.js';
import { hashPassword, id, now, token, verifyPassword } from '../core/util.js';
import { discover, metaApi } from '../services/ads-meta.js';
import { META_ADS_VERSION, fetcherOf } from '../services/ads-store.js';
import { METRICS, collectCampaigns, formatters, linkedMeta, metaGet, periodOf, rowFromMeta, totalsOf, type CampaignRow, type Totals } from './folego-wa-report.js';

export const SECTIONS = [
  ['funnel', 'Funil das campanhas'],
  ['chart', 'Gráficos por dia'],
  ['active', 'Campanhas ativas'],
  ['table', 'Tabela de desempenho por campanha'],
  ['crm', 'Funil de vendas (CRM)'],
] as const;
const PERIODS: [string, string][] = [['7d', '7 dias'], ['14d', '14 dias'], ['30d', '30 dias'], ['month', 'Este mês'], ['last_month', 'Mês passado']];
const KEYS = METRICS.map((m) => m[0]) as string[];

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

export interface PageData {
  from: string;
  to: string;
  currency: string;
  total: Totals;
  rows: CampaignRow[];
  daily: { date: string; spend_cents: number; conversations: number }[];
  active: { name: string; daily_budget_cents: number; spend_cents: number; conversations: number; leads: number }[];
  crm: { name: string; stages: { name: string; count: number }[]; won: number } | null;
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const br = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;

const CSS = `
:root{color-scheme:light}*{box-sizing:border-box;margin:0}
body{font:15px/1.45 'Helvetica Neue',Helvetica,'Nimbus Sans',Arial,sans-serif;background:#eef2f9;color:#12151b;padding:16px}
main{max-width:1040px;margin:0 auto;display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}
.hero{border-radius:22px;padding:26px 26px 22px;color:#f1f2f5;background:linear-gradient(118deg,#0d2552 0%,#131b2c 45%,#131313 100%)}
.hero small{color:#a9afbb;display:block}.hero h1{font-weight:400;font-size:clamp(24px,5vw,36px);letter-spacing:-.03em;margin:4px 0}.hero h1 b{color:#2b7bff}
.hero p{color:#c6cbd6;white-space:pre-wrap;margin-top:8px}
nav{display:flex;flex-wrap:wrap;gap:6px;margin-top:16px}
nav a{color:#d7dae2;text-decoration:none;padding:6px 13px;border-radius:999px;border:1px solid rgba(255,255,255,.18);font-size:13px}
nav a.on{background:#0450c8;border-color:#0450c8;color:#fff;font-weight:600}
.kpis{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.card{background:#fff;border:1px solid #dfe5f1;border-radius:16px;padding:16px;min-width:0}
.kpis .card small{color:#5b6475;font-size:12.5px}.kpis .card strong{display:block;font-size:22px;letter-spacing:-.02em;margin-top:2px}
h2{font-size:15px;margin-bottom:12px}.muted{color:#5b6475;font-size:13px}
.two{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))}
.step{margin:0 auto 6px;border-radius:10px;padding:9px 12px;color:#fff;background:#0445af;display:flex;justify-content:space-between;gap:10px;font-size:13.5px;min-width:190px}
.step b{font-size:15px}.rate{text-align:center;color:#5b6475;font-size:11.5px;margin:-2px 0 4px}
svg{width:100%;height:130px;display:block}rect{fill:#0450c8}rect:hover{fill:#2b7bff}.axis{display:flex;justify-content:space-between;color:#5b6475;font-size:11px;margin-top:4px}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13.5px}
th,td{text-align:right;padding:9px 10px;border-bottom:1px solid #e8ecf5;white-space:nowrap}
th:first-child,td:first-child{text-align:left;white-space:normal;min-width:180px}th{color:#5b6475;font-weight:600;font-size:12px}
tfoot td{font-weight:700;border-bottom:0}.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#2fbf8f;margin-right:7px}
footer{text-align:center;color:#7a8294;font-size:12px;padding:6px}
.login{max-width:360px;margin:12vh auto;text-align:center}.login input{width:100%;padding:11px 12px;border:1px solid #cfd7e6;border-radius:10px;font:inherit;margin:12px 0}
.login button{width:100%;padding:11px;border:0;border-radius:10px;background:#0445af;color:#fff;font:inherit;font-weight:600;cursor:pointer}.err{color:#c0392b;font-size:13px}
`;

const shell = (title: string, body: string) =>
  `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`;

const bars = (title: string, points: { date: string; v: number }[], label: (v: number) => string) => {
  const max = Math.max(1, ...points.map((p) => p.v));
  const w = 600 / Math.max(1, points.length);
  const rects = points.map((p, i) => `<rect x="${(i * w + w * 0.15).toFixed(1)}" y="${(130 - (p.v / max) * 126).toFixed(1)}" width="${(w * 0.7).toFixed(1)}" height="${((p.v / max) * 126).toFixed(1)}" rx="3"><title>${br(p.date)}: ${esc(label(p.v))}</title></rect>`).join('');
  return `<section class="card"><h2>${title}</h2><svg viewBox="0 0 600 130" preserveAspectRatio="none" role="img" aria-label="${title}">${rects}</svg><div class="axis"><span>${points.length ? br(points[0].date) : ''}</span><span>pico: ${esc(label(max))}</span><span>${points.length ? br(points[points.length - 1].date) : ''}</span></div></section>`;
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

export function renderPage(c: Config, d: PageData, base: string, period: string): string {
  const f = formatters(d.currency);
  const has = (s: string) => c.sections.includes(s);
  const chosen = METRICS.filter(([k]) => c.metrics.includes(k));
  const money = (cents: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: d.currency }).format(cents / 100);
  const parts: string[] = [];
  parts.push(
    `<header class="hero"><small>Fôlego Marketing · resultados das campanhas</small><h1>${esc(c.name)}</h1><small>${br(d.from)} a ${br(d.to)}</small>${c.intro ? `<p>${esc(c.intro)}</p>` : ''}<nav>${PERIODS.map(([k, label]) => `<a class="${k === period ? 'on' : ''}" href="${base}?p=${k}">${label}</a>`).join('')}</nav></header>`,
  );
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

  if (has('chart') && d.daily.length) {
    const charts = [bars('Investimento por dia', d.daily.map((p) => ({ date: p.date, v: p.spend_cents })), money)];
    if (d.daily.some((p) => p.conversations)) charts.push(bars('Conversas iniciadas por dia', d.daily.map((p) => ({ date: p.date, v: p.conversations })), (v) => String(v)));
    parts.push(`<div class="two">${charts.join('')}</div>`);
  }
  if (has('active')) {
    const rows = d.active
      .map((a) => `<tr><td><span class="dot"></span>${esc(a.name)}</td><td>${a.daily_budget_cents ? money(a.daily_budget_cents) : 'por conjunto'}</td><td>${money(a.spend_cents)}</td><td>${a.conversations.toLocaleString('pt-BR')}</td><td>${a.leads.toLocaleString('pt-BR')}</td></tr>`)
      .join('');
    parts.push(`<section class="card"><h2>Campanhas ativas agora (${d.active.length})</h2>${rows ? `<div class="scroll"><table><thead><tr><th>Campanha</th><th>Orçamento/dia</th><th>Investido no período</th><th>Conversas</th><th>Leads</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="muted">Nenhuma campanha ativa no momento.</p>'}</section>`);
  }
  if (has('table')) {
    const line = (t: Totals) => chosen.map(([k]) => `<td>${esc(f[k](t))}</td>`).join('');
    const rows = d.rows.map((r) => `<tr><td>${esc(r.name)}</td>${line(r)}</tr>`).join('');
    parts.push(`<section class="card"><h2>Desempenho por campanha</h2>${rows ? `<div class="scroll"><table><thead><tr><th>Campanha</th>${chosen.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>${rows}</tbody><tfoot><tr><td>Total</td>${line(d.total)}</tr></tfoot></table></div>` : '<p class="muted">Sem anúncios neste período.</p>'}</section>`);
  }
  parts.push('<footer>Dados atualizados a cada 10 minutos · Fôlego Marketing</footer>');
  return shell(c.name, `<main>${parts.join('')}</main>`);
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

    const collect = async (loc: string, c: Config, period: string): Promise<PageData> => {
      const { from, to } = periodOf(period, ymdInTz(new Date(), tzOf(loc)));
      const { rows, linked, account } = await collectCampaigns(app, loc, c.account_id, from, to);
      if (!linked.token || !account) throw bad('Nenhuma conta de anúncios conectada nesta subconta (Anúncios → Conexões)');
      const range = JSON.stringify({ since: from, until: to });
      const daily = c.sections.includes('chart')
        ? (await metaGet(app, linked.token, account, 'insights', { level: 'account', fields: 'spend,impressions,clicks,actions,account_currency', time_increment: '1', time_range: range, limit: '100' })).map(rowFromMeta).map((r) => ({ date: r.date, spend_cents: r.spend_cents, conversations: r.conversations }))
        : [];
      let active: PageData['active'] = [];
      if (c.sections.includes('active')) {
        const list = await metaGet(app, linked.token, account, 'campaigns', { fields: 'id,name,daily_budget', effective_status: '["ACTIVE"]', limit: '100' });
        active = list.map((x: any) => {
          const r = rows.find((row) => row.id === String(x.id));
          return { name: String(x.name ?? x.id), daily_budget_cents: Number(x.daily_budget) || 0, spend_cents: r?.spend_cents ?? 0, conversations: r?.conversations ?? 0, leads: r?.leads ?? 0 };
        });
      }
      let crm: PageData['crm'] = null;
      if (c.sections.includes('crm') && c.pipeline_id) {
        const p = db.get<{ name: string; stages: string }>('SELECT name, stages FROM pipelines WHERE id = ? AND location_id = ?', c.pipeline_id, loc);
        if (p) {
          const count = (sql: string, ...v: string[]) => Number(db.get(`SELECT COUNT(*) AS n FROM opportunities WHERE location_id = ? AND pipeline_id = ? ${sql}`, loc, c.pipeline_id, ...v)!.n);
          crm = { name: p.name, stages: (JSON.parse(p.stages) as { id: string; name: string }[]).map((s) => ({ name: s.name, count: count(`AND status = 'open' AND stage_id = ?`, s.id) })), won: count(`AND status = 'won'`) };
        }
      }
      return { from, to, currency: rows[0]?.currency || 'BRL', total: totalsOf(rows), rows: rows.slice(0, 50), daily, active, crm };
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
      const found = await discover(metaApi(fetcherOf(app), META_ADS_VERSION, linked.token, 20_000));
      return { accounts: found.ad_accounts.map((a) => ({ id: a.id, name: a.business ? `${a.name} · ${a.business}` : a.name })) };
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
    const page = (body: string, status = 200): RawResult => ({ ...html(body, status), headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' } });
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
      const period = PERIODS.some((p) => p[0] === asked) ? asked : r.config.period;
      const key = `${r.id}|${period}`;
      let hit = cache.get(key);
      if (!hit || Date.now() - hit.at > 600_000) {
        try {
          hit = { at: Date.now(), data: await collect(r.location_id, r.config, period) };
        } catch {
          return message('Dados indisponíveis', 'Não foi possível buscar os números agora. Tente de novo em alguns minutos.', 503);
        }
        if (cache.size > 500) cache.clear();
        cache.set(key, hit);
      }
      db.run('UPDATE folego_dashboards SET views = views + 1, last_view_at = ? WHERE id = ?', now(), r.id);
      return page(renderPage(r.config, hit.data, `/painel/${r.token}`, period));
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
