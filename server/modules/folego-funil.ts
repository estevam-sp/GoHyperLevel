// Fork Fôlego: configuração do funil comercial por subconta. Tudo vem DESLIGADO: só quem tem a flag "folego_funil"
// (Werkstatt → Funções, etapa "Sub-Account") e liga o interruptor aqui é afetado. Subcontas de clientes não mudam.
// Fase 1: limite diário e janela de horário das mensagens automáticas (workflows/SDR), por número, + número das automações.
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { App, Module } from '../core/app.js';
import { HttpError, bad, html, redirect, str } from '../core/http.js';
import { hmInTz, localDayStart, weekdayKey, ymdInTz } from '../core/time.js';
import { id, now } from '../core/util.js';
import { getContact, logActivity, upsertContact } from '../services/contacts.js';
import { render } from '../core/template.js';
import { waRecipient } from '../services/meta.js';
import { registerActions } from '../services/wfx-kit.js';
import { createOpportunity, getPipeline, updateOpportunity } from '../services/opportunities.js';
import { CORTE, FAIXAS, GHOST_DAYS, PIPELINE_NAME, STAGES, START_TAG, STEPS, STOP_STAGES, TEXT_KEYS, classify, defaultAtendente, defaultInstructions, defaultTexts, isFolego, stepKey, MESSAGE_STEPS, dueAt, fillText, type Cargo, type Equipe, type MediaKey, type Step } from '../services/folego-cadencia.js';
import { registerLegal } from '../services/folego-legal.js';
import { registerEmail } from '../services/folego-email.js';
import { registerReuniao } from '../services/folego-reuniao.js';
import { bookableCalendars } from '../services/ai-booking.js';
import { ROBOT, cleanSdr, dataBr, defaultSdr, sdrFor, splitBook, suggestProofs, type SdrConfig } from '../services/folego-sdr.js';
import { createVideo, moveVideo, removeVideo } from '../services/teamcal-video.js';
import { quizPage } from '../services/folego-quiz.js';
import { fusoBr, quando, salaUrl } from '../services/folego-textos.js';

const TEAM_STEP = 'folego_team_notify';
const AI_STEP = 'folego_ai_on';
export const FLAG = 'folego_funil';
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export interface FunilSettings {
  /** Interruptor do limite/janela das mensagens automáticas. */
  limit_on: boolean;
  /** Máximo de mensagens automáticas por número e por dia. */
  daily_limit: number;
  start_hour: number;
  end_hour: number;
  weekdays: string[];
  /** Número (Evolution) usado nas mensagens automáticas; vazio = o padrão do contato. */
  auto_number_id: string;
  /** Interruptor da cadência (criar funil, mensagens e avisos). Separado do limite. */
  cadence_on: boolean;
  /** Seu WhatsApp pessoal para os avisos (ligar, respondeu). */
  notify_phone: string;
  pixel_id: string;
  /** Há e-mail saindo de verdade? Sem isso a mensagem "mandei no seu e-mail" não sai. */
  email_on: boolean;
  /** A IA responde os leads do funil e marca a reunião. */
  sdr_on: boolean;
  /** Calendário da reunião; vazio = o único disponível. */
  calendar_id: string;
  /** Depois de marcar: sala do Meet, convite, lembretes e no-show. */
  meeting_on: boolean;
  /** Cria um grupo de WhatsApp com o lead para o dia da reunião. */
  group_on: boolean;
  /** Quem assina as mensagens; vazio = padrão da subconta. */
  atendente: string;
  /** Instruções extras do SDR; vazio = padrão da subconta. */
  instructions: string;
  /** Tela "SDR do funil" (salva por /api/folego-funil/sdr). */
  sdr?: SdrConfig;
  /** Só os textos que você mudou. Vazio ('') = a mensagem não é enviada. */
  texts: Record<string, string>;
  /** Ids da biblioteca de mídia (vídeos, print e áudios). */
  media: Partial<Record<MediaKey, string>>;
}

export const DEFAULTS: FunilSettings = { limit_on: false, daily_limit: 40, start_hour: 8, end_hour: 20, weekdays: [...DAYS], auto_number_id: '', cadence_on: false, notify_phone: '', pixel_id: '', email_on: false, sdr_on: false, meeting_on: false, group_on: false, calendar_id: '', atendente: '', instructions: '', texts: {}, media: {} };

const MEDIA_KEYS: MediaKey[] = ['mariana', 'print', 'suprindo', 'audio1', 'audio2', 'noshow'];

/** Só dígitos, com 55 na frente quando vier só DDD + número. */
export const phoneBr = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 15);
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
};

export const clampSettings = (b: Record<string, any>, cur: FunilSettings): FunilSettings => {
  const int = (v: unknown, min: number, max: number, what: string, d: number) => {
    if (v === undefined) return d;
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n < min || n > max) throw bad(`${what}: de ${min} a ${max}.`);
    return n;
  };
  const next: FunilSettings = {
    sdr: cur.sdr,
    limit_on: b.limit_on === undefined ? cur.limit_on : !!b.limit_on,
    daily_limit: int(b.daily_limit, 1, 500, 'Limite diário', cur.daily_limit),
    start_hour: int(b.start_hour, 0, 23, 'Hora inicial', cur.start_hour),
    end_hour: int(b.end_hour, 1, 24, 'Hora final', cur.end_hour),
    weekdays: Array.isArray(b.weekdays) ? DAYS.filter((d) => b.weekdays.includes(d)) : cur.weekdays,
    auto_number_id: b.auto_number_id === undefined ? cur.auto_number_id : String(b.auto_number_id).slice(0, 64),
    cadence_on: b.cadence_on === undefined ? cur.cadence_on : !!b.cadence_on,
    notify_phone: b.notify_phone === undefined ? cur.notify_phone : phoneBr(String(b.notify_phone)),
    pixel_id: b.pixel_id === undefined ? cur.pixel_id : String(b.pixel_id).replace(/\D/g, '').slice(0, 30),
    email_on: b.email_on === undefined ? cur.email_on : !!b.email_on,
    sdr_on: b.sdr_on === undefined ? cur.sdr_on : !!b.sdr_on,
    meeting_on: b.meeting_on === undefined ? cur.meeting_on : !!b.meeting_on,
    group_on: b.group_on === undefined ? cur.group_on : !!b.group_on,
    calendar_id: b.calendar_id === undefined ? cur.calendar_id : String(b.calendar_id).slice(0, 64),
    atendente: b.atendente === undefined ? cur.atendente : String(b.atendente).trim().slice(0, 60),
    instructions: b.instructions === undefined ? cur.instructions : String(b.instructions).trim().slice(0, 4000),
    texts: b.texts && typeof b.texts === 'object' ? Object.fromEntries(TEXT_KEYS.filter((k) => typeof b.texts[k] === 'string').map((k) => [k, String(b.texts[k]).trim().slice(0, 1000)])) : cur.texts,
    media: b.media && typeof b.media === 'object' ? Object.fromEntries(MEDIA_KEYS.map((k) => [k, String(b.media[k] ?? '').slice(0, 64)])) : cur.media,
  };
  if (next.texts.robot && !/assistente|rob[oô]|autom[aá]tic|intelig[eê]ncia artificial|\bIA\b/i.test(next.texts.robot)) throw bad('A resposta para “é robô?” precisa dizer que é um assistente automático.');
  if (next.end_hour <= next.start_hour) throw bad('A hora final precisa ser depois da inicial.');
  if (!next.weekdays.length) throw bad('Escolha pelo menos um dia da semana.');
  return next;
};

