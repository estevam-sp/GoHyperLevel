// Fork Fôlego: com a flag "folego_funil", abrir um contato mostra só a ficha (sem a lista ao lado).
import { Suspense, type ReactNode } from 'react';
import { lazyPages } from './lazy';
import { Spinner } from './ui';
import { useFolego } from './pages/FolegoAgenda';

const { ContactDetail } = lazyPages(() => import('./pages/Contacts'), 'ContactDetail');

export function FolegoContactsRoute({ id, children }: { id?: string; children: ReactNode }) {
  const folego = useFolego();
  if (!folego || !id) return <>{children}</>;
  return (
    <Suspense fallback={<Spinner />}>
      <ContactDetail key={id} id={id} />
    </Suspense>
  );
}
