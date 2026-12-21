// Fork Fôlego: funil comercial e cadência aprovada (briefing, seção 3b). Regras puras (etapas, textos, horários, classe).
import { weekdayKey, ymdInTz, zonedToUtc } from '../core/time.js';

export const PIPELINE_NAME = 'Funil Fôlego';
export const STAGES = ['Novo lead', 'Follow 1', 'Follow 2', 'Follow 3', 'Follow final', 'Respondeu', 'Reunião agendada', 'Reunião realizada', 'Proposta', 'Negociação', 'Ganho', 'Nutrição', 'Sem resposta', 'Perdido'];
/** Mover o card para uma destas etapas encerra a cadência. */
export const STOP_STAGES = ['Reunião agendada', 'Reunião realizada', 'Proposta', 'Negociação', 'Ganho', 'Nutrição', 'Sem resposta', 'Perdido'];
export const START_TAG = 'cadencia-folego';

export type MediaKey = 'mariana' | 'print' | 'suprindo' | 'audio1' | 'audio2' | 'noshow';
export interface Step {
  day: number;
  /** 'HH:MM' no fuso da subconta; vazio = minutos depois da entrada (`after`). */
  at?: string;
  after?: number;
  stage: string;
  /** Aviso no WhatsApp do usuário para ligar. */
  call?: boolean;
  text?: string;
  media?: MediaKey;
  /** Só faz sentido se o lead entrou durante o dia. */
  daytimeOnly?: boolean;
  /** Fala da ligação: não sai quando a IA conversa primeiro (classe C). */
  afterCall?: boolean;
  /** Só com e-mail de verdade ligado (senão a mensagem mentiria). */
  emailOnly?: boolean;
}

export const CONFIRMATION = 'Olá, {nome}! Sou o Estevam, executivo comercial da Fôlego. Recebi o seu cadastro, deu tudo certo!';

/** Primeira pergunta da IA para classe C. */
export const AI_OPENING = 'Me conta uma coisa, {nome}: o que vocês fabricam aí e de que cidade são?';

export const STEPS: Step[] = [
  { day: 0, after: 0, stage: 'Novo lead', call: true },
  { day: 0, after: 30, afterCall: true, stage: 'Follow 1', text: 'Tentei te ligar agora há pouco e não consegui. Melhor hoje à tarde ou amanhã de manhã?' },
  { day: 0, after: 180, stage: 'Follow 1', call: true },
  { day: 0, at: '19:30', stage: 'Follow 1', daytimeOnly: true, text: 'Salva esse número aí, é o da Fôlego. Qualquer coisa me chama por ele.' },
  { day: 1, at: '08:30', stage: 'Follow 1', call: true },
  { day: 1, at: '09:00', stage: 'Follow 1', text: 'Bom dia {nome}. Hoje a maior parte dos orçamentos de vocês vem de indicação ou da internet?' },
  { day: 1, at: '17:00', stage: 'Follow 1', media: 'mariana', text: '{nome}, olha o que a Mariana, da M3, falou depois de alguns meses com a gente.' },
  { day: 1, at: '17:02', stage: 'Follow 1', text: 'Foi assim que ela parou de depender só de indicação. Hoje a maior parte dos orçamentos de vocês vem de onde? Nosso Instagram: instagram.com/folegomarketing' },
  { day: 2, at: '10:00', stage: 'Follow 2', media: 'audio1' },
  { day: 2, at: '18:00', stage: 'Follow 2', text: 'Prefere que a gente fale por aqui mesmo ou por ligação?' },
  { day: 3, at: '08:30', stage: 'Follow 2', call: true },
  { day: 3, at: '09:00', stage: 'Follow 2', text: 'Bom dia. Ainda faz sentido pra {empresa} trazer mais orçamento ou você já resolveu isso?' },
  { day: 3, at: '15:00', stage: 'Follow 2', media: 'print', text: '{nome}, esse é o retorno que um cliente nosso de metalúrgica me mandou: R$189 mil fechados no mês em orçamentos que vieram da gente.' },
  { day: 4, at: '10:00', stage: 'Follow 3', emailOnly: true, text: '{nome}, mandei no seu e-mail uns números do mercado. Dá uma olhada quando puder.' },
  { day: 5, at: '17:00', stage: 'Follow 3', media: 'suprindo', text: '{nome}, não quero te encher, mas esse é um cliente nosso, a Suprindo Soldas. Já no primeiro mês perceberam mais contatos. Se fizer sentido, a gente conversa.' },
  { day: 5, at: '19:00', stage: 'Follow 3', media: 'audio2' },
  { day: 6, at: '08:30', stage: 'Follow 3', call: true },
  { day: 6, at: '09:00', stage: 'Follow 3', text: '{nome}, quem cuida do comercial aí, é você mesmo ou tem alguém?' },
  { day: 6, at: '16:00', stage: 'Follow 3', text: 'Se eu te mostrar como dá pra pegar orçamento todo mês sem depender de indicação, te interessa ver?' },
  { day: 8, at: '08:30', stage: 'Follow final', call: true },
  { day: 8, at: '10:00', stage: 'Follow final', text: 'Ainda faz sentido a gente conversar? Pode falar que não, sem problema.' },
  { day: 10, at: '10:00', stage: 'Follow final', text: 'Vou parar de te chamar por aqui pra não incomodar. Se mais pra frente fizer sentido, é só me chamar. Sucesso aí com a {empresa}.' },
];

