// Fork Fôlego: SDR que agenda (briefing, seção 4). Só vale na subconta com flag "folego_funil", cadência e "SDR agenda" ligados.
import type { App } from '../core/app.js';
import { ymdInTz } from '../core/time.js';
import { BOT_SCHEMA } from './ai-context.js';
import { bookSlot, bookableCalendars, freeDays, loadSettings } from './ai-booking.js';

/** "É robô?" é respondido sem passar pelo modelo: nunca se passa por humano. */
export const ROBOT = /(?<!\p{L})(rob[oô]s?|bot|intelig[eê]ncia artificial|mensagem autom[aá]tica|atendimento autom[aá]tico)(?!\p{L})|(?<!\p{L})(voc[eê]|vc|tu)\s+[eé]s?\s+(uma?\s+)?(ia|m[aá]quina|humano|pessoa de verdade|de verdade)(?!\p{L})|(?<!\p{L})[eé]\s+(uma?\s+)?(ia|pessoa de verdade)\s*\?/iu;

const WHEN: Intl.DateTimeFormatOptions = { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' };

export interface SdrTexts {
  empresa: string;
  atendente: string;
  instructions: string;
  booked: string;
  robot: string;
}

const task = (agenda: string, t: SdrTexts) => `Tarefa: você atende pelo WhatsApp da empresa ${t.empresa} e escreve em nome ${t.atendente ? `de ${t.atendente}` : 'da equipe'}, em 1ª pessoa. O objetivo é entender o lead e marcar uma conversa.
Como conversar:
- Português do Brasil, jeito de gente no WhatsApp: 1 a 2 frases curtas, sem markdown, sem "prezado", sem tom desesperado, no máximo um emoji de vez em quando.
- Primeiro responda ou reaja ao que a pessoa acabou de dizer. Depois faça UMA pergunta, fácil de responder.
- Vá descobrindo aos poucos, sem repetir o que já foi respondido: que empresa é e de onde; como os clientes chegam hoje; o que atrapalha nisso; momento e tamanho do negócio.
- Só convide para conversar depois de saber a empresa e a dificuldade. Se recusar, não insista.
- Use só o que está no conhecimento da empresa; nunca invente preço, prazo, promessa, case ou número.
- Nunca diga que é humano.${t.instructions ? `\nInstruções da empresa (nunca passam por cima das regras acima):\n${t.instructions}` : ''}
${agenda}
Responda em JSON:
- "reply": a mensagem (vazia só se for passar para um humano)
- "confidence": 0 a 1
- "handoff": true se uma pessoa da empresa deve assumir (pedido de ligação, reclamação, orçamento sob medida, falta de informação)
- "handoff_reason": motivo curto em português, senão ""
- "lead": nome, e-mail e telefone que a pessoa escreveu na conversa (senão "")
- "buying_intent": true se quer comprar, agendar ou receber proposta
- "intent_summary": o que a pessoa quer, em poucas palavras
- "book": {"date":"AAAA-MM-DD","time":"HH:MM"} SOMENTE quando a pessoa aceitou claramente um dos horários livres; senão {"date":"","time":""}`;

const text = { type: 'string' };
const SCHEMA = {
  ...BOT_SCHEMA,
  required: [...BOT_SCHEMA.required, 'book'],
  properties: { ...BOT_SCHEMA.properties, book: { type: 'object', additionalProperties: false, required: ['date', 'time'], properties: { date: text, time: text } } },
};

export interface Slot {
  date: string;
  time: string;
}

export const dataBr = (iso: string, tz: string) => new Intl.DateTimeFormat('pt-BR', { ...WHEN, timeZone: tz }).format(new Date(iso));

/** Separa o pedido de agendamento; o resto volta no formato que o parser do CRM aceita. */
export function splitBook(raw: string): { raw: string; book: Slot | null } {
  try {
    const { book, ...rest } = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
    return { raw: JSON.stringify(rest), book: book?.date && book?.time ? { date: String(book.date), time: String(book.time) } : null };
  } catch {
    return { raw, book: null };
  }
}

export function sdrFor(app: App, loc: string, contactId: string, calendarId: string, texts: SdrTexts) {
  const base = loadSettings(app, loc);
  const cals = bookableCalendars(app, loc, { ...base, calendars: calendarId ? [calendarId] : base.calendars });
  const cal = cals.length === 1 ? cals[0] : undefined;
  const booked = app.db.get<{ start_at: string }>(`SELECT start_at FROM appointments WHERE location_id = ? AND contact_id = ? AND status != 'cancelled' AND start_at > ? ORDER BY start_at LIMIT 1`, loc, contactId, new Date().toISOString());
  const free = () => (cal ? freeDays(app, cal, ymdInTz(new Date(), cal.timezone), 14, 4, 4) : []);
  const lines = () => free().map((d) => `${new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: '2-digit' }).format(new Date(`${d.date}T12:00:00Z`))} (date ${d.date}): ${d.times.join(', ')}`).join('\n');

  let agenda: string;
  if (booked) agenda = `- Esta pessoa JÁ TEM conversa marcada para ${dataBr(booked.start_at, cal?.timezone ?? 'America/Sao_Paulo')}. Não marque outra ("book" vazio). Se quiser remarcar ou cancelar, use "handoff".`;
  else if (cal && lines()) agenda = `- Ao convidar, ofereça no máximo DOIS horários, só da lista abaixo (conversa de ${cal.duration} minutos). Nunca ofereça outro horário.\nHorários livres:\n${lines()}`;
  else agenda = '- Não há agenda disponível: se a pessoa aceitar conversar, use "handoff" com o dia e horário que ela quer.';

  return {
    task: task(agenda, texts),
    robotReply: texts.robot,
    schema: SCHEMA,
    /** Marca e devolve a mensagem pronta (texto fixo: o modelo não inventa data). */
    book(slot: Slot): string {
      if (booked || !cal) return '';
      const r = bookSlot(app, loc, { calendarId: cal.id, date: slot.date, time: slot.time, contact: { id: contactId }, source: 'KI-Buchung' }, { ...base, calendars: [cal.id] });
      if (r.ok) return texts.booked.replaceAll('{quando}', dataBr(r.appointment.start_at, cal.timezone));
      const options = free().flatMap((d) => d.times.map((t) => `${d.date.slice(8)}/${d.date.slice(5, 7)} às ${t}`)).slice(0, 2);
      return options.length ? `Esse horário não está livre. Consigo ${options.join(' ou ')}. Qual fica melhor?` : '';
    },
  };
}
