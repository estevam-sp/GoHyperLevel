import type { Module } from '../core/app.js';
import { denyUnless, permits, resolve } from '../services/record-access.js';
import { bad, notFound } from '../core/http.js';
import { now } from '../core/util.js';
import { BOT_SCHEMA, contactBlock, handoffAfter, handoffBefore, parseBotOutput, transcript } from '../services/ai-context.js';
import { getContact, logActivity } from '../services/contacts.js';

/**
 * Fork Fôlego: a IA responde o WhatsApp (Evolution) numa conversa, só quando alguém liga o botão "IA" nela.
 * Desligada por padrão; desliga sozinha se alguém do time responder, se a IA passar para um humano, se der erro
 * ou depois de MAX_REPLIES respostas. Usa a chave, o orçamento e o conhecimento do "Assistente de IA".
 */

const SOURCE = 'IA';
const MAX_REPLIES = 15;
const HUMAN = /\b(atendente|humano|pessoa de verdade|falar com (algu[eé]m|uma pessoa|um consultor)|me liga|me ligue)\b/i;
const OFF_BY = { team: 'Alguém do time respondeu', limit: `Limite de ${MAX_REPLIES} respostas`, send: 'O WhatsApp não aceitou o envio' };

const TASK = (company: string) => `Tarefa: você responde agora pelo WhatsApp em nome da empresa ${company}. Escreva em português do Brasil, natural e curto (1 a 3 frases, uma pergunta por vez), sem markdown.
Use só o que está no conhecimento da empresa; nunca invente preço, prazo ou promessa. Se perguntarem se é um robô, diga a verdade: é um assistente de IA.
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

    /** Uma resposta (ou a passagem para o time) para o que o cliente escreveu desde a última. */
    const turn = async (loc: string, convId: string) => {
      const st = row(convId);
      if (!st?.active) return;
      const messages = () => db.all('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at', convId).filter((m) => m.channel === 'whatsapp');
      const fromTeam = (list: any[]) => list.some((m) => m.direction === 'out' && m.status !== 'draft' && m.created_at > st.since && !String(m.source).startsWith(`${SOURCE} ·`));
      let list = messages();
      if (fromTeam(list)) return void stop(convId, OFF_BY.team);
      const pending = list.filter((m) => m.direction === 'in' && m.created_at > (st.answered_until || st.since));
      if (!pending.length) return;
      const conv = conversation(loc, convId);
      const contact = getContact(app, loc, conv.contact_id);
      if (!contact || contact.dnd) return;
      const text = pending.map((m) => m.body).join('\n');
      const handoff = (reason: string) => {
        stop(convId, reason);
        logActivity(app, loc, contact.id, 'ai.handoff', `IA passou a conversa para o time: ${reason}`);
        app.events.emit(loc, 'ai.handoff', { contactId: contact.id, conversationId: convId, reason });
      };
      if (st.replies >= MAX_REPLIES) return handoff(OFF_BY.limit);
      if (HUMAN.test(text) || handoffBefore(text, { keywords: [], botReplies: 0, maxReplies: MAX_REPLIES })) return handoff('A pessoa pediu para falar com alguém');
      db.run('UPDATE wa_ai SET answered_until = ? WHERE conversation_id = ?', pending[pending.length - 1].created_at, convId);

      let raw: string;
      try {
        const history = list.map((m) => (String(m.source).startsWith(`${SOURCE} ·`) ? { ...m, source: 'KI-Assistent' } : m));
        const user = [contactBlock({ first_name: contact.first_name, last_name: contact.last_name }), transcript(history as any[], app.location(loc)?.timezone || 'America/Sao_Paulo', 20), TASK(app.location(loc)!.name)].join('\n\n');
        raw = (await app.services.aiRun({ locationId: loc, purpose: 'chat_bot', user, schema: BOT_SCHEMA, contactId: contact.id, conversationId: convId })).text;
      } catch (e) {
        return handoff(`IA indisponível: ${(e as Error).message}`);
      }
      const parsed = parseBotOutput(raw);
      if (!parsed.ok) return handoff('A IA devolveu uma resposta inválida');
      if (handoffAfter(parsed.value, 0.4)) return handoff(parsed.value.handoff_reason || 'A IA não teve segurança para responder');
      // Enquanto o modelo escrevia, alguém pode ter desligado o botão ou respondido.
      if (!row(convId)?.active) return;
      list = messages();
      if (fromTeam(list)) return void stop(convId, OFF_BY.team);
      const sent = await app.services.waOverride?.(loc, { contactId: contact.id, channel: 'whatsapp', body: parsed.value.reply, source: SOURCE });
      if (!sent || sent.status === 'failed') return handoff(sent?.error || OFF_BY.send);
      db.run('UPDATE wa_ai SET replies = replies + 1 WHERE conversation_id = ?', convId);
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