/** "Respondeu e sumiu": dias depois da última resposta. Textos ainda não escritos: o sistema avisa o usuário. */
export const GHOST_DAYS = [1, 2, 4, 7];

export const fillText = (t: string, c: { first_name?: string; company?: string }, extra: Record<string, string | undefined> = {}) =>
  Object.entries(extra)
    .filter(([k]) => !['atendente', 'minha_empresa', 'quando'].includes(k))
    .reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v ?? ''), t)
    .replaceAll('{atendente}', extra.atendente || 'a equipe').replaceAll('{minha_empresa}', extra.minha_empresa || '').replaceAll('{quando}', extra.quando || '').replaceAll('{nome}', c.first_name || '').replaceAll('{empresa}', c.company || 'sua empresa').replace(/^, /, '').replace(' ,', ',');

const localHour = (d: Date, tz: string) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(d));
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const atLocal = (ymd: string, hm: string, tz: string) => new Date(zonedToUtc(ymd, hm, tz));

/** Entrou de noite (19h em diante): o dia 0 das ligações é o dia seguinte. */
export const isLate = (start: Date, tz: string) => localHour(start, tz) >= 19;

/** Quando o passo vence. Ligação em fim de semana vai para segunda 8h30. null = passo não se aplica. */
export function dueAt(step: Step, start: Date, tz: string): Date | null {
  const late = isLate(start, tz);
  if (step.daytimeOnly && late) return null;
  const first = addDays(ymdInTz(start, tz), late ? 1 : 0);
  let due: Date;
  if (step.at) due = atLocal(addDays(first, step.day), step.at, tz);
  else {
    const base = late ? atLocal(first, '08:30', tz) : start;
    due = new Date(base.getTime() + (step.after ?? 0) * 60_000);
  }
  if (step.call) {
    let ymd = ymdInTz(due, tz);
    const wd = () => weekdayKey(ymd);
    if (wd() === 'sun' || (wd() === 'sat' && localHour(due, tz) >= 12)) {
      while (wd() === 'sat' || wd() === 'sun') ymd = addDays(ymd, 1);
      due = atLocal(ymd, '08:30', tz);
    }
  }
  return due;
}

export type Cargo = 'dono' | 'socio' | 'filho' | 'gerente' | 'funcionario';
export type Equipe = 'so' | '2a4' | '5a9' | '10';
/** A/B: o usuário liga. C: a IA conversa primeiro. D: Plano Start, sem ligação. Faturamento = piso mensal da faixa. */
export function classify(q: { cargo: Cargo; faturamento: number; equipe: Equipe }, corte: number): 'A' | 'B' | 'C' | 'D' {
  if (q.cargo === 'funcionario' || q.equipe === 'so' || q.faturamento < corte) return 'D';
  if (q.cargo === 'gerente' || q.faturamento === corte) return 'C';
  return q.equipe === '5a9' || q.equipe === '10' ? 'A' : 'B';
}

