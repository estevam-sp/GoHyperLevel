/* i18n-ignore */
// Fork Fôlego: tudo o que o cliente precisa conectar, numa tela só (área "channels").
import { PageHead } from '../ui';
import { Slot } from '../slots';
import { AdsConnections } from './AdsConnect';
import { MetaSettings } from './MetaChannels';

export function FolegoConnections() {
  return (
    <>
      <PageHead title="Conexões" sub="Conecte o WhatsApp, a página do Facebook, o Instagram e as contas de anúncios desta subconta." />
      <Slot name="channels.meta" />
      <AdsConnections accountsOnly />
      <MetaSettings />
    </>
  );
}
