import { Suspense, useState } from 'react';
import { api, euro, name } from '../api';
import { Link, Spinner, act, useLoad } from '../ui';
import { useSession } from '../session';
import { useModules } from '../theme/store';
import { FOLEGO_MARK } from '../theme/brand-icon';
import { PluginWidgets } from '../werkstatt/shared';
import { lazyPages } from '../lazy';
import './FolegoHome.css';

// Fork Fôlego: painel inicial. Textos em português direto (fora dos namespaces do i18n).
const { FirstSteps } = lazyPages(() => import('../onboarding/FirstSteps'), 'FirstSteps');
const { LeadModal } = lazyPages(() => import('./LeadModal'), 'LeadModal');

const PERIODS: [string, string][] = [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['365', '12 meses']];
const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const short = (ms: number) => new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '').replace(' de ', ' ');

type Pt = [number, number];
/** Curva suave que passa pelos pontos sem ultrapassar o mínimo/máximo de cada trecho. */
function curve(p: Pt[]) {
  return p.reduce((d, [x, y], i) => {
    if (!i) return `M${x},${y}`;
    const [px, py] = p[i - 1];
    const mid = (px + x) / 2;
    return `${d} C${mid},${py} ${mid},${y} ${x},${y}`;
  }, '');
}
const points = (s: number[], w: number, h: number, max: number, pad = 2): Pt[] => s.map((v, i) => [(i / Math.max(1, s.length - 1)) * w, h - pad - (v / max) * (h - pad * 2)]);

function Spark({ data }: { data: number[] }) {
  const d = curve(points(data, 100, 34, Math.max(1, ...data), 3));
  return (
    <svg className="fh-spark" viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true">
      <path d={`${d} L100,34 L0,34 Z`} className="fh-spark-fill" />
      <path d={d} className="fh-spark-line" />
    </svg>
  );
}

function Delta({ now, prev }: { now: number; prev: number }) {
  if (!prev) return <span className="fh-delta">{now ? 'novo no período' : 'sem movimento'}</span>;
  const p = Math.round(((now - prev) / prev) * 100);
  return <span className={`fh-delta ${p >= 0 ? 'up' : 'down'}`}>{p >= 0 ? '↑' : '↓'} {Math.abs(p)}%</span>;
}