export const FAIXAS: Record<'serralheria' | 'metalurgica', [number, string][]> = {
  serralheria: [[0, 'Até R$ 30 mil'], [30000, 'De R$ 30 a 60 mil'], [60000, 'De R$ 60 a 150 mil'], [150000, 'Acima de R$ 150 mil']],
  metalurgica: [[0, 'Até R$ 100 mil'], [100000, 'De R$ 100 a 200 mil'], [200000, 'De R$ 200 a 500 mil'], [500000, 'Acima de R$ 500 mil']],
};
export const CORTE = { serralheria: 30000, metalurgica: 100000 } as const;

// --- textos editáveis na tela (por subconta) ----------------------------------------------------
/** Chave estável de uma mensagem da cadência: dia + horário (ou minutos depois da entrada). */
export const stepKey = (s: Step) => `d${s.day}-${s.at ?? s.after ?? 0}`;
export const MESSAGE_STEPS = STEPS.filter((s) => !s.call);
export const ROBOT_REPLY = 'Sou um assistente automático da {minha_empresa}, sim. Já chamei {atendente} para continuar a conversa com você.';

/** Mensagens depois de marcar a reunião: iguais para todas as subcontas (só mudam as variáveis). */
export const MEETING_TEXTS: Record<string, string> = {
  invite: '{nome}, nossa conversa está marcada para {quando}.\nA sala é esta: {link}\nQuem decide sobre esse assunto na {empresa} precisa estar junto, combinado? Qualquer imprevisto me avisa por aqui.',
  groupmsg: 'Criei um grupo no WhatsApp com a gente para facilitar o dia da conversa: {grupo}',
  moved: '{nome}, remarquei a nossa conversa para {quando}.\nA sala continua esta: {link}',
  eve: 'Boa tarde, {nome}! Amanhã às {hora} é a nossa conversa. Você confirma que consegue? Responde aqui com um sim.',
  morning: 'Bom dia, {nome}! Hoje às {hora} a gente se encontra.\nA sala: {link}',
  h1: '{nome}, daqui a 1 hora é a nossa conversa.\nA sala: {link}',
  g10: 'Pessoal, em 10 minutos a gente começa.\n{link}',
  group_name: '{minha_empresa} + {empresa}',
  group_welcome: 'Oi! Esse grupo é para a nossa conversa de {quando}.\n{link}',
  noshow1: '{nome}, estou na sala te esperando. Aconteceu alguma coisa? Se preferir, a gente remarca agora.\n{link}',
  noshow2: '{nome}, sem problema, acontece. Consigo remarcar para {opcoes}. Qual fica melhor?\nSe nenhum servir, me diz um dia e horário que funcione.',
  noshow3: '{nome}, vou deixar esse áudio, é rápido. Se ainda fizer sentido, é só me chamar que a gente remarca.',
};

const SIGNATURE = '{atendente}\n{minha_empresa}';

/** Neutros: servem para qualquer subconta (só trocam as variáveis). */
export const EMAIL_TEXTS: Record<string, string> = {
  email_invite_subject: 'Nossa conversa: {quando}',
  email_invite: `{nome}, nossa conversa está marcada para {quando}.\n\nA sala: {link}\n\nQuem decide sobre esse assunto na {empresa} precisa estar junto, combinado? Qualquer imprevisto, responda este e-mail.\n\n${SIGNATURE}`,
  email_moved_subject: 'Nova data da nossa conversa: {quando}',
  email_moved: `{nome}, remarquei a nossa conversa para {quando}.\n\nA sala continua esta: {link}\n\n${SIGNATURE}`,
};

