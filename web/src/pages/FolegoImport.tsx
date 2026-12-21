/* i18n-ignore */
// Fork Fôlego: planilha modelo e contatos do celular dentro de "Importar contatos".
import { useState } from 'react';
import { api } from '../api';
import { readCsvFile } from '../csv-file';
import { act, confirmAsk, Field, Textarea, toast, useLoad } from '../ui';
import { MODELO, lerVcf, paraCsv, planilhaPt, type Pessoa } from '../folego-import';

type Agenda = { select: (campos: string[], o: { multiple: boolean }) => Promise<{ name?: string[]; tel?: string[]; email?: string[] }[]> };

function baixarModelo() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([MODELO], { type: 'text/csv;charset=utf-8' }));
  a.download = 'modelo-contatos.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Um clique: os contatos vêm do número conectado em Conexões, no iPhone e no Android. */
function DoWhatsApp({ onDone }: { onDone: () => void }) {
  const data = useLoad(() => api.get<{ numbers: { id: string; label: string }[] }>('/api/settings/evolution'), []);
  const [busy, setBusy] = useState(false);
  const [feito, setFeito] = useState('');
  const numeros = data.data?.numbers ?? [];

  async function importar(id: string) {
    if (!(await confirmAsk('Importar os contatos deste WhatsApp? Contatos pessoais também podem vir; todos ganham a tag “importado do WhatsApp”. Nenhuma mensagem é enviada.'))) return;
    setBusy(true);
    const r = await act(() => api.post<{ created: number; existing: number }>(`/api/settings/evolution/numbers/${id}/contacts`, {}));
    setBusy(false);
    if (!r) return;
    setFeito(
      r.created || r.existing
        ? `${r.created} novos contatos importados; ${r.existing} já estavam no CRM.`
        : 'O WhatsApp ainda não enviou os contatos. Em Conexões → WhatsApp, desconecte, leia o QR code de novo, espere alguns minutos e tente outra vez.',
    );
    onDone();
  }

  return (
    <div style={{ marginBottom: 12, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
      {numeros.map((n) => (
        <button key={n.id} type="button" className="btn" disabled={busy} onClick={() => void importar(n.id)}>
          {busy ? 'Importando…' : numeros.length > 1 ? `Importar do WhatsApp – ${n.label}` : 'Importar contatos do WhatsApp'}
        </button>
      ))}
      {data.data && !numeros.length && <p className="small muted">Para importar com um clique, conecte o WhatsApp em Conexões.</p>}
      {feito && <p role="status">{feito}</p>}
    </div>
  );
}

export function FolegoImport({ onCsv, onDone }: { onCsv: (csv: string) => void; onDone: () => void }) {
  const [info, setInfo] = useState('');
  const [colado, setColado] = useState('');
  const agenda = (navigator as unknown as { contacts?: Agenda }).contacts;

  const usar = (csv: string, total: number) => {
    onCsv(csv);
    setInfo(csv ? `${total} ${total === 1 ? 'contato pronto' : 'contatos prontos'} para importar.` : 'Nenhum contato com telefone ou e-mail foi encontrado.');
  };
  const usarPessoas = (lista: Pessoa[]) => usar(paraCsv(lista), lista.filter((p) => p.telefone || p.email).length);

  async function arquivo(f?: File) {
    setColado('');
    if (!f) return (onCsv(''), setInfo(''));
    if (/\.xlsx?$/i.test(f.name)) return (onCsv(''), setInfo('Planilha do Excel: use "Salvar como" → CSV e envie o arquivo .csv.'));
    const texto = await readCsvFile(f);
    if (/^\s*BEGIN:VCARD/i.test(texto.replace(/^\uFEFF/, ''))) return usarPessoas(lerVcf(texto));
    onCsv(planilhaPt(texto));
    setInfo('');
  }

  async function doCelular() {
    try {
      const escolhidos = await agenda!.select(['name', 'tel', 'email'], { multiple: true });
      usarPessoas(
        escolhidos.map((c) => {
          const [nome = '', ...resto] = (c.name?.[0] ?? '').trim().split(/\s+/);
          return { nome, sobrenome: resto.join(' '), telefone: c.tel?.[0] ?? '', email: c.email?.[0] ?? '', empresa: '' };
        }),
      );
    } catch {
      toast('Não foi possível abrir a agenda deste aparelho.');
    }
  }

  return (
    <>
      <DoWhatsApp onDone={onDone} />
      <p className="muted">Ou envie uma planilha (CSV) ou os contatos do celular (.vcf). Telefones e e-mails repetidos são unidos.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <button type="button" className="btn small secondary" onClick={baixarModelo}>
          Baixar planilha modelo
        </button>
        {agenda && (
          <button type="button" className="btn small" onClick={doCelular}>
            Escolher da agenda
          </button>
        )}
      </div>
      <details style={{ marginBottom: 12 }}>
        <summary>Como trazer os contatos do celular</summary>
        <p className="small muted">
          <b>iPhone:</b> abra Contatos → Listas → segure em “Todos os contatos” → Exportar → salve em Arquivos. Depois envie o arquivo aqui.
          <br />
          <b>Android:</b> abra Contatos → Organizar (ou Ajustes) → Exportar para arquivo .vcf. Depois envie o arquivo aqui.
        </p>
      </details>
      <Field label="Arquivo (.csv ou .vcf)">
        <input type="file" accept=".csv,.vcf,text/csv,text/vcard,text/x-vcard" onChange={(e) => void arquivo(e.target.files?.[0])} />
      </Field>
      {info && <p role="status">{info}</p>}
      <Field label="…ou colar a planilha">
        <Textarea value={colado} onChange={(v) => (setColado(v), setInfo(''), onCsv(planilhaPt(v)))} rows={4} placeholder="Nome;Sobrenome;Telefone;E-mail" />
      </Field>
    </>
  );
}
