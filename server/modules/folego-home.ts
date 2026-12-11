// Fork Fôlego: dados do painel inicial (séries, comparação com o período anterior, tarefas, funil e agenda do mês).
import type { Module } from '../core/app.js';
import { num } from '../core/http.js';
import { ymdInTz } from '../core/time.js';
import { maskRow, permitsContact, resolve, scopeClause, type Resolved } from '../services/record-access.js';

export const folegoHomeModule: Module = {
  name: 'folego-home',
  register(app) {
    const { db, router } = app;
    const tzOf = (loc: string) => app.location(loc)?.timezone || 'America/Sao_Paulo';
    const part = (access: Resolved | null, e: 'contacts' | 'deals' | 'tasks', alias: string) => {
      const c = scopeClause(access, e, alias);
      return { sql: c ? ` AND ${c.sql}` : '', params: c?.params ?? [] };
    };
    /** Pessoa restrita: só linhas de contatos que ela pode abrir. */
    const seen = (access: Resolved | null, x: any) => !access || !x.contact_id || permitsContact(app, access, String(x.contact_id));
    /** Linha que continua visível (tarefa, negócio), mas sem os dados de um contato que a pessoa não pode ver. */
    const contactFields = (access: Resolved | null, x: any) => {
      if (!access) return x;
      const out = { ...x };
      const ok = seen(access, x);
      for (const f of ['first_name', 'last_name', 'email', 'phone']) if (f in out && (!ok || access.hidden.contacts.has(f))) out[f] = '';
      return out;
    };

    router.get('/api/folego/home', 'location', (ctx) => {
      const loc = ctx.locationId;
      const days = Math.min(Math.max(num(ctx.query.get('days'), 30), 1), 365);
      const access = resolve(app, ctx);
      const hideValue = !!access?.hidden.deals.has('value');
      const cs = part(access, 'contacts', 'contacts');
      const os = part(access, 'deals', 'o');
      const ts = part(access, 'tasks', 't');
      const now = Date.now();
      const start = now - days * 864e5;
      const prev = new Date(start - days * 864e5).toISOString();
      // Poucos pontos para a curva ficar legível mesmo com poucos leads.
      const n = days <= 7 ? 7 : days <= 30 ? 10 : 12;
      const width = (now - (days < 7 ? now - 7 * 864e5 : start)) / n;
      const from = now - width * n;
      const series = (rows: { at: string; v?: number }[]) => {
        const out = Array<number>(n).fill(0);
        for (const r of rows) {
          const i = Math.floor((Date.parse(r.at) - from) / width);
          if (i >= 0) out[Math.min(i, n - 1)] += r.v ?? 1;
        }
        return out;
      };
      const since = new Date(start).toISOString();
      const compare = (rows: { at: string; v?: number }[]) => {
        const sum = (list: typeof rows) => list.reduce((a, r) => a + (r.v ?? 1), 0);
        const current = rows.filter((r) => r.at >= since);
        return { value: sum(current), prev: sum(rows.filter((r) => r.at < since)), series: series(current) };
      };

      const leads = db.all<{ at: string }>(`SELECT created_at AS at FROM contacts WHERE location_id = ? AND created_at >= ?${cs.sql}`, loc, prev, ...cs.params);
      const created = db.all<{ at: string; v: number }>(`SELECT o.created_at AS at, o.value AS v FROM opportunities o WHERE o.location_id = ? AND o.created_at >= ?${os.sql}`, loc, prev, ...os.params);
      const won = db.all<{ at: string; v: number }>(`SELECT COALESCE(o.closed_at, o.updated_at) AS at, o.value AS v FROM opportunities o WHERE o.location_id = ? AND o.status = 'won' AND COALESCE(o.closed_at, o.updated_at) >= ?${os.sql}`, loc, prev, ...os.params);
      const booked = db.all<{ at: string; contact_id: string | null }>(`SELECT created_at AS at, contact_id FROM appointments WHERE location_id = ? AND created_at >= ? AND status != 'blocked'`, loc, prev).filter((a) => seen(access, a));
      const open = db.get(`SELECT COUNT(*) AS n, COALESCE(SUM(o.value),0) AS v FROM opportunities o WHERE o.location_id = ? AND o.status = 'open'${os.sql}`, loc, ...os.params)!;

      const money = (rows: { at: string; v: number }[]) => compare(hideValue ? rows.map((r) => ({ ...r, v: 0 })) : rows);
      const tz = tzOf(loc);
      const today = ymdInTz(new Date(now), tz);
      const nowIso = new Date(now).toISOString();
      // Tarefa só com data vence no dia seguinte; com hora, na hora.
      const tasks = db
        .all(
          `SELECT t.id, t.title, t.due_at, t.contact_id, c.first_name, c.last_name, c.email, c.phone FROM tasks t LEFT JOIN contacts c ON c.id = t.contact_id
           WHERE t.location_id = ? AND t.done = 0${ts.sql} ORDER BY COALESCE(t.due_at, '9999'), t.created_at LIMIT 200`,
          loc,
          ...ts.params,
        )
        .map((t) => contactFields(access, access ? maskRow(access, 'tasks', t) : t))
        .map((t) => ({ ...t, late: !!t.due_at && (t.due_at.length === 10 ? t.due_at < today : t.due_at < nowIso) }));

      const stageName = new Map<string, string>();
      const funnels = db.all('SELECT id, name, stages FROM pipelines WHERE location_id = ?', loc).map((p) => {
        const counts = db.all(`SELECT o.stage_id, COUNT(*) AS n, COALESCE(SUM(o.value),0) AS v FROM opportunities o WHERE o.pipeline_id = ? AND o.status = 'open'${os.sql} GROUP BY o.stage_id`, p.id, ...os.params);
        const stages = (JSON.parse(p.stages) as { id: string; name: string }[]).map((s) => {
          stageName.set(`${p.id}:${s.id}`, s.name);
          const c = counts.find((x) => x.stage_id === s.id);
          return { id: s.id, name: s.name, count: Number(c?.n ?? 0), value: hideValue ? 0 : Number(c?.v ?? 0) };
        });
        return { id: p.id, name: p.name, stages };
      });

      const recent = db
        .all(
          `SELECT o.id, o.name, o.value, o.status, o.pipeline_id, o.stage_id, o.contact_id, o.updated_at, c.first_name, c.last_name, u.name AS owner
           FROM opportunities o LEFT JOIN contacts c ON c.id = o.contact_id LEFT JOIN users u ON u.id = o.assigned_to
           WHERE o.location_id = ?${os.sql} ORDER BY o.updated_at DESC LIMIT 6`,
          loc,
          ...os.params,
        )
        .map((o) => contactFields(access, access ? maskRow(access, 'deals', o) : o))
        .map((o) => ({ ...o, stage: stageName.get(`${o.pipeline_id}:${o.stage_id}`) ?? '' }));

      return {
        today,
        kpis: {
          leads: compare(leads),
          pipeline: { ...money(created), total: hideValue ? 0 : Number(open.v), count: Number(open.n) },
          won: { ...money(won), count: won.filter((r) => r.at >= since).length },
          booked: { ...compare(booked), upcoming: db.all(`SELECT contact_id FROM appointments WHERE location_id = ? AND status = 'confirmed' AND start_at >= ?`, loc, nowIso).filter((a) => seen(access, a)).length },
        },
        chart: { start: from, width, leads: series(leads.filter((r) => r.at >= since)), deals: series(created.filter((r) => r.at >= since).map((r) => ({ at: r.at }))) },
        tasks: { late: tasks.filter((t) => t.late).length, open: tasks.length, items: tasks.slice(0, 30) },
        funnels,
        recent,
        sources: db.all(`SELECT COALESCE(NULLIF(source,''),'Sem origem') AS source, COUNT(*) AS n FROM contacts WHERE location_id = ? AND created_at >= ?${cs.sql} GROUP BY 1 ORDER BY n DESC LIMIT 5`, loc, since, ...cs.params),
      };
    });

    /** Indicadores de um funil: total, conversão, valor em aberto, 1ª resposta e tempo médio. */
    router.get('/api/folego/pipeline-stats', 'location', (ctx) => {
      const loc = ctx.locationId;
      const pid = ctx.query.get('pipeline_id') ?? '';
      const access = resolve(app, ctx);
      const os = part(access, 'deals', 'o');
      const deals = db.all<any>(`SELECT o.contact_id, o.value, o.status, o.created_at, o.updated_at, o.closed_at FROM opportunities o WHERE o.location_id = ? AND o.pipeline_id = ?${os.sql}`, loc, pid, ...os.params);
      const now = Date.now();
      const open = deals.filter((d) => d.status === 'open');
      const age = deals.map((d) => ((d.status === 'open' ? now : Date.parse(d.closed_at || d.updated_at)) - Date.parse(d.created_at)) / 864e5);
      // 1ª resposta: da primeira mensagem do lead até a primeira nossa depois dela.
      const mine = new Set(deals.filter((d) => seen(access, d)).map((d) => d.contact_id));
      const waits = db
        .all<{ contact_id: string; first_in: string; first_out: string | null }>(
          `SELECT f.contact_id, f.first_in, (SELECT MIN(m.created_at) FROM messages m WHERE m.location_id = ? AND m.contact_id = f.contact_id AND m.direction = 'out' AND m.status != 'failed' AND m.created_at >= f.first_in) AS first_out
           FROM (SELECT contact_id, MIN(created_at) AS first_in FROM messages WHERE location_id = ? AND direction = 'in' AND contact_id IN (SELECT contact_id FROM opportunities WHERE pipeline_id = ?) GROUP BY contact_id) f`,
          loc,
          loc,
          pid,
        )
        .filter((r) => r.first_out && mine.has(r.contact_id))
        .map((r) => (Date.parse(r.first_out!) - Date.parse(r.first_in)) / 60_000)
        .sort((a, b) => a - b);
      const won = deals.filter((d) => d.status === 'won').length;
      return {
        total: deals.length,
        open: open.length,
        won,
        conversion: deals.length ? Math.round((won / deals.length) * 100) : null,
        potential: access?.hidden.deals.has('value') ? null : open.reduce((a, d) => a + Number(d.value || 0), 0),
        response_minutes: waits.length ? waits[Math.floor((waits.length - 1) / 2)] : null,
        answered: waits.length,
        age_days: age.length ? Math.round(age.reduce((a, b) => a + b, 0) / age.length) : null,
      };
    });

    /** Compromissos e tarefas de um mês (YYYY-MM), já no dia local da subconta. */
    router.get('/api/folego/agenda', 'location', (ctx) => {
      const loc = ctx.locationId;
      const tz = tzOf(loc);
      const month = /^\d{4}-\d{2}$/.test(ctx.query.get('month') ?? '') ? ctx.query.get('month')! : ymdInTz(new Date(), tz).slice(0, 7);
      const first = Date.parse(`${month}-01T00:00:00Z`);
      const lo = new Date(first - 2 * 864e5).toISOString();
      const hi = new Date(first + 34 * 864e5).toISOString();
      const access = resolve(app, ctx);
      const ts = part(access, 'tasks', 't');
      const day = (s: string) => (s.length === 10 ? s : ymdInTz(new Date(s), tz));
      const appts = db
        .all<any>(`SELECT a.id, a.title, a.start_at AS at, a.contact_id, c.first_name, c.last_name FROM appointments a LEFT JOIN contacts c ON c.id = a.contact_id WHERE a.location_id = ? AND a.status IN ('confirmed','showed') AND a.start_at >= ? AND a.start_at < ?`, loc, lo, hi)
        .filter((a) => seen(access, a))
        .map((a) => ({ ...contactFields(access, a), kind: 'appt' }));
      const tasks = db
        .all<any>(`SELECT t.id, t.title, t.due_at AS at, t.contact_id, c.first_name, c.last_name FROM tasks t LEFT JOIN contacts c ON c.id = t.contact_id WHERE t.location_id = ? AND t.done = 0 AND t.due_at >= ? AND t.due_at < ?${ts.sql}`, loc, lo.slice(0, 10), hi, ...ts.params)
        .map((t) => contactFields(access, access ? maskRow(access, 'tasks', t) : t))
        .map((t) => ({ ...t, kind: 'task' }));
      const items = [...appts, ...tasks].map((x) => ({ ...x, day: day(x.at) })).filter((x) => x.day.startsWith(month)).sort((a, b) => a.at.localeCompare(b.at));
      return { month, today: ymdInTz(new Date(), tz), items };
    });
  },
};
