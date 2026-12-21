/* i18n-ignore */
// Fork Fôlego: "Conectar WhatsApp com a Meta" (Embedded Signup). O cliente entra no Facebook, escolhe ou cria o número e o CRM grava tudo.
// Só aparece quando o servidor tem META_APP_ID e META_EMBEDDED_CONFIG_ID; o modo manual continua logo abaixo.
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { act, useLoad } from '../ui';

const SDK = 'https://connect.facebook.net/pt_BR/sdk.js';
const ORIGINS = ['https://www.facebook.com', 'https://web.facebook.com'];

let sdk: Promise<any> | null = null;
function loadSdk(appId: string, version: string): Promise<any> {
  if (sdk) return sdk;
  sdk = new Promise((resolve, reject) => {
    const w = window as any;
    w.fbAsyncInit = () => {
      w.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version });
      resolve(w.FB);
    };
    const s = document.createElement('script');
    s.src = SDK;
    s.async = true;
    s.onerror = () => {
      sdk = null;
      reject(new Error('Não consegui carregar o login da Meta. Verifique bloqueadores de anúncio e tente de novo.'));
    };
    document.head.appendChild(s);
  });
  return sdk;
}

export function FolegoWhatsAppSignup({ reconnect, onDone }: { reconnect?: boolean; onDone: () => void | Promise<void> }) {
  const cfg = useLoad(() => api.get('/api/settings/meta/embedded'), []);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const stop = useRef<() => void>(() => {});
  useEffect(() => () => stop.current(), []);
  const d = cfg.data;
  if (!d?.enabled) return null;

  const start = async () => {
    setMsg('');
    setBusy(true);
    let code = '';
    let ids: { phone_number_id: string; waba_id: string } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (text = '') => {
      window.removeEventListener('message', onMessage);
      if (timer) clearTimeout(timer);
      stop.current = () => {};
      setBusy(false);
      if (text) setMsg(text);
    };
    const send = async () => {
      if (!code || !ids) return;
      const body = { code, ...ids };
      end();
      setBusy(true);
      const r = await act(() => api.post('/api/settings/meta/embedded', body), 'WhatsApp conectado');
      setBusy(false);
      if (r) await onDone();
    };
    const onMessage = (ev: MessageEvent) => {
      if (!ORIGINS.includes(ev.origin)) return;
      let data: any;
      try {
        data = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
      } catch {
        return;
      }
      if (data?.type !== 'WA_EMBEDDED_SIGNUP') return;
      if (data.event === 'FINISH' && data.data?.phone_number_id && data.data?.waba_id) {
        ids = { phone_number_id: String(data.data.phone_number_id), waba_id: String(data.data.waba_id) };
        void send();
      } else if (data.event === 'CANCEL') end('Conexão cancelada antes de terminar.');
      else if (data.event === 'ERROR') end('A Meta não conseguiu concluir a conexão. Tente de novo.');
    };
    window.addEventListener('message', onMessage);
    stop.current = () => end();
    try {
      const FB = await loadSdk(d.app_id, d.api_version);
      FB.login(
        (resp: any) => {
          if (!resp?.authResponse?.code) return end('Login cancelado.');
          code = resp.authResponse.code;
          // O código vale poucos minutos; os dados do número chegam logo em seguida pelo evento da Meta.
          timer = setTimeout(() => !ids && end('A Meta não enviou os dados do número. Tente de novo.'), 60_000);
          void send();
        },
        { config_id: d.config_id, response_type: 'code', override_default_response_type: true, extras: { setup: {}, featureType: '', sessionInfoVersion: '3' } },
      );
    } catch (e) {
      end((e as Error).message);
    }
  };

  return (
    <div style={{ marginBottom: 12 }}>
      {reconnect && <p className="meta-result err">O acesso do WhatsApp venceu ou foi retirado. Reconecte para voltar a enviar e receber.</p>}
      <p className="muted small">Entre com o Facebook, escolha ou crie o número e pronto: o CRM grava tudo e liga o recebimento de mensagens.</p>
      <button className="btn" disabled={busy} onClick={start}>
        {busy ? 'Conectando…' : reconnect ? 'Reconectar WhatsApp' : 'Conectar WhatsApp com a Meta'}
      </button>
      {msg && <p className="muted small">{msg}</p>}
    </div>
  );
}
