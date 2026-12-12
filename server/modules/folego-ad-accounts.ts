// Fork Fôlego: painel com todas as contas de anúncios (métricas à escolha) e aviso de saldo baixo por WhatsApp
// para clientes de saldo pré-pago. Os números vêm direto da Meta; nada é gravado além das preferências e dos avisos.
import type { App, Module } from '../core/app.js';
import { parseJson } from '../core/db.js';
import { bad, notFound, str, type Ctx } from '../core/http.js';
import { ymdInTz } from '../core/time.js';
import { id, now } from '../core/util.js';
import { metaApi } from '../services/ads-meta.js';
import { META_ADS_VERSION, fetcherOf } from '../services/ads-store.js';
import { allAdAccounts } from './folego-meta-accounts.js';
import { collectTotals, linkedMeta, periodOf, recipientOf, type Totals } from './folego-wa-report.js';

/** Colunas que o painel sabe mostrar. */
export const ACCOUNT_METRICS = [
  ['balance', 'Saldo'],
  ['spend', 'Investimento'],
  ['impressions', 'Impressões'],
  ['clicks', 'Cliques'],
  ['ctr', 'CTR'],
  ['cpc', 'CPC'],
  ['conversations', 'Conversas'],
  ['cost_conversation', 'Custo por conversa'],
  ['leads', 'Leads'],
  ['cpl', 'CPL'],
] as const;
const METRIC_KEYS = ACCOUNT_METRICS.map((m) => m[0]) as string[];
const DEFAULT_METRICS = ['balance', 'spend', 'cpl', 'ctr', 'leads'];
const PERIODS = ['yesterday', '7d', '14d', '30d', 'month', 'last_month'];
const CHECK_EVERY_MS = 30 * 60_000;
const CACHE_MS = 5 * 60_000;

const STATUS: Record<number, string> = { 1: 'Ativa', 2: 'Desativada', 3: 'Pagamento pendente', 7: 'Em análise', 8: 'Prazo de pagamento', 9: 'Carência', 100: 'Encerrando', 101: 'Encerrada', 201: 'Ativa', 202: 'Encerrada' };

/** Lê o valor de textos como “Saldo disponível (R$ 350,00)” ou “Available balance (R$1,234.50)”. Devolve centavos ou null. */
export function amountFromText(text: string): number | null {
  const found = [...String(text ?? '').matchAll(/(\d[\d.,]*)/g)].map((m) => m[1].replace(/[.,]+$/, ''));
  const raw = found[found.length - 1];
  if (!raw) return null;
  const last = Math.max(raw.lastIndexOf(','), raw.lastIndexOf('.'));
  let value: number;
  if (last === -1) value = Number(raw);
  else {
    const tail = raw.slice(last + 1);
    const both = raw.includes(',') && raw.includes('.');
    const repeated = raw.split(raw[last]).length > 2;
    // Um único tipo de separador, uma vez só e com 3 dígitos depois, é de milhar (1.234); senão é decimal.
    const decimal = both || (!repeated && tail.length !== 3);
    value = decimal ? Number(`${raw.slice(0, last).replace(/[.,]/g, '')}.${tail}`) : Number(raw.replace(/[.,]/g, ''));
  }
  return Number.isFinite(value) ? Math.round(value * 100) : null;
}

export interface AccountInfo {
  id: string;
  name: string;
  business: string;
  currency: string;
  status: string;
  prepaid: boolean;
  /** Saldo disponível em centavos (só contas pré-pagas com valor legível). */
  balance_cents: number | null;
}

/** Dados da conta e saldo; `funding_source_details` traz o texto com o saldo das contas pré-pagas. */
export async function accountInfo(app: App, token: string, account: string): Promise<AccountInfo> {
  const r = await metaApi(fetcherOf(app), META_ADS_VERSION, token, 30_000).call<any>('GET', `act_${encodeURIComponent(account)}?${new URLSearchParams({ fields: 'name,currency,account_status,is_prepay_account,funding_source_details,business{name}' })}`);
  const fund = r?.funding_source_details ?? {};
  const prepaid = r?.is_prepay_account === true || Number(fund.type) === 20;
  return {
    id: account,
    name: String(r?.name ?? account),
    business: String(r?.business?.name ?? ''),
    currency: String(r?.currency ?? 'BRL').toUpperCase(),
    status: STATUS[Number(r?.account_status)] ?? 'Desconhecido',
    prepaid,
    balance_cents: prepaid ? amountFromText(String(fund.display_string ?? '')) : null,
  };
}

const moneyOf = (cents: number, currency: string) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(cents / 100);

