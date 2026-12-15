// Fork Fôlego: relatório das campanhas de anúncios enviado por WhatsApp em horário marcado.
// Os números da Meta são lidos na hora, da conta escolhida; vendas/leads do CRM só valem para a conta ligada à subconta.
import type { App, Module } from '../core/app.js';
import { parseJson } from '../core/db.js';
import { bad, notFound, str, type Ctx } from '../core/http.js';
import { ymdInTz, zonedToUtc } from '../core/time.js';
import { id, now } from '../core/util.js';
import { metaApi } from '../services/ads-meta.js';
import { allAdAccounts } from './folego-meta-accounts.js';
import { mapMetaRow, metaLeadSplit, metaLinkStats } from '../services/ads.js';
import { META_ADS_VERSION, fetcherOf, loadConnection, metaCreds } from '../services/ads-store.js';

export const METRICS = [
  ['spend', 'Investimento'],
  ['impressions', 'Impressões'],
  ['clicks', 'Cliques'],
  ['ctr', 'CTR'],
  ['conversations', 'Conversas iniciadas'],
  ['cost_conversation', 'Custo por conversa'],
  ['leads', 'Leads'],
  ['cpl', 'Custo por lead (CPL)'],
  ['leads_form', 'Leads de formulário (Meta)'],
  ['cpl_form', 'Custo por lead de formulário'],
  ['leads_site', 'Leads do site (pixel)'],
  ['cpl_site', 'Custo por lead do site'],
  ['link_clicks', 'Cliques no link'],
  ['lp_views', 'Visualizações da página de destino'],
  ['cpc', 'CPC (custo por clique)'],
  ['cpm', 'CPM (custo por mil impressões)'],
  ['sales', 'Vendas'],
  ['revenue', 'Receita'],
  ['roas', 'ROAS'],
] as const;
const KEYS = METRICS.map((m) => m[0]) as string[];
const PERIODS = ['today', 'yesterday', '7d', '14d', '30d', 'month', 'last_month'];
const FREQUENCIES = ['daily', 'weekly', 'monthly'];

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const br = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;

/** Período coberto, sempre em dias completos (até ontem). */
export function periodOf(period: string, today: string): { from: string; to: string } {
  const yesterday = addDays(today, -1);
  if (period === 'today') return { from: today, to: today };
  if (period === 'yesterday') return { from: yesterday, to: yesterday };
  if (period === 'month') return { from: `${yesterday.slice(0, 7)}-01`, to: yesterday };
  if (period === 'last_month') {
    const end = addDays(`${today.slice(0, 7)}-01`, -1);
    return { from: `${end.slice(0, 7)}-01`, to: end };
  }
  return { from: addDays(today, -(period === '30d' ? 30 : period === '14d' ? 14 : 7)), to: yesterday };
}

/** Próximo envio depois de `after`. weekday: 0 = domingo; day: 1–28. */
export function nextAt(s: { frequency: string; weekday: number; day: number; time: string }, tz: string, after: Date): string {
  let date = ymdInTz(after, tz);
  for (let i = 0; i < 70; i++, date = addDays(date, 1)) {
    if (s.frequency === 'weekly' && new Date(`${date}T12:00:00Z`).getUTCDay() !== s.weekday) continue;
    if (s.frequency === 'monthly' && Number(date.slice(8, 10)) !== s.day) continue;
    const at = zonedToUtc(date, s.time, tz);
    if (at.getTime() > after.getTime()) return at.toISOString();
  }
  throw bad('Não foi possível calcular o próximo envio');
}

/** Número (com DDD; sem código do país = Brasil) ou ID de grupo. */
export function recipientOf(v: string): string {
  const raw = v.trim();
  if (/^[\d-]{10,40}@g\.us$/.test(raw)) return raw;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) throw bad(`Destino inválido: “${raw}”. Use o número com DDD ou escolha um grupo.`);
  return raw.startsWith('+') || digits.length > 11 ? digits : `55${digits}`;
}

