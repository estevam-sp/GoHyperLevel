import { useEffect, useState } from 'react';
import { Icon } from '../icons';
import { api } from '../api';
import { Badge, Field, Input, Modal, act, confirmAsk, useLoad } from '../ui';
import { ChannelIcon } from './MetaInbox';
import { readAsDataUrl } from './EvolutionComposer';

/**
 * Configurações → Canais: números de WhatsApp conectados por QR code via Evolution API (server/modules/evolution-wa.ts).
 * Uma subconta pode ter vários números; a resposta sai pelo número com o qual o contato falou. Slot "channels.meta".
 * Texto fixo em português (fork da agência) – sem t(), fora dos namespaces do i18n:check.
 */

type Num = { id: string; label: string; phone: string; status: 'new' | 'connecting' | 'open' | 'close'; last_error: string | null; last_webhook_at: string | null };
type Info = { enabled: boolean; history?: boolean; max_numbers: number; numbers: Num[] };
type Imported = { found: number; imported: number; contacts: number; conversations: number; more: boolean };

const STATUS: Record<Num['status'], { text: string; tone: 'gray' | 'green' | 'yellow' | 'red' }> = {
  new: { text: 'Aguardando QR code', tone: 'gray' },
  connecting: { text: 'Conectando…', tone: 'yellow' },
  open: { text: 'Conectado', tone: 'green' },
  close: { text: 'Desconectado', tone: 'red' },
};

function QrModal({ num, onClose, onDone }: { num: Num; onClose: () => void; onDone: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const r = await api.get<{ status: string; qr?: string | null; pairing_code?: string | null }>(`/api/settings/evolution/numbers/${num.id}/qr${phone ? `?phone=${encodeURIComponent(phone)}` : ''}`);
        if (stop) return;
        setError('');
        if (r.status === 'open') {
          setDone(true);
          onDone();
          return;
        }
        setQr(r.qr ?? null);
        setCode(r.pairing_code ?? null);
      } catch (e) {
        if (!stop) setError((e as Error).message);
      }
    };
    void tick();
    // O QR do WhatsApp expira em ~20 s: renova a cada 15 s e confere se já conectou.
    const timer = setInterval(() => !done && void tick(), 15_000);
    const poll = setInterval(async () => {
      try {
        const s = await api.get<Num>(`/api/settings/evolution/numbers/${num.id}/status`);
        if (!stop && s.status === 'open') (setDone(true), onDone());
      } catch {
        /* a próxima rodada tenta de novo */
      }
    }, 3_000);
    return () => {
      stop = true;
      clearInterval(timer);
      clearInterval(poll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [num.id, phone]);

  return (
    <Modal title={`Conectar “${num.label}”`} onClose={onClose}>
      {done ? (
        <p>
          <Badge tone="green">Conectado</Badge> O número já pode enviar e receber mensagens.
        </p>
      ) : (
        <>
          <ol className="muted small" style={{ paddingLeft: 18 }}>
            <li>No celular, abra o WhatsApp → Configurações → Aparelhos conectados.</li>
            <li>Toque em “Conectar um aparelho” e aponte a câmera para o QR code abaixo.</li>
          </ol>
          <div style={{ display: 'grid', placeItems: 'center', minHeight: 260 }}>
            {qr ? <img src={qr} alt="QR code do WhatsApp" width={256} height={256} style={{ background: '#fff', padding: 8, borderRadius: 8 }} /> : <p className="muted">{error || 'Gerando QR code…'}</p>}
          </div>
          {error && qr && <p className="muted small">{error}</p>}
          {code && (
            <p>
              Código de pareamento: <b style={{ letterSpacing: 2 }}>{code}</b>
            </p>
          )}
          <Field label="Prefere código em vez do QR? Digite o número (com DDI e DDD)" hint="Ex.: 5511999990000 – o código aparece aqui e vale para “Conectar com número de telefone” no WhatsApp.">
            <Input value={phone} onChange={(v) => setPhone(v.replace(/\D/g, ''))} inputMode="numeric" placeholder="5511999990000" />
          </Field>
        </>
      )}
    </Modal>
  );
}


type Lib = { id: string; label: string; name: string; mime: string; kind: string; size: number };
const KIND_ICON: Record<string, string> = { image: '📷', video: '🎬', audio: '🎤', document: '📎' };

