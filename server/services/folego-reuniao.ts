// Fork Fôlego: depois de marcar a reunião (briefing, seções 5 e 6): sala do Meet, convite, grupo de WhatsApp, lembretes e no-show.
// Só roda com a flag "folego_funil", cadência e "Pós-agendamento" ligados. Tudo é guiado pelo horário atual da reunião:
// remarcar no CRM recalcula os lembretes sozinho.
import { salaUrl } from './folego-textos.js';
import type { App } from '../core/app.js';
import { addDaysYmd, hmInTz, ymdInTz, zonedToUtc } from '../core/time.js';
import { addTags, getContact } from './contacts.js';
import { bookableCalendars, freeDays, loadSettings } from './ai-booking.js';
import { fillText } from './folego-cadencia.js';
import { dataBr } from './folego-sdr.js';
import { createVideo, resolvePending } from './teamcal-video.js';

export interface Helpers {
  on(loc: string): boolean;
  groupOn(loc: string): boolean;
  calendarId(loc: string): string;
  text(loc: string, key: string): string;
  who(contact: any): string;
  notify(loc: string, text: string): Promise<void>;
  send(loc: string, contact: any, text: string): Promise<void>;
  sendMedia(loc: string, contact: any, key: 'noshow', caption: string): Promise<void>;
  gate(loc: string): { ok: true } | { ok: false; until: string };
  numberId(loc: string): string | undefined;
  notifyPhone(loc: string): string;
  tz(loc: string): string;
  company(loc: string): string;
  atendente(loc: string): string;
  move(loc: string, oppId: string | null, stage: string): void;
  oppOf(loc: string, contactId: string): any;
  email(loc: string, contactId: string, key: string, extra: Record<string, string>): Promise<boolean>;
}

const H = 3_600_000;
const MIN = 60_000;

