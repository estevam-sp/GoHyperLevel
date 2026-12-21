// Fork Fôlego: métricas de e-mail e automações (textos em português direto).
import { useState } from 'react';
import { api } from '../api';
import { Empty, Link, Modal, PageHead, Spinner, Tabs, useLoad } from '../ui';
import './folego-metrics.css';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

function People({ row, days, onClose }: { row: any; days: number; onClose: () => void }) {
  const d = useLoad(() => api.get<any[]>(`/api/campaigns/folego/metrics/people?days=${days}&key=${encodeURIComponent(row.key)}`), [row.key]);
  return (
    <Modal title={row.title} onClose={onClose}>
      {!d.data ? (
        <Spinner />
      ) : (
        <div className="fm-scroll">
          <table className="t">
            <thead>
              <tr>
                <th>Contato</th>
                <th>Enviado</th>
                <th>Abriu</th>
                <th>Clicou</th>
              </tr>
            </thead>
            <tbody>
              {d.data.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link to={`contacts/${p.contact_id}`}>{p.name}</Link>
                    {p.links.map((l: string) => (
                      <div key={l} className="muted small fm-url">{l}</div>
                    ))}
                  </td>
                  <td className="small">{p.status === 'failed' ? <span className="fm-bad">Falhou</span> : when(p.sent_at)}</td>
                  <td className="small">{when(p.opened_at)}</td>
                  <td className="small">{when(p.clicked_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

export function Metricas() {
  const [days, setDays] = useState(30);
  const [tab, setTab] = useState('emails');
  const [open, setOpen] = useState<any>(null);
  const d = useLoad(() => api.get<any>(`/api/campaigns/folego/metrics?days=${days}`), [days]);
  return (
    <>
      <PageHead title="Métricas" sub="E-mails e automações: quem recebeu, abriu e clicou">
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Período">
          <option value={7}>Últimos 7 dias</option>
          <option value={30}>Últimos 30 dias</option>
          <option value={90}>Últimos 90 dias</option>
          <option value={365}>Último ano</option>
        </select>
      </PageHead>
      {!d.data ? (
        <Spinner />
      ) : (
        <>
          <div className="fm-cards">
            {[
              ['Enviados', d.data.total.sent, ''],
              ['Abertura', `${d.data.total.open_rate}%`, `${d.data.total.opened} abriram`],
              ['Cliques', `${d.data.total.click_rate}%`, `${d.data.total.clicked} clicaram`],
              ['Falhas', d.data.total.failed, ''],
            ].map(([label, value, note]) => (
              <div className="card" key={label}>
                <div className="muted small">{label}</div>
                <div className="stat-value">{value}</div>
                <div className="muted small">{note}</div>
              </div>
            ))}
          </div>
          {d.data.total.failed > 0 && d.data.last_error && (
            <div className="card fm-bad" style={{ marginBottom: 12 }}>Último erro de envio: {d.data.last_error}</div>
          )}
          <Tabs tabs={[['emails', 'E-mails'], ['workflows', 'Automações']]} value={tab} onChange={setTab} />
          {tab === 'emails' &&
            (d.data.emails.length === 0 ? (
              <Empty>Nenhum e-mail enviado neste período.</Empty>
            ) : (
              <div className="card fm-scroll">
                <table className="t">
                  <thead>
                    <tr>
                      <th>E-mail (maior clique primeiro)</th>
                      <th>Enviados</th>
                      <th>Abertura</th>
                      <th>Cliques</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.data.emails.map((e: any) => (
                      <tr key={e.key}>
                        <td>
                          <strong>{e.title}</strong>
                          <div className="muted small">{e.origin}</div>
                        </td>
                        <td>{e.sent}</td>
                        <td>{e.open_rate}%</td>
                        <td>{e.click_rate}%</td>
                        <td>
                          <button className="btn small secondary" onClick={() => setOpen(e)}>Quem viu</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          {tab === 'workflows' && (
            <div className="card fm-scroll">
              <table className="t">
                <thead>
                  <tr>
                    <th>Automação</th>
                    <th>Entraram</th>
                    <th>Em andamento</th>
                    <th>Concluíram</th>
                    <th>Falharam</th>
                    <th>E-mails</th>
                    <th>Abertura</th>
                    <th>Cliques</th>
                  </tr>
                </thead>
                <tbody>
                  {d.data.workflows.map((w: any) => (
                    <tr key={w.id}>
                      <td>
                        <Link to={`workflows/${w.id}`}>{w.name}</Link>
                        {w.status !== 'active' && <div className="muted small">desligada</div>}
                      </td>
                      <td>{w.entered}</td>
                      <td>{w.running}</td>
                      <td>{w.completed}</td>
                      <td>{w.run_failed}</td>
                      <td>{w.emails}</td>
                      <td>{w.emails ? `${w.open_rate}%` : '—'}</td>
                      <td>{w.emails ? `${w.click_rate}%` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small">A abertura é aproximada: Apple Mail e Gmail podem abrir sozinhos. O clique é o número mais confiável.</p>
        </>
      )}
      {open && <People row={open} days={days} onClose={() => setOpen(null)} />}
    </>
  );
}
