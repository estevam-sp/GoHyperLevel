// Fork Fôlego: funil comercial e cadência aprovada (briefing, seção 3b). Regras puras (etapas, textos, horários, classe).
import { weekdayKey, ymdInTz, zonedToUtc } from '../core/time.js';

export const PIPELINE_NAME = 'Funil Fôlego';
export const STAGES = ['Novo lead', 'Follow 1', 'Follow 2', 'Follow 3', 'Follow final', 'Respondeu', 'Reunião agendada', 'Reunião realizada', 'Proposta', 'Negociação', 'Ganho', 'Nutrição', 'Sem resposta', 'Perdido'];
/** Mover o card para uma destas etapas encerra a cadência. */
export const STOP_STAGES = ['Reunião agendada', 'Reunião realizada', 'Proposta', 'Negociação', 'Ganho', 'Nutrição', 'Sem resposta', 'Perdido'];
export const START_TAG = 'cadencia-folego';

export type MediaKey = 'mariana' | 'print' | 'suprindo' | 'audio1' | 'audio2';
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
  /** Só com e-mail de verdade ligado (senão a mensagem mentiria). */
  emailOnly?: boolean;
}

export const CONFIRMATION = 'Olá, {nome}! Sou o Estevam, executivo comercial da Fôlego. Recebi o seu cadastro, deu tudo certo!';

export const STEPS: Step[] = [
  { day: 0, after: 0, stage: 'Novo lead', call: true },
  { day: 0, after: 30, stage: 'Follow 1', text: 'Tentei te ligar agora há pouco e não consegui. Melhor hoje à tarde ou amanhã de manhã?' },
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

export const fillText = (t: string, c: { first_name?: string; company?: string }) =>
  t.replaceAll('{nome}', c.first_name || '').replaceAll('{empresa}', c.company || 'sua empresa').replace(/^, /, '').replace(' ,', ',');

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
