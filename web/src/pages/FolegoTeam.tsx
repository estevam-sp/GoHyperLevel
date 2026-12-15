/* i18n-ignore */
// Fork Fôlego: equipe da subconta — cadastrar funcionários e escolher o que cada um acessa (área "team").
import { useState } from 'react';
import { api } from '../api';
import { useSession } from '../session';
import { Badge, Check, Empty, Field, Input, Modal, PageHead, Spinner, act, confirmAsk, toast, useLoad } from '../ui';
import { AREA_PT } from './folegoAreas';

type Member = { id: string; email: string; name: string; permissions: string[] | null; me: boolean; editable: boolean };
type Edit = { id?: string; email: string; name: string; password: string; permissions: string[] };

const PRESETS: [string, string[]][] = [
  ['Atendimento', ['dashboard', 'conversations', 'contacts', 'tasks', 'calendars']],
  ['Vendas', ['dashboard', 'conversations', 'contacts', 'tasks', 'calendars', 'opportunities']],
  ['Gerente', ['dashboard', 'conversations', 'contacts', 'tasks', 'calendars', 'opportunities', 'campaigns', 'funnels', 'forms', 'channels', 'team']],
];

export function FolegoTeam() {
  const session = useSession();
  const list = useLoad(() => api.get<{ members: Member[]; areas: string[] }>('/api/folego/team'), []);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [invite, setInvite] = useState('');
  if (!list.data) return list.error ? <p className="muted">{list.error}</p> : <Spinner />;
  const { members, areas } = list.data;
  const account = session.locations.find((l) => l.id === session.locationId)?.name ?? '';
  const only = (p: string[]) => p.filter((x) => areas.includes(x));

  const save = async () => {
    if (!edit) return;
    const body = { name: edit.name, permissions: edit.permissions, ...(edit.password ? { password: edit.password } : {}) };
    const ok = await act(() => (edit.id ? api.put(`/api/folego/team/${edit.id}`, body) : api.post('/api/folego/team', { ...body, email: edit.email })), 'Salvo');
    if (!ok) return;
    if (!edit.id) setInvite(`Olá${edit.name ? ', ' + edit.name : ''}! Seu acesso ao CRM está pronto.\n\nEndereço: ${window.location.origin}/app\nE-mail: ${edit.email}\nSenha: ${edit.password}\n\nTroque a senha no primeiro acesso (Meu perfil).`);
    setEdit(null);
    void list.reload();
  };
  const remove = async (m: Member) => {
    if (!confirmAsk(`Excluir o acesso de ${m.name}?`)) return;
    if (await act(() => api.del(`/api/folego/team/${m.id}`), 'Acesso excluído')) void list.reload();
  };
  const summary = (p: string[] | null) => (p === null ? 'Todas as áreas' : p.map((x) => AREA_PT[x] ?? x).join(', '));

  return (
    <>
      <PageHead title="Equipe" sub={`Quem acessa ${account} e o que cada pessoa pode ver.`}>
        <button className="btn" onClick={() => setEdit({ email: '', name: '', password: '', permissions: only(PRESETS[0][1]) })}>+ Adicionar pessoa</button>
      </PageHead>
      {!members.length ? (
        <Empty>Ninguém cadastrado nesta subconta ainda.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>Pessoa</th>
                <th>Acesso</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>
                    <strong>{m.name}</strong> {m.me && <Badge tone="blue">você</Badge>}
                    <div className="muted small">{m.email}</div>
                  </td>
                  <td className="muted small">{summary(m.permissions)}</td>
                  <td className="actions">
                    {m.editable && (
                      <>
                        <button className="btn small secondary" onClick={() => setEdit({ id: m.id, email: m.email, name: m.name, password: '', permissions: m.permissions === null ? areas : only(m.permissions) })}>Editar</button>
                        <button className="btn small ghost" onClick={() => remove(m)}>Excluir</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && (
        <Modal
          title={edit.id ? 'Editar acesso' : 'Nova pessoa'}
          onClose={() => setEdit(null)}
          footer={<button className="btn" disabled={!edit.permissions.length || (!edit.id && (!edit.email || !edit.password))} onClick={save}>Salvar</button>}
        >
          {!edit.id && (
            <Field label="E-mail">
              <Input type="email" value={edit.email} onChange={(v) => setEdit({ ...edit, email: v })} />
            </Field>
          )}
          <Field label="Nome">
            <Input value={edit.name} onChange={(v) => setEdit({ ...edit, name: v })} />
          </Field>
          <Field label={edit.id ? 'Nova senha (vazio = não muda)' : 'Senha inicial'}>
            <Input type="password" value={edit.password} onChange={(v) => setEdit({ ...edit, password: v })} autoComplete="new-password" />
          </Field>
          <Field label="Perfil rápido">
            <div className="actions">
              {PRESETS.map(([label, p]) => (
                <button key={label} type="button" className="btn small secondary" onClick={() => setEdit({ ...edit, permissions: only(p) })}>{label}</button>
              ))}
            </div>
          </Field>
          <Field label="O que essa pessoa pode acessar">
            <div className="grid2">
              {areas.map((k) => (
                <Check key={k} checked={edit.permissions.includes(k)} onChange={(on) => setEdit({ ...edit, permissions: on ? [...edit.permissions, k] : edit.permissions.filter((x) => x !== k) })} label={AREA_PT[k] ?? k} />
              ))}
            </div>
          </Field>
        </Modal>
      )}
      {invite && (
        <Modal title="Acesso criado – envie para a pessoa" onClose={() => setInvite('')} footer={<button className="btn" onClick={() => { void navigator.clipboard?.writeText(invite); toast('Copiado'); }}>Copiar mensagem</button>}>
          <p className="muted small">O sistema não envia e-mail. Copie a mensagem e mande por WhatsApp ou e-mail.</p>
          <textarea readOnly value={invite} rows={8} style={{ width: '100%' }} onFocus={(e) => e.currentTarget.select()} />
        </Modal>
      )}
    </>
  );
}
