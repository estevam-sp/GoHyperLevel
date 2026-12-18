import type { Module } from '../core/app.js';
import { now } from '../core/util.js';
import { contactBlock, transcript } from '../services/ai-context.js';
import { addTags, getContact, logActivity } from '../services/contacts.js';
import { getOrCreateConversation } from '../services/messaging.js';
import { registerActions, type ActionDef } from '../services/wfx-kit.js';

/**
 * Fork Fôlego: SDR de IA por WhatsApp. Ação de workflow "IA escreve e envia no WhatsApp" para follow-up, reativação e
 * primeiro contato: a IA (chave, orçamento e conhecimento do "Assistente de IA") escreve UMA mensagem curta com base no
 * objetivo e na conversa, envia pelo WhatsApp (Evolution) e, se pedido, liga o botão "IA" da conversa para continuar
 * respondendo quando o lead responder (modules/wa-ai.ts). Se o lead já respondeu depois do início da sequência, nada é
 * enviado e o contato recebe a tag "sdr-respondeu" e a sequência termina.
 */

export const SDR_REPLIED_TAG = 'sdr-respondeu';
const SOURCE = 'IA';

const TASK = (company: string, goal: string, attempt: number) => `Tarefa: você é o SDR (pré-vendas) da empresa ${company} e vai escrever UMA mensagem de WhatsApp para este contato. Esta é a tentativa nº ${attempt} desta sequência.
Objetivo desta mensagem: ${goal}
Regras:
- Português do Brasil, tom natural e humano, de 1 a 3 frases curtas, sem markdown, no máximo um emoji.
- Termine com UMA pergunta simples e fácil de responder.
- Use só o que está no conhecimento da empresa; nunca invente preço, prazo, desconto ou promessa.
- Não repita o que já foi dito na conversa; se esta não é a primeira tentativa, mude o ângulo (não cobre resposta, traga valor ou uma pergunta nova).
- Não use "prezado", "venho por meio desta" nem tom de robô. Não se apresente como humano.
- Responda SOMENTE com o texto da mensagem, sem aspas e sem explicações.`;

