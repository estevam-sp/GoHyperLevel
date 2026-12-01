import type { Module } from '../core/app.js';
import { bad } from '../core/http.js';

/**
 * Fork da agência: dicionário compartilhado de textos fixos em alemão → português (web/src/i18n/dom.ts).
 * O navegador de um administrador traduz (no próprio aparelho, API Translator do Chrome) os textos que ainda não têm tradução e
 * envia o resultado; depois todos os logins, em qualquer navegador, recebem o dicionário pronto.
 *
 *   GET /api/ui-translations   user   – { entries: { "<alemão>": "<português>" } }
 *   PUT /api/ui-translations   admin  – { entries: { … } } junta ao dicionário (no máximo 2.000 por pedido, 20.000 no total)
 */
const KEY = 'ui_translations';
const MAX_BATCH = 2000;
const MAX_TOTAL = 20000;

export const uiTranslationsModule: Module = {
  name: 'ui-translations',
  register(app) {
    const { router, db } = app;
    const read = (): Record<string, string> => {
      const row = db.get<{ value: string }>('SELECT value FROM agency_settings WHERE key = ?', KEY);
      try {
        return row ? JSON.parse(row.value) : {};
      } catch {
        return {};
      }
    };
    router.get('/api/ui-translations', 'user', () => ({ entries: read() }));
    router.put('/api/ui-translations', 'admin', (ctx) => {
      const incoming = ctx.body?.entries;
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) throw bad('entries: um objeto é esperado');
      const cur = read();
      let n = 0;
      for (const [k, v] of Object.entries(incoming as Record<string, unknown>)) {
        if (n >= MAX_BATCH) break;
        if (typeof v !== 'string' || k.length < 3 || k.length > 400 || v.length > 800) continue;
        cur[k] = v;
        n++;
      }
      if (Object.keys(cur).length > MAX_TOTAL) throw bad('Dicionário cheio');
      db.run('INSERT INTO agency_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', KEY, JSON.stringify(cur));
      return { saved: n, total: Object.keys(cur).length };
    });
  },
};