/** Biblioteca de mídia: fotos, vídeos e PDFs prontos para os follow-ups (compositor e ação de automação). */
function MediaLibrary() {
  const list = useLoad(() => api.get<Lib[]>('/api/settings/evolution/library').catch(() => [] as Lib[]), []);
  const [label, setLabel] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (!file || !label.trim()) return;
    if (file.size > 16 * 1024 * 1024) return void alert('O arquivo passa de 16 MB (limite do WhatsApp).');
    setBusy(true);
    try {
      const r = await act(async () => api.post('/api/settings/evolution/library', { label: label.trim(), name: file.name, data: await readAsDataUrl(file) }), 'Mídia salva');
      if (r) (setLabel(''), setFile(null), list.reload());
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={{ marginTop: 20 }}>
      <h3 style={{ margin: 0 }}>Biblioteca de mídia</h3>
      <p className="muted small">
        Guarde fotos, vídeos e PDFs para reutilizar. No compositor escolha “Da biblioteca”; nas Automações use a ação “WhatsApp: enviar foto/vídeo/arquivo (QR code)” com o nome abaixo.
      </p>
      {list.data?.length ? (
        <table className="t">
          <thead>
            <tr>
              <th>Nome</th>
              <th>Arquivo</th>
              <th>Tamanho</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data.map((m) => (
              <tr key={m.id}>
                <td>
                  {KIND_ICON[m.kind] ?? '📎'} <b>{m.label}</b>
                </td>
                <td className="muted small">{m.name}</td>
                <td className="muted small">{(m.size / 1024 / 1024).toFixed(1)} MB</td>
                <td>
                  <div className="actions" style={{ justifyContent: 'flex-end' }}>
                    <a className="btn small secondary" href={`/api/settings/evolution/library/${m.id}/file`} target="_blank" rel="noreferrer">
                      Ver
                    </a>
                    <button className="btn small secondary" aria-label={`Remover ${m.label}`} onClick={async () => confirmAsk(`Remover “${m.label}” da biblioteca?`) && (await act(() => api.del(`/api/settings/evolution/library/${m.id}`), 'Removida')) && list.reload()}>
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">Nenhuma mídia guardada ainda.</p>
      )}
      <div className="row" style={{ gap: 8, alignItems: 'flex-end', marginTop: 8, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <Field label="Nome da mídia">
            <Input value={label} onChange={setLabel} placeholder="Ex.: Vídeo de apresentação" />
          </Field>
        </div>
        <label className="btn small secondary" style={{ cursor: 'pointer' }}>
          {file ? `${file.name}` : 'Escolher arquivo…'}
          <input type="file" hidden accept="image/*,video/*,audio/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <button className="btn" onClick={add} disabled={busy || !file || !label.trim()}>
          {busy ? 'Enviando…' : '+ Guardar'}
        </button>
      </div>
    </div>
  );
}

/** Traz para o CRM as conversas antigas que a Evolution guardou. Não dispara automações nem IA. */
function History({ numbers }: { numbers: Num[] }) {
  const [create, setCreate] = useState(false);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState('');
  const run = async (n: Num) => {
    setBusy(n.id);
    setResult('');
    try {
      const r = await act(() => api.post<Imported>(`/api/settings/evolution/numbers/${n.id}/history`, { days: 90, create_contacts: create }));
      if (!r) return;
      setResult(
        r.found === 0
          ? 'A Evolution não tem histórico guardado deste número. Desconecte, conecte de novo pelo QR code, espere alguns minutos e importe outra vez.'
          : `${r.imported} mensagens importadas em ${r.conversations} conversas (${r.contacts} contatos novos).${r.more ? ' Há mais histórico do que o limite por importação.' : ''}`,
      );
    } finally {
      setBusy('');
    }
  };
  return (
    <div style={{ marginTop: 20 }}>
      <h3 style={{ margin: 0 }}>Conversas antigas (últimos 90 dias)</h3>
      <p className="muted small">Entram em silêncio: sem notificação, automação ou IA. Fotos e áudios antigos aparecem só como aviso.</p>
      <label className="row small" style={{ gap: 8 }}>
        <input type="checkbox" checked={create} onChange={(e) => setCreate(e.target.checked)} />
        Criar contato para quem ainda não está no CRM (inclui contatos pessoais do aparelho)
      </label>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        {numbers.map((n) => (
          <button key={n.id} className="btn small secondary" disabled={!!busy} onClick={() => run(n)}>
            {busy === n.id ? 'Importando…' : `Importar de “${n.label}”`}
          </button>
        ))}
      </div>
      {result && <p className="small">{result}</p>}
    </div>
  );
}

export function EvolutionNumbersCard() {
  const info = useLoad(() => api.get<Info>('/api/settings/evolution').catch(() => null), []);
  const [name, setName] = useState('');
  const [qrFor, setQrFor] = useState<Num | null>(null);
  if (!info.data) return null;
  const { enabled, numbers, max_numbers } = info.data;

  const add = async () => {
    const label = name.trim();
    if (!label) return;
    const r = await act(() => api.post<Num>('/api/settings/evolution/numbers', { label }), 'Número criado');
    if (r) {
      setName('');
      info.reload();
      setQrFor(r);
    }
  };

  return (
    <div className="card" data-tour="evolution-numbers">
      <h2 style={{ margin: 0 }}>
        <ChannelIcon channel="whatsapp" size={18} /> WhatsApp por QR code (Evolution API)
      </h2>
      {!enabled ? (
        <p className="muted">A Evolution API ainda não está configurada neste servidor. Defina PGHL_EVOLUTION_URL e PGHL_EVOLUTION_KEY no .env e reinicie.</p>
      ) : (
        <>
          <p className="muted small">
            Conecte até {max_numbers} números por subconta escaneando um QR code. Quem escreve é respondido pelo mesmo número. Sem janela de 24 horas e sem templates. Atenção: é uma conexão não oficial; evite disparos em massa e aqueça números novos para reduzir o risco de bloqueio.
          </p>
          {numbers.length ? (
            <table className="t">
              <thead>
                <tr>
                  <th>Número</th>
                  <th>Status</th>
                  <th>Última atividade</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {numbers.map((n) => (
                  <tr key={n.id}>
                    <td>
                      {n.label}
                      {n.phone && <div className="muted small">+{n.phone}</div>}
                    </td>
                    <td>
                      <Badge tone={STATUS[n.status].tone}>{STATUS[n.status].text}</Badge>
                      {n.last_error && n.status !== 'open' && <div className="muted small">{n.last_error}</div>}
                    </td>
                    <td className="muted small">{n.last_webhook_at ? new Date(n.last_webhook_at).toLocaleString('pt-BR') : '–'}</td>
                    <td>
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        {n.status !== 'open' ? (
                          <button className="btn small" onClick={() => setQrFor(n)}>
                            Conectar
                          </button>
                        ) : (
                          <button
                            className="btn small secondary"
                            onClick={async () => confirmAsk(`Desconectar “${n.label}”? Será preciso escanear o QR code de novo.`) && (await act(() => api.post(`/api/settings/evolution/numbers/${n.id}/disconnect`), 'Desconectado')) && info.reload()}
                          >
                            Desconectar
                          </button>
                        )}
                        <button
                          className="btn small secondary"
                          aria-label={`Remover ${n.label}`}
                          onClick={async () => confirmAsk(`Remover “${n.label}”? As conversas continuam, mas as respostas a esses contatos passam a sair por outro número.`) && (await act(() => api.del(`/api/settings/evolution/numbers/${n.id}`), 'Removido')) && info.reload()}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Nenhum número conectado ainda.</p>
          )}
          {numbers.length < max_numbers && (
            <div className="row" style={{ gap: 8, alignItems: 'flex-end', marginTop: 12 }}>
              <div style={{ flex: 1 }}>
                <Field label="Nome do novo número">
                  <Input value={name} onChange={setName} placeholder="Ex.: Comercial" />
                </Field>
              </div>
              <button className="btn" onClick={add} disabled={!name.trim()}>
                + Adicionar número
              </button>
            </div>
          )}
          {info.data.history && numbers.some((n) => n.status === 'open') && <History numbers={numbers.filter((n) => n.status === 'open')} />}
          <MediaLibrary />
        </>
      )}
      {qrFor && (
        <QrModal
          num={qrFor}
          onClose={() => {
            setQrFor(null);
            info.reload();
          }}
          onDone={() => info.reload()}
        />
      )}
    </div>
  );
}
