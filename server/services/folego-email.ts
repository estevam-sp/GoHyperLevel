// Fork Fôlego: e-mails do funil (briefing, seção 8). Só saem com a flag "folego_funil", cadência ligada, "E-mail de verdade"
// ligado e um provedor de e-mail de verdade configurado na subconta. Tudo passa por sendToContact (Não perturbe, consentimento,
// descadastro e histórico na conversa). O rodapé é escrito aqui em português para não depender do texto padrão do CRM.
import type { App } from '../core/app.js';
import { escapeHtml } from '../core/template.js';
import { addTags, getContact } from './contacts.js';
import { NUTRI_DAYS, fillText } from './folego-cadencia.js';
import { sendToContact } from './messaging.js';

/** HTML simples e limpo, com o rodapé em português e o descadastro de verdade. */
export function emailHtml(body: string, company: string): string {
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#0445AF">$1</a>')}</p>`)
    .join('');
  // O data-prefs só existe para o CRM não acrescentar o link de preferências dele (em alemão) ao rodapé.
  return `<!doctype html><html><body style="font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#1f2937;max-width:560px">${paragraphs}<p style="margin:28px 0 0;font-size:12px;color:#9ca3af">${escapeHtml(company)}<br><a href="%%unsubscribe_url%%" data-prefs="%%preferences_url%%" style="color:#9ca3af">Não quero mais receber e-mails</a></p></body></html>`;
}

export interface EmailHelpers {
  /** Cadência ligada, "e-mail de verdade" ligado e provedor configurado. */
  on(loc: string): boolean;
  text(loc: string, key: string): string;
  vars(loc: string): { atendente: string; minha_empresa: string };
  notify(loc: string, text: string): Promise<void>;
  who(contact: any): string;
}

/** Linhas que dependem de uma variável que não existe (link, por exemplo) somem em vez de sair vazias. */
function prune(raw: string, have: Record<string, string | undefined>) {
  return raw
    .split('\n')
    .filter((l) => !Object.keys(have).some((k) => l.includes(`{${k}}`) && !have[k]))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function registerEmail(app: App, h: EmailHelpers) {
  const { db } = app;

  /** Manda um e-mail do funil. Devolve true se saiu; sem e-mail do contato ou texto em branco, não manda e não reclama. */
  const send = async (loc: string, contactId: string, key: string, extra: Record<string, string> = {}): Promise<boolean> => {
    if (!h.on(loc)) return false;
    const contact = getContact(app, loc, contactId);
    if (!contact?.email || contact.dnd) return false;
    const v = { ...h.vars(loc), ...extra };
    const fill = (raw: string) => fillText(prune(raw, extra), contact, v);
    const body = fill(h.text(loc, key));
    const subject = fill(h.text(loc, `${key}_subject`)).replace(/\s+/g, ' ');
    if (!body || !subject) return false;
    const r = await sendToContact(app, loc, {
      contactId, channel: 'email', subject, body: emailHtml(body, v.minha_empresa), isHtml: true,
      text: `${body}\n\n--\n${v.minha_empresa}\nPara não receber mais: %%unsubscribe_url%%\nPreferências: %%preferences_url%%`, source: 'Workflow · funil', bulk: true,
    });
    if (r.status === 'failed') {
      await h.notify(loc, `⚠️ O e-mail “${subject}” não saiu para ${h.who(contact)}: ${r.error}`);
      return false;
    }
    return true;
  };
  app.services.funilEmail = send;

  // --- nutrição: quem terminou a cadência ou faltou sem remarcar recebe poucos e-mails espaçados ------------
  const stopNutri = (loc: string, contactId: string, reason: string) =>
    db.run(`UPDATE funil_nurture SET status = 'stopped', reason = ?, next_at = NULL WHERE location_id = ? AND contact_id = ? AND status = 'active'`, reason, loc, contactId);

  app.services.funilNutriStart = (loc: string, contactId: string, at: Date = new Date()) => {
    if (!h.on(loc)) return;
    const c = getContact(app, loc, contactId);
    if (!c?.email || c.dnd || (c.tags ?? []).includes('cliente')) return;
    const next = new Date(at.getTime() + NUTRI_DAYS[0] * 86_400_000).toISOString();
    db.run(
      `INSERT INTO funil_nurture (location_id, contact_id, step, next_at, status, reason) VALUES (?, ?, 0, ?, 'active', '')
       ON CONFLICT(location_id, contact_id) DO UPDATE SET step = 0, next_at = excluded.next_at, status = 'active', reason = '' WHERE funil_nurture.status != 'active'`,
      loc, contactId, next,
    );
    addTags(app, loc, contactId, ['nutricao']);
  };
  app.services.funilNutriStop = stopNutri;

  let running = false;
  const tick = async (at: Date = new Date()) => {
    if (running) return;
    running = true;
    try {
      for (const r of db.all(`SELECT * FROM funil_nurture WHERE status = 'active' AND next_at <= ? ORDER BY next_at LIMIT 50`, at.toISOString())) {
        const loc = r.location_id;
        if (!h.on(loc)) continue;
        const c = getContact(app, loc, r.contact_id);
        if (!c || c.dnd || !c.email || (c.tags ?? []).includes('cliente')) {
          stopNutri(loc, r.contact_id, !c || c.dnd ? 'Não perturbe' : 'Cliente ou sem e-mail');
          continue;
        }
        // Só 8h–18h, dias úteis (em Brasília); fora disso espera a próxima hora.
        const tz = app.location(loc)?.timezone || 'America/Sao_Paulo';
        const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(at));
        const dow = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(at);
        if (hour < 8 || hour >= 18 || dow === 'Sat' || dow === 'Sun') {
          db.run('UPDATE funil_nurture SET next_at = ? WHERE id = ?', new Date(at.getTime() + 3_600_000).toISOString(), r.id);
          continue;
        }
        await send(loc, r.contact_id, `email_nutri${r.step + 1}`).catch((e: Error) => console.error('[funil-email]', e.message));
        const step = r.step + 1;
        if (step >= NUTRI_DAYS.length) db.run(`UPDATE funil_nurture SET step = ?, status = 'done', next_at = NULL WHERE id = ?`, step, r.id);
        else db.run('UPDATE funil_nurture SET step = ?, next_at = ? WHERE id = ?', step, new Date(Date.parse(r.next_at) + (NUTRI_DAYS[step] - NUTRI_DAYS[step - 1]) * 86_400_000).toISOString(), r.id);
      }
    } finally {
      running = false;
    }
  };
  app.services.funilNutriTick = tick;
  app.onTick(() => tick());

  // A resposta (WhatsApp ou e-mail) encerra a nutrição: a conversa agora é com você.
  app.events.on('message.inbound', (e) => {
    const m = e.data.message;
    if (m?.direction === 'in' && m.contact_id) stopNutri(e.locationId, m.contact_id, 'Respondeu');
  });
  app.events.on('opportunity.stage_changed', (e) => {
    const opp = e.data.opportunity;
    if (opp?.contact_id && app.services.funilStageName?.(e.locationId, opp) !== 'Sem resposta') stopNutri(e.locationId, opp.contact_id, 'Card movido');
  });
}