export const ALERT_VARIABLES = ['conta', 'saldo', 'limite'];
export const DEFAULT_ALERT_TEXT = '⚠️ *Saldo baixo: {{conta}}*\n\nO saldo pré-pago está em *{{saldo}}* (aviso configurado em {{limite}}).\nEnvie o boleto ou PIX para recarregar, assim os anúncios não param.';
const VAR = /\{\{\s*([^{}]*?)\s*\}\}/g;

export const alertText = (template: string, v: { conta: string; saldo: string; limite: string }) => (template || DEFAULT_ALERT_TEXT).replace(VAR, (all, n) => (v as Record<string, string>)[String(n).trim().toLowerCase()] ?? all).slice(0, 4000);

export const folegoAdAccountsModule: Module = {
  name: 'folego-ad-accounts',
  migrations: [
    [
      '001-init',
      `CREATE TABLE folego_accounts_prefs (location_id TEXT PRIMARY KEY REFERENCES locations(id) ON DELETE CASCADE, config TEXT NOT NULL);
    CREATE TABLE folego_balance_alerts (
      id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
      config TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT 'ok',
      last_checked_at TEXT, last_alert_at TEXT, last_balance_cents INTEGER, last_status TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE INDEX folego_balance_alerts_loc ON folego_balance_alerts(location_id);`,
    ],
  ],
  register(app) {
    const { db, router } = app;
    const tzOf = (loc: string) => app.location(loc)?.timezone || 'America/Sao_Paulo';
    const isAdmin = (ctx: Ctx) => ctx.user?.role === 'admin';

    /** Contas que a pessoa pode ver: administradores, todas as do acesso da Meta; os demais, só a ligada à subconta. */
    const listAccounts = async (ctx: Ctx) => {
      const linked = linkedMeta(app, ctx.locationId);
      if (!linked.token) return { linked: '', token: '', accounts: [] as { id: string; name: string; business: string }[] };
      if (!isAdmin(ctx)) return { linked: linked.account, token: linked.token, accounts: linked.account ? [{ id: linked.account, name: linked.name || linked.account, business: '' }] : [] };
      return { linked: linked.account, token: linked.token, accounts: await allAdAccounts(app, linked.token) };
    };

    const prefsOf = (loc: string) => {
      const row = db.get<{ config: string }>('SELECT config FROM folego_accounts_prefs WHERE location_id = ?', loc);
      const c = row ? JSON.parse(row.config) : {};
      return {
        shown: (Array.isArray(c.shown) ? c.shown : []).map(String) as string[],
        metrics: (Array.isArray(c.metrics) && c.metrics.length ? c.metrics : DEFAULT_METRICS).filter((m: string) => METRIC_KEYS.includes(m)) as string[],
        period: PERIODS.includes(c.period) ? String(c.period) : '7d',
      };
    };

    // Respostas da Meta guardadas por alguns minutos: abrir a tela várias vezes não esgota o limite de chamadas.
    const cache = new Map<string, { at: number; value: unknown }>();
    const cached = async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
      const value = await fn();
      cache.set(key, { at: Date.now(), value });
      if (cache.size > 500) cache.delete(cache.keys().next().value as string);
      return value;
    };

    const insightsOf = async (token: string, account: string, from: string, to: string): Promise<Totals> =>
      collectTotals(app, token, account, from, to);

    router.get('/api/folego/accounts-panel', 'location', async (ctx) => {
      const prefs = prefsOf(ctx.locationId);
      const period = PERIODS.includes(ctx.query.get('period') ?? '') ? (ctx.query.get('period') as string) : prefs.period;
      const { token, accounts } = await listAccounts(ctx);
      const chosen = prefs.shown.length ? accounts.filter((a) => prefs.shown.includes(a.id)) : accounts;
      const { from, to } = periodOf(period, ymdInTz(new Date(), tzOf(ctx.locationId)));
      const alerts = db.all('SELECT id, config FROM folego_balance_alerts WHERE location_id = ?', ctx.locationId).map((r: any) => ({ id: r.id, account_id: JSON.parse(r.config).account_id as string }));
      // Até 12 consultas ao mesmo tempo (fila): rápido sem estourar o limite da Meta.
      const rows: any[] = new Array(chosen.length);
      let next = 0;
      const worker = async () => {
        while (next < chosen.length) {
          const i = next++;
          const a = chosen[i];
          try {
            const [info, total] = await Promise.all([cached(`i:${ctx.locationId}:${a.id}`, () => accountInfo(app, token, a.id)), cached(`t:${ctx.locationId}:${a.id}:${from}:${to}`, () => insightsOf(token, a.id, from, to))]);
            rows[i] = { ...info, name: a.name || info.name, business: a.business || info.business, total, alert_id: alerts.find((x) => x.account_id === a.id)?.id ?? '' };
          } catch (e) {
            rows[i] = { id: a.id, name: a.name, business: a.business, currency: 'BRL', status: '', prepaid: false, balance_cents: null, total: null, error: (e as Error).message.slice(0, 160), alert_id: '' };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(12, chosen.length) }, worker));
      return {
        period,
        from,
        to,
        prefs: { ...prefs, period },
        metrics: ACCOUNT_METRICS.map(([key, label]) => ({ key, label })),
        all: accounts,
        rows,
      };
    });

    router.put('/api/folego/accounts-panel/prefs', 'location', async (ctx) => {
      const b = ctx.body ?? {};
      const { accounts } = await listAccounts(ctx);
      const known = new Set(accounts.map((a) => a.id));
      const config = {
        shown: (Array.isArray(b.shown) ? b.shown : []).map(String).filter((x: string) => known.has(x)).slice(0, 200),
        metrics: (Array.isArray(b.metrics) ? b.metrics : []).filter((m: unknown) => METRIC_KEYS.includes(String(m))),
        period: PERIODS.includes(b.period) ? String(b.period) : '7d',
      };
      if (!config.metrics.length) throw bad('Marque pelo menos uma métrica');
      db.run('INSERT INTO folego_accounts_prefs (location_id, config) VALUES (?, ?) ON CONFLICT(location_id) DO UPDATE SET config = excluded.config', ctx.locationId, JSON.stringify(config));
      return prefsOf(ctx.locationId);
    });

    // --- avisos de saldo ---------------------------------------------------------------------------------------
    const sendersFor = (ctx: Ctx) =>
      db.all<{ id: string; label: string; phone: string; location: string }>(
        `SELECT n.id, n.label, n.phone, l.name AS location FROM evo_numbers n JOIN locations l ON l.id = n.location_id ${isAdmin(ctx) ? '' : 'WHERE n.location_id = ?'} ORDER BY n.created_at`,
        ...(isAdmin(ctx) ? [] : [ctx.locationId]),
      );

    const clean = async (ctx: Ctx) => {
      const b = ctx.body ?? {};
      const accountId = str(b.account_id, 'account_id', { max: 40 }).replace(/^act_/, '').trim();
      if (!/^\d+$/.test(accountId)) throw bad('Escolha a conta de anúncios');
      if (!(await listAccounts(ctx)).accounts.some((a) => a.id === accountId)) throw bad('Conta de anúncios não disponível para você');
      const threshold = Number(String(b.threshold ?? '').replace(',', '.'));
      if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1_000_000) throw bad('Informe o valor do aviso, em reais (ex.: 100)');
      const numberId = str(b.number_id, 'number_id', { max: 64 });
      if (!sendersFor(ctx).some((n) => n.id === numberId)) throw bad('Escolha o número que vai enviar');
      const recipients = (Array.isArray(b.recipients) ? b.recipients : String(b.recipients ?? '').split(/[\n,;]+/)).map((x: unknown) => String(x).trim()).filter(Boolean);
      if (!recipients.length || recipients.length > 10) throw bad('Informe de 1 a 10 destinos');
      const template = str(b.template, 'template', { max: 2000 }).trim();
      const unknown = [...template.matchAll(VAR)].filter((m) => !ALERT_VARIABLES.includes(m[1].trim().toLowerCase())).map((m) => m[0]);
      if (unknown.length) throw bad(`Variável desconhecida: ${unknown.join(', ')}. Use: ${ALERT_VARIABLES.map((v) => `{{${v}}}`).join(' ')}`);
      return {
        account_id: accountId,
        account_name: str(b.account_name, 'account_name', { max: 200 }),
        threshold_cents: Math.round(threshold * 100),
        number_id: numberId,
        recipients: recipients.map(recipientOf) as string[],
        template,
      };
    };
    type AlertConfig = Awaited<ReturnType<typeof clean>>;

    const alertRow = (loc: string, aid: string) => {
      const r = db.get('SELECT * FROM folego_balance_alerts WHERE id = ? AND location_id = ?', aid, loc);
      if (!r) throw notFound('Aviso não encontrado');
      return parseJson(r, ['config']) as any;
    };
    const alertOut = (r: any) => ({ id: r.id, active: !!r.active, state: r.state, last_checked_at: r.last_checked_at, last_alert_at: r.last_alert_at, last_balance_cents: r.last_balance_cents, last_status: r.last_status, ...r.config });

    /** Confere o saldo; avisa uma vez quando cai até o limite e só avisa de novo depois que voltar a subir. */
    const check = async (a: any, force = false) => {
      const c: AlertConfig = a.config;
      let status: string;
      let balance: number | null = null;
      let state: string = a.state;
      let alertedAt: string | null = a.last_alert_at;
      try {
        const token = linkedMeta(app, a.location_id).token;
        if (!token) throw new Error('Meta não conectada nesta subconta');
        const info = await accountInfo(app, token, c.account_id);
        balance = info.balance_cents;
        if (!info.prepaid) status = 'Conta não é pré-paga: sem saldo para vigiar';
        else if (balance === null) status = 'Não consegui ler o saldo da Meta';
        else if (balance > c.threshold_cents && !force) {
          state = 'ok';
          status = `Saldo ${moneyOf(balance, info.currency)}: tudo certo`;
        } else if (state === 'low' && !force) status = `Saldo ${moneyOf(balance, info.currency)}: já avisado`;
        else {
          const text = alertText(c.template, { conta: c.account_name || info.name, saldo: moneyOf(balance, info.currency), limite: moneyOf(c.threshold_cents, info.currency) });
          const errors: string[] = [];
          let sent = false;
          for (const to of c.recipients) await app.services.evoSend(c.number_id, to, text).then(() => (sent = true), (e: Error) => errors.push(e.message));
          if (sent) {
            if (balance <= c.threshold_cents) state = 'low';
            alertedAt = now();
          }
          status = errors.length ? `Falhou em ${errors.length} destino(s): ${errors[0]}` : `Aviso enviado (saldo ${moneyOf(balance, info.currency)})`;
        }
      } catch (e) {
        status = `Falhou: ${(e as Error).message}`;
      }
      db.run('UPDATE folego_balance_alerts SET state = ?, last_checked_at = ?, last_alert_at = ?, last_balance_cents = ?, last_status = ? WHERE id = ?', state, now(), alertedAt, balance, status.slice(0, 300), a.id);
      return status;
    };

    router.get('/api/folego/balance-alerts', 'location', (ctx) => ({
      alerts: db.all('SELECT * FROM folego_balance_alerts WHERE location_id = ? ORDER BY created_at', ctx.locationId).map((r) => alertOut(parseJson(r, ['config']))),
      numbers: sendersFor(ctx),
      default_text: DEFAULT_ALERT_TEXT,
      variables: ALERT_VARIABLES,
    }));
    router.get('/api/folego/balance-alerts/groups', 'location', async (ctx) => {
      const nid = ctx.query.get('number_id') ?? '';
      if (!sendersFor(ctx).some((n) => n.id === nid)) throw notFound('Número não encontrado');
      return (await app.services.evoGroups?.(nid)) ?? [];
    });
    router.post('/api/folego/balance-alerts', 'location', async (ctx) => {
      const c = await clean(ctx);
      const aid = id();
      db.insert('folego_balance_alerts', { id: aid, location_id: ctx.locationId, config: JSON.stringify(c), active: 1, state: 'ok', created_at: now() });
      return alertOut(alertRow(ctx.locationId, aid));
    });
    router.put('/api/folego/balance-alerts/:id', 'location', async (ctx) => {
      const r = alertRow(ctx.locationId, ctx.params.id);
      const only = ctx.body?.threshold === undefined;
      const c = only ? r.config : await clean(ctx);
      const active = ctx.body?.active === undefined ? r.active : ctx.body.active ? 1 : 0;
      // Mudou a conta ou o limite: volta a vigiar do zero.
      const reset = !only && (c.account_id !== r.config.account_id || c.threshold_cents !== r.config.threshold_cents);
      db.run('UPDATE folego_balance_alerts SET config = ?, active = ?, state = CASE WHEN ? THEN \'ok\' ELSE state END, last_checked_at = NULL WHERE id = ?', JSON.stringify(c), active, reset ? 1 : 0, r.id);
      return alertOut(alertRow(ctx.locationId, r.id));
    });
    router.post('/api/folego/balance-alerts/:id/test', 'location', async (ctx) => {
      const status = await check(alertRow(ctx.locationId, ctx.params.id), true);
      return { status };
    });
    router.delete('/api/folego/balance-alerts/:id', 'location', (ctx) => {
      db.run('DELETE FROM folego_balance_alerts WHERE id = ?', alertRow(ctx.locationId, ctx.params.id).id);
      return { ok: true };
    });

    let running = false;
    app.onTick(async () => {
      if (running) return;
      running = true;
      try {
        const before = new Date(Date.now() - CHECK_EVERY_MS).toISOString();
        for (const raw of db.all('SELECT * FROM folego_balance_alerts WHERE active = 1 AND (last_checked_at IS NULL OR last_checked_at <= ?)', before)) await check(parseJson(raw, ['config']));
      } finally {
        running = false;
      }
    });
  },
};
