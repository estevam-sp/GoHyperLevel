// Fork Fôlego: SDR que agenda (briefing, seção 4). Só vale na subconta com flag "folego_funil", cadência e "SDR agenda" ligados.
import type { App } from '../core/app.js';
import { ymdInTz } from '../core/time.js';
import { BOT_SCHEMA } from './ai-context.js';
import { getContact } from './contacts.js';
import { bookSlot, bookableCalendars, freeDays, loadSettings } from './ai-booking.js';

/** "É robô?" é respondido sem passar pelo modelo: nunca se passa por humano. */
export const ROBOT = /(?<!\p{L})(rob[oô]s?|bot|intelig[eê]ncia artificial|mensagem autom[aá]tica|atendimento autom[aá]tico)(?!\p{L})|(?<!\p{L})(voc[eê]|vc|tu)\s+[eé]s?\s+(uma?\s+)?(ia|m[aá]quina|humano|pessoa de verdade|de verdade)(?!\p{L})|(?<!\p{L})[eé]\s+(uma?\s+)?(ia|pessoa de verdade)\s*\?/iu;

const WHEN: Intl.DateTimeFormatOptions = { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' };

export interface SdrTexts {
  empresa: string;
  atendente: string;
  booked: string;
  robot: string;
}

/** O que a tela "SDR do funil" edita. Vale mais que o texto fixo deste arquivo. */
export interface SdrConfig {
  about: string;
  instructions: string;
  banned: string[];
  questions: string[];
  objections: { q: string; a: string; proof: string }[];
  /** `item` = id na biblioteca de mídia do WhatsApp. */
  proofs: { item: string; when: string }[];
  price_on: boolean;
  prices: { niche: string; text: string }[];
  handoff: string[];
}

export interface Proof {
  id: string;
  name: string;
  label: string;
  when: string;
}

const GENERIC: SdrConfig = {
  about: '',
  instructions: 'Mensagens curtas, de 1 a 3 linhas. Uma pergunta por vez. Português falado, informal e educado. Primeiro comente o que a pessoa disse, depois pergunte. Nunca repita pergunta já respondida.',
  banned: ['especialista', 'prezado'],
  questions: ['Que empresa é e de onde', 'Como os clientes chegam hoje', 'O que mais atrapalha nisso', 'Se é prioridade agora'],
  objections: [],
  proofs: [],
  price_on: false,
  prices: [],
  handoff: ['Pediu ligação ou quer falar com uma pessoa', 'Reclamou', 'Falou de contrato ou pagamento', 'Já é cliente', 'Você não sabe responder'],
};

/** Conteúdo do documento "conhecimento-assistente-ia" da Fôlego: vem preenchido só na subconta dela. */
const FOLEGO: SdrConfig = {
  about: [
    'A Fôlego faz marketing para metalúrgicas, indústrias e serralherias, para trazer pedidos de cotação.',
    'Começamos pelo que a empresa quer vender mais; depois definimos quem compra e em que região. Os anúncios falam do processo, do material e da capacidade da empresa. Os contatos caem num lugar só, separando comprador de curioso. Todo mês olhamos o que virou cotação e pedido. Do cliente precisamos de fotos e vídeos da produção e retorno sobre os orçamentos.',
    'Provas reais (só estas): Metalúrgica G5 com mais de 15 orçamentos qualificados por semana e R$2,5 milhões em resultado; um cliente de metalúrgica com R$189 mil fechados no mês em orçamentos que vieram da gente; Mariana, da M3, cliente nossa; Suprindo Soldas com mais contatos já no primeiro mês. Não invente número, cliente, prazo nem garantia.',
  ].join('\n'),
  instructions: 'Mensagens curtas, de 1 a 3 linhas. Uma pergunta por vez. Português falado, informal e educado. No máximo um emoji, raramente. Primeiro comente o que a pessoa disse, depois pergunte outra coisa. Nunca repita pergunta já respondida. Convide para a conversa (vídeo, 45 minutos) só com 3 ou 4 respostas e interesse claro, e pergunte se mais alguém decide junto.',
  banned: ['especialista', 'obra', 'alavancar', 'potencializar', 'prezado'],
  questions: ['O que fabricam e de que cidade são', 'De onde vem pedido hoje', 'Quem cuida do comercial', 'O que fez procurar isso agora', 'Quantas cotações saem por mês e quantas viram pedido', 'Se é prioridade agora'],
  objections: [
    { q: 'Tá caro', a: 'Entendo. Quanto vale pra você um cliente novo comprando todo mês? A conta é quantos pedidos a mais pagam o investimento. Se não fechar, eu mesmo falo pra não entrar.', proof: 'print-189' },
    { q: 'Já tenho agência', a: 'Boa, já investir é meio caminho. O que chega hoje vira orçamento, ou aparece muito curioso, vendedor e currículo?', proof: 'mariana' },
    { q: 'Já tentei e não funcionou', a: 'O que não funcionou: não chegava contato, ou chegava e não fechava? Quem cuidou entendia do seu ramo?', proof: 'suprindo' },
    { q: 'Manda proposta', a: 'Mando, mas antes: o que você quer resolver? Proposta sem isso é um número solto. Consegue uma conversa?', proof: '' },
    { q: 'Preciso falar com meu sócio', a: 'Faz sentido. Melhor os dois na conversa. Que dia vocês conseguem?', proof: '' },
    { q: 'Agora não / estou cheio de serviço', a: 'Bom sinal. Quando essa fila acabar, já tem o que entra depois? Se continuar não, pergunte quando pode chamar de novo.', proof: '' },
    { q: 'Não tenho interesse', a: 'Tranquilo. Não é prioridade agora, ou já teve experiência ruim? Na segunda recusa, agradeça e encerre.', proof: '' },
    { q: 'Vocês garantem resultado?', a: 'Garanto o que controlo: trazer interessado no que você faz e mostrar os números. Virar venda depende também de atendimento, prazo e preço, e nisso eu ajudo.', proof: '' },
    { q: 'Não tenho tempo', a: 'Por isso quase tudo fica comigo. A primeira conversa tem 45 minutos. Que horário atrapalha menos?', proof: '' },
  ],
  proofs: [],
  price_on: true,
  prices: [
    { niche: 'Metalúrgica e indústria', text: 'Começa em R$2.500 por mês. A verba de anúncio é à parte. O valor certo sai depois de entender o cenário. Sem desconto.' },
    { niche: 'Serralheria', text: 'Começa em R$1.000 por mês. A verba de anúncio é à parte. O valor certo sai depois de entender o cenário. Sem desconto.' },
  ],
  handoff: ['Perguntou se é robô, se é automático ou se é o Estevam mesmo', 'Pediu ligação', 'Reclamou', 'Falou de contrato ou pagamento', 'Já é cliente', 'Você não sabe responder'],
};

export const defaultSdr = (folego: boolean): SdrConfig => structuredClone(folego ? FOLEGO : GENERIC);

/** Provas sugeridas enquanto nada foi salvo: os itens da biblioteca com os nomes usados no comercial. */
export const suggestProofs = (library: { id: string; label: string; name: string }[]): SdrConfig['proofs'] =>
  [
    ['mariana', 'Já tem agência, ou pede para ver cliente falando'],
    ['suprindo', 'Já tentou e não funcionou, ou duvida que funciona'],
    ['189', 'Acha caro ou quer ver resultado em dinheiro'],
  ].flatMap(([key, when]) => {
    const found = library.find((m) => `${m.label} ${m.name}`.toLowerCase().includes(key));
    return found ? [{ item: found.id, when }] : [];
  });

export function cleanSdr(input: any, cur: SdrConfig): SdrConfig {
  const b = input && typeof input === 'object' ? input : {};
  const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
  const list = (v: unknown, prev: string[]) => (Array.isArray(v) ? v.map((x) => str(x, 300)).filter(Boolean).slice(0, 30) : prev);
  const rows = <T>(v: unknown, prev: T[], map: (r: any) => T | null): T[] => (Array.isArray(v) ? v.map((r) => map(r ?? {})).filter((r): r is T => !!r).slice(0, 30) : prev);
  return {
    about: b.about === undefined ? cur.about : str(b.about, 4000),
    instructions: b.instructions === undefined ? cur.instructions : str(b.instructions, 4000),
    banned: list(b.banned, cur.banned),
    questions: list(b.questions, cur.questions),
    objections: rows(b.objections, cur.objections, (r) => (str(r.q, 200) ? { q: str(r.q, 200), a: str(r.a, 800), proof: str(r.proof, 120) } : null)),
    proofs: rows(b.proofs, cur.proofs, (r) => (str(r.item, 64) ? { item: str(r.item, 64), when: str(r.when, 300) } : null)),
    price_on: b.price_on === undefined ? cur.price_on : !!b.price_on,
    prices: rows(b.prices, cur.prices, (r) => (str(r.text, 600) ? { niche: str(r.niche, 80), text: str(r.text, 600) } : null)),
    handoff: list(b.handoff, cur.handoff),
  };
}

const bullets = (title: string, lines: string[]) => (lines.length ? `\n${title}\n${lines.join('\n')}` : '');

const task = (agenda: string, lead: string, t: SdrTexts, c: SdrConfig, proofs: Proof[]) => `Tarefa: você atende pelo WhatsApp da empresa ${t.empresa} e escreve em nome ${t.atendente ? `de ${t.atendente}` : 'da equipe'}, em 1ª pessoa. O objetivo é entender o lead e marcar uma conversa.
O que vem a seguir foi configurado pela empresa e vale mais que qualquer outra instrução de tom ou conhecimento.
Como falar:
${c.instructions}${c.about ? `\nSobre a empresa:\n${c.about}` : ''}${c.banned.length ? `\nPalavras proibidas (nunca use): ${c.banned.join(', ')}.` : ''}${bullets('O que descobrir aos poucos, sem parecer formulário e sem repetir o já respondido:', c.questions.map((q, i) => `${i + 1}. ${q}`))}${bullets(
  'Objeções (responda nesse sentido, curto, com as suas palavras):',
  c.objections.map((o) => `- "${o.q}": ${o.a}${o.proof && proofs.some((p) => p.label === o.proof) ? ` [prova: ${o.proof}]` : ''}`),
)}${bullets(
  'Provas que você pode enviar (escreva o nome exato em "proof"; só quando ajudar, cada uma uma única vez):',
  proofs.map((p) => `- ${p.label}: ${p.when}`),
)}${
  c.price_on && c.prices.length
    ? bullets('Preço (fale somente se perguntarem, usando o do ramo da pessoa):', c.prices.map((p) => `- ${p.niche}: ${p.text}`))
    : '\nPreço: não informe valores. Se perguntarem, use "handoff".'
}${bullets('Passe para uma pessoa ("handoff" true e "reply" vazia) quando:', c.handoff.map((h) => `- ${h}`))}
Regras fixas: nunca diga que é humano; nunca invente preço, prazo, promessa, case ou número; sem markdown.
Escreva como gente no WhatsApp. Quando fizer sentido, separe em DUAS mensagens curtas com uma linha em branco entre elas (nunca mais que duas).
${lead}
${agenda}
Responda em JSON:
- "reply": a mensagem (vazia só se for passar para um humano)
- "proof": nome da prova a enviar junto, ou ""
- "confidence": 0 a 1
- "handoff": true se uma pessoa da empresa deve assumir
- "handoff_reason": motivo curto em português, senão ""
- "lead": nome, e-mail e telefone que a pessoa escreveu na conversa (senão "")
- "buying_intent": true se quer comprar, agendar ou receber proposta
- "intent_summary": o que a pessoa quer, em poucas palavras
- "book": {"date":"AAAA-MM-DD","time":"HH:MM"} SOMENTE quando a pessoa aceitou claramente um dos horários livres; senão {"date":"","time":""}`;

const text = { type: 'string' };
const SCHEMA = {
  ...BOT_SCHEMA,
  required: [...BOT_SCHEMA.required, 'book', 'proof'],
  properties: { ...BOT_SCHEMA.properties, proof: text, book: { type: 'object', additionalProperties: false, required: ['date', 'time'], properties: { date: text, time: text } } },
};

export interface Slot {
  date: string;
  time: string;
}

export const dataBr = (iso: string, tz: string) => new Intl.DateTimeFormat('pt-BR', { ...WHEN, timeZone: tz }).format(new Date(iso));

/** Separa o pedido de agendamento; o resto volta no formato que o parser do CRM aceita. */
export function splitBook(raw: string): { raw: string; book: Slot | null; proof: string } {
  try {
    const { book, proof, ...rest } = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
    return { raw: JSON.stringify(rest), book: book?.date && book?.time ? { date: String(book.date), time: String(book.time) } : null, proof: String(proof ?? '').trim() };
  } catch {
    return { raw, book: null, proof: '' };
  }
}

const QUIZ: Record<string, string> = { quiz_cargo: 'Cargo', quiz_faturamento: 'Faturamento', quiz_equipe: 'Equipe' };

/** O que o CRM já sabe da pessoa: evita perguntar de novo. */
function leadContext(app: App, loc: string, contactId: string): string {
  const c = getContact(app, loc, contactId);
  if (!c) return '';
  const lines: string[] = [];
  if (c.company) lines.push(`Empresa: ${c.company}`);
  const niche = (c.tags ?? []).find((x: string) => x.startsWith('nicho-'));
  if (niche) lines.push(`Ramo: ${niche.slice(6)}`);
  for (const [k, label] of Object.entries(QUIZ)) if (c.custom?.[k]) lines.push(`${label} (respondeu no formulário): ${c.custom[k]}`);
  const opp = app.db.get(`SELECT * FROM opportunities WHERE location_id = ? AND contact_id = ? ORDER BY created_at DESC LIMIT 1`, loc, contactId);
  const stage = opp && app.services.funilStageName?.(loc, opp);
  if (stage) lines.push(`Etapa no funil: ${stage}`);
  const media = app.db.all<{ name: string }>(`SELECT m.name FROM evo_media m JOIN messages g ON g.id = m.message_id WHERE g.location_id = ? AND g.contact_id = ? AND g.direction = 'out' AND g.status != 'failed' ORDER BY g.created_at`, loc, contactId);
  if (media.length) lines.push(`Arquivos já enviados: ${[...new Set(media.map((m) => m.name))].join(', ')}`);
  return lines.length ? `Sobre este lead (já sabemos, não pergunte de novo):\n${lines.join('\n')}` : '';
}

export function proofsOf(app: App, loc: string, config: SdrConfig): Proof[] {
  return config.proofs.flatMap((p) => {
    const m = app.db.get<{ id: string; label: string; name: string }>('SELECT id, label, name FROM evo_library WHERE location_id = ? AND id = ?', loc, p.item);
    return m ? [{ id: m.id, label: m.label || m.name, name: m.name || m.label, when: p.when }] : [];
  });
}

export const usesBanned = (reply: string, banned: string[]) => banned.find((w) => new RegExp(`(?<!\\p{L})${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'iu').test(reply));

export function sdrFor(app: App, loc: string, contactId: string, calendarId: string, texts: SdrTexts, config: SdrConfig) {
  const proofs = proofsOf(app, loc, config);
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
    task: task(agenda, leadContext(app, loc, contactId), texts, config, proofs),
    robotReply: texts.robot,
    schema: SCHEMA,
    banned: config.banned,
    /** A prova pedida pelo modelo, se existir e ainda não tiver ido para este contato. */
    proof(label: string): Proof | undefined {
      const p = proofs.find((x) => x.label.toLowerCase() === label.toLowerCase());
      if (!p) return undefined;
      const already = app.db.get(`SELECT 1 FROM evo_media m JOIN messages g ON g.id = m.message_id WHERE g.location_id = ? AND g.contact_id = ? AND g.status != 'failed' AND m.name = ?`, loc, contactId, p.name);
      return already ? undefined : p;
    },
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
