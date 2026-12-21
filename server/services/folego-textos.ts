// Fork Fôlego: mensagens automáticas ao cliente em português (agenda e avaliação), só com a função ligada.
// Troca apenas o texto padrão em alemão; o que a pessoa escreveu na tela fica como está.
import type { App } from '../core/app.js';

export const ptLigado = (app: App, locationId: string): boolean => !!app.services.folegoOn?.(locationId);

const PT: Record<string, string> = {
  // confirmação e lembrete
  'Termin bestätigt: {{calendar.name}}': 'Reunião confirmada: {{calendar.name}}',
  'Hallo {{contact.first_name|du}},\n\ndein Termin „{{calendar.name}}“ am {{appointment.start_text}} ist bestätigt.\n{{calendar.meeting_location}}\n\nTermin verwalten oder absagen: {{appointment.manage_url}}\n\nBis bald!\n{{location.name}}':
    'Olá, {{contact.first_name|tudo bem}}!\n\nSua reunião “{{calendar.name}}” está confirmada: {{appointment.start_text}}.\n{{calendar.meeting_location}}\n\nPara remarcar ou cancelar: {{appointment.manage_url}}\n\nAté lá!\n{{location.name}}',
  'Erinnerung: {{calendar.name}} am {{appointment.start_text}}': 'Lembrete: {{calendar.name}}, {{appointment.start_text}}',
  'Hallo {{contact.first_name|du}},\n\nkurze Erinnerung an deinen Termin am {{appointment.start_text}}.\n{{calendar.meeting_location}}\n\nAbsagen oder verschieben: {{appointment.manage_url}}':
    'Olá, {{contact.first_name|tudo bem}}!\n\nPassando para lembrar da sua reunião: {{appointment.start_text}}.\n{{calendar.meeting_location}}\n\nPara remarcar ou cancelar: {{appointment.manage_url}}',
  'Erinnerung: {{calendar.name}} am {{appointment.start_text}}. Absagen/verschieben: {{appointment.manage_url}} – {{location.name}}':
    'Lembrete: {{calendar.name}}, {{appointment.start_text}}. Remarcar ou cancelar: {{appointment.manage_url}} – {{location.name}}',
  // depois da reunião
  'Danke für den Termin: {{calendar.name}}': 'Obrigado pela reunião: {{calendar.name}}',
  'Hallo {{contact.first_name|du}},\n\nvielen Dank für unseren Termin „{{calendar.name}}“ am {{appointment.start_text}}. Wenn du Fragen hast, antworte einfach auf diese Nachricht.\n\n{{location.name}}':
    'Olá, {{contact.first_name|tudo bem}}!\n\nObrigado pela nossa reunião “{{calendar.name}}” ({{appointment.start_text}}). Se tiver dúvidas, é só responder esta mensagem.\n\n{{location.name}}',
  'Danke für den Termin „{{calendar.name}}“ am {{appointment.start_text}}. Bei Fragen melde dich gern. {{location.name}}':
    'Obrigado pela reunião “{{calendar.name}}” ({{appointment.start_text}}). Qualquer dúvida, é só chamar. {{location.name}}',
  // não compareceu
  'Schade, wir haben dich vermisst': 'Sentimos sua falta',
  'Hallo {{contact.first_name|du}},\n\nbei deinem Termin „{{calendar.name}}“ am {{appointment.start_text}} haben wir dich leider nicht erreicht. Hier kannst du einen neuen Termin buchen: {{appointment.booking_url}}\n\n{{location.name}}':
    'Olá, {{contact.first_name|tudo bem}}!\n\nNão conseguimos te encontrar na reunião “{{calendar.name}}” ({{appointment.start_text}}). Você pode escolher um novo horário aqui: {{appointment.booking_url}}\n\n{{location.name}}',
  'Wir haben dich beim Termin am {{appointment.start_text}} vermisst. Neuen Termin buchen: {{appointment.booking_url}} – {{location.name}}':
    'Sentimos sua falta na reunião ({{appointment.start_text}}). Escolha um novo horário: {{appointment.booking_url}} – {{location.name}}',
  // avaliação
  'Wie war es bei {{location.name}}?': 'Como foi com a {{location.name}}?',
  'Hallo {{contact.first_name|du}},\n\ndanke, dass du bei {{location.name}} warst! Wie zufrieden bist du? Deine Bewertung dauert nur 30 Sekunden:\n{{review.url}}\n\nVielen Dank!':
    'Olá, {{contact.first_name|tudo bem}}!\n\nObrigado por contar com a {{location.name}}. Como foi a sua experiência? Leva só 30 segundos para avaliar:\n{{review.url}}\n\nMuito obrigado!',
};

/** Texto padrão em alemão → português (função ligada); qualquer outro texto passa igual. */
export const emPortugues = (app: App, locationId: string, text: string): string => (ptLigado(app, locationId) ? (PT[text] ?? text) : text);

/** "seg., 21/12/2026, 17:00 (horário de Brasília)". */
export function quando(at: string, tz: string): string {
  const s = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(at));
  return `${s} (${tz === 'America/Sao_Paulo' ? 'horário de Brasília' : tz})`;
}

interface Mail {
  subject: string;
  body: string;
}

export function emailRemarcada(app: App, locationId: string, a: { calendar: string; start: string; tz: string; link?: string; manage: string }, german: Mail): Mail {
  if (!ptLigado(app, locationId)) return german;
  return { subject: `Reunião remarcada: ${a.calendar}`, body: `Olá!\n\nSua reunião passou para ${quando(a.start, a.tz)}.${a.link ? `\nLink: ${a.link}` : ''}\n\nPara remarcar ou cancelar: ${a.manage}` };
}

export function emailCancelada(app: App, locationId: string, a: { calendar: string; start: string; tz: string; book: string; porNos: boolean; motivo?: string; refund?: string }, german: Mail): Mail {
  if (!ptLigado(app, locationId)) return german;
  const inicio = a.porNos ? `Precisamos cancelar a sua reunião de ${quando(a.start, a.tz)}.` : `Sua reunião de ${quando(a.start, a.tz)} foi cancelada.`;
  const dinheiro = a.refund === 'refunded' ? '\nSeu pagamento será devolvido.' : a.refund === 'manual' ? '\nVamos falar com você sobre a devolução do pagamento.' : '';
  return { subject: `Reunião cancelada: ${a.calendar}`, body: `Olá!\n\n${inicio}${a.motivo ? `\n${a.motivo}` : ''}${dinheiro}\n\nPara marcar um novo horário: ${a.book}` };
}
