/* i18n-ignore */
// Fork Fôlego: tela de prospecção (lista CSV, OpenStreetMap ou Google Places → contatos e funil).
import { useState } from 'react';
import { api } from '../api';
import { readCsvFile } from '../csv-file';
import { Check, Empty, Field, Input, Select, Spinner, act, navigate, toast, useLoad, useRoute } from '../ui';
import { FolegoBlast } from './FolegoBlast';

const SOURCES: [string, string][] = [['list', 'Subir minha lista (CSV)'], ['google', 'Google Maps (API oficial)'], ['osm', 'OpenStreetMap (grátis)']];

export function FolegoProspect() {
  const tab = useRoute()[1] === 'disparos' ? 'disparos' : '';
  return (
    <>
      <div className="tabs">
        <button className={tab ? '' : 'on'} onClick={() => navigate('prospecting')}>Buscar empresas</button>
        <button className={tab ? 'on' : ''} onClick={() => navigate('prospecting/disparos')}>Disparos no WhatsApp</button>
      </div>
      {tab ? <FolegoBlast /> : <Search />}
    </>
  );
}

function Search() {
  const config = useLoad(() => api.get<any>('/api/folego/prospect/config'), []);
  const pipelines = useLoad(() => api.get<any[]>('/api/pipelines'), []);
  const [source, setSource] = useState('list');
  const [term, setTerm] = useState('');
  const [city, setCity] = useState('');
  const [key, setKey] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [pipeline, setPipeline] = useState('');
  const [stage, setStage] = useState('');
  const [tag, setTag] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await act(fn);
    setBusy(false);
  };
  const show = (list: any[]) => {
    setRows(list);
    setPicked(new Set(list.flatMap((r, i) => (r.known || (!r.phone && !r.email) ? [] : [i]))));
  };
  const search = (body: object) =>
    run(async () => {
      setRows(null);
      show((await api.post<any>('/api/folego/prospect/search', body)).rows);
    });
  const upload = async (file?: File) => {
    if (file) await search({ source: 'list', csv: await readCsvFile(file) });
  };
  const saveKey = () =>
    run(async () => {
      await api.put('/api/folego/prospect/config', { google_key: key });
      setKey('');
      config.reload();
    });
  const importRows = () =>
    run(async () => {
      const chosen = rows!.filter((_, i) => picked.has(i));
      const r = await api.post<any>('/api/folego/prospect/import', { rows: chosen, pipeline_id: pipeline, stage_id: stage, tag });
      toast(`${r.created} contato(s) criado(s)${r.skipped ? `, ${r.skipped} já existiam` : ''}`);
      show(rows!.map((row, i) => (picked.has(i) ? { ...row, known: true } : row)));
    });
  const toggle = (i: number, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(i);
    else next.delete(i);
    setPicked(next);
  };
  const stages: any[] = (pipelines.data ?? []).find((p) => p.id === pipeline)?.stages ?? [];

  return (
    <>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Prospecção</h3>
        <p className="muted small">Ache empresas, escolha quais viram contato e aborde uma a uma. Nada é enviado automaticamente.</p>
        <Field label="De onde vêm as empresas">
          <Select value={source} onChange={(v) => (setSource(v), setRows(null))} options={SOURCES} />
        </Field>
        {source === 'list' ? (
          <Field label="Arquivo CSV (no Excel: Salvar como → CSV)">
            <input type="file" accept=".csv,text/csv" onChange={(e) => (void upload(e.target.files?.[0]), (e.target.value = ''))} />
            <p className="muted small">A primeira linha são os títulos: nome (ou empresa), telefone, email, site, endereco, cidade. Só o nome é obrigatório; até 500 linhas.</p>
          </Field>
        ) : source === 'google' && !config.data?.google ? (
          config.data?.can_configure ? (
            <Field label="Chave da API do Google Places">
              <Input type="password" value={key} onChange={setKey} />
              <p className="muted small">Crie no Google Cloud Console, ative a “Places API (New)” e cole aqui. O Google exige cartão e cobra o que passar da cota grátis.</p>
              <button className="btn" disabled={busy || !key.trim()} onClick={saveKey}>Salvar chave</button>
            </Field>
          ) : (
            <p className="muted">Peça ao administrador para cadastrar a chave do Google.</p>
          )
        ) : (
          <form onSubmit={(e) => (e.preventDefault(), void search({ source, term, city }))}>
            <Field label="Tipo de empresa">
              <Input value={term} onChange={setTerm} placeholder="metalúrgica" />
            </Field>
            <Field label="Cidade">
              <Input value={city} onChange={setCity} placeholder="Joinville, SC" />
            </Field>
            <button className="btn" disabled={busy || !term.trim() || !city.trim()}>Buscar</button>
            {source === 'google' && config.data?.can_configure && (
              <button type="button" className="btn secondary" style={{ marginLeft: 8 }} disabled={busy} onClick={saveKey}>Remover chave</button>
            )}
            <p className="muted small">
              {source === 'google' ? 'Até 60 resultados por busca. Os termos do Google limitam guardar esses dados no seu sistema.' : 'Dados © colaboradores do OpenStreetMap. Muitas empresas brasileiras não têm telefone lá.'}
            </p>
          </form>
        )}
        {busy && <Spinner />}
      </div>

      {rows && (
        <div className="card" style={{ marginTop: 14 }}>
          {!rows.length ? (
            <Empty>Nenhuma empresa encontrada.</Empty>
          ) : (
            <>
              <p className="muted small">{rows.length} empresa(s) · {picked.size} marcada(s). As sem telefone e e-mail e as que já são contato vêm desmarcadas.</p>
              <div style={{ overflowX: 'auto', maxHeight: 420 }}>
                <table className="t">
                  <thead>
                    <tr><th /><th>Empresa</th><th>Telefone</th><th>E-mail</th><th>Site</th><th>Cidade</th></tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={i}>
                        <td><Check checked={picked.has(i)} onChange={(v) => toggle(i, v)} label="" /></td>
                        <td>
                          <strong>{r.name}</strong>
                          <div className="muted small">{[r.known ? 'já é contato' : '', r.address].filter(Boolean).join(' · ')}</div>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {r.phone ? <a href={`https://wa.me/${r.phone.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer">{r.phone}</a> : '–'}
                        </td>
                        <td>{r.email || '–'}</td>
                        <td>{/^https?:\/\//.test(r.website) ? <a href={r.website} target="_blank" rel="noopener noreferrer">abrir ↗</a> : r.website || '–'}</td>
                        <td>{r.city}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ marginTop: 12 }}>
                <Field label="Colocar no funil (opcional)">
                  <Select value={pipeline} onChange={(v) => (setPipeline(v), setStage(''))} options={[['', 'Só salvar como contato'], ...(pipelines.data ?? []).map((p) => [p.id, p.name] as [string, string])]} />
                </Field>
                {pipeline && (
                  <Field label="Etapa">
                    <Select value={stage || stages[0]?.id || ''} onChange={setStage} options={stages.map((s) => [s.id, s.name] as [string, string])} />
                    <p className="muted small">Automações ligadas a “oportunidade criada” vão rodar para essas empresas.</p>
                  </Field>
                )}
                <Field label="Etiqueta extra (opcional)">
                  <Input value={tag} onChange={setTag} placeholder="metalurgia-joinville" />
                </Field>
                <button className="btn" disabled={busy || !picked.size} onClick={importRows}>Adicionar {picked.size} ao CRM</button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
