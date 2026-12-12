/* i18n-ignore */
// Fork Fôlego: todas as contas de anúncios numa tabela (métricas à escolha) + aviso de saldo baixo por WhatsApp.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, dt, money } from '../api';
import { Check, Empty, Field, Input, Modal, Select, Spinner, act, confirmAsk, useLoad } from '../ui';

const PERIODS: [string, string][] = [['yesterday', 'Ontem'], ['7d', 'Últimos 7 dias'], ['14d', 'Últimos 14 dias'], ['30d', 'Últimos 30 dias'], ['month', 'Este mês'], ['last_month', 'Mês passado']];
const BLANK = { account_id: '', account_name: '', threshold: '100', number_id: '', recipients: '', template: '' };

type Row = any;
const per = (c: number, n: number, cur: string) => (n ? money(Math.round(c / n), cur) : '–');
const num = (n: number) => n.toLocaleString('pt-BR');

/** Valor de cada coluna: texto para mostrar e número para ordenar (null = sem dado). */
function cell(r: Row, key: string): { text: string; sort: number | null; low?: boolean } {
  const t = r.total;
  const cur = r.currency || 'BRL';
  if (key === 'balance') {
    if (!r.prepaid) return { text: r.status === 'Ativa' || !r.status ? 'Pós-pago' : r.status, sort: null };
    if (r.balance_cents === null) return { text: 'Indisponível', sort: null };
    return { text: money(r.balance_cents, cur), sort: r.balance_cents, low: r.alert_low };
  }
  if (!t) return { text: '–', sort: null };
  switch (key) {
    case 'spend': return { text: money(t.spend_cents, cur), sort: t.spend_cents };
    case 'impressions': return { text: num(t.impressions), sort: t.impressions };
    case 'clicks': return { text: num(t.clicks), sort: t.clicks };
    case 'ctr': return { text: t.impressions ? `${((t.clicks / t.impressions) * 100).toFixed(2).replace('.', ',')}%` : '–', sort: t.impressions ? t.clicks / t.impressions : null };
    case 'cpc': return { text: per(t.spend_cents, t.clicks, cur), sort: t.clicks ? t.spend_cents / t.clicks : null };
    case 'conversations': return { text: num(t.conversations), sort: t.conversations };
    case 'cost_conversation': return { text: per(t.spend_cents, t.conversations, cur), sort: t.conversations ? t.spend_cents / t.conversations : null };
    case 'leads': return { text: num(t.leads), sort: t.leads };
    case 'cpl': return { text: per(t.spend_cents, t.leads, cur), sort: t.leads ? t.spend_cents / t.leads : null };
  }
  return { text: '–', sort: null };
}

