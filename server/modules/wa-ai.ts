import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Module } from '../core/app.js';
import { denyUnless, permits, resolve } from '../services/record-access.js';
import { bad, notFound } from '../core/http.js';
import { now } from '../core/util.js';
import { getOrCreateConversation } from '../services/messaging.js';
import { ROBOT, splitBook, usesBanned } from '../services/folego-sdr.js';
import { BOT_SCHEMA, contactBlock, handoffAfter, handoffBefore, parseBotOutput, transcript } from '../services/ai-context.js';
import { addTags, getContact, logActivity } from '../services/contacts.js';
import { transcribe } from '../services/voice-engine.js';

/**
 * Fork Fôlego: a IA responde o WhatsApp (Evolution) numa conversa, só quando alguém liga o botão "IA" nela.
 * Desligada por padrão; desliga sozinha se alguém do time responder, se a IA passar para um humano, se der erro
 * ou depois de MAX_REPLIES respostas. Usa a chave, o orçamento e o conhecimento do "Assistente de IA".
 */

const SOURCE = 'IA';
export const HOT_TAG = 'sdr-quente';
const MAX_REPLIES = 15;
const HUMAN = /\b(atendente|humano|pessoa de verdade|falar com (algu[eé]m|uma pessoa|um consultor)|me liga|me ligue)\b/i;
const OFF_BY = { team: 'Alguém do time respondeu', limit: `Limite de ${MAX_REPLIES} respostas`, send: 'O WhatsApp não aceitou o envio' };

const TASK = (company: string, plain = false) => `Tarefa: você é o SDR (pré-vendas) da empresa ${company} e responde agora pelo WhatsApp. O objetivo é entender o lead e, só quando fizer sentido, chamar para uma conversa${plain ? '' : ' com um especialista'}.
Como conversar:
- Português do Brasil, jeito de gente no WhatsApp: 1 a 2 frases curtas, sem markdown, sem "prezado", no máximo um emoji de vez em quando.
- Primeiro responda ou reaja ao que a pessoa acabou de dizer. Depois faça UMA pergunta, fácil de responder, que puxe a conversa.
- Vá descobrindo aos poucos, nesta ordem e sem repetir o que já foi respondido: que empresa é e de onde; como os clientes chegam hoje; o que mais incomoda nisso; se já tentou anúncio ou agência; momento e tamanho do negócio.
- NÃO convide para reunião na primeira resposta. Só convide depois de saber a empresa e a dor, ligando o convite ao que a pessoa contou. Se ela recusar, não insista: continue ajudando e só volte ao convite bem mais adiante.
- Não interrogue: de vez em quando mostre que entendeu ou traga uma observação útil.
- Se ela aceitar conversar, pergunte dia e horário; depois que responder, diga que o time vai confirmar.
- Use só o que está no conhecimento da empresa; nunca invente preço, prazo, promessa, oferta gratuita, case ou número. Se perguntarem se é um robô, diga a verdade: é um assistente de IA.
Responda em JSON:
- "reply": a mensagem (vazia só se for passar para um humano)
- "confidence": 0 a 1
- "handoff": true se um humano deve assumir (pedido de ligação ou de atendente, reclamação, orçamento sob medida, falta de informação)
- "handoff_reason": motivo curto em português, senão ""
- "lead": nome, e-mail e telefone que a pessoa escreveu na conversa (senão "")
- "buying_intent": true se quer comprar, agendar ou receber proposta
- "intent_summary": o que a pessoa quer, em poucas palavras`;

