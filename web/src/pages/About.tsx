import { useState } from 'react';
import { useAppInfo } from '../demo';
import { useSession } from '../session';
import { Modal } from '../ui';

/**
 * Rodapé da barra lateral: "<marca> · Sobre". O aviso de licença (AGPL-3.0) fica nesta janela, sempre acessível a quem usa o
 * sistema – em vez de uma marca d'água no menu. Não esconda nem apague: a AGPL exige manter os avisos legais e oferecer o
 * código-fonte a quem usa o sistema pela rede. Texto fixo em português (fork da agência).
 */

export function AboutLink() {
  const [open, setOpen] = useState(false);
  const info = useAppInfo();
  const session = useSession();
  if (session.user?.role !== 'admin') return null; // só a agência vê; clientes não
  const brand = session.branding?.name || 'Fôlego CRM';
  return (
    <>
      <button type="button" className="version-tag about-link" onClick={() => setOpen(true)} aria-haspopup="dialog">
        {brand} · Sobre
      </button>
      {open && (
        <Modal title={`Sobre o ${brand}`} onClose={() => setOpen(false)}>
          <p>
            {brand} é um sistema de CRM, automação e atendimento. Ele é construído sobre o <b>HyperLevel</b>
            {info ? ` (versão ${info.version})` : ''}, um software livre.
          </p>
          <h3 style={{ marginBottom: 4 }}>Licença</h3>
          <p>
            O HyperLevel é distribuído sob a <b>GNU Affero General Public License v3.0 (AGPL-3.0)</b>. Este software é fornecido <b>sem garantia de qualquer tipo</b>, nos termos da licença.
            Você pode usá-lo, estudá-lo, modificá-lo e redistribuí-lo conforme a AGPL.
          </p>
          <p className="muted small">O código-fonte e os avisos de terceiros estão disponíveis mediante solicitação ao administrador.</p>
        </Modal>
      )}
    </>
  );
}
