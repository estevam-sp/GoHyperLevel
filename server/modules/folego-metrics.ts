// Fork Fôlego: métricas de e-mail e automações. Só onde a função `folego_funil` está ligada.
// Rotas sob /api/campaigns para herdar a permissão de Campanhas; o que cada pessoa vê respeita o acesso a contatos.
import type { Module } from '../core/app.js';
import { HttpError, type Ctx } from '../core/http.js';
import { contactScopeClause, resolve } from '../services/record-access.js';

type Param = string | number;

export const folegoMetricsModule: Module = {
  name: 'folego-metrics',
  migrations: [
    // De qual automação (e passo) cada e-mail saiu; a mensagem em si só guarda "Workflow".
    ['001-folego-email-wf', `CREATE TABLE folego_email_wf (message_id TEXT PRIMARY KEY, location_id TEXT NOT NULL, workflow_id TEXT NOT NULL, step_id TEXT NOT NULL DEFAULT '');
     CREATE INDEX folego_email_wf_loc ON folego_email_wf(location_id, workflow_id);`],
  ],
  register(app) {
    const { db, router } = app;

    app.services.folegoWfMail = (loc: string, workflowId: string, stepId: string, messageId: string) => {
      if (!app.services.folegoOn?.(loc)) return;
      db.run('INSERT OR IGNORE INTO folego_email_wf (message_id, location_id, workflow_id, step_id) VALUES (?, ?, ?, ?)', messageId, loc, workflowId, stepId);
    };

    /** E-mails de saída do período, com o grupo (campanha, passo de automação ou assunto) de cada um. */
    function emails(ctx: Ctx) {
      const loc = ctx.locationId!;
      if (!app.services.folegoOn?.(loc)) throw new HttpError(404, 'Indisponível nesta subconta');
      const days = Math.min(365, Math.max(1, Number(ctx.query.get('days')) || 30));
      const params: Param[] = [loc, new Date(Date.now() - days * 86_400_000).toISOString()];
      let where = `m.location_id = ? AND m.created_at >= ? AND m.channel = 'email' AND m.direction = 'out' AND m.status IN ('sent', 'failed')`;
      const scope = contactScopeClause(resolve(app, ctx), 'm.contact_id');
      if (scope) {
        where += ` AND ${scope.sql}`;
        params.push(...(scope.params as Param[]));
      }
      const rows = db.all<any>(
        `SELECT m.id, m.contact_id, m.subject, m.status, m.error, m.source, m.created_at, m.opened_at, m.clicked_at,
                c.first_name, c.last_name, c.email, cr.campaign_id, k.name AS campaign, f.workflow_id, f.step_id, w.name AS workflow, w.steps
         FROM messages m
         JOIN contacts c ON c.id = m.contact_id
         LEFT JOIN campaign_recipients cr ON cr.message_id = m.id
         LEFT JOIN campaigns k ON k.id = cr.campaign_id
         LEFT JOIN folego_email_wf f ON f.message_id = m.id
         LEFT JOIN workflows w ON w.id = f.workflow_id
         WHERE ${where} ORDER BY m.created_at DESC`,
        ...params,
      );
      const stepSubject = new Map<string, string>();
      const walk = (wf: string, steps: any[]) => {
        for (const s of steps ?? []) {
          if (s?.type === 'send_email') stepSubject.set(`${wf}:${s.id}`, String(s.subject ?? ''));
          for (const v of Object.values(s ?? {})) if (Array.isArray(v)) walk(wf, v);
          for (const b of s?.branches ?? []) walk(wf, b?.steps);
        }
      };
      const seen = new Set<string>();
      for (const r of rows) {
        if (r.workflow_id && !seen.has(r.workflow_id)) {
          seen.add(r.workflow_id);
          try {
            walk(r.workflow_id, JSON.parse(r.steps || '[]'));
          } catch {
            /* automação com passos ilegíveis: usa o assunto do envio */
          }
        }
        r.key = r.campaign_id ? `c:${r.campaign_id}:${r.subject}` : r.workflow_id ? `w:${r.workflow_id}:${r.step_id}` : `s:${r.subject}`;
        r.title = r.workflow_id ? stepSubject.get(`${r.workflow_id}:${r.step_id}`) || r.subject : r.subject;
        r.origin = r.campaign ? `Campanha: ${r.campaign}` : r.workflow ? `Automação: ${r.workflow}` : r.source === 'Workflow' ? 'Automação (envio antigo)' : 'Envio avulso';
      }
      return { days, rows };
    }

    const pct = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 10 : 0);
    function tally(list: any[]) {
      const ok = list.filter((r) => r.status === 'sent');
      const opened = ok.filter((r) => r.opened_at || r.clicked_at).length;
      const clicked = ok.filter((r) => r.clicked_at).length;
      return { sent: ok.length, failed: list.length - ok.length, opened, clicked, open_rate: pct(opened, ok.length), click_rate: pct(clicked, ok.length) };
    }

    router.get('/api/campaigns/folego/metrics', 'location', (ctx) => {
      const { days, rows } = emails(ctx);
      const groups = new Map<string, any[]>();
      for (const r of rows) groups.set(r.key, [...(groups.get(r.key) ?? []), r]);
      const list = [...groups.entries()].map(([key, g]) => ({ key, title: g[0].title || '(sem assunto)', origin: g[0].origin, last_at: g[0].created_at, ...tally(g) }));
      list.sort((a, b) => b.click_rate - a.click_rate || b.open_rate - a.open_rate || b.sent - a.sent);

      const runs = db.all<any>(
        `SELECT w.id, w.name, w.status,
                COUNT(r.id) AS entered,
                SUM(CASE WHEN r.status IN ('waiting', 'running', 'active') THEN 1 ELSE 0 END) AS running,
                SUM(CASE WHEN r.status IN ('completed', 'done') THEN 1 ELSE 0 END) AS completed,
                SUM(CASE WHEN r.status IN ('failed', 'error') THEN 1 ELSE 0 END) AS failed
         FROM workflows w LEFT JOIN workflow_runs r ON r.workflow_id = w.id AND r.created_at >= ?
         WHERE w.location_id = ? GROUP BY w.id ORDER BY entered DESC, w.name`,
        new Date(Date.now() - days * 86_400_000).toISOString(),
        ctx.locationId!,
      );
      const workflows = runs.map((w) => {
        const t = tally(rows.filter((r) => r.workflow_id === w.id));
        return { id: w.id, name: w.name, status: w.status, entered: w.entered, running: w.running ?? 0, completed: w.completed ?? 0, run_failed: w.failed ?? 0, emails: t.sent, open_rate: t.open_rate, click_rate: t.click_rate };
      });
      return { days, total: tally(rows), emails: list, workflows, last_error: rows.find((r) => r.status === 'failed')?.error ?? '' };
    });

    router.get('/api/campaigns/folego/metrics/people', 'location', (ctx) => {
      const key = ctx.query.get('key') ?? '';
      const rows = emails(ctx).rows.filter((r) => r.key === key).slice(0, 500);
      const links = db.all<any>(
        `SELECT message_id, url, clicks FROM tracked_links WHERE location_id = ? AND clicks > 0 AND message_id IN (SELECT value FROM json_each(?))`,
        ctx.locationId!,
        JSON.stringify(rows.map((r) => r.id)),
      );
      return rows.map((r) => ({
        id: r.id,
        contact_id: r.contact_id,
        name: [r.first_name, r.last_name].filter(Boolean).join(' ') || r.email,
        email: r.email,
        sent_at: r.created_at,
        status: r.status,
        error: r.error,
        opened_at: r.opened_at,
        clicked_at: r.clicked_at,
        links: links.filter((l) => l.message_id === r.id).map((l) => l.url),
      }));
    });
  },
};
