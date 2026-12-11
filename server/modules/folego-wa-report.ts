// Fork Fôlego: relatório das campanhas de anúncios enviado por WhatsApp em horário marcado.
// Investimento/cliques/leads vêm do relatório de anúncios; conversas iniciadas são lidas direto da Meta.
import type { Module } from '../core/app.js';
import { parseJson } from '../core/db.js';
import { bad, notFound, str, type Ctx } from '../core/http.js';
import { ymdInTz, zonedToUtc } from '../core/time.js';
import { id, now } from '../core/util.js';
import { metaApi } from '../services/ads-meta.js';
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
  ['sales', 'Vendas'],
  ['revenue', 'Receita'],
  ['roas', 'ROAS'],
] as const;
const KEYS = METRICS.map((m) => m[0]) as string[];
const PERIODS = ['yesterday', '7d', '14d', '30d', 'month', 'last_month'];
const FREQUENCIES = ['daily', 'weekly', 'monthly'];

const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const br = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;

/** Período coberto, sempre em dias completos (até ontem). */
export function periodOf(period: string, today: string): { from: string; to: string } {
  const yesterday = addDays(today, -1);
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

interface Totals {
  spend_cents: number;
  impressions: number;
  clicks: number;
  conversations: number;
  leads: number;
  sales: number;
  revenue_cents: number;
}

export function formatReport(o: { title: string; intro: string; from: string; to: string; currency: string; metrics: string[]; total: Totals; campaigns: (Totals & { name: string })[] }): string {
  const money = (c: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: o.currency }).format(c / 100);
  const int = (n: number) => n.toLocaleString('pt-BR');
  const per = (c: number, n: number) => (n ? money(Math.round(c / n)) : '–');
  const value: Record<string, (t: Totals) => string> = {
    spend: (t) => money(t.spend_cents),
    impressions: (t) => int(t.impressions),
    clicks: (t) => int(t.clicks),
    ctr: (t) => (t.impressions ? `${((t.clicks / t.impressions) * 100).toFixed(2).replace('.', ',')}%` : '–'),
    conversations: (t) => int(t.conversations),
    cost_conversation: (t) => per(t.spend_cents, t.conversations),
    leads: (t) => int(t.leads),
    cpl: (t) => per(t.spend_cents, t.leads),
    sales: (t) => int(t.sales),
    revenue: (t) => money(t.revenue_cents),
    roas: (t) => (t.spend_cents ? (t.revenue_cents / t.spend_cents).toFixed(2).replace('.', ',') : '–'),
  };
  const lines = (t: Totals) => METRICS.filter(([k]) => o.metrics.includes(k)).map(([k, label]) => `• ${label}: *${value[k](t)}*`);
  const out = [`📊 *${o.title}*`, o.from === o.to ? br(o.from) : `${br(o.from)} a ${br(o.to)}`];
  if (o.intro) out.push('', o.intro);
  out.push('', ...lines(o.total));
  for (const c of o.campaigns) out.push('', `📌 *${c.name}*`, ...lines(c));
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
      if (!metrics.length) throw bad('Marque pelo menos um dado');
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
      };
    };
    type Config = ReturnType<typeof clean>;

    /** Conversas iniciadas por campanha (Meta). */
    const conversations = async (loc: string, from: string, to: string) => {
      const out = new Map<string, number>();
      const conn = loadConnection(app, loc, 'meta');
      const token = metaCreds(conn).token;
      const account = String((conn?.config as Record<string, unknown> | undefined)?.ad_account_id ?? '').replace(/^act_/, '');
      if (!token || !account) return out;
      const q = new URLSearchParams({ level: 'campaign', fields: 'campaign_id,actions', time_range: JSON.stringify({ since: from, until: to }), limit: '500' });
      const r = await metaApi(fetcherOf(app), META_ADS_VERSION, token, 20_000).call<any>('GET', `act_${encodeURIComponent(account)}/insights?${q}`);
      for (const row of Array.isArray(r?.data) ? r.data : []) {
        const a = (Array.isArray(row.actions) ? row.actions : []).find((x: any) => String(x?.action_type).startsWith('onsite_conversion.messaging_conversation_started'));
        if (a) out.set(String(row.campaign_id), Math.round(Number(a.value)) || 0);
      }
      return out;
    };

    /** Monta o texto; null quando não há nenhum dado de anúncio no período. */
    const build = async (loc: string, c: Config): Promise<string | null> => {
      const { from, to } = periodOf(c.period, ymdInTz(new Date(), tzOf(loc)));
      // Atualiza os números antes; se a plataforma falhar, usa o que já foi baixado.
      const days = Math.round((Date.now() - Date.parse(`${from}T00:00:00Z`)) / 864e5) + 1;
      for (const p of ['meta', 'google']) await app.services.adsSync?.(loc, p, days).catch(() => {});
      const report = app.services.adsReport?.(loc, from, to, 'last');
      const rows = ((report?.campaigns ?? []) as any[]).filter((r) => r.spend_cents || r.impressions);
      if (!rows.length) return null;
      const talks = c.metrics.some((m) => m === 'conversations' || m === 'cost_conversation') ? await conversations(loc, from, to) : new Map<string, number>();
      const campaigns = rows.map((r) => ({
        name: String(r.campaign_name || r.campaign_id),
        spend_cents: r.spend_cents,
        impressions: r.impressions,
        clicks: r.clicks,
        conversations: talks.get(String(r.campaign_id)) ?? 0,
        leads: r.crm_leads || r.platform_leads,
        sales: r.deals_won ?? 0,
        revenue_cents: r.revenue_cents ?? 0,
      }));
      const total = campaigns.reduce<Totals>(
        (s, r) => ({ spend_cents: s.spend_cents + r.spend_cents, impressions: s.impressions + r.impressions, clicks: s.clicks + r.clicks, conversations: s.conversations + r.conversations, leads: s.leads + r.leads, sales: s.sales + r.sales, revenue_cents: s.revenue_cents + r.revenue_cents }),
        { spend_cents: 0, impressions: 0, clicks: 0, conversations: 0, leads: 0, sales: 0, revenue_cents: 0 },
      );
      return formatReport({ title: c.name, intro: c.intro, from, to, currency: rows[0].currency || 'BRL', metrics: c.metrics, total, campaigns: c.by_campaign ? campaigns.slice(0, 8) : [] });
    };

    const send = async (loc: string, rid: string, c: Config) => {
      let status: string;
      let sent = false;
      try {
        const text = await build(loc, c);
        if (text === null) status = 'Não enviado: sem dados de anúncios no período';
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
    router.post('/api/settings/wa-reports/preview', 'location', async (ctx) => ({ text: await build(ctx.locationId, clean(ctx)) }));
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
