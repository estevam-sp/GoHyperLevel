// Fork Fôlego: o painel inicial responde com indicadores, tarefas vencidas e agenda do mês.
import { afterAll, describe, expect, it } from 'vitest';
import { startTestApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
afterAll(() => t?.close());

describe('painel Fôlego', () => {
  it('conta leads e separa tarefas vencidas', async () => {
    t = await startTestApp();
    await t.setup();
    await t.api.post('/api/contacts', { first_name: 'Ana', source: 'Instagram' });
    await t.api.post('/api/tasks', { title: 'Ligar', due_at: '2020-01-01T10:00:00.000Z' });
    const home = (await t.api.get('/api/folego/home?days=30')).data;
    expect(home.kpis.leads.value).toBe(1);
    expect(home.kpis.leads.series).toHaveLength(10);
    expect(home.tasks.late).toBe(1);
    expect(home.sources[0]).toMatchObject({ source: 'Instagram', n: 1 });
    const agenda = (await t.api.get('/api/folego/agenda?month=2020-01')).data;
    expect(agenda.items).toHaveLength(1);
    expect(agenda.items[0]).toMatchObject({ kind: 'task', day: '2020-01-01' });
  });
});