function Glyph({ k }: { k: 'leads' | 'pipe' | 'won' | 'cal' }) {
  const d = {
    leads: 'M16 19v-1.5a3.5 3.5 0 0 0-3.500-3.500h-5A3.500 3.500 0 0 0 4 17.500V19M10 10.500a3 3 0 1 0 0-6 3 3 0 0 0 0 6M20 19v-1.500a3.500 3.500 0 0 0-2.500-3.350M15 4.650a3 3 0 0 1 0 5.700',
    pipe: 'M4 5h16l-6 7.500V19l-4-2v-4.500L4 5',
    won: 'M12 3v18M16.500 6.500c-1-1-2.500-1.500-4.500-1.500-2.500 0-4 1.200-4 3 0 4.500 9 2.500 9 7 0 2-1.800 3.500-5 3.500-2.200 0-3.800-.700-5-2',
    cal: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1M4 10h16M8 3v4M16 3v4M9 15l2 2 4-4',
  }[k];
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

function Hero({ days, onDays, summary, reports }: { days: string; onDays: (v: string) => void; summary: string; reports: boolean }) {
  const session = useSession();
  const h = new Date().getHours();
  const hi = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  const first = String(session.user?.name ?? '').trim().split(/\s+/)[0] || '';
  return (
    <section className="fh-hero">
      <img className="fh-mark" src={FOLEGO_MARK} alt="" aria-hidden="true" />
      <div className="fh-hero-text">
        <span>{hi}{first ? `, ${first}` : ''}</span>
        <h1>O que vamos <em>fechar</em> hoje?</h1>
        <p>{summary}</p>
      </div>
      <div className="fh-hero-tools">
        <div className="fh-pills" role="tablist" aria-label="Período">
          {PERIODS.map(([v, l]) => (
            <button key={v} type="button" role="tab" aria-selected={days === v} className={days === v ? 'on' : ''} onClick={() => onDays(v)}>{l}</button>
          ))}
        </div>
        {reports && <Link to="reports" className="fh-ghost">Relatórios →</Link>}
      </div>
    </section>
  );
}

function Chart({ chart }: { chart: { start: number; width: number; leads: number[]; deals: number[] } }) {
  const [at, setAt] = useState<number | null>(null);
  const n = chart.leads.length;
  const top = Math.max(4, ...chart.leads, ...chart.deals);
  const step = Math.ceil(top / 4);
  const max = step * 4;
  const line = (s: number[]) => curve(points(s, 600, 200, max, 4));
  const label = (i: number) => short(chart.start + chart.width * i + chart.width / 2);
  const x = at === null ? 0 : (at / (n - 1)) * 100;
  return (
    <div className="fh-chart">
      <div className="fh-y">{[4, 3, 2, 1, 0].map((i) => <span key={i}>{i * step}</span>)}</div>
      <div
        className="fh-plot"
        onPointerLeave={() => setAt(null)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width) * (n - 1)))));
        }}
      >
        <svg viewBox="0 0 600 200" preserveAspectRatio="none" role="img" aria-label="Leads novos e negócios criados no período">
          {(['leads', 'deals'] as const).map((k) => (
            <g key={k} className={`fh-s-${k}`}>
              <path d={`${line(chart[k])} L600,200 L0,200 Z`} className="fh-area" />
              <path d={line(chart[k])} className="fh-line" />
            </g>
          ))}
        </svg>
        {at !== null && (
          <>
            <i className="fh-cursor" style={{ left: `${x}%` }} />
            <div className="fh-tip" style={{ left: `${x}%`, transform: `translateX(${x > 65 ? '-108%' : '8%'})` }}>
              <b>{label(at)}</b>
              <span className="fh-s-leads"><em />Leads<strong>{chart.leads[at]}</strong></span>
              <span className="fh-s-deals"><em />Negócios<strong>{chart.deals[at]}</strong></span>
            </div>
          </>
        )}
      </div>
      <div className="fh-x">{[0, 0.25, 0.5, 0.75, 1].map((f) => <span key={f}>{label(Math.round(f * (n - 1)))}</span>)}</div>
    </div>
  );
}