export interface Totals {
  leads_form?: number;
  leads_site?: number;
  link_clicks?: number;
  lp_views?: number;
  spend_cents: number;
  impressions: number;
  clicks: number;
  conversations: number;
  leads: number;
  sales: number;
  revenue_cents: number;
}

/** Variáveis que o modelo aceita; acentos e maiúsculas não importam. */
export const VARIABLES: Record<string, string> = {
  titulo: 'title',
  conta: 'account',
  periodo: 'period',
  investimento: 'spend',
  impressoes: 'impressions',
  cliques: 'clicks',
  ctr: 'ctr',
  conversas: 'conversations',
  custo_conversa: 'cost_conversation',
  leads: 'leads',
  cpl: 'cpl',
  vendas: 'sales',
  receita: 'revenue',
  roas: 'roas',
  campanhas: 'campaigns',
  link: 'link',
};
const VAR = /\{\{\s*([^{}]*?)\s*\}\}/g;
const plain = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, '_');

export const unknownVariables = (template: string) => [...template.matchAll(VAR)].filter((m) => !VARIABLES[plain(m[1])]).map((m) => m[0]);

/** Acesso da Meta e a conta ligada à subconta. */
export function linkedMeta(app: App, loc: string) {
  const conn = loadConnection(app, loc, 'meta');
  const config = (conn?.config ?? {}) as Record<string, unknown>;
  return { token: metaCreds(conn).token, account: String(config.ad_account_id ?? '').replace(/^act_/, ''), name: String(config.ad_account_name ?? '') };
}

const conversationsOf = (actions: unknown) => Math.round(Number((Array.isArray(actions) ? actions : []).find((x: any) => String(x?.action_type).startsWith('onsite_conversion.messaging_conversation_started'))?.value)) || 0;

/** Consulta à conta de anúncios na Meta (caminho depois de act_<conta>/). */
export async function metaGet(app: App, token: string, account: string, path: string, params: Record<string, string>): Promise<any[]> {
  const r = await metaApi(fetcherOf(app), META_ADS_VERSION, token, 30_000).call<any>('GET', `act_${encodeURIComponent(account)}/${path}?${new URLSearchParams(params)}`);
  return Array.isArray(r?.data) ? r.data : [];
}

export const rowFromMeta = (row: any) => {
  const m = mapMetaRow(row);
  return { id: m.campaign_id, name: m.campaign_name || m.campaign_id, date: m.date, currency: m.currency, spend_cents: m.spend_cents, impressions: m.impressions, clicks: m.clicks, conversations: conversationsOf(row.actions), leads: m.leads, ...(({ form, site }) => ({ leads_form: form, leads_site: site }))(metaLeadSplit(row.actions)), ...metaLinkStats(row.actions), sales: 0, revenue_cents: 0 };
};

export type CampaignRow = Omit<ReturnType<typeof rowFromMeta>, 'date' | 'leads_form' | 'leads_site' | 'link_clicks' | 'lp_views'> & Partial<Pick<Totals, 'leads_form' | 'leads_site' | 'link_clicks' | 'lp_views'>> & { platform?: string };