/** Só a Fôlego: falam do que a Fôlego faz. Nas outras subcontas ficam em branco até a empresa escrever o seu. */
export const EMAIL_FOLEGO: Record<string, string> = {
  email_d4_subject: 'Uma ideia para a {empresa}',
  email_d4: `{nome}, tudo bem?\n\nTe chamei pelo WhatsApp e deixo aqui também, caso seja mais cômodo: a Fôlego ajuda empresas como a {empresa} a receber orçamentos todo mês sem depender só de indicação.\n\nSe fizer sentido conversar uns 20 minutos, é só responder este e-mail.\n\n${SIGNATURE}`,
  email_nutri1_subject: '{nome}, uma pergunta rápida',
  email_nutri1: `{nome}, passando só para saber: ainda faz sentido para a {empresa} ter mais orçamentos chegando todo mês?\n\nSe o momento não era esse, sem problema. Responda com “depois” que eu volto a falar com você em outra hora.\n\n${SIGNATURE}`,
  email_nutri2_subject: '{nome}, como estão os orçamentos?',
  email_nutri2: `Faz um tempo que a gente não conversa, {nome}. Hoje a maior parte dos orçamentos da {empresa} vem de indicação ou da internet?\n\nSe quiser trocar uma ideia de 20 minutos, é só responder.\n\n${SIGNATURE}`,
  email_nutri3_subject: 'Última mensagem por aqui',
  email_nutri3: `{nome}, vou parar de escrever por e-mail para não lotar sua caixa. Se mais para frente fizer sentido, é só me chamar.\n\nSucesso com a {empresa}.\n\n${SIGNATURE}`,
};

export const EMAIL_BLANK: Record<string, string> = Object.fromEntries(Object.keys(EMAIL_FOLEGO).map((k) => [k, '']));
export const EMAIL_KEYS = [...Object.keys(EMAIL_TEXTS), ...Object.keys(EMAIL_FOLEGO)];
/** Dias depois de entrar em "Sem resposta" em que cada e-mail de nutrição sai. */
export const NUTRI_DAYS = [7, 37, 67];


/** Os textos aprovados da Fôlego: padrão só de quem é a Fôlego (citam nomes e casos reais). */
const FOLEGO: Record<string, string> = {
  ...MEETING_TEXTS,
  ...EMAIL_TEXTS,
  ...EMAIL_FOLEGO,
  confirmation: CONFIRMATION,
  opening: AI_OPENING,
  booked: 'Fechado! Ficou marcada nossa conversa para {quando}. Qualquer imprevisto me avisa por aqui.',
  robot: ROBOT_REPLY,
  ...Object.fromEntries(MESSAGE_STEPS.map((s) => [stepKey(s), s.text ?? ''])),
};

/** Padrão das demais subcontas: neutro, sem nome de pessoa, nicho ou caso de outro. */
const GENERIC: Record<string, string> = {
  ...MEETING_TEXTS,
  ...EMAIL_TEXTS,
  ...EMAIL_BLANK,
  ...Object.fromEntries(MESSAGE_STEPS.map((s) => [stepKey(s), ''])),
  confirmation: 'Olá, {nome}! Aqui é da {minha_empresa}. Recebi o seu cadastro, deu tudo certo!',
  opening: 'Me conta uma coisa, {nome}: o que você está procurando resolver agora?',
  booked: FOLEGO.booked,
  robot: ROBOT_REPLY,
  'd0-30': 'Tentei te ligar agora há pouco e não consegui. Melhor hoje à tarde ou amanhã de manhã?',
  'd1-09:00': 'Bom dia {nome}. Posso te fazer uma pergunta rápida sobre o que você procurou?',
  'd2-18:00': 'Prefere que a gente fale por aqui mesmo ou por ligação?',
  'd3-09:00': 'Bom dia. Esse assunto ainda faz sentido para você ou já resolveu?',
  'd8-10:00': 'Ainda faz sentido a gente conversar? Pode falar que não, sem problema.',
  'd10-10:00': 'Vou parar de te chamar por aqui para não incomodar. Se mais para frente fizer sentido, é só me chamar.',
};

export const TEXT_KEYS = Object.keys(GENERIC);
export const isFolego = (name: string) => /f[oô]lego/i.test(name);
export const defaultTexts = (name: string) => (isFolego(name) ? FOLEGO : GENERIC);
export const defaultAtendente = (name: string) => (isFolego(name) ? 'Estevam' : '');
export const defaultInstructions = (name: string) => (isFolego(name) ? 'Você é o executivo comercial da Fôlego. Não use a palavra "especialista".' : '');