const when = (due: string | null, today: string) => {
  if (!due) return 'Sem data';
  const date = due.length === 10 ? new Date(`${due}T12:00:00`) : new Date(due);
  const time = due.length === 10 ? '' : ` ${date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  const ymd = due.length === 10 ? due : date.toLocaleDateString('sv-SE');
  return (ymd === today ? 'Hoje' : date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })) + time;
};

function Tasks({ data, today, onLead, onDone }: { data: any; today: string; onLead: (id: string) => void; onDone: () => void }) {
  const [tab, setTab] = useState<'late' | 'next'>(data.late ? 'late' : 'next');
  const items = data.items.filter((x: any) => (tab === 'late' ? x.late : !x.late)).slice(0, 5);
  const done = async (id: string) => { if (await act(() => api.patch(`/api/tasks/${id}`, { done: true }))) onDone(); };
  return (
    <section className="fh-card fh-tasks" data-tour="dashboard-next">
      <header>
        <h2>Tarefas</h2>
        <Link to="tasks">Ver todas →</Link>
      </header>
      <div className="fh-seg">
        <button type="button" className={tab === 'late' ? 'on' : ''} onClick={() => setTab('late')}>Vencidas{data.late > 0 && <b>{data.late}</b>}</button>
        <button type="button" className={tab === 'next' ? 'on' : ''} onClick={() => setTab('next')}>A vencer</button>
      </div>
      {items.length === 0 && <p className="fh-empty">{tab === 'late' ? 'Nada atrasado. Muito bem!' : 'Nenhuma tarefa agendada.'}</p>}
      <ul>
        {items.map((x: any) => (
          <li key={x.id} className={x.late ? 'late' : ''}>
            <button type="button" className="fh-check" onClick={() => void done(x.id)} aria-label={`Concluir tarefa: ${x.title}`} />
            <button type="button" className="fh-task" disabled={!x.contact_id} onClick={() => onLead(x.contact_id)}>
              <strong>{x.title}</strong>
              <span>{x.contact_id ? `${name(x)} · ` : ''}{when(x.due_at, today)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Agenda({ onLead, reload }: { onLead: (id: string) => void; reload: number }) {
  const [month, setMonth] = useState('');
  const [pick, setPick] = useState('');
  const { data } = useLoad(() => api.get<any>(`/api/folego/agenda${month ? `?month=${month}` : ''}`), [month, reload]);
  if (!data) return <section className="fh-card"><Spinner /></section>;
  const [y, m] = data.month.split('-').map(Number);
  const move = (d: number) => { setPick(''); setMonth(new Date(Date.UTC(y, m - 1 + d, 1)).toISOString().slice(0, 7)); };
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const day = pick || (data.today.startsWith(data.month) ? data.today : `${data.month}-01`);
  const list = data.items.filter((x: any) => x.day === day);
  return (
    <section className="fh-card fh-agenda">
      <header>
        <h2>Agenda</h2>
        <Link to="calendars">Abrir →</Link>
      </header>
      <div className="fh-month">
        <strong>{MONTHS[m - 1]} {y}</strong>
        <span>
          <button type="button" onClick={() => move(-1)} aria-label="Mês anterior">‹</button>
          <button type="button" onClick={() => move(1)} aria-label="Próximo mês">›</button>
        </span>
      </div>
      <div className="fh-grid">
        {['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map((d) => <em key={d}>{d}</em>)}
        {Array.from({ length: lead }, (_, i) => <i key={`b${i}`} />)}
        {Array.from({ length: total }, (_, i) => {
          const key = `${data.month}-${String(i + 1).padStart(2, '0')}`;
          const marks = data.items.filter((x: any) => x.day === key);
          return (
            <button key={key} type="button" aria-pressed={key === day} className={`${key === day ? 'on' : ''}${key === data.today ? ' today' : ''}`} onClick={() => setPick(key)}>
              {i + 1}
              <span>
                {marks.some((x: any) => x.kind === 'appt') && <b className="appt" />}
                {marks.some((x: any) => x.kind === 'task') && <b className="task" />}
              </span>
            </button>
          );
        })}
      </div>
      <ul className="fh-day">
        {list.length === 0 && <li className="fh-empty">Nada marcado neste dia.</li>}
        {list.slice(0, 4).map((x: any) => (
          <li key={`${x.kind}${x.id}`}>
            <b className={x.kind} />
            <button type="button" disabled={!x.contact_id} onClick={() => onLead(x.contact_id)}>
              <strong>{x.title || name(x)}</strong>
              <span>
                {x.kind === 'appt' ? 'Compromisso' : 'Tarefa'}
                {x.at.length > 10 ? ` · ${new Date(x.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}
              </span>
            </button>
          </li>
        ))}
        {list.length > 4 && <li className="fh-empty">e mais {list.length - 4}</li>}
      </ul>
    </section>
  );
}

const STATUS: Record<string, string> = { open: 'Aberto', won: 'Ganho', lost: 'Perdido', abandoned: 'Abandonado' };

