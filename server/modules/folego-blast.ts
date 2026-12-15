// Fork Fôlego: disparos no WhatsApp (QR code) com regras para poupar o chip: limite diário por número, aquecimento,
// intervalo sorteado, horário comercial, pausa por falhas, contingência entre números e "SAIR" respeitado.
// Nenhuma regra garante que o WhatsApp não bloqueie o número.
import type { App, Module } from '../core/app.js';
import { bad, notFound, str, type Ctx } from '../core/http.js';
import { hmInTz, localDayStart, weekdayKey, ymdInTz } from '../core/time.js';
import { id, now } from '../core/util.js';
import { addTags, getContact } from '../services/contacts.js';

export interface BlastRules {
  /** Máximo por número e por dia, depois do aquecimento. */
  daily_limit: number;
  /** 1ª semana até 10 por dia, 2ª até 20. */
  warmup: boolean;
  /** Intervalo entre mensagens do mesmo número, em minutos. */
  min_gap: number;
  max_gap: number;
  /** Janela de envio, em horas cheias (9 e 18 = das 9h às 17h59). */
  start_hour: number;
  end_hour: number;
  weekdays: string[];
  /** Falhas seguidas que tiram o número da fila. */
  max_failures: number;
}

export interface BlastConfig extends BlastRules {
  name: string;
  tag: string;
  number_ids: string[];
  messages: string[];
}

export const DEFAULT_RULES: BlastRules = { daily_limit: 30, warmup: true, min_gap: 3, max_gap: 10, start_hour: 9, end_hour: 18, weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], max_failures: 3 };
export const DEFAULT_MESSAGE = 'Oi! Aqui é da Fôlego Marketing. Vi a {{empresa}} em {{cidade}} e queria fazer uma pergunta rápida: hoje vocês recebem pedidos de orçamento pela internet?\n\nSe não quiser receber mensagens, é só responder SAIR.';
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const VARIABLES = ['empresa', 'nome', 'cidade'];
const VAR = /\{\{\s*([^{}]*?)\s*\}\}/g;
const MAX_TARGETS = 1000;
/** Ninguém recebe dois disparos em menos de 30 dias. */
const AGAIN_AFTER_MS = 30 * 86_400_000;
const OPT_OUT = /^\s*(sair|parar|pare|stop|descadastrar|remover|n[aã]o quero|n[aã]o tenho interesse)(?![\p{L}])/iu;

export function dailyCap(rules: Pick<BlastRules, 'daily_limit' | 'warmup'>, firstSentAt: string | null, at: Date): number {
  if (!rules.warmup) return rules.daily_limit;
  const days = firstSentAt ? Math.floor((at.getTime() - Date.parse(firstSentAt)) / 86_400_000) : 0;
  return Math.min(rules.daily_limit, days < 7 ? 10 : days < 14 ? 20 : rules.daily_limit);
}

export function inWindow(rules: Pick<BlastRules, 'start_hour' | 'end_hour' | 'weekdays'>, at: Date, tz: string): boolean {
  const hour = Number(hmInTz(at, tz).slice(0, 2));
  return rules.weekdays.includes(weekdayKey(ymdInTz(at, tz))) && hour >= rules.start_hour && hour < rules.end_hour;
}

export function fill(template: string, c: { first_name?: string; company?: string; city?: string }): string {
  const values: Record<string, string> = { empresa: c.company || c.first_name || 'sua empresa', nome: c.first_name || c.company || '', cidade: c.city || 'sua cidade' };
  return template.replace(VAR, (_, v: string) => values[v.trim().toLowerCase()] ?? '');
}

