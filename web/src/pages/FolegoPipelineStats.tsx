/* i18n-ignore */
// Fork Fôlego: indicadores do funil, no mesmo estilo dos cartões do painel inicial.
import type { CSSProperties } from 'react';
import { api } from '../api';
import { useLoad } from '../ui';
import { Icon } from '../icons';
import './FolegoHome.css';

const brl = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(v);
const wait = (m: number) => (m < 1 ? '< 1 min' : m < 60 ? `${Math.round(m)} min` : m < 1440 ? `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}` : `${Math.round(m / 1440)} d`);

export function FolegoPipelineStats({ pipelineId, version }: { pipelineId: string; version?: unknown }) {
  const { data } = useLoad(() => api.get<any>(`/api/folego/pipeline-stats?pipeline_id=${pipelineId}`), [pipelineId, version]);
  if (!data) return null;
  const cards: [string, string, string, string, string][] = [
    ['contacts', '#3b82f6', 'Total de leads', String(data.total), `${data.open} em aberto`],
    ['goal', '#2fbf8f', 'Conversão', data.conversion === null ? '–' : `${data.conversion}%`, `${data.won} ganho(s)`],
    ['invoices', '#e0872f', 'Valor potencial', data.potential === null ? '–' : brl(data.potential), 'não inclui ganhos e perdidos'],
    ['chat', '#35b6d6', 'Tempo de resposta', data.response_minutes === null ? '–' : wait(data.response_minutes), '1ª resposta (mediana)'],
    ['pending', '#8b7cf6', 'Tempo médio', data.age_days === null ? '–' : `${data.age_days} d`, 'no funil'],
  ];
  return (
    <div className="fh fh-pipeline" style={{ marginBottom: 14 }}>
      <div className="fh-kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
        {cards.map(([icon, tone, label, value, hint]) => (
          <div key={label} className="fh-card fh-kpi" style={{ '--tone': tone, transform: 'none', alignItems: 'center' } as CSSProperties}>
            <span className="fh-icon">
              <Icon name={icon as any} size={20} />
            </span>
            <span className="fh-num">
              <small>{label}</small>
              <strong>{value}</strong>
              <span className="fh-delta">{hint}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