const clean = (text: string) => text.trim().replace(/^["“”']+|["“”']+$/g, '').trim().slice(0, 1000);

export const folegoWaSdrModule: Module = {
  name: 'folego-wa-sdr',
  register(app) {
    const { db } = app;

    const run: ActionDef['run'] = async (state, step) => {
      const loc = state.location_id;
      const contact = getContact(app, loc, state.contact_id);
      if (!contact) throw new Error('Contato não encontrado');
      const goal = String(step.goal ?? '').trim();
      if (!goal) throw new Error('Diga o objetivo da mensagem');
      if (!contact.phone) throw new Error('O contato não tem telefone');
      if (!app.services.aiRun || app.services.aiReady?.(loc) !== null) throw new Error('Ative o Assistente de IA e cadastre a chave em Configurações → Assistente de IA');

      const convId = getOrCreateConversation(app, loc, contact.id);
      const all = () => db.all('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at', convId).filter((m) => m.channel === 'whatsapp');
      let list = all();
      const since = String(state.created_at ?? '');
      const replied = list.some((m) => m.direction === 'in' && m.created_at > since);
      if (step.stop_if_replied !== false && replied) {
        addTags(app, loc, contact.id, [SDR_REPLIED_TAG]);
        return { result: 'Lead já respondeu – nada enviado, sequência encerrada', end: true };
      }
      if (contact.dnd) throw new Error('Contato em Não perturbe');
      // Fork: limite diário e janela de horário (só com a flag "folego_funil" e o interruptor ligados; senão passa direto).
      const gate = app.services.funilGate?.(loc);
      if (gate && !gate.ok) return { result: `${gate.reason} – tenta de novo mais tarde`, wait_until: gate.until, stay: true };

      const attempt = list.filter((m) => m.direction === 'out' && m.created_at > since).length + 1;
      const history = list.map((m) => (String(m.source).startsWith(`${SOURCE} ·`) ? { ...m, source: 'KI-Assistent' } : m));
      const user = [contactBlock({ first_name: contact.first_name, last_name: contact.last_name }), transcript(history as any[], app.location(loc)?.timezone || 'America/Sao_Paulo', 20), TASK(app.location(loc)!.name, goal, attempt)].join('\n\n');
      let text: string;
      try {
        text = clean((await app.services.aiRun({ locationId: loc, purpose: 'workflow', user, contactId: contact.id, conversationId: convId })).text);
      } catch (e) {
        throw new Error(`IA indisponível: ${(e as Error).message}`);
      }
      if (!text) throw new Error('A IA não escreveu nada');

      const sent = await app.services.waOverride?.(loc, { contactId: contact.id, channel: 'whatsapp', body: text, source: SOURCE, ...(gate?.numberId ? { numberId: gate.numberId } : {}) });
      if (!sent) throw new Error('Conecte um número de WhatsApp (QR code) em Configurações → Canais');
      if (sent.status === 'failed') throw new Error(sent.error || 'O WhatsApp não aceitou o envio');

      if (step.ai_continues !== false) {
        // Liga o botão "IA" da conversa: quando o lead responder, a IA continua a conversa (modules/wa-ai.ts).
        db.run(
          `INSERT INTO wa_ai (conversation_id, location_id, active, since) VALUES (?, ?, 1, ?)
           ON CONFLICT(conversation_id) DO UPDATE SET active = 1, since = excluded.since, answered_until = '', replies = 0, reason = ''`,
          convId,
          loc,
          now(),
        );
      }
      logActivity(app, loc, contact.id, 'ai.followup', `IA enviou mensagem de ${step.label || 'follow-up'} (tentativa ${attempt})`);
      return `Enviado (tentativa ${attempt}): ${text.length > 80 ? `${text.slice(0, 80)}…` : text}`;
    };

    registerActions(app, [
      {
        meta: {
          type: 'wa_ai_message',
          label: 'IA escreve e envia no WhatsApp',
          category: 'messaging',
          icon: 'whatsapp',
          summary: 'A IA escreve uma mensagem curta (follow-up, reativação, primeiro contato) e envia pelo WhatsApp.',
          doc: 'A IA usa o conhecimento da empresa e a conversa até agora. Se o lead já respondeu depois do início da sequência, nada é enviado e o contato recebe a tag "sdr-respondeu" e a sequência termina. Com "IA continua a conversa", o botão IA da conversa é ligado para responder o lead. Respeita Não perturbe e as regras anti-bloqueio do WhatsApp.',
          needs: 'Assistente de IA com chave e um número de WhatsApp conectado por QR code',
          keywords: 'sdr follow up reativação whatsapp ia',
          fields: [
            { key: 'goal', type: 'textarea', label: 'Objetivo da mensagem', required: true, placeholder: 'Ex.: retomar a conversa com quem pediu orçamento e não respondeu; chamar para uma reunião de 15 min' },
            { key: 'label', type: 'text', label: 'Nome da etapa (aparece na linha do tempo)', placeholder: 'follow-up 1' },
            { key: 'stop_if_replied', type: 'bool', label: 'Não enviar se o lead já respondeu', default: true },
            { key: 'ai_continues', type: 'bool', label: 'IA continua a conversa quando o lead responder', default: true },
          ],
        },
        run,
      },
    ]);

    const seq = (goal: string, label: string) => ({ type: 'wa_ai_message', goal, label });
    const booked = { type: 'goal', conditions: [{ field: 'tag', op: 'has', value: 'reuniao-agendada' }], match: 'all' };
    const wait = (amount: number, unit: 'hours' | 'days') => ({ type: 'wait', amount, unit });
    app.services.workflowRecipes = {
      ...(app.services.workflowRecipes ?? {}),
      sdr_followup: {
        name: 'SDR de IA: primeiro contato + follow-up no WhatsApp',
        trigger: { type: 'form.submitted', config: {} },
        steps: [
          { type: 'add_tag', tags: ['sdr-ativo'] },
          seq('Agradecer o contato, dizer em uma frase como a empresa pode ajudar e perguntar qual é o principal desafio dele(a) hoje.', 'primeiro contato'),
          wait(1, 'days'),
          seq('Retomar com leveza: o lead não respondeu. Trazer uma dúvida comum de quem está nessa situação e oferecer ajuda.', 'follow-up 1'),
          booked,
          wait(2, 'days'),
          seq('Mudar o ângulo: compartilhar um resultado ou exemplo relevante do conhecimento da empresa e perguntar se faz sentido conversar 15 minutos.', 'follow-up 2'),
          booked,
          wait(3, 'days'),
          seq('Última tentativa, sem pressão: dizer que não quer incomodar e perguntar se ainda faz sentido falar sobre o assunto ou se prefere que pare de enviar mensagens.', 'follow-up final'),
          { type: 'add_tag', tags: ['sdr-sem-resposta'] },
        ],
      },
      sdr_reativacao: {
        name: 'SDR de IA: reativação de lead antigo (WhatsApp)',
        trigger: { type: 'contact.tag_added', config: { tag: 'reativar' } },
        steps: [
          seq('Reativar um lead antigo que esfriou: retomar de forma natural, citar o que ele(a) tinha pedido se estiver na conversa, e perguntar se ainda tem interesse.', 'reativação'),
          wait(2, 'days'),
          seq('Segundo toque: trazer uma novidade ou benefício relevante e perguntar se prefere conversar por ligação ou por mensagem.', 'reativação 2'),
          wait(4, 'days'),
          seq('Despedida cordial: avisar que vai parar de enviar mensagens por enquanto e deixar a porta aberta.', 'reativação final'),
          { type: 'add_tag', tags: ['sdr-sem-resposta'] },
        ],
      },
    };
  },
};