/** Totais por campanha da conta escolhida ('' = a ligada). Vendas, receita, leads do CRM e Google só valem para a ligada. */
export async function collectCampaigns(app: App, loc: string, accountId: string, from: string, to: string) {
  const linked = linkedMeta(app, loc);
  const account = accountId || linked.account;
  const own = account === linked.account;
  let rows: CampaignRow[] = [];
  if (linked.token && account) rows = (await metaGet(app, linked.token, account, 'insights', { level: 'campaign', fields: 'campaign_id,campaign_name,spend,impressions,clicks,actions,account_currency', time_range: JSON.stringify({ since: from, until: to }), limit: '500' })).map((x) => ({ ...rowFromMeta(x), platform: 'meta' }));
  if (own) {
    const days = Math.round((Date.now() - Date.parse(`${from}T00:00:00Z`)) / 864e5) + 1;
    for (const p of ['meta', 'google']) await app.services.adsSync?.(loc, p, days).catch(() => {});
    for (const r of (app.services.adsReport?.(loc, from, to, 'last')?.rows ?? []) as any[]) {
      const crm = { sales: r.deals_won ?? 0, revenue_cents: r.revenue_cents ?? 0 };
      const hit = r.platform === 'meta' && rows.find((x) => x.id === String(r.campaign_id));
      if (hit) Object.assign(hit, crm, { leads: r.crm_leads || hit.leads });
      else if (r.platform === 'google') rows.push({ id: String(r.campaign_id), name: String(r.campaign_name || r.campaign_id), currency: r.currency, spend_cents: r.spend_cents, impressions: r.impressions, clicks: r.clicks, conversations: 0, leads: r.crm_leads || r.platform_leads, platform: 'google', ...crm });
    }
  }
  rows = rows.filter((r) => r.spend_cents || r.impressions).sort((a, b) => b.spend_cents - a.spend_cents);
  return { rows, linked, account, own };
}

/** Totais da conta inteira no período (sem vendas do CRM). */
export async function collectTotals(app: App, token: string, account: string, from: string, to: string): Promise<Totals> {
  const rows = (await metaGet(app, token, account, 'insights', { level: 'account', fields: 'spend,impressions,clicks,actions,account_currency', time_range: JSON.stringify({ since: from, until: to }), limit: '5' })).map(rowFromMeta);
  return totalsOf(rows);
}

export function totalsOf(rows: Totals[]): Totals {
  return rows.reduce<Totals>(
    (s, r) => ({ spend_cents: s.spend_cents + r.spend_cents, impressions: s.impressions + r.impressions, clicks: s.clicks + r.clicks, conversations: s.conversations + r.conversations, leads: s.leads + r.leads, leads_form: (s.leads_form ?? 0) + (r.leads_form ?? 0), leads_site: (s.leads_site ?? 0) + (r.leads_site ?? 0), link_clicks: (s.link_clicks ?? 0) + (r.link_clicks ?? 0), lp_views: (s.lp_views ?? 0) + (r.lp_views ?? 0), sales: s.sales + r.sales, revenue_cents: s.revenue_cents + r.revenue_cents }),
    { spend_cents: 0, impressions: 0, clicks: 0, conversations: 0, leads: 0, sales: 0, revenue_cents: 0 },
  );
}