export function registerReuniao(app: App, h: Helpers) {
  const { db } = app;
  const q = <T = any>(sql: string, ...a: any[]) => db.get<T>(sql, ...a);

  // --- chamadas à Evolution (grupos) ---------------------------------------------------------
  const evo = async (method: string, path: string, body?: unknown): Promise<any> => {
    const base = String(process.env.PGHL_EVOLUTION_URL ?? '').replace(/\/+$/, '');
    const f: typeof fetch = app.services.evoFetch ?? ((u: string, i?: RequestInit) => fetch(u, i));
    const r = await f(`${base}${path}`, { method, headers: { apikey: String(process.env.PGHL_EVOLUTION_KEY ?? ''), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) });
    const data: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(String(data?.response?.message ?? data?.message ?? `Evolution ${r.status}`).slice(0, 200));
    return data;
  };

  // --- estado ---------------------------------------------------------------------------------
  const meeting = (apptId: string) => q('SELECT * FROM funil_meetings WHERE appointment_id = ?', apptId);
  const sent = (apptId: string, kind: string, start: string) => q('SELECT * FROM funil_sent WHERE appointment_id = ? AND kind = ? AND start_at = ?', apptId, kind, start);
  const mark = (apptId: string, kind: string, start: string) => db.run('INSERT OR IGNORE INTO funil_sent (appointment_id, kind, start_at, at) VALUES (?, ?, ?, ?)', apptId, kind, start, new Date().toISOString());
  const patch = (apptId: string, set: string, ...v: any[]) => db.run(`UPDATE funil_meetings SET ${set} WHERE appointment_id = ?`, ...v, apptId);

  const vars = (loc: string, contact: any, appt: any, tz: string, extra: Record<string, string> = {}) =>
    fillText(extra.__text, contact, { atendente: h.atendente(loc), minha_empresa: h.company(loc), quando: dataBr(appt.start_at, tz), hora: hmInTz(new Date(appt.start_at), tz), link: salaUrl(app, appt), ...extra });
  /** Linhas que dependem de um dado que não existe (link, grupo) somem em vez de sair vazias. */
  const render = (loc: string, key: string, contact: any, appt: any, tz: string, extra: Record<string, string> = {}) => {
    const raw = h.text(loc, key);
    const have: Record<string, string> = { link: salaUrl(app, appt), ...extra };
    const lines = raw.split('\n').filter((l) => !['link', 'grupo', 'opcoes'].some((k) => l.includes(`{${k}}`) && !have[k]));
    return vars(loc, contact, appt, tz, { ...extra, __text: lines.join('\n').trim() });
  };

  const hostsOf = (loc: string): string[] =>
    db.all<{ id: string; role: string; locations: string }>('SELECT id, role, locations FROM users ORDER BY created_at').filter((u) => u.role === 'admin' || String(u.locations).includes(loc)).map((u) => u.id);

  // --- Meet -----------------------------------------------------------------------------------
  const ensureMeet = async (loc: string, appt: any, cal: any, contact: any): Promise<any> => {
    if (appt.meeting_url) return appt;
    if (appt.meeting_state === 'pending') {
      const url = await resolvePending(app, appt).catch(() => '');
      if (url) db.run(`UPDATE appointments SET meeting_url = ?, meeting_state = '' WHERE id = ?`, url, appt.id);
      return q('SELECT * FROM appointments WHERE id = ?', appt.id);
    }
    const make = app.services.funilMeet ?? createVideo;
    const desc = `${h.who(contact)}\n${(contact.tags ?? []).filter((t: string) => t.startsWith('classe-')).join(', ')}`;
    const r: any = await make(app, 'meet', appt, cal, hostsOf(loc), desc);
    if (r.url) db.run(`UPDATE appointments SET meeting_url = ?, meeting_state = '', video_ref = ? WHERE id = ?`, r.url, r.ref ? JSON.stringify(r.ref) : null, appt.id);
    else if (r.pending) db.run(`UPDATE appointments SET meeting_state = 'pending', video_ref = ? WHERE id = ?`, JSON.stringify(r.ref), appt.id);
    else await h.notify(loc, `⚠️ Não consegui criar a sala do Meet para ${h.who(contact)}: ${r.error || 'conecte o Google Calendar em Minha conta'}. Mande você o link.`);
    return q('SELECT * FROM appointments WHERE id = ?', appt.id);
  };

  // --- grupo de WhatsApp ----------------------------------------------------------------------
  const ensureGroup = async (loc: string, contact: any, appt: any, tz: string): Promise<string> => {
    const m = meeting(appt.id);
    if (m.group_link || m.group_tried || !h.groupOn(loc)) return m.group_link || '';
    patch(appt.id, 'group_tried = 1');
    const nid = h.numberId(loc);
    const inst = nid ? q<{ instance: string }>('SELECT instance FROM evo_numbers WHERE id = ?', nid)?.instance : '';
    if (!nid || !inst) return '';
    try {
      const subject = h.text(loc, 'group_name').replace('{minha_empresa}', h.company(loc)).replace('{empresa}', contact.company || contact.first_name || 'Reunião').slice(0, 90);
      const me = h.notifyPhone(loc);
      let g: any;
      try {
        g = await evo('POST', `/group/create/${inst}`, { subject, description: '', participants: me ? [me] : [] });
      } catch {
        g = await evo('POST', `/group/create/${inst}`, { subject, description: '', participants: [] });
      }
      const jid = String(g?.id ?? g?.groupJid ?? g?.groupMetadata?.id ?? '');
      if (!jid.endsWith('@g.us')) throw new Error('a Evolution não devolveu o grupo');
      const inv = await evo('GET', `/group/inviteCode/${inst}?groupJid=${encodeURIComponent(jid)}`);
      const link = String(inv?.inviteUrl ?? (inv?.code ? `https://chat.whatsapp.com/${inv.code}` : ''));
      if (!link) throw new Error('sem link de convite');
      patch(appt.id, 'group_jid = ?, group_link = ?', jid, link);
      const welcome = render(loc, 'group_welcome', contact, appt, tz);
      if (welcome) await app.services.evoSend?.(nid, jid, welcome).catch(() => {});
      return link;
    } catch (e) {
      await h.notify(loc, `⚠️ Não consegui criar o grupo com ${h.who(contact)}: ${(e as Error).message}`);
      return '';
    }
  };
  const toGroup = async (loc: string, jid: string, text: string) => {
    const nid = h.numberId(loc);
    if (nid && jid && text) await app.services.evoSend?.(nid, jid, text).catch((e: Error) => console.error('[reuniao] grupo', e.message));
  };

  // --- um passo de cada vez para cada reunião -------------------------------------------------
  const priorNoShows = (loc: string, contactId: string, exceptId: string) =>
    q<{ n: number }>(`SELECT COUNT(*) n FROM appointments WHERE location_id = ? AND contact_id = ? AND status = 'noshow' AND id != ?`, loc, contactId, exceptId)!.n;

  const run = async (m: any, at: Date) => {
    const loc = m.location_id;
    let appt = q('SELECT * FROM appointments WHERE id = ?', m.appointment_id);
    const contact = appt?.contact_id ? getContact(app, loc, appt.contact_id) : undefined;
    if (!appt || !contact || appt.status === 'cancelled' || appt.status === 'blocked') return void patch(m.appointment_id, 'done = 1');
    const cal = q('SELECT * FROM calendars WHERE id = ?', appt.calendar_id);
    const tz = cal?.timezone || h.tz(loc);
    const start = new Date(appt.start_at);
    const opp = h.oppOf(loc, contact.id);

    if (appt.status === 'showed') {
      h.move(loc, opp?.id ?? null, 'Reunião realizada');
      return void patch(m.appointment_id, 'done = 1');
    }
    if (m.start_at !== appt.start_at) {
      // Remarcada: lembretes recomeçam (o registro de envio leva o horário) e a sala acompanha.
      patch(m.appointment_id, 'start_at = ?, seen_at = ?, noshow_at = NULL, noshow_step = 0', appt.start_at, at.toISOString());
      m = meeting(m.appointment_id);
    }
    const seen = new Date(m.seen_at);
    const key = (k: string) => sent(appt.id, k, appt.start_at);
    const once = async (k: string, due: Date, fn: () => Promise<void>, latest: Date = start) => {
      if (key(k) || at < due || at >= latest || due < seen) return;
      mark(appt.id, k, appt.start_at);
      await fn();
    };

    if (at < start) {
      if (contact.dnd) return;
      appt = await ensureMeet(loc, appt, cal, contact);
      const moved = !!q('SELECT 1 FROM funil_sent WHERE appointment_id = ? AND kind IN (?, ?)', appt.id, 'invite', 'moved');
      await once(moved ? 'moved' : 'invite', seen, async () => {
        const link = moved ? '' : await ensureGroup(loc, contact, appt, tz);
        await h.send(loc, contact, render(loc, moved ? 'moved' : 'invite', contact, appt, tz));
        if (link) await h.send(loc, contact, render(loc, 'groupmsg', contact, appt, tz, { grupo: link }));
        await h.email(loc, contact.id, moved ? 'email_moved' : 'email_invite', { quando: dataBr(appt.start_at, tz), link: salaUrl(app, appt) }).catch(() => {});
        if (!moved) await h.notify(loc, `📅 Convite enviado para ${h.who(contact)} – ${dataBr(appt.start_at, tz)}${appt.meeting_url ? `\n${appt.meeting_url}` : ''}`);
      });
      const ymd = ymdInTz(start, tz);
      const eve = zonedToUtc(addDaysYmd(ymd, -1), '17:00', tz);
      const morning = zonedToUtc(ymd, '08:00', tz);
      await once('eve', eve, async () => h.send(loc, contact, render(loc, 'eve', contact, appt, tz)));
      await once('morning', morning, async () => {
        const e = key('eve');
        if (e && !q(`SELECT 1 FROM messages WHERE location_id = ? AND contact_id = ? AND direction = 'in' AND channel = 'whatsapp' AND created_at > ?`, loc, contact.id, e.at)) await h.notify(loc, `🤔 ${h.who(contact)} ainda não confirmou a reunião de hoje (${dataBr(appt.start_at, tz)}).`);
        await h.send(loc, contact, render(loc, 'morning', contact, appt, tz));
      }, new Date(start.getTime() - 30 * MIN));
      await once('h1', new Date(start.getTime() - H), async () => h.send(loc, contact, render(loc, 'h1', contact, appt, tz)));
      await once('s30', new Date(start.getTime() - 30 * MIN), async () => {
        const f = (k: string) => (contact.custom ?? {})[k];
        const tags = (contact.tags ?? []).filter((t: string) => /^(classe|nicho)-/.test(t)).join(', ');
        await h.notify(loc, `⏰ Em 30 min: ${h.who(contact)}\n${tags}\nCargo: ${f('quiz_cargo') ?? '-'} · Faturamento: ${f('quiz_faturamento') ?? '-'} · Equipe: ${f('quiz_equipe') ?? '-'}\n${appt.meeting_url || 'sem link'}`);
      });
      await once('g10', new Date(start.getTime() - 10 * MIN), async () => toGroup(loc, meeting(appt.id).group_jid, render(loc, 'g10', contact, appt, tz)));
      return;
    }

    // Já passou da hora: sem "Realizada" em 10 min (ou marcada "não compareceu") é no-show.
    if (!(appt.status === 'noshow' || at.getTime() >= start.getTime() + 10 * MIN)) return;
    if (m.noshow_at == null) {
      if (priorNoShows(loc, contact.id, appt.id) >= 1 && !(contact.tags ?? []).includes('classe-A')) {
        h.move(loc, opp?.id ?? null, 'Perdido');
        await h.notify(loc, `❌ ${h.who(contact)} faltou pela 2ª vez. Movi para Perdido.`);
        return void patch(appt.id, 'done = 1');
      }
      patch(appt.id, 'noshow_at = ?', at.toISOString());
      m = meeting(appt.id);
    }
    const noshowAt = new Date(m.noshow_at);
    const gate = h.gate(loc);
    const at10 = (days: number) => zonedToUtc(addDaysYmd(ymdInTz(noshowAt, tz), days), '10:00', tz);
    if (m.noshow_step === 0) {
      if (!gate.ok) return;
      await h.send(loc, contact, render(loc, 'noshow1', contact, appt, tz));
      patch(appt.id, 'noshow_step = 1');
    } else if (m.noshow_step === 1 && at.getTime() >= noshowAt.getTime() + 3 * H) {
      if (!gate.ok) return;
      const base = cal ? bookableCalendars(app, loc, { ...loadSettings(app, loc), calendars: [cal.id] }).find((c) => c.id === cal.id) : undefined;
      const options = base ? freeDays(app, base, ymdInTz(at, tz), 7, 2, 2).flatMap((d) => d.times.map((t) => `${d.date.slice(8)}/${d.date.slice(5, 7)} às ${t}`)).slice(0, 2).join(' ou ') : '';
      await h.send(loc, contact, render(loc, 'noshow2', contact, appt, tz, options ? { opcoes: options } : {}));
      patch(appt.id, 'noshow_step = 2');
    } else if (m.noshow_step === 2 && at >= at10(1)) {
      if (!gate.ok) return;
      await h.sendMedia(loc, contact, 'noshow', render(loc, 'noshow3', contact, appt, tz));
      patch(appt.id, 'noshow_step = 3');
    } else if (m.noshow_step === 3 && at >= at10(2)) {
      h.move(loc, opp?.id ?? null, 'Sem resposta');
      addTags(app, loc, contact.id, ['nutricao']);
      await h.notify(loc, `🫥 ${h.who(contact)} não respondeu depois da reunião perdida. Card em Sem resposta, vai para a nutrição.`);
      patch(appt.id, 'done = 1');
    }
  };

  let running = false;
  const tick = async (at: Date = new Date()) => {
    if (running) return;
    running = true;
    try {
      for (const m of db.all('SELECT * FROM funil_meetings WHERE done = 0 ORDER BY start_at LIMIT 100')) {
        if (!h.on(m.location_id)) continue;
        await run(m, at).catch((e: Error) => console.error('[reuniao]', e.message));
      }
    } finally {
      running = false;
    }
  };
  app.services.funilReuniaoTick = tick;

  /** Reunião nova (o SDR, você na Agenda ou o card): começa a ser acompanhada. */
  app.events.on('appointment.booked', (e) => {
    const loc = e.locationId;
    const appt = e.data.appointment;
    if (!appt || !e.data.contactId || !h.on(loc) || appt.status === 'blocked') return;
    // Só quem está no funil: reservas comuns da agenda (clientes, página pública) não recebem nada daqui.
    if (appt.source !== 'KI-Buchung' && !h.oppOf(loc, e.data.contactId)) return;
    const only = h.calendarId(loc);
    if (only && appt.calendar_id !== only) return;
    db.run(`INSERT OR IGNORE INTO funil_meetings (appointment_id, location_id, contact_id, start_at, seen_at) VALUES (?, ?, ?, ?, ?)`, appt.id, loc, e.data.contactId, appt.start_at, new Date().toISOString());
    void tick();
  });

  /** O lead respondeu durante a recuperação do no-show: a bola é sua. */
  app.services.funilReuniaoReply = (loc: string, contactId: string, body: string): boolean => {
    const m = q(`SELECT * FROM funil_meetings WHERE location_id = ? AND contact_id = ? AND done = 0 AND noshow_at IS NOT NULL ORDER BY start_at DESC LIMIT 1`, loc, contactId);
    if (!m) return false;
    patch(m.appointment_id, 'done = 1');
    const c = getContact(app, loc, contactId);
    void h.notify(loc, `💬 ${c ? h.who(c) : 'O lead'} respondeu depois de faltar: “${body.slice(0, 200)}”. Remarque com ele.`);
    return true;
  };
}