export const waAiModule: Module = {
  name: 'wa-ai',
  migrations: [
    [
      '001-init',
      `CREATE TABLE wa_ai (
        conversation_id TEXT PRIMARY KEY, location_id TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0,
        since TEXT NOT NULL, answered_until TEXT NOT NULL DEFAULT '', replies INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT ''
      );`,
    ],
  ],
  register(app) {
    const { router, db } = app;
    const delay = () => Number(process.env.PGHL_WA_AI_DELAY_MS ?? 8000);
    const conversation = (loc: string, convId: string) => {
      const c = db.get('SELECT * FROM conversations WHERE id = ? AND location_id = ?', convId, loc);
      if (!c) throw notFound('Conversa não encontrada');
      return c;
    };
    const row = (convId: string) => db.get('SELECT * FROM wa_ai WHERE conversation_id = ?', convId);
    const out = (loc: string, convId: string) => {
      const r = row(convId);
      return { active: !!r?.active, reason: r?.reason ?? '', ready: !!app.services.aiRun && app.services.aiReady?.(loc) === null };
    };
    const stop = (convId: string, reason: string) => db.run('UPDATE wa_ai SET active = 0, reason = ? WHERE conversation_id = ?', reason.slice(0, 200), convId);

    router.get('/api/wa-ai/:id', 'location', (ctx) => {
      conversation(ctx.locationId, ctx.params.id);
      denyUnless(permits(app, resolve(app, ctx), 'conversations', ctx.params.id), 'Conversa não encontrada');
      return out(ctx.locationId, ctx.params.id);
    });
    router.put('/api/wa-ai/:id', 'location', (ctx) => {
      const loc = ctx.locationId;
      conversation(loc, ctx.params.id);
      denyUnless(permits(app, resolve(app, ctx), 'conversations', ctx.params.id), 'Conversa não encontrada');
      if (!ctx.body?.active) stop(ctx.params.id, '');
      else {
        if (!out(loc, ctx.params.id).ready) throw bad('Para ligar a IA, ative o Assistente de IA e cadastre a chave em Configurações → Assistente de IA');
        db.run(
          `INSERT INTO wa_ai (conversation_id, location_id, active, since) VALUES (?, ?, 1, ?)
           ON CONFLICT(conversation_id) DO UPDATE SET active = 1, since = excluded.since, answered_until = '', replies = 0, reason = ''`,
          ctx.params.id,
          loc,
          now(),
        );
      }
      return out(loc, ctx.params.id);
    });

    // Fork: o funil da Fôlego liga o botão "IA" sozinho quando o lead entra e desliga quando o card avança.
    app.services.waAiOn = (loc: string, contactId: string) => {
      db.run(
        `INSERT INTO wa_ai (conversation_id, location_id, active, since) VALUES (?, ?, 1, ?)
         ON CONFLICT(conversation_id) DO UPDATE SET active = 1, since = excluded.since, answered_until = '', replies = 0, reason = ''`,
        getOrCreateConversation(app, loc, contactId),
        loc,
        now(),
      );
    };
    app.services.waAiOff = (loc: string, contactId: string, reason: string) => db.run('UPDATE wa_ai SET active = 0, reason = ? WHERE location_id = ? AND conversation_id IN (SELECT id FROM conversations WHERE location_id = ? AND contact_id = ?)', reason, loc, loc, contactId);

    /** Transcreve os áudios do cliente e grava o texto na mensagem (o time também lê). false = não deu para ouvir. */
    const hear = async (loc: string, pending: any[]) => {
      for (const m of pending) {
        if (m.body !== '🎤 Áudio') continue;
        try {
          const media = db.get('SELECT file FROM evo_media WHERE location_id = ? AND message_id = ?', loc, m.id);
          if (!media) return false;
          const audio = await readFile(join(app.config.dataDir, 'evo-media', basename(String(media.file))));
          const stt = app.services.waTranscribe ?? (async (l: string, a: Buffer) => (await transcribe(app, { locationId: l, audio: a, language: 'pt' })).text);
          const text = String(await stt(loc, audio)).trim();
          if (!text) return false;
          m.body = `🎤 Áudio: ${text.slice(0, 2000)}`;
          db.run('UPDATE messages SET body = ? WHERE id = ?', m.body, m.id);
        } catch (e) {
          console.error('[wa-ai] áudio', (e as Error).message);
          return false;
        }
      }
      return true;
    };

    /** Envia um item da biblioteca como prova; falha não derruba a conversa. */
    const sendProof = async (loc: string, contactId: string, itemId: string, name: string) => {
      try {
        const item = db.get('SELECT file, mime FROM evo_library WHERE location_id = ? AND id = ?', loc, itemId);
        if (!item) return;
        const buf = await readFile(join(app.config.dataDir, 'evo-media', basename(String(item.file))));
        await app.services.waSendMedia?.(loc, { contactId, buf, mime: item.mime, name, source: SOURCE });
      } catch (e) {
        console.error('[wa-ai] prova', (e as Error).message);
      }
    };

    /** Uma resposta (ou a passagem para o time) para o que o cliente escreveu desde a última. */
    const turn = async (loc: string, convId: string) => {
      const st = row(convId);
      if (!st?.active) return;
      const messages = () => db.all('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at', convId).filter((m) => m.channel === 'whatsapp');
      const conv = conversation(loc, convId);
      // Fork: só existe na subconta com o "SDR agenda" do funil ligado; nas demais nada muda.
      const funil = app.services.funilSdr?.(loc, conv.contact_id);
      // Na subconta do funil (flag), texto ou mídia enviados por automação nunca contam como alguém do time – com ou sem o SDR do funil.
      const ownAutomation = !!funil || app.services.flags.enabled('folego_funil', { locationId: loc });
      const automatic = (m: any) => String(m.source).startsWith(`${SOURCE} ·`) || (ownAutomation && String(m.source).startsWith('Workflow'));
      const fromTeam = (list: any[]) => list.some((m) => m.direction === 'out' && m.status !== 'draft' && m.created_at > st.since && !automatic(m));
      let list = messages();
      if (fromTeam(list)) return void stop(convId, OFF_BY.team);
      const pending = list.filter((m) => m.direction === 'in' && m.created_at > (st.answered_until || st.since));
      if (!pending.length) return;
      const contact = getContact(app, loc, conv.contact_id);
      if (!contact || contact.dnd) return;
      const handoff = (reason: string) => {
        stop(convId, reason);
        logActivity(app, loc, contact.id, 'ai.handoff', `IA passou a conversa para o time: ${reason}`);
        app.events.emit(loc, 'ai.handoff', { contactId: contact.id, conversationId: convId, reason });
      };
      if (st.replies >= MAX_REPLIES) return handoff(OFF_BY.limit);
      if (!(await hear(loc, pending))) return handoff('O cliente mandou um áudio e a IA não conseguiu ouvir: escute e responda');
      const text = pending.map((m) => m.body).join('\n');
      if (funil && ROBOT.test(text)) {
        // Só responde se a empresa escreveu um texto próprio para isso; o padrão é não responder e chamar o dono.
        if (funil.robotReply) await app.services.waOverride?.(loc, { contactId: contact.id, channel: 'whatsapp', body: funil.robotReply, source: SOURCE });
        return handoff('Perguntaram se é um robô');
      }
      if (HUMAN.test(text) || handoffBefore(text, { keywords: [], botReplies: 0, maxReplies: MAX_REPLIES })) return handoff('A pessoa pediu para falar com alguém');
      db.run('UPDATE wa_ai SET answered_until = ? WHERE conversation_id = ?', pending[pending.length - 1].created_at, convId);

      let raw: string;
      try {
        const history = list.map((m) => (automatic(m) ? { ...m, source: 'KI-Assistent' } : m));
        const user = [contactBlock({ first_name: contact.first_name, last_name: contact.last_name }), transcript(history as any[], app.location(loc)?.timezone || 'America/Sao_Paulo', 20), funil?.task ?? TASK(app.location(loc)!.name, ownAutomation)].join('\n\n');
        const ask = async (prompt: string) => (await app.services.aiRun({ locationId: loc, purpose: 'chat_bot', user: prompt, schema: funil?.schema ?? BOT_SCHEMA, contactId: contact.id, conversationId: convId })).text as string;
        raw = await ask(user);
        const word = funil && usesBanned(raw, funil.banned);
        if (word) raw = await ask(`${user}\n\nA resposta anterior usou a palavra proibida "${word}". Escreva de novo sem ela.`);
      } catch (e) {
        return handoff(`IA indisponível: ${(e as Error).message}`);
      }
      const answer = funil ? splitBook(raw) : { raw, book: null, proof: '' };
      const parsed = parseBotOutput(answer.raw);
      if (!parsed.ok) return handoff('A IA devolveu uma resposta inválida');
      if (handoffAfter(parsed.value, 0.4)) return handoff(parsed.value.handoff_reason || 'A IA não teve segurança para responder');
      // Enquanto o modelo escrevia, alguém pode ter desligado o botão ou respondido.
      if (!row(convId)?.active) return;
      list = messages();
      if (fromTeam(list)) return void stop(convId, OFF_BY.team);
      const booked = answer.book && funil?.book(answer.book);
      const reply = booked || parsed.value.reply;
      // SDR do funil: até duas mensagens curtas, com a prova no meio. Nas demais, uma só, como sempre.
      const [first, ...rest] = funil && !booked ? String(reply).split(/\n\s*\n/).filter((x: string) => x.trim()) : [reply];
      const second = rest.join('\n\n');
      // Na subconta do funil o WhatsApp mostra "digitando" por um tempo proporcional ao texto.
      const typing = (body: string) => (ownAutomation && delay() > 0 ? { delay: Math.min(6000, 1000 + body.length * 45) } : {});
      const say = (body: string) => app.services.waOverride?.(loc, { contactId: contact.id, channel: 'whatsapp', body, source: SOURCE, ...typing(body) });
      const sent = await say(first ?? reply);
      if (!sent || sent.status === 'failed') return handoff(sent?.error || OFF_BY.send);
      const proof = answer.proof ? funil?.proof(answer.proof) : undefined;
      if (proof) await sendProof(loc, contact.id, proof.id, proof.name);
      if (second) await say(second);
      db.run('UPDATE wa_ai SET replies = replies + 1 WHERE conversation_id = ?', convId);
      if (parsed.value.buying_intent && !(contact.tags ?? []).includes(HOT_TAG)) {
        addTags(app, loc, contact.id, [HOT_TAG]);
        logActivity(app, loc, contact.id, 'ai.hot', `Lead quente: ${parsed.value.intent_summary || 'quer conversar'}`);
      }
    };

    // Espera a pessoa terminar de digitar (várias mensagens viram uma resposta) e roda uma vez por conversa de cada vez.
    const timers = new Map<string, NodeJS.Timeout>();
    const running = new Map<string, Promise<void>>();
    const queue = (loc: string, convId: string) => {
      clearTimeout(timers.get(convId));
      timers.set(
        convId,
        setTimeout(() => {
          timers.delete(convId);
          const next = (running.get(convId) ?? Promise.resolve()).then(() => turn(loc, convId)).catch((e) => console.error('[wa-ai]', e));
          running.set(convId, next);
        }, delay()),
      );
    };

    app.events.on('message.inbound', (e) => {
      const m = e.data.message;
      if (m?.channel === 'whatsapp' && m.direction === 'in' && row(m.conversation_id)?.active) queue(e.locationId, m.conversation_id);
    });
  },
};
