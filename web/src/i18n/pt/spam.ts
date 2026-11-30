import type { Catalog } from '../registry';

/** Português (Brasil) – marcar como spam e bloquear remetente (pages/InboxSpam.tsx). */
export default {
  Spam: 'Spam',
  Belästigung: 'Assédio',
  Sonstiges: 'Outros',
  Blockiert: 'Bloqueado',
  '{m} Nachrichten, {c} Anrufe abgefangen': '{m} mensagens e {c} ligações interceptadas',
  'Blockierung aufgehoben': 'Bloqueio removido',
  Entsperren: 'Desbloquear',
  'Als Spam markieren und Absender blockieren': 'Marcar como spam e bloquear o remetente',
  'Als Spam markieren & blockieren': 'Marcar como spam e bloquear',
  'Absender blockiert': 'Remetente bloqueado',
  Blockieren: 'Bloquear',
  'Neue Nachrichten dieses Absenders werden still archiviert – ohne Benachrichtigung und ohne Workflow. Anrufe werden abgewiesen. Die Konversation verschwindet aus dem Posteingang (Filter „Spam“).':
    'Novas mensagens deste remetente são arquivadas em silêncio – sem notificação e sem workflow. As ligações são recusadas. A conversa sai da caixa de entrada (filtro “Spam”).',
  Grund: 'Motivo',
  'Notiz (optional)': 'Nota (opcional)',
  'Rückgängig jederzeit mit „Entsperren“ in der Konversation.': 'Dá para desfazer a qualquer momento com “Desbloquear” na conversa.',
} satisfies Catalog;
