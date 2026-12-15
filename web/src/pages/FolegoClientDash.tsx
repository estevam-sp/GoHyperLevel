/* i18n-ignore */
// Fork Fôlego: configuração dos dashboards públicos por cliente.
import { useState } from 'react';
import { api, dt } from '../api';
import { Check, Empty, Field, Input, Modal, Select, Spinner, act, confirmAsk, toast, useLoad } from '../ui';

const PERIODS: [string, string][] = [['today', 'Hoje'], ['yesterday', 'Ontem'], ['7d', 'Últimos 7 dias'], ['14d', 'Últimos 14 dias'], ['30d', 'Últimos 30 dias'], ['month', 'Este mês'], ['last_month', 'Mês passado']];
const BLANK = { name: '', account_id: '', account_name: '', metrics: ['spend', 'conversations', 'cost_conversation', 'leads', 'cpl', 'impressions', 'clicks'], sections: ['funnel', 'chart', 'active', 'table', 'creatives'], pipeline_id: '', period: '30d', intro: '', password: '', remove_password: false };

export function FolegoClientDash() {
  const data = useLoad(() => api.get<any>('/api/settings/dashboards'), []);
  const accounts = useLoad(() => api.get<any>('/api/settings/dashboards/accounts'), []);
  const [form, setForm] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  if (data.error) return <p className="rpt-error">{data.error}</p>;
  if (!data.data) return <Spinner />;
  const { dashboards, metrics, sections, pipelines } = data.data;
  const set = (k: string, v: unknown) => setForm((f: any) => ({ ...f, [k]: v }));
  const toggle = (list: 'metrics' | 'sections', key: string, on: boolean) => set(list, on ? [...form[list], key] : form[list].filter((x: string) => x !== key));
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await act(fn);
    setBusy(false);
  };
  const save = () =>
    run(async () => {
      await (form.id ? api.put(`/api/settings/dashboards/${form.id}`, form) : api.post('/api/settings/dashboards', form));
      setForm(null);
      data.reload();
    });
  const copy = (url: string) => run(async () => (await navigator.clipboard.writeText(url), toast('Link copiado')));

  return (
    <div className="card">
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1 }}>
          <h3 style={{ margin: 0 }}>Dashboard do cliente</h3>
          <p className="muted small">Um link para o cliente ver os resultados das campanhas, sem precisar de login.</p>
        </div>
        <button className="btn" onClick={() => setForm({ ...BLANK })}>
          + Novo dashboard
        </button>
      </div>
      {!dashboards.length && <Empty>Nenhum dashboard criado.</Empty>}
      {dashboards.map((d: any) => (
        <div key={d.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--line)', padding: '12px 0' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <strong>{d.name}</strong>
            <div className="muted small">
              {d.active ? '' : 'Desativado · '}
              {d.has_password ? 'Com senha' : 'Sem senha'} · {d.views} acesso(s){d.last_view_at ? ` · último em ${dt(d.last_view_at)}` : ''}
            </div>
            <div className="muted small" style={{ wordBreak: 'break-all' }}>{d.url}</div>
          </div>
          <button className="btn small" onClick={() => void copy(d.url)}>
            Copiar link
          </button>
          <a className="btn small secondary" href={d.url} target="_blank" rel="noreferrer">
            Abrir
          </a>
          <button className="btn small secondary" onClick={() => setForm({ ...BLANK, ...d })}>
            Editar
          </button>
          <button className="btn small secondary" disabled={busy} onClick={() => run(async () => (await api.put(`/api/settings/dashboards/${d.id}`, { active: !d.active }), data.reload()))}>
            {d.active ? 'Desativar' : 'Ativar'}
          </button>
          <button className="btn small secondary" onClick={async () => (await confirmAsk('Gerar um link novo? O link atual para de funcionar.')) && run(async () => (await api.post(`/api/settings/dashboards/${d.id}/new-link`, {}), data.reload()))}>
            Trocar link
          </button>
          <button className="btn small secondary" onClick={async () => (await confirmAsk(`Excluir o dashboard “${d.name}”?`)) && run(async () => (await api.del(`/api/settings/dashboards/${d.id}`), data.reload()))}>
            Excluir
          </button>
        </div>
      ))}

      {form && (
        <Modal
          title={form.id ? 'Editar dashboard' : 'Novo dashboard'}
          onClose={() => setForm(null)}
          footer={
            <button className="btn" disabled={busy} onClick={save}>
              Salvar
            </button>
          }
        >
          <Field label="Nome (o cliente vê)">
            <Input value={form.name} onChange={(v) => set('name', v)} placeholder="Ex.: Uchaki — campanhas" />
          </Field>
          <Field label="Conta de anúncios" hint={accounts.error || (accounts.loading ? 'Carregando as contas da Meta… pode levar alguns segundos.' : accounts.data && !accounts.data.accounts.length ? 'Conecte a Meta em Anúncios → Conexões desta subconta.' : 'Vendas e receita do CRM só aparecem para a conta ligada a esta subconta.')}>
            <Select
              value={form.account_id}
              onChange={(v) => setForm((f: any) => ({ ...f, account_id: v, account_name: accounts.data?.accounts.find((a: any) => a.id === v)?.name ?? '' }))}
              options={[['', accounts.loading ? 'Carregando contas…' : 'A conta ligada a esta subconta'], ...(accounts.data?.accounts ?? []).map((a: any) => [a.id, a.name] as [string, string])]}
            />
          </Field>
          <Field label="Período que abre primeiro">
            <Select value={form.period} onChange={(v) => set('period', v)} options={PERIODS} />
          </Field>
          <Field label="Dados que aparecem" hint="“Leads” soma tudo. Marque também “Leads de formulário (Meta)” e “Leads do site (pixel)” para separar a origem. Em quem abre o link, as datas são escolhidas na própria página.">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
              {metrics.map((m: any) => (
                <Check key={m.key} label={m.label} checked={form.metrics.includes(m.key)} onChange={(on) => toggle('metrics', m.key, on)} />
              ))}
            </div>
          </Field>
          <Field label="Blocos da página">
            <div style={{ display: 'grid', gap: 6 }}>
              {sections.map((s: any) => (
                <Check key={s.key} label={s.label} checked={form.sections.includes(s.key)} onChange={(on) => toggle('sections', s.key, on)} />
              ))}
            </div>
          </Field>
          {form.sections.includes('crm') && (
            <Field label="Funil do CRM" hint="O cliente vê só a quantidade em cada etapa, nunca nomes ou telefones.">
              <Select value={form.pipeline_id} onChange={(v) => set('pipeline_id', v)} options={[['', 'Escolha…'], ...pipelines.map((p: any) => [p.id, p.name] as [string, string])]} />
            </Field>
          )}
          <Field label="Recado para o cliente (opcional)">
            <textarea rows={2} value={form.intro} onChange={(e) => set('intro', e.target.value)} />
          </Field>
          <Field label="Senha (opcional)" hint={form.has_password ? 'Já tem senha. Deixe em branco para manter.' : 'Pelo menos 6 caracteres. Sem senha, quem tiver o link consegue ver.'}>
            <Input type="password" value={form.password} onChange={(v) => set('password', v)} />
          </Field>
          {form.has_password && <Check label="Remover a senha" checked={form.remove_password} onChange={(v) => set('remove_password', v)} />}
        </Modal>
      )}
    </div>
  );
}