export function FolegoAccounts() {
  const [period, setPeriod] = useState('');
  // Carrega com proteção contra respostas fora de ordem: só a última escolha de período vale.
  const [panelData, setPanelData] = useState<any>();
  const [panelError, setPanelError] = useState('');
  const [panelLoading, setPanelLoading] = useState(true);
  const seq = useRef(0);
  const loadPanel = async (p = period) => {
    const mine = ++seq.current;
    setPanelLoading(true);
    try {
      const r = await api.get<any>(`/api/folego/accounts-panel${p ? `?period=${p}` : ''}`);
      if (mine !== seq.current) return;
      setPanelData(r);
      setPanelError('');
    } catch (e) {
      if (mine === seq.current) setPanelError((e as Error).message);
    } finally {
      if (mine === seq.current) setPanelLoading(false);
    }
  };
  useEffect(() => {
    void loadPanel(period);
  }, [period]); // eslint-disable-line react-hooks/exhaustive-deps
  const panel = { data: panelData, error: panelError, loading: panelLoading, reload: () => loadPanel() };
  const alerts = useLoad(() => api.get<any>('/api/folego/balance-alerts'), []);
  const [pick, setPick] = useState<{ shown: string[]; metrics: string[] } | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [form, setForm] = useState<any>(null);
  const [groups, setGroups] = useState<{ id: string; name: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await act(fn);
    setBusy(false);
  };

  const data = panel.data;
  const lowOf = (accountId: string) => alerts.data?.alerts.find((a: any) => a.account_id === accountId && a.active && a.state === 'low');
  const rows: Row[] = useMemo(() => {
    const list = (data?.rows ?? []).map((r: Row) => ({ ...r, alert_low: !!lowOf(r.id) }));
    if (!sort) return list;
    return [...list].sort((a: Row, b: Row) => {
      const x = sort.key === 'name' ? a.name.localeCompare(b.name) : (cell(a, sort.key).sort ?? -Infinity) - (cell(b, sort.key).sort ?? -Infinity);
      return x * sort.dir;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, alerts.data, sort]);

  if (panel.error) return <p className="rpt-error">{panel.error}</p>;
  if (!data) return <Spinner />;
  const metrics: { key: string; label: string }[] = data.metrics;
  const shownMetrics = data.prefs.metrics as string[];
  const setSortBy = (key: string) => setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: key === 'name' ? 1 : -1 }));
  const mark = (key: string) => (sort?.key === key ? (sort.dir === 1 ? ' ▲' : ' ▼') : '');

  const openPick = () => setPick({ shown: data.prefs.shown.length ? data.prefs.shown : data.all.map((a: any) => a.id), metrics: shownMetrics });
  const savePick = () =>
    run(async () => {
      const all = data.all.length;
      await api.put('/api/folego/accounts-panel/prefs', { shown: pick!.shown.length === all ? [] : pick!.shown, metrics: pick!.metrics, period: period || data.period });
      setPick(null);
      panel.reload();
    });

  const openAlert = (r?: Row) => {
    setGroups(null);
    const existing = r && alerts.data?.alerts.find((a: any) => a.id === r.alert_id);
    const text = alerts.data?.default_text ?? '';
    setForm(existing ? { ...existing, threshold: String(existing.threshold_cents / 100), recipients: existing.recipients.join('\n'), template: existing.template || text } : { ...BLANK, template: text, account_id: r?.id ?? '', account_name: r?.name ?? '', number_id: alerts.data?.numbers[0]?.id ?? '' });
  };
  const saveAlert = () =>
    run(async () => {
      await (form.id ? api.put(`/api/folego/balance-alerts/${form.id}`, form) : api.post('/api/folego/balance-alerts', form));
      setForm(null);
      alerts.reload();
      panel.reload();
    });
  const query = search.trim().toLowerCase();

  return (
    <>
      <div className="card">
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <h3 style={{ margin: 0 }}>Contas de anúncios</h3>
            <p className="muted small">
              {rows.length} conta(s) · de {data.from.split('-').reverse().slice(0, 2).join('/')} a {data.to.split('-').reverse().slice(0, 2).join('/')}. Clique no título da coluna para ordenar.
            </p>
          </div>
          <Select value={period || data.period} onChange={(v) => setPeriod(v)} options={PERIODS} />
          {panel.loading && (
            <span className="muted small" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              <Spinner /> Atualizando…
            </span>
          )}
          <button className="btn secondary" onClick={openPick}>
            Contas e métricas
          </button>
        </div>
        {!rows.length ? (
          <Empty>Nenhuma conta de anúncios encontrada. Conecte a Meta em Anúncios → Conexões.</Empty>
        ) : (
          <div style={{ overflowX: 'auto', marginTop: 10, opacity: panel.loading ? 0.5 : 1, transition: 'opacity .15s' }}>
            <table className="t">
              <thead>
                <tr>
                  <th style={{ cursor: 'pointer' }} onClick={() => setSortBy('name')}>
                    Conta{mark('name')}
                  </th>
                  {shownMetrics.map((k) => (
                    <th key={k} style={{ cursor: 'pointer', textAlign: 'right', whiteSpace: 'nowrap' }} onClick={() => setSortBy(k)}>
                      {metrics.find((m) => m.key === k)?.label}
                      {mark(k)}
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.name}</strong>
                      <a href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${r.id}`} target="_blank" rel="noopener noreferrer" title="Abrir no Gerenciador de Anúncios" style={{ marginLeft: 6, textDecoration: 'none' }}>
                        ↗
                      </a>
                      <div className="muted small">{r.error ? <span style={{ color: 'var(--danger, #c0392b)' }}>{r.error}</span> : [r.business, r.status !== 'Ativa' ? r.status : ''].filter(Boolean).join(' · ')}</div>
                    </td>
                    {shownMetrics.map((k) => {
                      const c = cell(r, k);
                      return (
                        <td key={k} style={{ textAlign: 'right', whiteSpace: 'nowrap', ...(c.low ? { color: 'var(--danger, #c0392b)', fontWeight: 600 } : {}) }}>
                          {c.text}
                          {c.low ? ' ⚠' : ''}
                        </td>
                      );
                    })}
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <a className="btn small secondary" href={`https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${r.id}`} target="_blank" rel="noopener noreferrer" style={{ marginRight: 6 }}>
                        Gerenciador ↗
                      </a>
                      {r.prepaid && (
                        <button className="btn small secondary" onClick={() => openAlert(r)}>
                          {r.alert_id ? 'Aviso de saldo' : '+ Aviso de saldo'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1 }}>
            <h3 style={{ margin: 0 }}>Avisos de saldo baixo</h3>
            <p className="muted small">Para clientes de saldo pré-pago: quando o saldo chega no valor que você definir, o sistema manda uma mensagem no WhatsApp (pedindo o boleto, por exemplo). Confere a cada 30 minutos e só avisa de novo depois que o saldo for recarregado.</p>
          </div>
          <button className="btn" disabled={!alerts.data?.numbers.length} onClick={() => openAlert()}>
            + Novo aviso
          </button>
        </div>
        {alerts.data && !alerts.data.numbers.length && <p className="muted">Conecte um número de WhatsApp por QR code em Configurações → Canais para enviar avisos.</p>}
        {alerts.data && !alerts.data.alerts.length && alerts.data.numbers.length > 0 && <Empty>Nenhum aviso criado. Use o botão “+ Aviso de saldo” na linha da conta pré-paga.</Empty>}
        {(alerts.data?.alerts ?? []).map((a: any) => (
          <div key={a.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--line)', padding: '12px 0' }}>
            <div style={{ flex: 1, minWidth: 220 }}>
              <strong>{a.account_name || a.account_id}</strong>
              <div className="muted small">
                Avisar quando chegar a {money(a.threshold_cents)} · {a.recipients.length} destino(s) · {a.active ? (a.state === 'low' ? 'saldo baixo (já avisado)' : 'vigiando') : 'pausado'}
              </div>
              {a.last_status && (
                <div className="muted small">
                  {a.last_status}
                  {a.last_checked_at ? ` (${dt(a.last_checked_at)})` : ''}
                </div>
              )}
            </div>
            <button className="btn small secondary" disabled={busy} onClick={async () => (await confirmAsk(`Mandar agora a mensagem de aviso para ${a.recipients.length} destino(s)? É um teste: vai com o saldo atual.`)) && run(async () => (await api.post(`/api/folego/balance-alerts/${a.id}/test`, {}), alerts.reload()))}>
              Enviar teste
            </button>
            <button className="btn small secondary" onClick={() => run(async () => (await api.put(`/api/folego/balance-alerts/${a.id}`, { active: !a.active }), alerts.reload()))}>
              {a.active ? 'Pausar' : 'Ativar'}
            </button>
            <button className="btn small secondary" onClick={() => openAlert({ id: a.account_id, alert_id: a.id })}>
              Editar
            </button>
            <button className="btn small secondary" onClick={async () => (await confirmAsk(`Excluir o aviso de “${a.account_name || a.account_id}”?`)) && run(async () => (await api.del(`/api/folego/balance-alerts/${a.id}`), alerts.reload(), panel.reload()))}>
              Excluir
            </button>
          </div>
        ))}
      </div>

      {pick && (
        <Modal
          title="Contas e métricas"
          onClose={() => setPick(null)}
          footer={
            <button className="btn" disabled={busy} onClick={savePick}>
              Salvar
            </button>
          }
        >
          <Field label="Métricas (colunas)">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
              {metrics.map((m) => (
                <Check key={m.key} label={m.label} checked={pick.metrics.includes(m.key)} onChange={(on) => setPick({ ...pick, metrics: on ? metrics.map((x) => x.key).filter((k) => k === m.key || pick.metrics.includes(k)) : pick.metrics.filter((k) => k !== m.key) })} />
              ))}
            </div>
          </Field>
          <Field label={`Contas que aparecem (${pick.shown.length} de ${data.all.length})`}>
            <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 160 }}>
                <Input value={search} onChange={setSearch} placeholder="Buscar conta…" />
              </div>
              <button type="button" className="btn small secondary" onClick={() => setPick({ ...pick, shown: data.all.map((a: any) => a.id) })}>
                Marcar todas
              </button>
              <button type="button" className="btn small secondary" onClick={() => setPick({ ...pick, shown: [] })}>
                Limpar
              </button>
            </div>
            <div style={{ maxHeight: 320, overflowY: 'auto', display: 'grid', gap: 4 }}>
              {data.all
                .filter((a: any) => !query || `${a.name} ${a.business}`.toLowerCase().includes(query))
                .map((a: any) => (
                  <Check key={a.id} label={a.business ? `${a.name} · ${a.business}` : a.name} checked={pick.shown.includes(a.id)} onChange={(on) => setPick({ ...pick, shown: on ? [...pick.shown, a.id] : pick.shown.filter((x) => x !== a.id) })} />
                ))}
            </div>
          </Field>
        </Modal>
      )}

      {form && (
        <Modal
          title={form.id ? 'Editar aviso de saldo' : 'Novo aviso de saldo'}
          onClose={() => setForm(null)}
          footer={
            <button className="btn" disabled={busy} onClick={saveAlert}>
              Salvar
            </button>
          }
        >
          <Field label="Conta de anúncios">
            <Select
              value={form.account_id}
              onChange={(v) => setForm({ ...form, account_id: v, account_name: data.all.find((a: any) => a.id === v)?.name ?? '' })}
              options={[['', 'Escolha…'], ...data.all.map((a: any) => [a.id, a.business ? `${a.name} · ${a.business}` : a.name] as [string, string])]}
            />
          </Field>
          <Field label="Avisar quando o saldo chegar a (R$)" hint="Ex.: 100. Só funciona em conta com saldo pré-pago.">
            <Input value={form.threshold} onChange={(v) => setForm({ ...form, threshold: v })} inputMode="decimal" />
          </Field>
          <Field label="Enviar pelo número">
            <Select value={form.number_id} onChange={(v) => (setForm({ ...form, number_id: v }), setGroups(null))} options={(alerts.data?.numbers ?? []).map((n: any) => [n.id, `${n.label || n.phone} (${n.location})`] as [string, string])} />
          </Field>
          <Field label="Para quem" hint="Um número com DDD por linha (o seu, o do cliente ou o do financeiro) ou o ID de um grupo.">
            <textarea rows={3} value={form.recipients} onChange={(e) => setForm({ ...form, recipients: e.target.value })} />
          </Field>
          {groups === null ? (
            <button type="button" className="btn small secondary" style={{ marginBottom: 12 }} disabled={busy || !form.number_id} onClick={() => run(async () => setGroups(await api.get<any>(`/api/folego/balance-alerts/groups?number_id=${form.number_id}`)))}>
              Escolher um grupo
            </button>
          ) : groups.length ? (
            <Field label="Adicionar grupo">
              <Select value="" onChange={(v) => v && setForm({ ...form, recipients: [form.recipients.trim(), v].filter(Boolean).join('\n') })} options={[['', 'Escolha…'], ...groups.map((g) => [g.id, g.name] as [string, string])]} />
            </Field>
          ) : (
            <p className="muted small">Nenhum grupo encontrado neste número.</p>
          )}
          <Field label="Texto do aviso (opcional)" hint="Já vem preenchido; pode editar. Variáveis: {{conta}} {{saldo}} {{limite}}. Se apagar tudo, volta ao texto padrão.">
            <textarea rows={5} value={form.template} onChange={(e) => setForm({ ...form, template: e.target.value })} placeholder={alerts.data?.default_text} />
          </Field>
        </Modal>
      )}
    </>
  );
}