export const folegoBlastModule: Module = {
  name: 'folego-blast',
  migrations: [
    [
      'folego-blast-1',
      `
      CREATE TABLE folego_blasts (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL, config TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'paused',
        note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
      );
      CREATE TABLE folego_blast_targets (
        blast_id TEXT NOT NULL REFERENCES folego_blasts(id) ON DELETE CASCADE, location_id TEXT NOT NULL, contact_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', number_id TEXT, at TEXT, error TEXT,
        PRIMARY KEY (blast_id, contact_id)
      );
      CREATE INDEX folego_blast_targets_sent ON folego_blast_targets(number_id, at);
      CREATE TABLE folego_blast_numbers (
        number_id TEXT PRIMARY KEY, next_at TEXT, failures INTEGER NOT NULL DEFAULT 0, blocked TEXT NOT NULL DEFAULT ''
      );
      `,
    ],
  ],
  register(app: App) {
    const { db, router } = app;
    const tzOf = (loc: string) => app.location(loc)?.timezone || 'America/Sao_Paulo';
    const numbersOf = (loc: string) => db.all<{ id: string; label: string; phone: string; status: string }>('SELECT id, label, phone, status FROM evo_numbers WHERE location_id = ? ORDER BY created_at', loc);
    const stateOf = (numberId: string) => db.get<{ next_at: string | null; failures: number; blocked: string }>('SELECT * FROM folego_blast_numbers WHERE number_id = ?', numberId) ?? { next_at: null, failures: 0, blocked: '' };
    const saveState = (numberId: string, s: { next_at: string | null; failures: number; blocked: string }) =>
      db.run('INSERT INTO folego_blast_numbers (number_id, next_at, failures, blocked) VALUES (?, ?, ?, ?) ON CONFLICT(number_id) DO UPDATE SET next_at = excluded.next_at, failures = excluded.failures, blocked = excluded.blocked', numberId, s.next_at, s.failures, s.blocked);
    // Os limites são do chip: contam todos os disparos juntos.
    const sentToday = (numberId: string, tz: string) => Number(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM folego_blast_targets WHERE number_id = ? AND status IN ('sent','failed') AND at >= ?`, numberId, localDayStart(tz))!.n);
    const firstSent = (numberId: string) => db.get<{ at: string | null }>(`SELECT MIN(at) AS at FROM folego_blast_targets WHERE number_id = ? AND status = 'sent'`, numberId)?.at ?? null;

    const rowOf = (loc: string, bid: string) => {
      const r = db.get<any>('SELECT * FROM folego_blasts WHERE id = ? AND location_id = ?', bid, loc);
      if (!r) throw notFound('Disparo não encontrado');
      return { ...r, config: JSON.parse(r.config) as BlastConfig };
    };

    const out = (r: any) => {
      const count = Object.fromEntries(db.all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM folego_blast_targets WHERE blast_id = ? GROUP BY status', r.id).map((x) => [x.status, Number(x.n)]));
      const replied = Number(
        db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM folego_blast_targets t WHERE t.blast_id = ? AND t.status = 'sent' AND EXISTS (SELECT 1 FROM messages m WHERE m.location_id = t.location_id AND m.contact_id = t.contact_id AND m.channel = 'whatsapp' AND m.direction = 'in' AND m.created_at > t.at)`, r.id)!.n,
      );
      return { id: r.id, status: r.status, note: r.note, ...r.config, pending: count.pending ?? 0, sent: count.sent ?? 0, failed: count.failed ?? 0, skipped: count.skipped ?? 0, replied };
    };

    const clean = (ctx: Ctx): BlastConfig => {
      const b = ctx.body ?? {};
      const int = (v: unknown, min: number, max: number, fallback: number) => {
        const n = v === undefined || v === '' ? fallback : Math.round(Number(v));
        if (!Number.isFinite(n) || n < min || n > max) throw bad(`Valor fora do permitido: use de ${min} a ${max}`);
        return n;
      };
      const messages = (Array.isArray(b.messages) ? b.messages : []).map((m: unknown) => String(m ?? '').trim()).filter(Boolean);
      if (!messages.length || messages.length > 3 || messages.some((m: string) => m.length > 2000)) throw bad('Escreva de 1 a 3 versões da mensagem');
      const unknown = messages.flatMap((m: string) => [...m.matchAll(VAR)].filter((x) => !VARIABLES.includes(x[1].trim().toLowerCase())).map((x) => x[0]));
      if (unknown.length) throw bad(`Variável desconhecida: ${unknown.join(', ')}. Use: ${VARIABLES.map((v) => `{{${v}}}`).join(' ')}`);
      const own = new Set(numbersOf(ctx.locationId).map((n) => n.id));
      const numberIds = (Array.isArray(b.number_ids) ? b.number_ids : []).map(String).filter((x: string) => own.has(x));
      if (!numberIds.length) throw bad('Escolha pelo menos um número de WhatsApp');
      const minGap = int(b.min_gap, 2, 120, DEFAULT_RULES.min_gap);
      const startHour = int(b.start_hour, 0, 23, DEFAULT_RULES.start_hour);
      const weekdays = Array.isArray(b.weekdays) ? DAYS.filter((d) => b.weekdays.includes(d)) : DEFAULT_RULES.weekdays;
      if (!weekdays.length) throw bad('Marque pelo menos um dia da semana');
      return {
        name: str(b.name, 'name', { required: true, max: 100 }),
        tag: str(b.tag, 'tag', { required: true, max: 60 }),
        number_ids: numberIds,
        messages,
        daily_limit: int(b.daily_limit, 1, 80, DEFAULT_RULES.daily_limit),
        warmup: b.warmup !== false,
        min_gap: minGap,
        max_gap: int(b.max_gap, minGap, 240, Math.max(minGap, DEFAULT_RULES.max_gap)),
        start_hour: startHour,
        end_hour: int(b.end_hour, startHour + 1, 24, DEFAULT_RULES.end_hour),
        weekdays,
        max_failures: int(b.max_failures, 1, 10, DEFAULT_RULES.max_failures),
      };
    };

    router.get('/api/folego/blasts', 'location', (ctx) => ({
      blasts: db.all<any>(`SELECT id FROM folego_blasts WHERE location_id = ? AND status != 'deleted' ORDER BY created_at DESC`, ctx.locationId).map((r) => out(rowOf(ctx.locationId, r.id))),
      numbers: numbersOf(ctx.locationId).map((n) => ({ ...n, blocked: stateOf(n.id).blocked, sent_today: sentToday(n.id, tzOf(ctx.locationId)) })),
      defaults: { ...DEFAULT_RULES, messages: [DEFAULT_MESSAGE], tag: 'prospecção' },
    }));

    router.post('/api/folego/blasts', 'location', (ctx) => {
      const config = clean(ctx);
      const contacts = db.all<{ id: string }>(
        `SELECT c.id FROM contacts c WHERE c.location_id = ? AND c.phone != '' AND c.dnd = 0 AND EXISTS (SELECT 1 FROM json_each(c.tags) WHERE value = ?) ORDER BY c.created_at LIMIT ${MAX_TARGETS}`,
        ctx.locationId,
        config.tag,
      );
      if (!contacts.length) throw bad(`Nenhum contato com telefone e a etiqueta “${config.tag}”`);
      const bid = id();
      db.insert('folego_blasts', { id: bid, location_id: ctx.locationId, config: JSON.stringify(config), status: 'paused', note: '', created_at: now() });
      for (const c of contacts) db.insert('folego_blast_targets', { blast_id: bid, location_id: ctx.locationId, contact_id: c.id });
      return out(rowOf(ctx.locationId, bid));
    });

    router.put('/api/folego/blasts/:id', 'location', (ctx) => {
      const r = rowOf(ctx.locationId, ctx.params.id);
      const status = String(ctx.body?.status ?? '');
      if (status !== 'running' && status !== 'paused') throw bad('Use status "running" ou "paused"');
      // Religar também devolve à fila os números tirados por falhas.
      if (status === 'running') for (const n of r.config.number_ids) saveState(n, { ...stateOf(n), failures: 0, blocked: '' });
      db.run(`UPDATE folego_blasts SET status = ?, note = '' WHERE id = ?`, status, r.id);
      return out(rowOf(ctx.locationId, r.id));
    });

    router.delete('/api/folego/blasts/:id', 'location', (ctx) => {
      const r = rowOf(ctx.locationId, ctx.params.id);
      // Os envios já feitos ficam (contam no limite do chip e nos 30 dias); só a fila some.
      db.run(`DELETE FROM folego_blast_targets WHERE blast_id = ? AND status IN ('pending','skipped')`, r.id);
      db.run(`UPDATE folego_blasts SET status = 'deleted' WHERE id = ?`, r.id);
      return { ok: true };
    });

    // Quem responde "SAIR" não recebe mais nada.
    app.events.on('message.inbound', (e: any) => {
      const loc = e.locationId;
      const contactId = e.data.contactId;
      const message = e.data.message;
      if (message?.channel !== 'whatsapp' || !OPT_OUT.test(String(message?.body ?? ''))) return;
      if (!db.get('SELECT 1 AS x FROM folego_blast_targets WHERE location_id = ? AND contact_id = ?', loc, contactId)) return;
      db.run('UPDATE contacts SET dnd = 1, updated_at = ? WHERE id = ? AND location_id = ?', now(), contactId, loc);
      addTags(app, loc, contactId, ['não contatar']);
      db.run(`UPDATE folego_blast_targets SET status = 'skipped', error = 'Pediu para sair' WHERE location_id = ? AND contact_id = ? AND status = 'pending'`, loc, contactId);
    });

    const skip = (bid: string, contactId: string, why: string) => db.run(`UPDATE folego_blast_targets SET status = 'skipped', error = ? WHERE blast_id = ? AND contact_id = ?`, why, bid, contactId);

    /** Próximo destinatário válido; marca como pulado quem não deve receber. */
    const nextTarget = (bid: string, loc: string) => {
      for (;;) {
        const t = db.get<{ contact_id: string }>(`SELECT contact_id FROM folego_blast_targets WHERE blast_id = ? AND status = 'pending' ORDER BY rowid LIMIT 1`, bid);
        if (!t) return undefined;
        const c = getContact(app, loc, t.contact_id);
        if (!c || !c.phone) skip(bid, t.contact_id, 'Contato sem telefone ou excluído');
        else if (c.dnd) skip(bid, t.contact_id, 'Não perturbe');
        else if (db.get(`SELECT 1 AS x FROM folego_blast_targets WHERE location_id = ? AND contact_id = ? AND status = 'sent' AND at > ?`, loc, c.id, new Date(Date.now() - AGAIN_AFTER_MS).toISOString())) skip(bid, t.contact_id, 'Já recebeu um disparo há menos de 30 dias');
        else if (db.get(`SELECT 1 AS x FROM messages WHERE location_id = ? AND contact_id = ? AND channel = 'whatsapp' AND direction = 'in'`, loc, c.id)) skip(bid, t.contact_id, 'Já conversa com você');
        else return c;
      }
    };

    app.onTick(async () => {
      for (const r of db.all<any>(`SELECT * FROM folego_blasts WHERE status = 'running' ORDER BY created_at`)) {
        const config = JSON.parse(r.config) as BlastConfig;
        const loc = r.location_id as string;
        const tz = tzOf(loc);
        const note = (text: string) => db.run('UPDATE folego_blasts SET note = ? WHERE id = ?', text, r.id);
        if (!inWindow(config, new Date(), tz)) {
          note('Fora do horário de envio');
          continue;
        }
        const usable = numbersOf(loc).filter((n) => config.number_ids.includes(n.id) && n.status === 'open' && !stateOf(n.id).blocked);
        if (!usable.length) {
          note('Nenhum número disponível (desconectado ou retirado por falhas)');
          continue;
        }
        const under = usable.filter((n) => sentToday(n.id, tz) < dailyCap(config, firstSent(n.id), new Date()));
        if (!under.length) {
          note('Limite de hoje atingido');
          continue;
        }
        // Contingência: vai o número livre que enviou menos hoje.
        const free = under.filter((n) => (stateOf(n.id).next_at ?? '') <= now()).sort((a, b) => sentToday(a.id, tz) - sentToday(b.id, tz))[0];
        if (!free) {
          note('Aguardando o intervalo');
          continue;
        }
        const contact = nextTarget(r.id, loc);
        if (!contact) {
          db.run(`UPDATE folego_blasts SET status = 'done', note = '' WHERE id = ?`, r.id);
          continue;
        }
        // Reserva antes de enviar: intervalo sorteado e destinatário fora da fila, mesmo se o servidor cair no meio.
        const gap = (config.min_gap + Math.random() * (config.max_gap - config.min_gap)) * 60_000;
        const state = stateOf(free.id);
        saveState(free.id, { ...state, next_at: new Date(Date.now() + gap).toISOString() });
        const mark = (status: string, error: string | null) => db.run('UPDATE folego_blast_targets SET status = ?, number_id = ?, at = ?, error = ? WHERE blast_id = ? AND contact_id = ?', status, free.id, now(), error, r.id, contact.id);
        mark('failed', 'Envio interrompido');
        const index = Number(db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM folego_blast_targets WHERE blast_id = ? AND status != 'pending'`, r.id)!.n);
        let error = '';
        try {
          const sent = await app.services.waOverride?.(loc, { contactId: contact.id, channel: 'whatsapp', body: fill(config.messages[index % config.messages.length], contact), source: 'disparo', numberId: free.id });
          if (!sent) error = 'WhatsApp (Evolution) não está configurado';
          else if (sent.status === 'failed') error = String((sent as any).error ?? 'Falha no envio');
        } catch (e) {
          error = (e as Error).message.slice(0, 300);
        }
        mark(error ? 'failed' : 'sent', error || null);
        const failures = error ? state.failures + 1 : 0;
        const blocked = failures >= config.max_failures ? `${failures} falhas seguidas: ${error}`.slice(0, 200) : '';
        saveState(free.id, { ...stateOf(free.id), failures, blocked });
        note(blocked ? `Número “${free.label}” retirado da fila: ${blocked}` : error ? `Última falha: ${error}` : '');
      }
    });
  },
};