/** Cada dado já formatado em pt-BR. */
export function formatters(currency: string): Record<string, (t: Totals) => string> {
  const money = (c: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(c / 100);
  const int = (n: number) => n.toLocaleString('pt-BR');
  const per = (c: number, n: number) => (n ? money(Math.round(c / n)) : '–');
  return {
    spend: (t) => money(t.spend_cents),
    impressions: (t) => int(t.impressions),
    clicks: (t) => int(t.clicks),
    ctr: (t) => (t.impressions ? `${((t.clicks / t.impressions) * 100).toFixed(2).replace('.', ',')}%` : '–'),
    conversations: (t) => int(t.conversations),
    cost_conversation: (t) => per(t.spend_cents, t.conversations),
    leads: (t) => int(t.leads),
    cpl: (t) => per(t.spend_cents, t.leads),
    leads_form: (t) => int(t.leads_form ?? 0),
    cpl_form: (t) => per(t.spend_cents, t.leads_form ?? 0),
    leads_site: (t) => int(t.leads_site ?? 0),
    cpl_site: (t) => per(t.spend_cents, t.leads_site ?? 0),
    link_clicks: (t) => int(t.link_clicks ?? 0),
    lp_views: (t) => int(t.lp_views ?? 0),
    cpc: (t) => per(t.spend_cents, t.clicks),
    cpm: (t) => (t.impressions ? money(Math.round((t.spend_cents / t.impressions) * 1000)) : '–'),
    sales: (t) => int(t.sales),
    revenue: (t) => money(t.revenue_cents),
    roas: (t) => (t.spend_cents ? (t.revenue_cents / t.spend_cents).toFixed(2).replace('.', ',') : '–'),
  };
}

export function formatReport(o: { title: string; intro: string; template?: string; account?: string; link?: string; from: string; to: string; currency: string; metrics: string[]; total: Totals; campaigns: (Totals & { name: string })[] }): string {
  const value = formatters(o.currency);
  const lines = (t: Totals) => METRICS.filter(([k]) => o.metrics.includes(k)).map(([k, label]) => `• ${label}: *${value[k](t)}*`);
  const period = o.from === o.to ? br(o.from) : `${br(o.from)} a ${br(o.to)}`;
  const campaigns = o.campaigns.map((c) => [`📌 *${c.name}*`, ...lines(c)].join('\n')).join('\n\n');
  if (o.template) {
    const text: Record<string, string> = { title: o.title, account: o.account ?? '', period, campaigns, link: o.link ?? '' };
    return o.template
      .replace(VAR, (all, name) => {
        const key = VARIABLES[plain(name)];
        return key ? (text[key] ?? value[key](o.total)) : all;
      })
      .slice(0, 4000);
  }
  const out = [`📊 *${o.title}*`, period];
  if (o.intro) out.push('', o.intro);
  out.push('', ...lines(o.total));
  if (campaigns) out.push('', campaigns);
  if (o.link) out.push('', `🔗 Ver o dashboard: ${o.link}`);
  return out.join('\n').slice(0, 4000);
}

export const folegoWaReportModule: Module = {
  name: 'folego-wa-report',
  migrations: [
    [
      '001-init',
      `CREATE TABLE folego_wa_reports (
      id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
      config TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, next_at TEXT NOT NULL,
      last_sent_at TEXT, last_status TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE INDEX folego_wa_reports_due ON folego_wa_reports(active, next_at);`,
    ],
  ],
  register(app) {
    const { db, router } = app;
    const tzOf = (loc: string) => app.location(loc)?.timezone || 'America/Sao_Paulo';

    /** Números que podem enviar: os da subconta; administradores podem usar o de qualquer subconta (ex.: o da agência). */
    const sendersFor = (ctx: Ctx) =>
      db.all<{ id: string; label: string; phone: string; location_id: string; location: string }>(
        `SELECT n.id, n.label, n.phone, n.location_id, l.name AS location FROM evo_numbers n JOIN locations l ON l.id = n.location_id ${ctx.user?.role === 'admin' ? '' : 'WHERE n.location_id = ?'} ORDER BY n.created_at`,
        ...(ctx.user?.role === 'admin' ? [] : [ctx.locationId]),
      );

    const clean = (ctx: Ctx) => {
      const b = ctx.body ?? {};
      const name = str(b.name, 'name', { max: 120 }).trim() || 'Relatório de campanhas';
      const numberId = str(b.number_id, 'number_id', { max: 64 });
      if (!sendersFor(ctx).some((n) => n.id === numberId)) throw bad('Escolha o número que vai enviar');
      const recipients = (Array.isArray(b.recipients) ? b.recipients : String(b.recipients ?? '').split(/[\n,;]+/)).map((x: unknown) => String(x).trim()).filter(Boolean);
      if (!recipients.length || recipients.length > 10) throw bad('Informe de 1 a 10 destinos');
      const metrics = (Array.isArray(b.metrics) ? b.metrics : []).filter((m: unknown) => KEYS.includes(String(m)));
      const template = str(b.template, 'template', { max: 3000 }).trim();
      const unknown = unknownVariables(template);
      if (unknown.length) throw bad(`Variável desconhecida: ${unknown.join(', ')}. Use: ${Object.keys(VARIABLES).map((v) => `{{${v}}}`).join(' ')}`);
      if (!metrics.length && !template) throw bad('Marque pelo menos um dado');
      const accountId = str(b.account_id, 'account_id', { max: 40 }).replace(/^act_/, '').trim();
      if (accountId && !/^\d+$/.test(accountId)) throw bad('Conta de anúncios inválida');
      // O acesso da Meta pode enxergar contas de outros clientes: só administradores escolhem outra.
      if (accountId && ctx.user?.role !== 'admin' && accountId !== linkedAccount(ctx.locationId).account) throw bad('Só um administrador pode escolher outra conta de anúncios');
      const time = String(b.time ?? '09:00');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw bad('Horário inválido');
      return {
        name,
        number_id: numberId,
        recipients: recipients.map(recipientOf) as string[],
        metrics: metrics as string[],
        time,
        frequency: FREQUENCIES.includes(b.frequency) ? String(b.frequency) : 'weekly',
        weekday: Math.min(Math.max(Math.trunc(Number(b.weekday)) || 0, 0), 6),
        day: Math.min(Math.max(Math.trunc(Number(b.day)) || 1, 1), 28),
        period: PERIODS.includes(b.period) ? String(b.period) : '7d',
        by_campaign: !!b.by_campaign,
        intro: str(b.intro, 'intro', { max: 600 }).trim(),
        template,
        account_id: accountId,
        account_name: accountId ? str(b.account_name, 'account_name', { max: 200 }) : '',
        dashboard_id: str(b.dashboard_id, 'dashboard_id', { max: 64 }),
      };
    };
    type Config = ReturnType<typeof clean>;

    const linkedAccount = (loc: string) => linkedMeta(app, loc);

    /** Monta o texto; sem gasto no período devolve só o motivo. */
    const build = async (loc: string, c: Config): Promise<{ text: string | null; note: string }> => {
      const { from, to } = periodOf(c.period, ymdInTz(new Date(), tzOf(loc)));
      const { rows, linked, account, own } = await collectCampaigns(app, loc, c.account_id, from, to);
      const label = c.account_name || (own ? linked.name : '') || account;
      if (!rows.length) {
        if (!linked.token || !account) return { text: null, note: 'Nenhuma conta de anúncios conectada nesta subconta (Anúncios → Conexões)' };
        return { text: null, note: `A conta “${label}” não teve anúncios entre ${br(from)} e ${br(to)}` };
      }
      const total = totalsOf(rows);
      const campaigns = c.template || c.by_campaign ? rows.slice(0, 8) : [];
      return { text: formatReport({ title: c.name, intro: c.intro, template: c.template, account: label, link: c.dashboard_id ? (app.services.dashLink?.(loc, c.dashboard_id) ?? '') : '', from, to, currency: rows[0].currency || 'BRL', metrics: c.metrics, total, campaigns }), note: '' };
    };

    const send = async (loc: string, rid: string, c: Config) => {
      let status: string;
      let sent = false;
      try {
        const { text, note } = await build(loc, c);
        if (text === null) status = `Não enviado: ${note}`;
        else {
          const errors: string[] = [];
          for (const to of c.recipients) await app.services.evoSend(c.number_id, to, text).then(() => (sent = true), (e: Error) => errors.push(e.message));
          status = errors.length ? `Falhou em ${errors.length} destino(s): ${errors[0]}` : 'Enviado';
        }
      } catch (e) {
        status = `Falhou: ${(e as Error).message}`;
      }
      db.run('UPDATE folego_wa_reports SET last_status = ?, last_sent_at = CASE WHEN ? THEN ? ELSE last_sent_at END WHERE id = ?', status.slice(0, 300), sent ? 1 : 0, now(), rid);
      return { ok: sent, status };
    };

    const rowOf = (loc: string, rid: string) => {
      const r = db.get('SELECT * FROM folego_wa_reports WHERE id = ? AND location_id = ?', rid, loc);
      if (!r) throw notFound('Relatório não encontrado');
      return parseJson(r, ['config']) as any;
    };
    const out = (r: any) => ({ id: r.id, active: !!r.active, next_at: r.next_at, last_sent_at: r.last_sent_at, last_status: r.last_status, ...r.config });

    router.get('/api/settings/wa-reports', 'location', (ctx) => ({
      reports: db.all('SELECT * FROM folego_wa_reports WHERE location_id = ? ORDER BY created_at', ctx.locationId).map((r) => out(parseJson(r, ['config']))),
      numbers: sendersFor(ctx),
      metrics: METRICS.map(([key, label]) => ({ key, label })),
      timezone: tzOf(ctx.locationId),
    }));
    router.get('/api/settings/wa-reports/groups', 'location', async (ctx) => {
      const nid = ctx.query.get('number_id') ?? '';
      if (!sendersFor(ctx).some((n) => n.id === nid)) throw notFound('Número não encontrado');
      return (await app.services.evoGroups?.(nid)) ?? [];
    });
    router.post('/api/settings/wa-reports/preview', 'location', async (ctx) => build(ctx.locationId, clean(ctx)));
    router.get('/api/settings/wa-reports/accounts', 'location', async (ctx) => {
      const linked = linkedAccount(ctx.locationId);
      if (!linked.token) return { linked: '', accounts: [] };
      const own = linked.account ? [{ id: linked.account, name: linked.name || linked.account }] : [];
      if (ctx.user?.role !== 'admin') return { linked: linked.account, accounts: own };
      return { linked: linked.account, accounts: (await allAdAccounts(app, linked.token)).map((a) => ({ id: a.id, name: a.business ? `${a.name} · ${a.business}` : a.name })) };
    });
    router.post('/api/settings/wa-reports', 'location', (ctx) => {
      const c = clean(ctx);
      const rid = id();
      db.insert('folego_wa_reports', { id: rid, location_id: ctx.locationId, config: JSON.stringify(c), active: 1, next_at: nextAt(c, tzOf(ctx.locationId), new Date()), created_at: now() });
      return out(rowOf(ctx.locationId, rid));
    });
    router.put('/api/settings/wa-reports/:id', 'location', (ctx) => {
      const r = rowOf(ctx.locationId, ctx.params.id);
      // Só ligar/pausar, ou o formulário completo.
      const only = ctx.body?.metrics === undefined;
      const c: Config = only ? r.config : clean(ctx);
      const active = ctx.body?.active === undefined ? r.active : ctx.body.active ? 1 : 0;
      db.run('UPDATE folego_wa_reports SET config = ?, active = ?, next_at = ? WHERE id = ?', JSON.stringify(c), active, nextAt(c, tzOf(ctx.locationId), new Date()), r.id);
      return out(rowOf(ctx.locationId, r.id));
    });
    router.post('/api/settings/wa-reports/:id/send', 'location', (ctx) => {
      const r = rowOf(ctx.locationId, ctx.params.id);
      return send(ctx.locationId, r.id, r.config);
    });
    router.delete('/api/settings/wa-reports/:id', 'location', (ctx) => {
      db.run('DELETE FROM folego_wa_reports WHERE id = ?', rowOf(ctx.locationId, ctx.params.id).id);
      return { ok: true };
    });

    let running = false;
    app.onTick(async () => {
      if (running) return;
      running = true;
      try {
        for (const raw of db.all('SELECT * FROM folego_wa_reports WHERE active = 1 AND next_at <= ?', now())) {
          const r = parseJson(raw, ['config']) as any;
          // Marca o próximo antes de enviar: uma falha não vira envio repetido a cada minuto.
          db.run('UPDATE folego_wa_reports SET next_at = ? WHERE id = ?', nextAt(r.config, tzOf(r.location_id), new Date()), r.id);
          await send(r.location_id, r.id, r.config);
        }
      } finally {
        running = false;
      }
    });
  },
};
