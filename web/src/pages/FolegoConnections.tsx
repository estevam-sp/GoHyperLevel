/* i18n-ignore */
// Fork Fôlego: tudo o que o cliente precisa conectar, numa tela só (área "channels").
import { useState } from 'react';
import { PageHead } from '../ui';
import { can, useSession } from '../session';
import { CalendarConnections } from './OAuthConnect';
import { Slot } from '../slots';
import { AdsConnections } from './AdsConnect';
import { MetaSettings } from './MetaChannels';
import { useFolego } from './FolegoAgenda';
import { AppDetail, AppGrid } from './FolegoAppGrid';
import { EvolutionNumbersCard } from './EvolutionNumbers';
import { FolegoFunilCard } from './FolegoFunil';
import { MetaPagesCard } from './MetaPages';
import { SocialCommentsSettings } from './SocialComments';

const LAST = 'pghl-conexao';

export function FolegoConnections() {
  const channels = can(useSession(), 'channels');
  const folego = useFolego();
  // A volta do login (Google/Meta) traz parâmetros na URL: reabre o app de onde a pessoa saiu.
  const [picked, setPicked] = useState(() => (location.search ? (sessionStorage.getItem(LAST) ?? '') : ''));
  const open = (key: string) => (sessionStorage.setItem(LAST, key), setPicked(key));
  if (folego) {
    const apps = [
      { key: 'google-agenda', name: 'Google Agenda', icon: 'calendar', body: <div className="card"><CalendarConnections /></div> },
      ...(channels
        ? [
            { key: 'whatsapp', name: 'WhatsApp', icon: 'whatsapp', body: <EvolutionNumbersCard /> },
            { key: 'meta', name: 'Facebook e Instagram', icon: 'instagram', body: <><MetaPagesCard /><SocialCommentsSettings /><MetaSettings /></> },
            { key: 'ads', name: 'Contas de anúncios', icon: 'attribution', body: <AdsConnections accountsOnly /> },
          ]
        : []),
    ];
    const app = apps.find((a) => a.key === picked);
    if (app)
      return (
        <AppDetail app={app} back={() => open('')}>
          {app.body}
        </AppDetail>
      );
    return (
      <>
        <PageHead title="Conexões" sub="Clique em um app para conectar." />
        <AppGrid apps={apps} onOpen={open} />
        {channels && <FolegoFunilCard />}
      </>
    );
  }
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