export function FolegoHome() {
  const [days, setDays] = useState('30');
  const [lead, setLead] = useState('');
  const [reload, setReload] = useState(0);
  const [pipe, setPipe] = useState('');
  const { data, loading } = useLoad(() => api.get<any>(`/api/folego/home?days=${days}`), [days, reload]);
  const { visible } = useModules();
  if (loading && !data) return <Spinner />;
  if (!data) return null;
  const k = data.kpis;
  const parts = [
    data.tasks.late ? `${data.tasks.late} ${data.tasks.late === 1 ? 'tarefa vencida' : 'tarefas vencidas'}` : 'nenhuma tarefa vencida',
    `${k.booked.upcoming} ${k.booked.upcoming === 1 ? 'compromisso' : 'compromissos'} pela frente`,
  ];
  const cards = [
    { id: 'leads', mod: 'contacts', to: 'contacts', label: 'Leads novos', value: k.leads.value, d: k.leads },
    { id: 'pipe', mod: 'opportunities', to: 'opportunities', label: 'Em negociação', value: euro(k.pipeline.total), d: k.pipeline },
    { id: 'won', mod: 'opportunities', to: 'opportunities?view=list', label: 'Vendas ganhas', value: euro(k.won.value), d: k.won },
    { id: 'cal', mod: 'calendars', to: 'calendars', label: 'Agendamentos', value: k.booked.value, d: k.booked },
  ] as const;
  const funnel = data.funnels.find((f: any) => f.id === pipe) ?? data.funnels[0];
  const most = Math.max(1, ...(funnel?.stages.map((s: any) => s.count) ?? []));
  const sources = Math.max(1, ...data.sources.map((s: any) => s.n));
  return (
    <div className="fh">
      <Hero days={days} onDays={setDays} summary={`Você tem ${parts.join(' e ')}.`} reports={visible('reports')} />
      <div className="fh-kpis" data-tour="dashboard-stats">
        {cards.filter((c) => visible(c.mod)).map((c) => (
          <Link key={c.id} to={c.to} className={`fh-card fh-kpi t-${c.id}`}>
            <span className="fh-icon"><Glyph k={c.id} /></span>
            <span className="fh-num">
              <small>{c.label}</small>
              <strong>{c.value}</strong>
              <Delta now={c.d.value} prev={c.d.prev} />
            </span>
            <Spark data={c.d.series} />
          </Link>
        ))}
      </div>
      <Suspense fallback={null}><FirstSteps contacts={k.leads.value} /></Suspense>
      <div className="fh-main">
        <section className="fh-card fh-span" data-tour="dashboard-leads">
          <header>
            <div>
              <h2>Movimento</h2>
              <p>Leads novos e negócios criados no período</p>
            </div>
            <span className="fh-legend"><span className="fh-s-leads"><em />Leads</span><span className="fh-s-deals"><em />Negócios</span></span>
          </header>
          <Chart chart={data.chart} />
        </section>
        {visible('tasks') && <Tasks data={data.tasks} today={data.today} onLead={setLead} onDone={() => setReload((v) => v + 1)} />}
        {visible('opportunities') && (
          <section className="fh-card fh-span fh-recent">
            <header>
              <h2>Negócios recentes</h2>
              <Link to="opportunities">Ver funil →</Link>
            </header>
            {data.recent.length === 0 ? (
              <p className="fh-empty">Nenhum negócio ainda.</p>
            ) : (
              <div className="fh-rows">
                <div className="fh-row fh-head"><span>Lead</span><span>Etapa</span><span>Situação</span><span>Valor</span><span>Responsável</span></div>
                {data.recent.map((o: any) => (
                  <button key={o.id} type="button" className="fh-row" onClick={() => setLead(o.contact_id)}>
                    <span className="fh-who"><i>{name(o).slice(0, 1).toUpperCase()}</i><span><strong>{name(o)}</strong><small>{o.name}</small></span></span>
                    <span>{o.stage}</span>
                    <span><mark className={`fh-st ${o.status}`}>{STATUS[o.status] ?? o.status}</mark></span>
                    <span>{euro(o.value ?? 0)}</span>
                    <span>{o.owner || '—'}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
        {visible('calendars') && <Agenda onLead={setLead} reload={reload} />}
        {visible('opportunities') && funnel && (
          <section className="fh-card fh-span" data-tour="dashboard-pipeline">
            <header>
              <h2>Funil</h2>
              {data.funnels.length > 1 ? (
                <select value={funnel.id} onChange={(e) => setPipe(e.target.value)} aria-label="Funil">
                  {data.funnels.map((f: any) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              ) : (
                <Link to={`/app/opportunities?pipeline=${funnel.id}`}>{funnel.name} →</Link>
              )}
            </header>
            {funnel.stages.map((s: any) => (
              <div key={s.id} className="fh-bar">
                <span>{s.name}</span>
                <i><b style={{ width: `${(s.count / most) * 100}%` }} /></i>
                <em>{s.count} · {euro(s.value)}</em>
              </div>
            ))}
          </section>
        )}
        <section className="fh-card" data-tour="dashboard-sources">
          <header><h2>Origem dos leads</h2></header>
          {data.sources.length === 0 && <p className="fh-empty">Nenhum lead no período.</p>}
          {data.sources.map((s: any) => (
            <div key={s.source} className="fh-bar two">
              <span>{s.source}</span>
              <em>{s.n}</em>
              <i><b style={{ width: `${(s.n / sources) * 100}%` }} /></i>
            </div>
          ))}
        </section>
      </div>
      <PluginWidgets />
      {lead && (
        <Suspense fallback={null}>
          <LeadModal contactId={lead} onClose={() => { setLead(''); setReload((v) => v + 1); }} />
        </Suspense>
      )}
    </div>
  );
}
