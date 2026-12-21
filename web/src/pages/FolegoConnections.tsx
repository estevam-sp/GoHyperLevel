/* i18n-ignore */
// Fork Fôlego: tudo o que o cliente precisa conectar, numa tela só (área "channels").
import { PageHead } from '../ui';
import { can, useSession } from '../session';
import { CalendarConnections } from './OAuthConnect';
import { Slot } from '../slots';
import { AdsConnections } from './AdsConnect';
import { MetaSettings } from './MetaChannels';

export function FolegoConnections() {
  const channels = can(useSession(), 'channels');
  return (
    <>
      <PageHead title="Conexões" sub={channels ? 'Conecte o Google Agenda, o WhatsApp, a página do Facebook, o Instagram e as contas de anúncios desta subconta.' : 'Conecte a sua agenda do Google.'} />
      <div className="card" style={{ maxWidth: 900 }}>
        <CalendarConnections />
      </div>
      {channels && (
        <>
          <Slot name="channels.meta" />
          <AdsConnections accountsOnly />
          <MetaSettings />
        </>
      )}
    </>
  );
}
