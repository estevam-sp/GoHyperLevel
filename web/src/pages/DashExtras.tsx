import { useState } from 'react';

/** Fork da agência: faixa (banner) editável e filtros de período do dashboard, estilo minimalista. Textos em português direto. */
const PERIODS: [string, string][] = [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['365', '12 meses']];
const KEY = 'folego.dash.banner';

export function PeriodPills({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="dx-pills" role="tablist" aria-label="Período">
      {PERIODS.map(([v, l]) => (
        <button key={v} type="button" role="tab" aria-selected={value === v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

export function DashBanner() {
  const [txt, setTxt] = useState(() => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } });
  const [edit, setEdit] = useState(false);
  const save = (v: string) => { setTxt(v); try { localStorage.setItem(KEY, v); } catch { /* ignore */ } };
  if (edit) {
    return (
      <div className="dx-banner">
        <input autoFocus value={txt} placeholder="Escreva um aviso, meta ou campanha da semana…" onChange={(e) => save(e.target.value)} onBlur={() => setEdit(false)} onKeyDown={(e) => e.key === 'Enter' && setEdit(false)} />
      </div>
    );
  }
  return (
    <div className="dx-banner" onClick={() => setEdit(true)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setEdit(true)}>
      <span>{txt || 'Clique para adicionar um aviso, meta ou banner da semana'}</span>
      <small>editar</small>
    </div>
  );
}