/** Próximo instante (ISO) dentro da janela, a partir de `at`. */
export function nextOpen(s: Pick<FunilSettings, 'start_hour' | 'end_hour' | 'weekdays'>, at: Date, tz: string): Date {
  for (let step = 0; step < 24 * 8; step++) {
    const t = new Date(at.getTime() + step * 3_600_000);
    const hour = Number(hmInTz(t, tz).slice(0, 2));
    if (s.weekdays.includes(weekdayKey(ymdInTz(t, tz))) && hour >= s.start_hour && hour < s.end_hour) return step === 0 ? t : new Date(t.getTime() - (t.getTime() % 3_600_000));
  }
  return at;
}

export const folegoFunilModule: Module = {
  name: 'folego-funil',
  migrations: [
    [
      '004-nutricao',
      `CREATE TABLE funil_nurture (
        id INTEGER PRIMARY KEY AUTOINCREMENT, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE, contact_id TEXT NOT NULL,
        step INTEGER NOT NULL DEFAULT 0, next_at TEXT, status TEXT NOT NULL DEFAULT 'active', reason TEXT NOT NULL DEFAULT '', UNIQUE (location_id, contact_id));
      CREATE INDEX funil_nurture_due ON funil_nurture(status, next_at);`,
    ],
    [
      '003-reuniao',
      `CREATE TABLE funil_meetings (
        appointment_id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE, contact_id TEXT NOT NULL,
        start_at TEXT NOT NULL, seen_at TEXT NOT NULL, group_jid TEXT NOT NULL DEFAULT '', group_link TEXT NOT NULL DEFAULT '', group_tried INTEGER NOT NULL DEFAULT 0,
        noshow_at TEXT, noshow_step INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX funil_meetings_open ON funil_meetings(done, start_at);
      CREATE TABLE funil_sent (appointment_id TEXT NOT NULL, kind TEXT NOT NULL, start_at TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (appointment_id, kind, start_at));`,
    ],
    ['001-init', `CREATE TABLE funil_settings (location_id TEXT PRIMARY KEY REFERENCES locations(id) ON DELETE CASCADE, data TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL);`],
    [
      '002-cadencia',
      `CREATE TABLE funil_leads (
        location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE, contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
        opportunity_id TEXT, kind TEXT NOT NULL DEFAULT 'cadencia', started_at TEXT NOT NULL, step INTEGER NOT NULL DEFAULT 0,
        next_at TEXT, status TEXT NOT NULL DEFAULT 'active', reason TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (location_id, contact_id));
      CREATE INDEX funil_leads_due ON funil_leads(status, next_at);`,
    ],
  ],
  register(app: App) {
    const { db, router } = app;
    registerLegal(app);
    // O módulo "flags" registra depois deste: a flag é criada (desligada) no primeiro uso.
    let defined = false;
    const flagOn = (loc: string) => {
      if (!defined && app.services.flags?.define) {
        app.services.flags.define(FLAG, { description: 'Fôlego: funil comercial (limite e janela de envio, SDR que agenda, pós-agendamento). Ligar só na subconta da Fôlego.' });
        defined = true;
      }
      return app.services.flags?.enabled?.(FLAG, { locationId: loc }) === true;
    };
    const read = (loc: string): FunilSettings => {
      const r = db.get('SELECT data FROM funil_settings WHERE location_id = ?', loc);
      return { ...DEFAULTS, ...(r ? JSON.parse(r.data || '{}') : {}) };
    };
    const tzOf = (loc: string) => app.location(loc)?.timezone || 'America/Sao_Paulo';
    /** Mensagens automáticas (IA/workflow) de hoje, por número (a origem termina com "· <nome do número>"). */
    const sentToday = (loc: string, label: string): number => {
      const since = localDayStart(tzOf(loc));
      return db.get(`SELECT COUNT(*) AS n FROM messages WHERE location_id = ? AND direction = 'out' AND channel = 'whatsapp' AND created_at >= ? AND status != 'failed' AND (source LIKE 'IA · %' OR source LIKE 'Workflow%') AND source LIKE ?`, loc, since, `%· ${label}`)?.n ?? 0;
    };

    /**
     * Pode enviar uma mensagem automática agora? Sem a flag ou com o interruptor desligado: sempre sim (nada muda).
     * Quando não pode, devolve até quando esperar (a mensagem NÃO se perde: o workflow tenta de novo).
     */
    app.services.funilGate = (loc: string): { ok: true; numberId?: string } | { ok: false; reason: string; until: string } => {
      if (!flagOn(loc)) return { ok: true };
      const s = read(loc);
      const numberId = s.auto_number_id || undefined;
      if (!s.limit_on) return { ok: true, numberId };
      const tz = tzOf(loc);
      const at = new Date();
      const hour = Number(hmInTz(at, tz).slice(0, 2));
      if (!s.weekdays.includes(weekdayKey(ymdInTz(at, tz))) || hour < s.start_hour || hour >= s.end_hour) {
        return { ok: false, reason: `Fora do horário de envio (${s.start_hour}h–${s.end_hour}h)`, until: nextOpen(s, new Date(at.getTime() + 60_000), tz).toISOString() };
      }
      const num = numberId ? db.get('SELECT label FROM evo_numbers WHERE id = ?', numberId) : undefined;
      const label = num?.label ?? db.get('SELECT label FROM evo_numbers WHERE id = ?', numberFor(loc) ?? '')?.label;
      if (label && sentToday(loc, label) >= s.daily_limit) {
        return { ok: false, reason: `Limite diário (${s.daily_limit}) do número “${label}” atingido`, until: new Date(new Date(localDayStart(tz, at, 1)).getTime() + s.start_hour * 3_600_000).toISOString() };
      }
      return { ok: true, numberId };
    };

    // --- cadência ---------------------------------------------------------------------------
    const cadenceOn = (loc: string) => flagOn(loc) && read(loc).cadence_on;
    /** E-mail de verdade: ligado na tela E com um provedor que realmente envia (não só “log”). */
    const emailReady = (loc: string) => !['', 'log'].includes(String(app.location(loc)?.settings.email?.provider ?? ''));
    const emailOn = (loc: string) => cadenceOn(loc) && read(loc).email_on && emailReady(loc);

    // O SDR não depende da cadência por código: a cadência pode ser feita pelas automações do app.
    const sdrOn = (loc: string) => flagOn(loc) && read(loc).sdr_on;
    const sdrConfig = (loc: string): SdrConfig => {
      const s = read(loc);
      if (s.sdr) return s.sdr;
      const base = defaultSdr(isFolego(app.location(loc)?.name ?? ''));
      return { ...base, instructions: s.instructions || base.instructions, proofs: suggestProofs(db.all('SELECT id, label, name FROM evo_library WHERE location_id = ?', loc)) };
    };
    const nameOf = (loc: string) => app.location(loc)?.name ?? '';
    const atendenteOf = (loc: string) => read(loc).atendente || defaultAtendente(nameOf(loc));
    const textOf = (loc: string, key: string) => read(loc).texts[key] ?? defaultTexts(nameOf(loc))[key] ?? '';
    /** Texto pronto para o contato (ou com os dados da empresa já preenchidos). */
    const message = (loc: string, key: string, contact: any) => fillText(textOf(loc, key), contact, { atendente: atendenteOf(loc), minha_empresa: nameOf(loc) });
    app.services.funilSdr = (loc: string, contactId: string) => {
      if (!sdrOn(loc)) return null;
      const extra = { atendente: atendenteOf(loc), minha_empresa: nameOf(loc) };
      // {quando} fica para o agendamento; {nome} é o do contato.
      const keep = (key: string) => fillText(textOf(loc, key) || defaultTexts(nameOf(loc))[key], getContact(app, loc, contactId) ?? {}, { ...extra, quando: '{quando}' });
      return sdrFor(app, loc, contactId, read(loc).calendar_id, { empresa: nameOf(loc), atendente: atendenteOf(loc), booked: keep('booked'), robot: read(loc).texts.robot ? keep('robot') : '' }, sdrConfig(loc));
    };

    const pipeline = (loc: string) => {
      const found = db.get('SELECT id FROM pipelines WHERE location_id = ? AND name IN (?, ?)', loc, PIPELINE_NAME, 'Funil comercial');
      if (found) return getPipeline(app, loc, found.id)!;
      const row = { id: id(), location_id: loc, name: isFolego(nameOf(loc)) ? PIPELINE_NAME : 'Funil comercial', stages: JSON.stringify(STAGES.map((name) => ({ id: id(8), name }))), created_at: now() };
      db.insert('pipelines', row);
      return getPipeline(app, loc, row.id)!;
    };
    const stageId = (p: any, name: string): string | undefined => p.stages.find((x: any) => x.name === name)?.id;
    const stageName = (loc: string, opp: any): string => getPipeline(app, loc, opp.pipeline_id)?.stages.find((x: any) => x.id === opp.stage_id)?.name ?? '';
    const move = (loc: string, oppId: string | null, name: string) => {
      const opp = oppId ? db.get('SELECT * FROM opportunities WHERE id = ? AND location_id = ?', oppId, loc) : undefined;
      if (!opp) return;
      const p = getPipeline(app, loc, opp.pipeline_id);
      const sid = p && stageId(p, name);
      if (sid && sid !== opp.stage_id) updateOpportunity(app, loc, opp.id, { stage_id: sid });
    };

    const numberFor = (loc: string): string | undefined => {
      const s = read(loc);
      return s.auto_number_id || db.get(`SELECT id FROM evo_numbers WHERE location_id = ? AND status = 'open' ORDER BY created_at`, loc)?.id;
    };
    // Passos de WhatsApp das automações usam o "Número das automações" (evolution-wa consulta aqui).
    app.services.funilAutoNumber = (loc: string): string | undefined => (flagOn(loc) ? read(loc).auto_number_id || undefined : undefined);

    // --- passo de workflow "WhatsApp: avisar equipe" -----------------------------------------
    const meetingVars = (loc: string, contactId: string) => {
      const a = db.get<{ start_at: string }>(`SELECT start_at FROM appointments WHERE location_id = ? AND contact_id = ? AND status != 'cancelled' AND start_at > ? ORDER BY start_at LIMIT 1`, loc, contactId, new Date(Date.now() - 3_600_000).toISOString());
      if (!a) return { data: '', hora: '', quando: 'sem reunião marcada' };
      const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('pt-BR', { ...o, timeZone: tzOf(loc) }).format(new Date(a.start_at));
      const data = fmt({ weekday: 'long', day: '2-digit', month: '2-digit' });
      const hora = fmt({ hour: '2-digit', minute: '2-digit' });
      return { data, hora, quando: `${data} às ${hora}` };
    };
    const openNumber = (loc: string, label: string) => {
      const list = db.all<{ id: string; label: string }>(`SELECT id, label FROM evo_numbers WHERE location_id = ? ORDER BY created_at`, loc);
      const found = label ? list.find((n) => n.label.trim().toLowerCase() === label.toLowerCase()) : list.find((n) => n.id === numberFor(loc));
      if (!found) throw new Error(`Número “${label}” não encontrado. Números cadastrados: ${list.map((n) => n.label).join(', ') || 'nenhum'}`);
      return found.id;
    };
    registerActions(app, [
      {
        meta: {
          type: TEAM_STEP,
          label: 'WhatsApp: avisar equipe',
          category: 'messaging',
          icon: 'whatsapp',
          summary: 'Manda um aviso para um grupo ou número da equipe. Não cria contato nem conversa e não mexe na IA.',
          doc: 'Variáveis: {{contact.first_name}}, {{contact.phone}}, {{contact.company}}, {{reuniao.quando}}, {{reuniao.data}}, {{reuniao.hora}}.',
          keywords: 'whatsapp avisar equipe grupo comercial notificar time',
          fields: [
            { key: 'from_label', label: 'Enviar pelo número (nome, como está em Canais)', type: 'text', placeholder: 'SDR FOLEGO', help: 'Vazio = o número das automações.' },
            { key: 'to', label: 'Para: nome do grupo ou número com DDD', type: 'text', placeholder: 'COMERCIAL FOLEGO', required: true },
            { key: 'message', label: 'Mensagem', type: 'textarea', required: true, placeholder: 'Lead: {{contact.first_name}} ({{contact.company}}) {{contact.phone}}. Reunião: {{reuniao.quando}}' },
          ],
          sample: { from_label: 'SDR FOLEGO', to: 'COMERCIAL FOLEGO', message: 'Lead {{contact.first_name}}: reunião {{reuniao.quando}}' },
        },
        run: async (run: any, step: any, vars: Record<string, any>) => {
          const loc = run.location_id;
          if (!flagOn(loc)) throw new Error('Passo disponível apenas na subconta com o funil ligado');
          const to = String(step.to ?? '').trim();
          const message = render(String(step.message ?? ''), { ...vars, reuniao: meetingVars(loc, run.contact_id) }).trim();
          if (!to || !message) throw new Error('Informe o destino e a mensagem do aviso');
          const numberId = openNumber(loc, String(step.from_label ?? '').trim());
          let dest = to.endsWith('@g.us') ? to : '';
          if (!dest && /^[\d\s()+.-]+$/.test(to)) dest = waRecipient(to.startsWith('+') || to.replace(/\D/g, '').length > 11 ? `+${to.replace(/\D/g, '')}` : `+55${to.replace(/\D/g, '')}`) ?? '';
          if (!dest) {
            const groups = (await app.services.evoGroups?.(numberId)) ?? [];
            dest = groups.find((g: { name: string }) => g.name.trim().toLowerCase() === to.toLowerCase())?.id ?? '';
            if (!dest) throw new Error(`Grupo “${to}” não encontrado nesse número (ele precisa participar do grupo e estar conectado)`);
          }
          await app.services.evoTeamSend(numberId, dest, message);
          return `Equipe avisada (${to})`;
        },
      },
    ]);
    registerActions(app, [
      {
        meta: {
          type: AI_STEP,
          label: 'Assistente de IA: ligar ou desligar na conversa',
          category: 'messaging',
          icon: 'ai',
          summary: 'Liga o assistente para responder este contato no WhatsApp (ou desliga).',
          doc: 'Ligado, ele responde o que o contato escrever a partir de agora. Desliga sozinho se alguém do time responder.',
          keywords: 'ia sdr assistente whatsapp ligar desligar',
          fields: [{ key: 'mode', label: 'Ação', type: 'select', options: [['on', 'Ligar'], ['off', 'Desligar']], default: 'on' }],
          sample: { mode: 'on' },
        },
        run: async (run: any, step: any) => {
          if (!flagOn(run.location_id)) throw new Error('Passo disponível apenas na subconta com o funil ligado');
          if (step.mode === 'off') {
            app.services.waAiOff?.(run.location_id, run.contact_id, 'Desligada pela automação');
            return 'Assistente desligado';
          }
          app.services.waAiOn?.(run.location_id, run.contact_id);
          return 'Assistente ligado';
        },
      },
    ]);
    app.services.workflowActionHidden = (loc: string, type: string) => (type === TEAM_STEP || type === AI_STEP) && !flagOn(loc);

    // --- tela "SDR do funil" (Assistente de IA) -----------------------------------------------
    const sdrOut = (loc: string) => {
      const s = read(loc);
      return {
        available: true,
        sdr_on: s.sdr_on,
        atendente: s.atendente || defaultAtendente(nameOf(loc)),
        calendar_id: s.calendar_id,
        notify_phone: s.notify_phone,
        config: sdrConfig(loc),
        defaults: defaultSdr(isFolego(app.location(loc)?.name ?? '')),
        library: db.all('SELECT id, label, name FROM evo_library WHERE location_id = ? ORDER BY created_at DESC', loc),
        calendars: bookableCalendars(app, loc).map((c) => ({ id: c.id, name: c.name })),
      };
    };
    app.services.folegoOn = flagOn; // usado pelo WhatsApp por QR (histórico e mensagem apagada)
    const only = (loc: string) => {
      if (!flagOn(loc)) throw new HttpError(404, 'Indisponível nesta subconta');
    };
    // --- links da reunião: datas em português e cliques no histórico -------------------------
    const robo = /bot|crawl|spider|preview|scan|whatsapp|facebookexternalhit|googleimageproxy|headless/i;
    const clicou = (a: any, ctx: any, type: string, summary: string) => {
      if (!a.contact_id || !flagOn(a.location_id) || ctx.req.method === 'HEAD' || robo.test(String(ctx.req.headers['user-agent'] ?? ''))) return;
      const recent = new Date(Date.now() - 10 * 60_000).toISOString();
      if (db.get('SELECT 1 FROM activities WHERE contact_id = ? AND type = ? AND created_at > ?', a.contact_id, type, recent)) return;
      logActivity(app, a.location_id, a.contact_id, type, summary, { appointmentId: a.id });
    };
    app.services.folegoClick = (a: any, ctx: any) => clicou(a, ctx, 'appointment.manage_clicked', 'Abriu o link de remarcar/cancelar a reunião');
    app.services.folegoApptVars = (loc: string, appt: any): Record<string, string> => {
      if (!appt?.id || !flagOn(loc)) return {};
      const row = db.get('SELECT * FROM appointments WHERE id = ? AND location_id = ?', appt.id, loc);
      if (!row) return {};
      const cal = db.get('SELECT * FROM calendars WHERE id = ?', row.calendar_id);
      const tz = fusoBr(app, loc, cal?.timezone || tzOf(loc));
      const fmt = (at: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('pt-BR', { ...o, timeZone: tz }).format(new Date(at));
      const link = salaUrl(app, row);
      return {
        quando: quando(row.start_at, tz),
        data: fmt(row.start_at, { weekday: 'long', day: '2-digit', month: '2-digit' }),
        hora: fmt(row.start_at, { hour: '2-digit', minute: '2-digit' }),
        start_iso: row.start_at,
        start_at: quando(row.start_at, tz),
        end_at: quando(row.end_at, tz),
        start_text: quando(row.start_at, tz),
        manage_url: `${app.baseUrl()}/book/manage/${row.manage_token}`,
        meeting_url: link,
      };
    };
    // --- sala antes dos avisos, e o lead como convidado no Google ------------------------------
    const temGoogle = () => !!db.get(`SELECT 1 FROM oauth_connections WHERE purpose = 'calendar' AND provider = 'google' AND status = 'ok'`);
    app.services.folegoGuest = (appt: any): string => {
      const loc = appt?.location_id;
      if (!loc || !flagOn(loc) || !appt.contact_id) return '';
      return String(getContact(app, loc, appt.contact_id)?.email ?? '').trim();
    };
    /** Cria o Meet ao marcar, para a confirmação e as automações já saírem com o link. Null = nada a esperar. */
    app.services.folegoSala = (appt: any, cal: any): Promise<{ invited: boolean }> | null => {
      if (!flagOn(appt.location_id) || appt.meeting_url || cal.settings.meeting_location || !temGoogle()) return null;
      const hosts = db.all<{ id: string; role: string; locations: string }>('SELECT id, role, locations FROM users ORDER BY created_at').filter((u) => u.role === 'admin' || String(u.locations).includes(appt.location_id)).map((u) => u.id);
      const who = appt.contact_id ? getContact(app, appt.location_id, appt.contact_id) : null;
      return (app.services.funilMeet ?? createVideo)(app, 'meet', appt, cal, hosts, [who?.name, who?.phone, appt.notes].filter(Boolean).join('\n'))
        .then((r: any) => {
          if (r.url) db.run(`UPDATE appointments SET meeting_url = ?, meeting_state = '', video_ref = ? WHERE id = ?`, r.url, r.ref ? JSON.stringify(r.ref) : null, appt.id);
          else if (r.pending) db.run(`UPDATE appointments SET meeting_state = 'pending', video_ref = ? WHERE id = ?`, JSON.stringify(r.ref), appt.id);
          return { invited: !!(r.url || r.pending) && !!app.services.folegoGuest!(appt) };
        })
        .catch((e: Error) => (console.error('[folego] meet', e.message), { invited: false }));
    };
    router.get('/book/sala/:token', 'public', (ctx) => {
      const a = db.get('SELECT * FROM appointments WHERE manage_token = ?', ctx.params.token);
      const cal = a ? db.get('SELECT settings FROM calendars WHERE id = ?', a.calendar_id) : null;
      const url = a?.meeting_url || JSON.parse(cal?.settings || '{}').meeting_location || '';
      if (!a || !/^https?:\/\//i.test(url)) return redirect(a ? `${app.baseUrl()}/book/manage/${a.manage_token}` : app.baseUrl());
      clicou(a, ctx, 'appointment.room_clicked', 'Clicou no link da sala da reunião');
      return redirect(url);
    });
    // Reunião online: cria o evento com Google Meet na agenda Google de quem está marcando.
    router.get('/api/folego-funil/google', 'location', (ctx) => {
      only(ctx.locationId);
      return { connected: !!db.get(`SELECT 1 FROM oauth_connections WHERE purpose = 'calendar' AND provider = 'google' AND user_id = ? AND status = 'ok'`, ctx.user?.id ?? '') };
    });
    router.post('/api/folego-funil/meet/:id', 'location', async (ctx) => {
      only(ctx.locationId);
      const appt = db.get('SELECT * FROM appointments WHERE id = ? AND location_id = ?', ctx.params.id, ctx.locationId);
      if (!appt) throw new HttpError(404, 'Reunião não encontrada');
      if (appt.meeting_url) return { url: appt.meeting_url };
      const cal = db.get('SELECT * FROM calendars WHERE id = ?', appt.calendar_id);
      if (!cal) throw bad('Agenda não encontrada');
      const who = appt.contact_id ? getContact(app, ctx.locationId, appt.contact_id) : null;
      const description = [who?.name, who?.company, who?.phone, appt.notes].filter(Boolean).join('\n');
      const r = await createVideo(app, 'meet', appt, { ...cal, settings: JSON.parse(cal.settings || '{}') } as any, [ctx.user?.id ?? ''], description);
      if ('error' in r) throw bad(r.error.includes('Google-Kalender verbunden') ? 'Conecte sua Google Agenda em Configurações → Minha conta para gerar o link do Meet.' : r.error);
      const url = 'url' in r ? r.url : '';
      db.update('appointments', appt.id, { meeting_url: url, video_ref: JSON.stringify(r.ref ?? null) });
      return { url };
    });
    const hasRoom = (e: any) => (flagOn(e.locationId) && e.appointment?.id ? db.get('SELECT * FROM appointments WHERE id = ? AND video_ref IS NOT NULL', e.appointment.id) : null);
    app.events.on('appointment.rescheduled', (e) => {
      const a = hasRoom(e);
      if (a) void moveVideo(app, a).catch((err) => console.error('[folego] meet', (err as Error).message));
    });
    app.events.on('appointment.status_changed', (e) => {
      const a = (e as any).status === 'cancelled' ? hasRoom(e) : null;
      if (a) void removeVideo(app, a).catch((err) => console.error('[folego] meet', (err as Error).message));
    });
    router.get('/api/folego-funil/sdr', 'location', (ctx) => {
      only(ctx.locationId);
      return sdrOut(ctx.locationId);
    });
    router.put('/api/folego-funil/sdr', 'location', (ctx) => {
      const loc = ctx.locationId;
      only(loc);
      const b = ctx.body ?? {};
      const cur = read(loc);
      const next = clampSettings({ sdr_on: b.sdr_on, atendente: b.atendente, calendar_id: b.calendar_id, notify_phone: b.notify_phone }, cur);
      next.sdr = cleanSdr(b.config, sdrConfig(loc));
      if (next.calendar_id && !db.get('SELECT 1 FROM calendars WHERE id = ? AND location_id = ?', next.calendar_id, loc)) throw bad('Calendário não encontrado.');
      db.run(`INSERT INTO funil_settings (location_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(location_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`, loc, JSON.stringify(next), now());
      return sdrOut(loc);
    });
    /** Conversa de teste: mesmo prompt do WhatsApp, sem enviar nem gravar nada. Aceita a configuração ainda não salva. */
    router.post('/api/folego-funil/sdr/test', 'location', async (ctx) => {
      const loc = ctx.locationId;
      only(loc);
      const b = ctx.body ?? {};
      const turns = (Array.isArray(b.messages) ? b.messages : []).slice(-20).map((m: any) => ({ lead: m?.from === 'lead', text: String(m?.text ?? '').slice(0, 1000) })).filter((m: any) => m.text);
      const last = turns.at(-1);
      if (!last?.lead) throw bad('Escreva a mensagem do lead.');
      if (ROBOT.test(last.text)) return { reply: '', handoff: true, reason: 'Perguntaram se é um robô', proof: '' };
      if (!app.services.aiRun || app.services.aiReady?.(loc) !== null) throw bad('Ative o Assistente de IA e cadastre a chave na aba Einrichtung para testar.');
      const cfg = cleanSdr(b.config, sdrConfig(loc));
      const atendente = String(b.atendente ?? '').trim() || atendenteOf(loc);
      const sdr = sdrFor(app, loc, '', String(b.calendar_id ?? read(loc).calendar_id), { empresa: nameOf(loc), atendente, booked: '', robot: '' }, cfg);
      const history = turns.map((m: any) => `${m.lead ? 'Lead' : 'Você'}: ${m.text}`).join('\n');
      const out = await app.services.aiRun({ locationId: loc, purpose: 'chat_bot', user: `Conversa de teste até agora:\n${history}\n\n${sdr.task}`, schema: sdr.schema });
      const answer = splitBook(out.text);
      let v: any;
      try {
        v = JSON.parse(answer.raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
      } catch {
        throw bad('A IA devolveu uma resposta inválida. Tente de novo.');
      }
      const when = answer.book ? `\n(marcaria a reunião em ${answer.book.date.split('-').reverse().join('/')} às ${answer.book.time})` : '';
      return { reply: `${v.reply ?? ''}${when}`, handoff: !!v.handoff, reason: String(v.handoff_reason ?? ''), proof: answer.proof };
    });

    // Opção da automação: parar quando o card chega em "Respondeu" ou em qualquer etapa depois.
    app.events.on('opportunity.stage_changed', (e) => {
      const loc = e.locationId;
      const opp = e.data.opportunity;
      if (!opp || !flagOn(loc)) return;
      const stages: { id: string; name: string }[] = getPipeline(app, loc, opp.pipeline_id)?.stages ?? [];
      const from = stages.findIndex((x) => x.name === 'Respondeu');
      if (from < 0 || stages.findIndex((x) => x.id === opp.stage_id) < from) return;
      db.run(
        `UPDATE workflow_runs SET status = 'stopped', updated_at = ? WHERE location_id = ? AND contact_id = ? AND status IN ('active','waiting')
         AND workflow_id IN (SELECT id FROM workflows WHERE location_id = ? AND json_extract(settings, '$.folego_stop_on_reply') = 1)`,
        now(), loc, opp.contact_id, loc,
      );
    });

    /** Aviso no WhatsApp do usuário. Falha de envio nunca derruba a cadência. */
    const notify = async (loc: string, text: string) => {
      const s = read(loc);
      const num = numberFor(loc);
      if (!s.notify_phone || !num) return;
      try {
        await app.services.evoSend?.(num, s.notify_phone, text);
      } catch (e) {
        console.error('[funil] aviso', (e as Error).message);
      }
    };
    const who = (c: any) => `${[c.first_name, c.last_name].filter(Boolean).join(' ')}${c.company ? ` (${c.company})` : ''} – +${String(c.phone).replace(/\D/g, '')}`;

    const sendText = async (loc: string, contact: any, text: string) => {
      const num = read(loc).auto_number_id;
      const sent = await app.services.waOverride?.(loc, { contactId: contact.id, channel: 'whatsapp', body: text, source: 'Workflow', ...(num ? { numberId: num } : {}) });
      if (!sent || sent.status === 'failed') await notify(loc, `⚠️ Não consegui enviar para ${who(contact)}: ${sent?.error || 'WhatsApp desconectado'}`);
    };
    /** Envia o item da biblioteca de mídia; sem arquivo escolhido, avisa o usuário para mandar na mão. */
    const sendMedia = async (loc: string, contact: any, key: MediaKey, caption: string) => {
      const item = db.get('SELECT * FROM evo_library WHERE location_id = ? AND id = ?', loc, read(loc).media[key] ?? '');
      const buf = item && (await readFile(join(app.config.dataDir, 'evo-media', basename(String(item.file)))).catch(() => null));
      if (!item || !buf || !app.services.waSendMedia) return void (await notify(loc, `📎 Mande você o material “${key}” para ${who(contact)}${caption ? `: ${caption}` : ''}`));
      try {
        const sent = await app.services.waSendMedia(loc, { contactId: contact.id, buf, mime: item.mime, name: item.name, caption, source: 'Workflow' });
        if (!sent || sent.status === 'failed') throw new Error(sent?.error || 'WhatsApp desconectado');
      } catch (e) {
        await notify(loc, `⚠️ Material “${key}” não saiu para ${who(contact)}: ${(e as Error).message}`);
      }
    };

    const stop = (loc: string, contactId: string, reason: string) => db.run(`UPDATE funil_leads SET status = 'stopped', reason = ?, next_at = NULL WHERE location_id = ? AND contact_id = ?`, reason.slice(0, 200), loc, contactId);

    /** Próximo passo que se aplica, a partir de `from`. */
    const following = (loc: string, contactId: string, start: Date, from: number): { index: number; due: Date } | null => {
      // Classe C com SDR ligado: a IA conversa primeiro, sem aviso de ligação nem "tentei te ligar".
      const aiFirst = sdrOn(loc) && !!getContact(app, loc, contactId)?.tags?.includes('classe-C');
      for (let i = from; i < STEPS.length; i++) {
        if (aiFirst && (STEPS[i].call || STEPS[i].afterCall)) continue;
        if (STEPS[i].emailOnly && !(emailOn(loc) && getContact(app, loc, contactId)?.email)) continue;
        // Mensagem apagada na tela (e sem mídia) não existe.
        if (!STEPS[i].call && !STEPS[i].media && !textOf(loc, stepKey(STEPS[i]))) continue;
        const due = dueAt(STEPS[i], start, tzOf(loc));
        if (due) return { index: i, due };
      }
      return null;
    };

    /** Começa a cadência. Quem já está em cadência ou é cliente não recomeça. */
    const start = async (loc: string, contactId: string, opts: { classe?: string } = {}): Promise<'started' | 'skipped'> => {
      const contact = getContact(app, loc, contactId);
      if (!cadenceOn(loc) || !contact || contact.dnd || !contact.phone) return 'skipped';
      const cur = db.get('SELECT status FROM funil_leads WHERE location_id = ? AND contact_id = ?', loc, contactId);
      if (cur?.status === 'active' || (contact.tags ?? []).includes('cliente')) {
        await notify(loc, `🔁 ${who(contact)} entrou de novo, mas já é cliente ou está em cadência. Não reiniciei.`);
        return 'skipped';
      }
      const p = pipeline(loc);
      let opp = db.get(`SELECT * FROM opportunities WHERE location_id = ? AND contact_id = ? AND pipeline_id = ? AND status = 'open'`, loc, contactId, p.id);
      if (!opp) opp = createOpportunity(app, loc, { pipeline_id: p.id, contact_id: contactId, source: 'funil' });
      else move(loc, opp.id, 'Novo lead');
      const startedAt = new Date();
      const first = following(loc, contactId, startedAt, 0)!;
      db.run(
        `INSERT INTO funil_leads (location_id, contact_id, opportunity_id, kind, started_at, step, next_at, status, reason) VALUES (?, ?, ?, 'cadencia', ?, ?, ?, 'active', '')
         ON CONFLICT(location_id, contact_id) DO UPDATE SET opportunity_id = excluded.opportunity_id, kind = 'cadencia', started_at = excluded.started_at, step = excluded.step, next_at = excluded.next_at, status = 'active', reason = ''`,
        loc, contactId, opp.id, startedAt.toISOString(), first.index, first.due.toISOString(),
      );
      logActivity(app, loc, contactId, 'funil.start', 'Entrou na cadência do funil Fôlego');
      const aiFirst = sdrOn(loc) && opts.classe === 'C';
      await notify(loc, `🟢 Lead novo${opts.classe ? ` (classe ${opts.classe})` : ''}: ${who(contact)}. ${aiFirst ? 'A IA conversa primeiro.' : 'Ligar em até 15 min.'}`);
      if (sdrOn(loc)) app.services.waAiOn?.(loc, contactId);
      for (const key of aiFirst ? ['confirmation', 'opening'] : ['confirmation']) {
        const text = message(loc, key, contact);
        if (text) await sendText(loc, contact, text);
      }
      return 'started';
    };

    const runStep = async (loc: string, contact: any, step: Step, oppId: string) => {
      move(loc, oppId, step.stage);
      if (step.call) await notify(loc, `📞 Ligar agora: ${who(contact)} (dia ${step.day})`);
      else if (step.emailOnly) {
        // A mensagem diz “mandei no seu e-mail”: só vai se o e-mail realmente saiu.
        if (await app.services.funilEmail(loc, contact.id, 'email_d4')) {
          const text = message(loc, stepKey(step), contact);
          if (text) await sendText(loc, contact, text);
        }
      } else if (step.media) await sendMedia(loc, contact, step.media, message(loc, stepKey(step), contact));
      else {
        const text = message(loc, stepKey(step), contact);
        if (text) await sendText(loc, contact, text);
      }
    };

    const lastMessage = (loc: string, contactId: string) =>
      db.get(`SELECT direction, created_at FROM messages WHERE location_id = ? AND contact_id = ? AND channel = 'whatsapp' ORDER BY created_at DESC LIMIT 1`, loc, contactId);

    let running = false;
    const tick = async (at: Date = new Date()) => {
      if (running) return;
      running = true;
      try {
        const rows = db.all(`SELECT * FROM funil_leads WHERE status = 'active' AND next_at <= ? ORDER BY next_at LIMIT 100`, at.toISOString());
        for (const r of rows) {
          const loc = r.location_id;
          if (!cadenceOn(loc)) continue;
          const contact = getContact(app, loc, r.contact_id);
          if (!contact || contact.dnd) {
            stop(loc, r.contact_id, 'Não perturbe');
            continue;
          }
          const later = (when: string) => db.run('UPDATE funil_leads SET next_at = ? WHERE location_id = ? AND contact_id = ?', when, loc, r.contact_id);

          if (r.kind === 'sumiu') {
            // Enquanto a última mensagem é do lead, a bola está com o usuário: não conta como sumiço.
            const last = lastMessage(loc, r.contact_id);
            if (!last || last.direction === 'in') {
              later(new Date(at.getTime() + 3_600_000).toISOString());
              continue;
            }
            const due = new Date(new Date(r.started_at).getTime() + GHOST_DAYS[r.step] * 86_400_000);
            if (due > at) {
              later(due.toISOString());
              continue;
            }
            await notify(loc, `👻 ${who(contact)} respondeu e sumiu (${GHOST_DAYS[r.step]} dias). Vale um toque seu.`);
            const n = r.step + 1;
            if (n >= GHOST_DAYS.length) stop(loc, r.contact_id, 'Fim da sequência de retomada');
            else db.run('UPDATE funil_leads SET step = ?, next_at = ? WHERE location_id = ? AND contact_id = ?', n, new Date(new Date(r.started_at).getTime() + GHOST_DAYS[n] * 86_400_000).toISOString(), loc, r.contact_id);
            continue;
          }

          const step = STEPS[r.step];
          if (!step.call) {
            const gate = app.services.funilGate(loc);
            if (!gate.ok) {
              later(gate.until);
              continue;
            }
          }
          await runStep(loc, contact, step, r.opportunity_id);
          const next = following(loc, r.contact_id, new Date(r.started_at), r.step + 1);
          if (next) db.run('UPDATE funil_leads SET step = ?, next_at = ? WHERE location_id = ? AND contact_id = ?', next.index, next.due.toISOString(), loc, r.contact_id);
          else {
            stop(loc, r.contact_id, 'Cadência completa sem resposta');
            move(loc, r.opportunity_id, 'Sem resposta');
          }
        }
      } finally {
        running = false;
      }
    };
    app.services.funilTick = tick;
    app.services.funilStageName = stageName;
    registerEmail(app, {
      on: emailOn,
      text: textOf,
      vars: (loc) => ({ atendente: atendenteOf(loc), minha_empresa: nameOf(loc) }),
      notify,
      who,
    });
    const meetingOn = (loc: string) => cadenceOn(loc) && read(loc).meeting_on;
    registerReuniao(app, {
      on: meetingOn,
      groupOn: (loc) => meetingOn(loc) && read(loc).group_on,
      calendarId: (loc) => read(loc).calendar_id,
      text: textOf,
      who,
      notify,
      send: async (loc, contact, text) => (text ? sendText(loc, contact, text) : undefined),
      sendMedia: async (loc, contact, key, caption) => (read(loc).media[key] ? sendMedia(loc, contact, key, caption) : caption ? sendText(loc, contact, caption) : undefined),
      gate: (loc) => app.services.funilGate(loc),
      numberId: numberFor,
      notifyPhone: (loc) => read(loc).notify_phone,
      tz: tzOf,
      company: nameOf,
      atendente: atendenteOf,
      move,
      email: (loc, contactId, key, extra) => app.services.funilEmail(loc, contactId, key, extra),
      oppOf: (loc, contactId) => db.get(`SELECT * FROM opportunities WHERE location_id = ? AND contact_id = ? AND pipeline_id = ? ORDER BY created_at DESC`, loc, contactId, pipeline(loc).id),
    });
    app.onTick(() => app.services.funilReuniaoTick());
    app.services.funilStart = start;
    app.onTick(() => tick());

    app.events.on('contact.tag_added', (e) => {
      if (e.data.tag === START_TAG && cadenceOn(e.locationId)) start(e.locationId, e.data.contactId).catch((err) => console.error('[funil]', err));
    });

    // Qualquer resposta para a cadência, move para "Respondeu" e avisa. A partir daí vale o "respondeu e sumiu".
    app.events.on('message.inbound', (e) => {
      const m = e.data.message;
      if (m?.channel !== 'whatsapp' || m.direction !== 'in' || !cadenceOn(e.locationId)) return;
      const loc = e.locationId;
      app.services.funilReuniaoReply?.(loc, m.contact_id, String(m.body));
      const r = db.get('SELECT * FROM funil_leads WHERE location_id = ? AND contact_id = ?', loc, m.contact_id);
      if (!r || r.status !== 'active') return;
      const contact = getContact(app, loc, m.contact_id);
      if (!contact) return;
      const first = r.kind === 'cadencia';
      if (contact.dnd) stop(loc, m.contact_id, 'Pediu para parar');
      else db.run(`UPDATE funil_leads SET kind = 'sumiu', step = 0, started_at = ?, next_at = ? WHERE location_id = ? AND contact_id = ?`, m.created_at, new Date(Date.parse(m.created_at) + 86_400_000).toISOString(), loc, m.contact_id);
      if (first) {
        move(loc, r.opportunity_id, 'Respondeu');
        notify(loc, `💬 ${who(contact)} respondeu: “${String(m.body).slice(0, 200)}”`);
      }
    });

    // Com a cadência desligada, a IA ainda sai da conversa quando o card passa da reunião.
    const SDR_OFF_STAGES = ['Reunião realizada', 'Proposta', 'Negociação', 'Ganho', 'Perdido'];
    app.events.on('opportunity.stage_changed', (e) => {
      const opp = e.data.opportunity;
      if (!opp || cadenceOn(e.locationId) || !sdrOn(e.locationId)) return;
      const name = stageName(e.locationId, opp);
      if (SDR_OFF_STAGES.includes(name)) app.services.waAiOff?.(e.locationId, opp.contact_id, `Card movido para ${name}`);
    });

    // Você mover o card (agendou, sem interesse, perdido…) encerra as mensagens.
    app.events.on('opportunity.stage_changed', (e) => {
      const opp = e.data.opportunity;
      if (!opp || !cadenceOn(e.locationId) || !STOP_STAGES.includes(stageName(e.locationId, opp))) return;
      const name = stageName(e.locationId, opp);
      if (name === 'Reunião agendada' && meetingOn(e.locationId) && !db.get(`SELECT 1 FROM appointments WHERE location_id = ? AND contact_id = ? AND status = 'confirmed' AND start_at > ?`, e.locationId, opp.contact_id, new Date().toISOString())) {
        const c = getContact(app, e.locationId, opp.contact_id);
        if (c) notify(e.locationId, `📌 ${who(c)} está em Reunião agendada, mas não há horário na Agenda. Marque lá para eu mandar convite e lembretes.`);
      }
      stop(e.locationId, opp.contact_id, `Card movido para ${name}`);
      if (name === 'Sem resposta') app.services.funilNutriStart?.(e.locationId, opp.contact_id);
      if (['Reunião realizada', 'Proposta', 'Negociação', 'Ganho', 'Perdido'].includes(name)) app.services.waAiOff?.(e.locationId, opp.contact_id, `Card movido para ${name}`);
    });
    app.events.on('appointment.booked', (e) => {
      const loc = e.locationId;
      const { contactId, appointment } = e.data;
      if (!contactId || !flagOn(loc)) return;
      // O card anda com ou sem a cadência por código; parar mensagens e avisar continuam sendo dela.
      const cadence = cadenceOn(loc);
      if (cadence) stop(loc, contactId, 'Reunião marcada');
      const contact = getContact(app, loc, contactId);
      if (!contact) return;
      const p = pipeline(loc);
      let opp = db.get(`SELECT * FROM opportunities WHERE location_id = ? AND contact_id = ? AND pipeline_id = ? AND status = 'open'`, loc, contactId, p.id);
      if (!opp && appointment?.source === 'KI-Buchung') opp = createOpportunity(app, loc, { pipeline_id: p.id, contact_id: contactId, source: 'funil' });
      if (!opp) return;
      move(loc, opp.id, 'Reunião agendada');
      if (cadence) notify(loc, `📅 Reunião marcada: ${who(contact)} – ${dataBr(appointment.start_at, tzOf(loc))}`);
    });
    // A IA passou a conversa: avisa no seu WhatsApp.
    app.events.on('ai.handoff', (e) => {
      const contact = e.data.contactId && (cadenceOn(e.locationId) || sdrOn(e.locationId)) ? getContact(app, e.locationId, e.data.contactId) : undefined;
      if (contact) notify(e.locationId, `🙋 A IA passou a conversa para você: ${who(contact)}. Motivo: ${e.data.reason}`);
    });

    // --- quiz da landing page ---------------------------------------------------------------
    const hits = new Map<string, number[]>();
    const limited = (ip: string) => {
      const at = Date.now();
      const list = (hits.get(ip) ?? []).filter((t) => at - t < 3_600_000);
      list.push(at);
      hits.set(ip, list);
      return list.length > 10;
    };
    const locationOf = (locId: string) => {
      const loc = app.location(locId);
      if (!loc || !cadenceOn(locId)) throw new HttpError(404, 'Página não encontrada');
      return loc;
    };
    router.get('/q/folego/:loc', 'public', (ctx) => {
      locationOf(ctx.params.loc);
      return html(quizPage(ctx.params.loc, read(ctx.params.loc).pixel_id));
    });
    router.post('/api/public/folego-quiz/:loc', 'public', async (ctx) => {
      const loc = ctx.params.loc;
      locationOf(loc);
      if (limited(ctx.ip)) throw new HttpError(429, 'Muitas tentativas, tente mais tarde');
      const b = ctx.body ?? {};
      if (b._hp) return { ok: true, fits: false };
      const nicho = b.nicho === 'metalurgica' ? 'metalurgica' : 'serralheria';
      const faixa = FAIXAS[nicho][Number(b.faturamento)];
      if (!faixa || !['dono', 'socio', 'filho', 'gerente', 'funcionario'].includes(b.cargo) || !['so', '2a4', '5a9', '10'].includes(b.equipe)) throw bad('Responda todas as perguntas.');
      const name = str(b.nome, 'Nome', { required: true, max: 80 });
      const phone = phoneBr(String(b.whatsapp ?? ''));
      if (phone.length < 12) throw bad('Informe o WhatsApp com DDD.');
      const classe = classify({ cargo: b.cargo as Cargo, faturamento: faixa[0], equipe: b.equipe as Equipe }, CORTE[nicho]);
      const [first, ...rest] = name.split(/\s+/);
      const digits = (v: string) => v.replace(/\D/g, '').slice(-8);
      // Mesmo telefone = mesmo contato, ainda que o formato gravado seja outro.
      const same = db.all(`SELECT id, phone FROM contacts WHERE location_id = ? AND phone != ''`, loc).find((c) => phoneBr(String(c.phone)) === phone && digits(String(c.phone)) === digits(phone));
      const campanha = String(b.utm_campaign ?? '').trim().slice(0, 60);
      const { contact } = upsertContact(
        app,
        loc,
        { ...(same ? { id: same.id } : {}), first_name: first, last_name: rest.join(' '), phone, email: String(b.email ?? '').trim().slice(0, 160), company: String(b.empresa ?? '').trim().slice(0, 120), custom: { quiz_cargo: b.cargo, quiz_faturamento: faixa[1], quiz_equipe: b.equipe } },
        { source: 'quiz', publicInput: true, tags: [`nicho-${nicho}`, 'origem-quiz', `classe-${classe}`, ...(campanha ? [`campanha-${campanha}`] : [])] },
      );
      if (classe === 'D') {
        const p = pipeline(loc);
        if (!db.get(`SELECT 1 FROM opportunities WHERE location_id = ? AND contact_id = ? AND pipeline_id = ?`, loc, contact.id, p.id)) createOpportunity(app, loc, { pipeline_id: p.id, contact_id: contact.id, source: 'quiz' });
        await notify(loc, `📋 Lead classe D (Plano Start, sem ligação): ${who(contact)}`);
      } else await start(loc, contact.id, { classe });
      return { ok: true, fits: classe !== 'D' };
    });

    router.get('/api/folego-funil', 'location', (ctx) => ({
      available: flagOn(ctx.locationId),
      settings: read(ctx.locationId),
      numbers: db.all('SELECT id, label, phone, status FROM evo_numbers WHERE location_id = ? ORDER BY created_at', ctx.locationId),
      library: db.all('SELECT id, label, name FROM evo_library WHERE location_id = ? ORDER BY created_at DESC', ctx.locationId),
      email_ready: emailReady(ctx.locationId),
      meet_ready: !!db.get(`SELECT 1 FROM oauth_connections WHERE purpose = 'calendar' AND provider = 'google' AND status = 'ok'`),
      calendars: bookableCalendars(app, ctx.locationId).map((c) => ({ id: c.id, name: c.name })),
      // A página do quiz é da Fôlego (nichos e marca): só aparece para ela.
      is_folego: isFolego(nameOf(ctx.locationId)),
      defaults: { atendente: defaultAtendente(nameOf(ctx.locationId)), instructions: defaultInstructions(nameOf(ctx.locationId)), texts: defaultTexts(nameOf(ctx.locationId)) },
      steps: MESSAGE_STEPS.map((st) => ({ key: stepKey(st), day: st.day, at: st.at ?? '', after: st.after ?? 0, media: st.media ?? '' })),
      quiz_url: `/q/folego/${ctx.locationId}`,
    }));
    router.put('/api/folego-funil/settings', 'location', (ctx) => {
      if (!flagOn(ctx.locationId)) throw bad('Funil da Fôlego desligado nesta subconta (flag “folego_funil”).');
      const next = clampSettings(ctx.body ?? {}, read(ctx.locationId));
      const def = defaultTexts(nameOf(ctx.locationId));
      next.texts = Object.fromEntries(Object.entries(next.texts).filter(([k, v]) => v !== def[k]));
      if (next.calendar_id && !db.get('SELECT 1 FROM calendars WHERE id = ? AND location_id = ?', next.calendar_id, ctx.locationId)) throw bad('Calendário não encontrado.');
      if (next.auto_number_id && !db.get('SELECT 1 FROM evo_numbers WHERE id = ? AND location_id = ?', next.auto_number_id, ctx.locationId)) throw bad('Número não encontrado.');
      db.run(`INSERT INTO funil_settings (location_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(location_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`, ctx.locationId, JSON.stringify(next), now());
      if (next.cadence_on) pipeline(ctx.locationId);
      return { settings: next };
    });
  },
};
