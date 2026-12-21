import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { messagePage } from '../core/page.js'; // Fork
import { join } from 'node:path';
import type { Module } from '../core/app.js';
import { parseJson } from '../core/db.js';
import { html, HttpError, bad, notFound, str, type Ctx } from '../core/http.js';
import { id, normalizePhone, now, token } from '../core/util.js';
import { getContact, logActivity, upsertContact, type Contact } from '../services/contacts.js';
import { evolutionAd } from './folego-ad-source.js';
import { getOrCreateConversation } from '../services/messaging.js';
import { inboundGate } from '../services/inbound-gate.js';
import { sameSecret, waRecipient, type MetaChannel } from '../services/meta.js';
import { render } from '../core/template.js';
import { registerActions } from '../services/wfx-kit.js';

/**
 * WhatsApp por QR code via Evolution API v2 (instalação própria, Baileys – não oficial).
 *
 * - A Evolution é da agência: URL e apikey ficam no ambiente (PGHL_EVOLUTION_URL, PGHL_EVOLUTION_KEY), nunca no navegador.
 * - Cada subconta tem de 1 a 6 números ("evo_numbers"); cada número é uma instância da Evolution (hl-<id>).
 * - Mensagens entram como canal `whatsapp` (mesmo ícone, filtros, workflows e MCP do WhatsApp oficial), com a origem
 *   "WhatsApp · <rótulo do número>". A resposta sai pelo número com o qual o contato falou por último.
 * - Se a subconta tem algum número conectado, o envio de texto livre passa por aqui (sem janela de 24 h, sem templates);
 *   templates da Meta continuam indo pelo módulo oficial. Ganchos em meta-channels.ts: waOverride, waStatus, waAlways.
 * - Testes trocam a rede por app.services.evoFetch.
 *
 * Aviso: o protocolo não oficial pode levar a banimento de número. Evite disparo em massa e aqueça números novos.
 */

const MAX_NUMBERS = 6;
const MEDIA_MAX = 16 * 1024 * 1024; // limite do WhatsApp para vídeo/documento
const BODY_LIMIT = Math.ceil(MEDIA_MAX * 1.4) + 64 * 1024; // base64 + JSON
const MEDIA_MIME = /^(image\/(png|jpeg|gif|webp)|video\/(mp4|quicktime|3gpp|webm)|audio\/(mpeg|ogg|mp4|aac|wav|x-m4a|webm|amr)|application\/(pdf|msword|vnd\.ms-excel|vnd\.ms-powerpoint|zip|vnd\.openxmlformats-officedocument\.[\w.+-]+)|text\/(plain|csv))$/;
const EXT: Record<string, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/3gpp': '.3gp', 'video/webm': '.webm', 'audio/mpeg': '.mp3', 'audio/ogg': '.ogg', 'audio/mp4': '.m4a', 'audio/aac': '.aac', 'audio/wav': '.wav', 'audio/x-m4a': '.m4a', 'audio/webm': '.webm', 'audio/amr': '.amr', 'application/pdf': '.pdf', 'text/plain': '.txt', 'text/csv': '.csv' };
export type MediaKind = 'image' | 'video' | 'audio' | 'document';
export const kindOfMime = (mime: string): MediaKind => (mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'document');
const KIND_LABEL: Record<MediaKind, string> = { image: '📷 Imagem', video: '🎬 Vídeo', audio: '🎤 Áudio', document: '📎 Documento' };
const TEXT_MAX = 4000;
const EVENTS = ['QRCODE_UPDATED', 'CONNECTION_UPDATE', 'MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'MESSAGES_DELETE'];
const HOOK_VERSION = 2; // Fork: números antigos registram o webhook de novo para receber os eventos novos
const preview = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 140);

interface EvoNumber {
  id: string;
  location_id: string;
  label: string;
  instance: string;
  secret: string;
  phone: string;
  status: 'new' | 'connecting' | 'open' | 'close';
  last_error: string | null;
  last_webhook_at: string | null;
  created_at: string;
  hook_v?: number;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Corpo de texto de uma mensagem do Baileys; mídia vira um rótulo legível. */
export function messageText(message: any): string {
  const m = message ?? {};
  const text = m.conversation ?? m.extendedTextMessage?.text ?? m.imageMessage?.caption ?? m.videoMessage?.caption ?? m.documentMessage?.caption ?? m.buttonsResponseMessage?.selectedDisplayText ?? m.listResponseMessage?.title ?? '';
  if (text) return String(text);
  if (m.imageMessage) return '📷 Imagem';
  if (m.videoMessage) return '🎬 Vídeo';
  if (m.audioMessage) return '🎤 Áudio';
  if (m.documentMessage) return `📎 Documento${m.documentMessage.fileName ? `: ${m.documentMessage.fileName}` : ''}`;
  if (m.stickerMessage) return '🙂 Figurinha';
  if (m.locationMessage) return '📍 Localização';
  if (m.contactMessage || m.contactsArrayMessage) return '👤 Contato';
  return '';
}

/** Número (só dígitos) de um JID; `@lid` só vale com o número real em `senderPn`/`remoteJidAlt`. */
export function jidNumber(key: any): string {
  const jid = String(key?.remoteJid ?? '');
  if (jid.endsWith('@s.whatsapp.net')) return jid.split('@')[0].split(':')[0].replace(/\D/g, '');
  const alt = String(key?.senderPn ?? key?.remoteJidAlt ?? key?.participantPn ?? '');
  if (alt.endsWith('@s.whatsapp.net')) return alt.split('@')[0].split(':')[0].replace(/\D/g, '');
  return '';
}

/** Mídia de uma mensagem do Baileys (o arquivo em si vem de /chat/getBase64FromMediaMessage). */
export function mediaOf(message: any): { kind: MediaKind; mime: string; name: string } | undefined {
  const m = message ?? {};
  const pick = (node: any, kind: MediaKind) => (node ? { kind, mime: String(node.mimetype ?? '').split(';')[0], name: String(node.fileName ?? '') } : undefined);
  return pick(m.imageMessage, 'image') ?? pick(m.videoMessage, 'video') ?? pick(m.audioMessage, 'audio') ?? pick(m.documentMessage, 'document') ?? pick(m.documentWithCaptionMessage?.message?.documentMessage, 'document');
}

const STATUS_RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3 };
/** Status da Evolution (ack do WhatsApp) → status da mensagem. */
export function mapAck(s: unknown): 'sent' | 'delivered' | 'read' | 'failed' | undefined {
  const v = String(s ?? '').toUpperCase();
  if (v === 'SERVER_ACK' || v === 'SENT') return 'sent';
  if (v === 'DELIVERY_ACK' || v === 'DELIVERED') return 'delivered';
  if (v === 'READ' || v === 'PLAYED') return 'read';
  if (v === 'ERROR' || v === 'FAILED') return 'failed';
  return undefined;
}

export const evolutionWaModule: Module = {
  name: 'evolution-wa',
  migrations: [
    [
      '001-init',
      `
      CREATE TABLE evo_numbers (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        label TEXT NOT NULL DEFAULT '', instance TEXT NOT NULL UNIQUE, secret TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new',
        last_error TEXT, last_webhook_at TEXT, created_at TEXT NOT NULL
      );
      CREATE INDEX evo_numbers_loc ON evo_numbers(location_id, created_at);
      CREATE TABLE evo_contacts (
        location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
        number_id TEXT NOT NULL REFERENCES evo_numbers(id) ON DELETE CASCADE,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (location_id, contact_id)
      );
      `,
    ],
    [
      // Mídia: arquivos das mensagens, biblioteca de mídia da subconta e mensagens agendadas.
      '002-media',
      `
      CREATE TABLE evo_media (
        message_id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        file TEXT NOT NULL, mime TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
      );
      CREATE TABLE evo_library (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        label TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', file TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX evo_library_label ON evo_library(location_id, label COLLATE NOCASE);
      CREATE TABLE evo_scheduled (
        id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
        contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE, user_id TEXT,
        body TEXT NOT NULL DEFAULT '', file TEXT, mime TEXT, name TEXT, number_id TEXT,
        send_at TEXT NOT NULL, cancel_on_reply INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'pending', error TEXT, created_at TEXT NOT NULL, sent_at TEXT
      );
      CREATE INDEX evo_scheduled_due ON evo_scheduled(status, send_at);
      CREATE INDEX evo_scheduled_contact ON evo_scheduled(location_id, contact_id, status);
      `,
    ],
    [
      // Fork: a Evolution não guarda as mensagens novas; guardamos a da mídia para baixar o arquivo (agora ou depois).
      '005-folego-midia',
      `CREATE TABLE evo_raw (message_id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE, raw TEXT NOT NULL);`,
    ],
    [
      // Fork Fôlego: foto de perfil guardada no servidor.
      '004-folego-foto',
      `CREATE TABLE evo_avatars (contact_id TEXT PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE, location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE, file TEXT NOT NULL DEFAULT '', checked_at TEXT NOT NULL);`,
    ],
    [
      // Fork Fôlego: mensagem apagada para todos (fica salva, com aviso) e anúncio de origem na própria mensagem.
      '003-folego-apagada-anuncio',
      `
      ALTER TABLE messages ADD COLUMN deleted_at TEXT;
      ALTER TABLE messages ADD COLUMN folego_ad TEXT;
      ALTER TABLE evo_numbers ADD COLUMN hook_v INTEGER NOT NULL DEFAULT 0;
      `,
    ],
  ],
  register(app) {
    const { db, router } = app;
    /** Recursos novos (aviso de apagada, histórico) só onde a função `folego_funil` está ligada. */
    const folego = (loc: string): boolean => !!app.services.folegoOn?.(loc);
    const fetcher = (): FetchLike => app.services.evoFetch ?? ((u: string, i?: RequestInit) => fetch(u, i));
    const baseUrl = () => String(process.env.PGHL_EVOLUTION_URL ?? '').replace(/\/+$/, '');
    const apiKey = () => String(process.env.PGHL_EVOLUTION_KEY ?? '');
    const enabled = () => !!baseUrl() && !!apiKey();
    /** Endereço pelo qual a Evolution alcança o HyperLevel (na rede do Docker: http://gohigh:4700). */
    const hookBase = () => String(process.env.PGHL_EVOLUTION_WEBHOOK_BASE ?? '').replace(/\/+$/, '') || app.baseUrl();

    /** Chamada à Evolution; erros viram 502 legíveis. */
    const evo = async <T = any>(method: string, path: string, body?: unknown, timeoutMs = 20_000): Promise<T> => {
      if (!enabled()) throw bad('Evolution API não configurada no servidor (PGHL_EVOLUTION_URL e PGHL_EVOLUTION_KEY)');
      let res: Response;
      try {
        res = await fetcher()(`${baseUrl()}${path}`, {
          method,
          headers: { apikey: apiKey(), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        throw new HttpError(502, `Evolution API inacessível: ${(e as Error).message}`);
      }
      const raw = await res.text();
      let data: any;
      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {
        data = { raw: raw.slice(0, 300) };
      }
      if (!res.ok) {
        const m = data?.response?.message ?? data?.message ?? data?.error ?? raw.slice(0, 200);
        throw new HttpError(502, `Evolution API: ${Array.isArray(m) ? m.join(', ') : typeof m === 'string' ? m : JSON.stringify(m)}`.slice(0, 300));
      }
      return data as T;
    };

    // --- números -------------------------------------------------------------------------
    const numbersOf = (loc: string) => db.all<EvoNumber>('SELECT * FROM evo_numbers WHERE location_id = ? ORDER BY created_at, rowid', loc);
    const numberOf = (loc: string, nid: string) => db.get<EvoNumber>('SELECT * FROM evo_numbers WHERE location_id = ? AND id = ?', loc, nid);
    const connected = (loc: string) => numbersOf(loc).filter((n) => n.status === 'open');
    const numberOut = (n: EvoNumber) => ({ id: n.id, label: n.label, phone: n.phone, status: n.status, last_error: n.last_error, last_webhook_at: n.last_webhook_at });
    // Envio avulso (relatórios agendados): número ou grupo, sem criar contato nem conversa.
    app.services.evoSend = async (numberId: string, to: string, text: string) => {
      const n = db.get<EvoNumber>('SELECT * FROM evo_numbers WHERE id = ?', numberId);
      if (!n) throw bad('Número de envio não encontrado');
      if (n.status !== 'open') throw bad(`O número “${n.label}” está desconectado (Configurações → Canais)`);
      await evo('POST', `/message/sendText/${n.instance}`, { number: to, text });
    };
    // Aviso para a equipe: o eco deste envio não pode virar contato/conversa (ver receive).
    const teamEcho = new Map<string, number>();
    const echoKey = (numberId: string, digits: string, text: string) => `${numberId}|${digits.slice(-8)}|${text.trim()}`;
    app.services.evoTeamSend = async (numberId: string, to: string, text: string) => {
      for (const [k, until] of teamEcho) if (until < Date.now()) teamEcho.delete(k);
      if (!to.endsWith('@g.us')) teamEcho.set(echoKey(numberId, to, text), Date.now() + 600_000);
      await app.services.evoSend(numberId, to, text);
    };
    app.services.evoGroups = async (numberId: string): Promise<{ id: string; name: string }[]> => {
      const n = db.get<EvoNumber>('SELECT * FROM evo_numbers WHERE id = ?', numberId);
      if (!n || n.status !== 'open') return [];
      const list = await evo<any>('GET', `/group/fetchAllGroups/${n.instance}?getParticipants=false`, undefined, 45_000);
      return (Array.isArray(list) ? list : []).filter((g) => String(g?.id ?? '').endsWith('@g.us')).map((g) => ({ id: String(g.id), name: String(g.subject ?? g.id).slice(0, 120) }));
    };

    const setStatus = (nid: string, status: EvoNumber['status'], phone?: string) => db.run('UPDATE evo_numbers SET status = ?, phone = COALESCE(NULLIF(?, \'\'), phone), last_error = CASE WHEN ? = \'open\' THEN NULL ELSE last_error END WHERE id = ?', status, phone ?? '', status, nid);
    const noteError = (nid: string, msg: string | null) => db.run('UPDATE evo_numbers SET last_error = ? WHERE id = ?', msg ? msg.slice(0, 400) : null, nid);

    const webhookConfig = (n: EvoNumber) => ({ enabled: true, url: `${hookBase()}/hooks/evolution/${n.id}/${n.secret}`, byEvents: false, base64: false, events: EVENTS });
    /** A Evolution perdeu a instância (reinício, limpeza automática, apagada à mão): "The \"hl-…\" instance does not exist". */
    const isGone = (msg: string) => /instance does not exist|instance .*not found/i.test(msg);
    const GONE_MSG = 'A instância deste número não existe mais na Evolution. Vá em Configurações → Canais e clique em Conectar para ler o QR code de novo.';
    /** Recria a instância (mesmo nome e webhook) quando ela sumiu; o número precisa ler o QR code outra vez. */
    const ensureInstance = async (n: EvoNumber) => {
      try {
        await evo('POST', '/instance/create', { instanceName: n.instance, qrcode: true, integration: 'WHATSAPP-BAILEYS', rejectCall: false, groupsIgnore: true, readMessages: false, webhook: webhookConfig(n) });
      } catch (e) {
        if (!/already in use|j[áa] est[áa] em uso|already exists/i.test((e as Error).message)) throw e;
      }
    };
    const stateOf = (r: any): EvoNumber['status'] => {
      const s = String(r?.instance?.state ?? r?.state ?? '').toLowerCase();
      return s === 'open' ? 'open' : s === 'connecting' ? 'connecting' : 'close';
    };

    // --- ganchos para meta-channels.ts ---------------------------------------------------
    /** Subconta com número conectado: o WhatsApp não tem janela de 24 h. */
    app.services.waAlways = (loc: string) => enabled() && connected(loc).length > 0;
    app.services.waStatus = (loc: string, c: Contact) => {
      if (!enabled()) return undefined;
      const list = connected(loc);
      if (!list.length) return undefined;
      const to = waRecipient(c.phone);
      const pick = pickNumber(loc, c.id, list);
      return {
        configured: true,
        evolution: true,
        reachable: !!to,
        reason: to ? undefined : 'Contato sem número de telefone válido',
        via: list.length > 1 ? pick.label : undefined,
        window: { open: true, last_inbound_at: null, ends_at: null },
        templates: false,
        limit: TEXT_MAX,
      };
    };
    const pickNumber = (loc: string, contactId: string, list: EvoNumber[], wanted?: string): EvoNumber => {
      if (wanted) {
        const w = list.find((n) => n.id === wanted);
        if (w) return w;
      }
      const last = db.get<{ number_id: string }>('SELECT number_id FROM evo_contacts WHERE location_id = ? AND contact_id = ?', loc, contactId);
      return list.find((n) => n.id === last?.number_id) ?? list[0];
    };

    // --- armazenamento de mídia ---------------------------------------------------------------
    const mediaDir = () => join(app.config.dataDir, 'evo-media');
    const saveFile = (buf: Buffer, mime: string): string => {
      mkdirSync(mediaDir(), { recursive: true });
      const file = `${id(24)}${EXT[mime] ?? '.bin'}`;
      writeFileSync(join(mediaDir(), file), buf);
      return file;
    };
    const readStored = (file: string): Buffer => {
      if (!/^[\w.-]+$/.test(file)) throw notFound();
      const path = join(mediaDir(), file);
      if (!existsSync(path)) throw notFound('Arquivo de mídia não encontrado');
      return readFileSync(path);
    };
    /** `data:mime;base64,…` do navegador → bytes, com tipo permitido e tamanho dentro do limite do WhatsApp. */
    const parseData = (dataUrl: unknown, nameIn: unknown): { buf: Buffer; mime: string; name: string } => {
      const m = String(dataUrl ?? '').match(/^data:([\w/+.;=-]+?);base64,(.+)$/s);
      if (!m) throw bad('Envie o arquivo como data:-URL base64');
      const mime = m[1].split(';')[0].toLowerCase();
      if (!MEDIA_MIME.test(mime)) throw bad('Tipo de arquivo não aceito (use imagem, vídeo, áudio, PDF ou documento do Office)');
      const buf = Buffer.from(m[2], 'base64');
      if (!buf.length) throw bad('Arquivo vazio');
      if (buf.length > MEDIA_MAX) throw bad(`Arquivo maior que ${MEDIA_MAX / 1024 / 1024} MB (limite do WhatsApp)`);
      return { buf, mime, name: String(nameIn ?? '').replace(/[\\/\0]/g, '').slice(0, 120) || `arquivo${EXT[mime] ?? ''}` };
    };
    app.services.bodyLimits = [
      ...(app.services.bodyLimits ?? []),
      { match: (m: string, p: string) => m === 'POST' && (p === '/api/messages/evolution/send' || p === '/api/settings/evolution/library'), bytes: BODY_LIMIT },
    ];

    // --- envio (texto ou mídia) pelo número conectado ---------------------------------------
    interface Outgoing {
      contactId: string;
      body?: string;
      media?: { file: string; mime: string; name: string };
      userId?: string;
      source?: string;
      ignoreDnd?: boolean;
      numberId?: string;
      /** Milissegundos de "digitando…" antes do texto sair. */
      delay?: number;
    }
    const deliver = async (loc: string, input: Outgoing) => {
      const list = connected(loc);
      if (!list.length) throw bad('Nenhum número de WhatsApp conectado nesta subconta (Configurações → Canais)');
      const c = getContact(app, loc, input.contactId);
      if (!c) throw notFound('Contato não encontrado');
      const to = waRecipient(c.phone);
      if (!to) throw bad('Contato sem número de telefone válido');
      const text = String(input.body ?? '').trim();
      if (!input.media && !text) throw bad('Mensagem vazia');
      if (text.length > TEXT_MAX) throw bad(`Mensagem longa demais: ${text.length} de no máximo ${TEXT_MAX} caracteres`);
      const number = pickNumber(loc, c.id, list, input.numberId ?? (input.source === 'Workflow' ? app.services.funilAutoNumber?.(loc) : undefined));
      const kind = input.media ? kindOfMime(input.media.mime) : undefined;
      const body = text || (kind ? KIND_LABEL[kind] : '');
      const conversationId = getOrCreateConversation(app, loc, c.id);
      const source = `${input.source ?? 'manual'} · ${number.label}`;
      const msg: Record<string, any> = { id: id(), location_id: loc, conversation_id: conversationId, contact_id: c.id, channel: 'whatsapp', direction: 'out', subject: '', body, status: 'queued', error: '', source, user_id: input.userId ?? null, created_at: now() };
      if (input.media) msg.meta_media = JSON.stringify({ kind, filename: input.media.name, evo: true });
      db.insert('messages', msg);
      if (input.media) db.insert('evo_media', { message_id: msg.id, location_id: loc, file: input.media.file, mime: input.media.mime, name: input.media.name, size: 0, created_at: now() });
      db.run('UPDATE conversations SET last_message_at = ?, last_message = ? WHERE id = ?', msg.created_at, preview(body), conversationId);
      const fail = (error: string) => {
        db.run(`UPDATE messages SET status = 'failed', error = ? WHERE id = ?`, error, msg.id);
        return { ...msg, status: 'failed', error };
      };
      if (c.dnd && !input.ignoreDnd) return fail('Contato está com “Não perturbe” ativo');
      const channelDnd: string | undefined = input.ignoreDnd ? undefined : app.services.channelDnd?.(loc, c.id, 'whatsapp');
      if (channelDnd) return fail(channelDnd);
      const consent: { blocked?: string } | undefined = app.services.consentGate?.({ locationId: loc, contact: c, channel: 'whatsapp', purpose: undefined, bulk: false, ignoreDnd: !!input.ignoreDnd, messageId: msg.id, source: input.source });
      if (consent?.blocked) return fail(consent.blocked);
      try {
        let r: any;
        if (input.media) {
          const b64 = readStored(input.media.file).toString('base64');
          r =
            kind === 'audio'
              ? await evo<any>('POST', `/message/sendWhatsAppAudio/${number.instance}`, { number: to, audio: b64 }, 60_000)
              : await evo<any>('POST', `/message/sendMedia/${number.instance}`, { number: to, mediatype: kind, mimetype: input.media.mime, caption: text, media: b64, fileName: input.media.name }, 120_000);
        } else r = await evo<any>('POST', `/message/sendText/${number.instance}`, { number: to, text, ...(input.delay ? { delay: input.delay } : {}) });
        const keyId = String(r?.key?.id ?? '') || null;
        // O webhook da própria mensagem pode chegar antes desta linha: some com a cópia "celular" para não duplicar.
        if (keyId) db.run('DELETE FROM messages WHERE location_id = ? AND external_id = ? AND id != ?', loc, `evo:${number.id}:${keyId}`, msg.id);
        db.run(`UPDATE messages SET status = CASE WHEN status = 'queued' THEN 'sent' ELSE status END, provider_id = ?, external_id = ? WHERE id = ?`, keyId, keyId ? `evo:${number.id}:${keyId}` : null, msg.id);
        db.run('INSERT INTO evo_contacts (location_id, contact_id, number_id, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(location_id, contact_id) DO UPDATE SET number_id = excluded.number_id, updated_at = excluded.updated_at', loc, c.id, number.id, now());
        logActivity(app, loc, c.id, 'whatsapp.sent', `WhatsApp enviado (${number.label})${kind ? ` – ${KIND_LABEL[kind]}` : ''}`);
        return { ...msg, status: 'sent', provider_id: keyId };
      } catch (e) {
        if (isGone((e as Error).message)) {
          setStatus(number.id, 'close');
          noteError(number.id, GONE_MSG);
          return fail(GONE_MSG);
        }
        noteError(number.id, (e as Error).message);
        return fail((e as Error).message);
      }
    };

    /** Texto livre de WhatsApp (compositor, API, MCP, workflow): undefined quando não é para a Evolution (template, sem número). */
    app.services.waOverride = async (loc: string, input: { contactId: string; channel: MetaChannel; body?: string; template?: unknown; userId?: string; source?: string; ignoreDnd?: boolean; numberId?: string }) => {
      if (input.channel !== 'whatsapp' || input.template || !enabled() || !connected(loc).length) return undefined;
      return deliver(loc, input);
    };

    /** Fork: mídia vinda de outro módulo (ex.: foto de produto da loja) – guarda uma cópia e envia pelo número conectado. */
    app.services.waSendMedia = async (loc: string, input: { contactId: string; buf: Buffer; mime: string; name: string; caption?: string; source?: string }) => {
      if (!enabled() || !connected(loc).length) return undefined;
      const mime = input.mime.split(';')[0].trim().toLowerCase();
      if (!MEDIA_MIME.test(mime) || !input.buf.length || input.buf.length > MEDIA_MAX) throw bad('Arquivo de mídia inválido ou grande demais');
      return deliver(loc, { contactId: input.contactId, body: input.caption, media: { file: saveFile(input.buf, mime), mime, name: input.name }, source: input.source });
    };

    // --- biblioteca de mídia (fotos e vídeos prontos para o follow-up) ------------------------
    const libraryOf = (loc: string) => db.all('SELECT * FROM evo_library WHERE location_id = ? ORDER BY created_at DESC', loc);
    const libOut = (r: any) => ({ id: r.id, label: r.label, name: r.name, mime: r.mime, kind: kindOfMime(r.mime), size: r.size, created_at: r.created_at });
    const libraryByLabel = (loc: string, label: string) => db.get('SELECT * FROM evo_library WHERE location_id = ? AND label = ? COLLATE NOCASE', loc, label.trim());
    const addToLibrary = (loc: string, label: string, up: { buf: Buffer; mime: string; name: string }) => {
      if (libraryByLabel(loc, label)) throw bad(`Já existe uma mídia chamada “${label}” na biblioteca`);
      const row = { id: id(), location_id: loc, label, name: up.name, file: saveFile(up.buf, up.mime), mime: up.mime, size: up.buf.length, created_at: now() };
      db.insert('evo_library', row);
      return row;
    };
    router.get('/api/settings/evolution/library', 'location', (ctx) => libraryOf(ctx.locationId).map(libOut));
    router.post('/api/settings/evolution/library', 'location', (ctx) => {
      const label = str(ctx.body.label, 'Nome da mídia', { required: true, max: 60 });
      return libOut(addToLibrary(ctx.locationId, label, parseData(ctx.body.data, ctx.body.name)));
    });
    router.delete('/api/settings/evolution/library/:id', 'location', (ctx) => {
      const r = db.get('SELECT id FROM evo_library WHERE location_id = ? AND id = ?', ctx.locationId, ctx.params.id);
      if (!r) throw notFound('Mídia não encontrada');
      db.run('DELETE FROM evo_library WHERE id = ?', r.id);
      return { ok: true };
    });
    const serveInline = (row: { file: string; mime: string; name: string }) => ({
      __raw: true as const,
      status: 200,
      headers: { 'content-type': MEDIA_MIME.test(row.mime) ? row.mime : 'application/octet-stream', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': 'private, max-age=3600', 'content-disposition': `inline; filename="${row.name.replace(/[^\w.-]+/g, '_') || 'arquivo'}"` },
      body: readStored(row.file),
    });
    // Fork: planilha, documento e zip saem como download de verdade (o `sandbox` faz o navegador bloquear).
    const serve = (row: { file: string; mime: string; name: string }, loc?: string) => {
      const out = serveInline(row);
      if (!loc || !folego(loc) || /^(image|audio|video)\/|^application\/pdf$/.test(row.mime)) return out;
      const name = row.name || `arquivo${EXT[row.mime] ?? ''}`;
      const { 'content-security-policy': _csp, ...headers } = out.headers;
      return { ...out, headers: { ...headers, 'content-security-policy': "default-src 'none'", 'content-disposition': `attachment; filename="${name.replace(/[^\w.-]+/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}` } };
    };
    router.get('/api/settings/evolution/library/:id/file', 'location', (ctx) => {
      const r = db.get('SELECT * FROM evo_library WHERE location_id = ? AND id = ?', ctx.locationId, ctx.params.id);
      if (!r) throw notFound('Mídia não encontrada');
      return serve(r as any);
    });
    /** Arquivo de uma mensagem (recebida ou enviada) – a conversa mostra imagem, vídeo, áudio ou link. */
    router.get('/api/messages/evo-media/:id', 'location', async (ctx) => {
      const stored = () => db.get('SELECT * FROM evo_media WHERE location_id = ? AND message_id = ?', ctx.locationId, ctx.params.id);
      let r = stored();
      // Fork: conversa importada do histórico – o arquivo só é baixado quando alguém abre.
      if (!r && folego(ctx.locationId)) {
        await fetchOnOpen(ctx.locationId, ctx.params.id);
        r = stored();
      }
      if (!r && folego(ctx.locationId) && String(ctx.req.headers.accept ?? '').includes('text/html'))
        return html(messagePage('Arquivo indisponível', 'Este arquivo não chegou a ser salvo no CRM. Abra a conversa no celular para vê-lo.'), 404);
      if (!r) throw notFound('Mídia não encontrada');
      return serve(r as any, ctx.locationId);
    });

    // --- envio agora ou agendado, a partir do compositor ------------------------------------
    const resolveMedia = (loc: string, body: any): { file: string; mime: string; name: string } | undefined => {
      if (body.library_id) {
        const lib = db.get('SELECT * FROM evo_library WHERE location_id = ? AND id = ?', loc, String(body.library_id));
        if (!lib) throw notFound('Mídia da biblioteca não encontrada');
        return { file: lib.file, mime: lib.mime, name: lib.name || lib.label };
      }
      if (!body.data) return undefined;
      const up = parseData(body.data, body.name);
      const label = String(body.save_label ?? '').trim();
      if (label) {
        const row = addToLibrary(loc, label.slice(0, 60), up);
        return { file: row.file, mime: row.mime, name: row.name };
      }
      return { file: saveFile(up.buf, up.mime), mime: up.mime, name: up.name };
    };
    router.get('/api/messages/evolution/status', 'location', (ctx) => {
      const cid = str(ctx.query.get('contact_id'), 'Contato', { required: true });
      const scheduled = db.all('SELECT id, body, name, mime, send_at, cancel_on_reply FROM evo_scheduled WHERE location_id = ? AND contact_id = ? AND status = ? ORDER BY send_at', ctx.locationId, cid, 'pending');
      return { available: enabled() && connected(ctx.locationId).length > 0, numbers: connected(ctx.locationId).map((n) => ({ id: n.id, label: n.label })), scheduled };
    });
    router.post('/api/messages/evolution/send', 'location', async (ctx) => {
      const loc = ctx.locationId;
      const contactId = str(ctx.body.contact_id, 'Contato', { required: true });
      if (!getContact(app, loc, contactId)) throw notFound('Contato não encontrado');
      const body = ctx.body.body === undefined ? '' : str(ctx.body.body, 'Mensagem', { max: TEXT_MAX });
      const media = resolveMedia(loc, ctx.body);
      if (!media && !body.trim()) throw bad('Escreva uma mensagem ou escolha uma mídia');
      const numberId = ctx.body.number_id ? String(ctx.body.number_id) : undefined;
      if (numberId && !numberOf(loc, numberId)) throw notFound('Número não encontrado');
      const sendAt = ctx.body.send_at ? new Date(String(ctx.body.send_at)) : null;
      if (sendAt && !Number.isFinite(sendAt.getTime())) throw bad('Data de agendamento inválida');
      if (sendAt && sendAt.getTime() > Date.now() + 60_000) {
        if (sendAt.getTime() > Date.now() + 90 * 86_400_000) throw bad('O agendamento pode ser de no máximo 90 dias');
        const row = { id: id(), location_id: loc, contact_id: contactId, user_id: ctx.user?.id ?? null, body, file: media?.file ?? null, mime: media?.mime ?? null, name: media?.name ?? null, number_id: numberId ?? null, send_at: sendAt.toISOString(), cancel_on_reply: ctx.body.cancel_on_reply === false ? 0 : 1, status: 'pending', created_at: now() };
        db.insert('evo_scheduled', row);
        return { scheduled: true, id: row.id, send_at: row.send_at };
      }
      return deliver(loc, { contactId, body, media, userId: ctx.user?.id, numberId, ignoreDnd: !!ctx.body.ignoreDnd });
    });
    router.delete('/api/messages/evolution/scheduled/:id', 'location', (ctx) => {
      const r = db.run(`UPDATE evo_scheduled SET status = 'cancelled' WHERE location_id = ? AND id = ? AND status = 'pending'`, ctx.locationId, ctx.params.id);
      if (!r.changes) throw notFound('Agendamento não encontrado ou já enviado');
      return { ok: true };
    });

    /** A cada tick: envia o que venceu. Cancela se o contato respondeu depois do agendamento (padrão) e marca falhas com o motivo. */
    app.onTick(async () => {
      if (!enabled()) return;
      const due = db.all<any>(`SELECT * FROM evo_scheduled WHERE status = 'pending' AND send_at <= ? ORDER BY send_at LIMIT 20`, now());
      for (const s of due) {
        if (!db.run(`UPDATE evo_scheduled SET status = 'sending' WHERE id = ? AND status = 'pending'`, s.id).changes) continue;
        try {
          if (s.cancel_on_reply && db.get(`SELECT 1 FROM messages WHERE location_id = ? AND contact_id = ? AND channel = 'whatsapp' AND direction = 'in' AND created_at > ? LIMIT 1`, s.location_id, s.contact_id, s.created_at)) {
            db.run(`UPDATE evo_scheduled SET status = 'cancelled', error = ? WHERE id = ?`, 'O contato respondeu antes do envio', s.id);
            continue;
          }
          const r = await deliver(s.location_id, { contactId: s.contact_id, body: s.body, media: s.file ? { file: s.file, mime: s.mime, name: s.name ?? '' } : undefined, userId: s.user_id ?? undefined, source: 'agendada', numberId: s.number_id ?? undefined });
          db.run(`UPDATE evo_scheduled SET status = ?, error = ?, sent_at = ? WHERE id = ?`, r.status === 'failed' ? 'failed' : 'sent', r.status === 'failed' ? String((r as any).error ?? '') : null, now(), s.id);
        } catch (e) {
          db.run(`UPDATE evo_scheduled SET status = 'failed', error = ? WHERE id = ?`, (e as Error).message.slice(0, 300), s.id);
        }
      }
    });

    // --- ação de workflow: enviar mídia da biblioteca ---------------------------------------
    registerActions(app, [
      {
        meta: {
          type: 'whatsapp_media',
          label: 'WhatsApp: enviar foto/vídeo/arquivo (QR code)',
          category: 'messaging',
          icon: 'whatsapp',
          summary: 'Envia uma mídia da biblioteca (Configurações → Canais → WhatsApp por QR code) pelo número conectado, com legenda opcional.',
          doc: 'Escolha o nome da mídia como está na biblioteca. A legenda aceita variáveis como {{contact.first_name}}. Falha se a subconta não tiver número conectado. Para texto use a ação “WhatsApp senden”.',
          keywords: 'whatsapp foto video imagem midia arquivo pdf evolution follow-up',
          fields: [
            { key: 'library_label', label: 'Nome da mídia na biblioteca', type: 'text' },
            { key: 'caption', label: 'Legenda (opcional)', type: 'textarea' },
          ],
          sample: { library_label: 'exemplo' },
        },
        run: async (run: any, step: any, vars: Record<string, any>) => {
          const label = String(step.library_label ?? '').trim();
          if (!label) throw new Error('Informe o nome da mídia na biblioteca');
          const lib = libraryByLabel(run.location_id, label);
          if (!lib) throw new Error(`Mídia “${label}” não encontrada na biblioteca`);
          // Fork: limite diário e janela de envio (só com a flag e o interruptor ligados); espera e tenta de novo.
          const gate = app.services.funilGate?.(run.location_id);
          if (gate && !gate.ok) return { result: gate.reason, wait_until: gate.until, stay: true };
          const caption = render(String(step.caption ?? ''), vars);
          const r: any = await deliver(run.location_id, { contactId: run.contact_id, body: caption, media: { file: lib.file, mime: lib.mime, name: lib.name || lib.label }, source: 'Workflow' });
          if (r.status === 'failed') throw new Error(r.error);
          return `Mídia “${label}” enviada`;
        },
      } as any,
    ]);

    // --- entrada (webhook da Evolution) ---------------------------------------------------
    const contactFor = (loc: string, digits: string, name: string): Contact => {
      const phone = normalizePhone(`+${digits}`);
      let c = parseJson(db.get<Contact>('SELECT * FROM contacts WHERE location_id = ? AND phone = ?', loc, phone), ['tags', 'custom']);
      if (!c) c = upsertContact(app, loc, { phone, name: name || undefined }, { source: 'WhatsApp', tags: ['whatsapp'] }).contact;
      return c;
    };

    /** Baixa o arquivo de uma mensagem recebida na Evolution e guarda uma cópia; sem o arquivo, a conversa mostra só o rótulo. */
    const fetchInboundMedia = async (n: EvoNumber, keyId: string, messageId: string, loc: string, media: { kind: MediaKind; mime: string; name: string }) => {
      try {
        const raw = db.get<{ raw: string }>('SELECT raw FROM evo_raw WHERE location_id = ? AND message_id = ?', loc, messageId);
        // Fork: conversa antiga sem a mensagem guardada aqui – tenta achá-la inteira na Evolution (histórico).
        let full: any = raw ? JSON.parse(raw.raw) : null;
        if (!full && folego(loc)) {
          const found = await evo<any>('POST', `/chat/findMessages/${n.instance}`, { where: { key: { id: keyId } } }, 30_000).catch(() => null);
          const rec = (found?.messages?.records ?? found ?? [])[0];
          if (rec?.key?.id === keyId && rec.message) full = { key: rec.key, message: rec.message };
        }
        const r = await evo<any>('POST', `/chat/getBase64FromMediaMessage/${n.instance}`, { message: full ?? { key: { id: keyId } }, convertToMp4: false }, 60_000);
        const b64 = String(r?.base64 ?? '').replace(/^data:[^,]*,/, '');
        const buf = Buffer.from(b64, 'base64');
        if (!buf.length || buf.length > MEDIA_MAX) return;
        const mime = String(r?.mimetype ?? media.mime ?? '').split(';')[0].toLowerCase() || 'application/octet-stream';
        const name = String(r?.fileName ?? media.name ?? '').replace(/[\\/\0]/g, '').slice(0, 120);
        db.insert('evo_media', { message_id: messageId, location_id: loc, file: saveFile(buf, mime), mime, name, size: buf.length, created_at: now() });
      } catch (e) {
        noteError(n.id, `Mídia recebida não baixada: ${(e as Error).message}`);
      }
    };

    const opening = new Map<string, Promise<void>>();
    const fetchOnOpen = (loc: string, messageId: string): Promise<void> => {
      const running = opening.get(messageId);
      if (running) return running;
      const m = db.get<{ external_id: string | null; meta_media: string | null }>('SELECT external_id, meta_media FROM messages WHERE location_id = ? AND id = ?', loc, messageId);
      const [, numberId, keyId] = /^evo:([^:]+):(.+)$/.exec(m?.external_id ?? '') ?? [];
      const n = numberId ? db.get<EvoNumber>('SELECT * FROM evo_numbers WHERE id = ? AND location_id = ?', numberId, loc) : undefined;
      if (!n || !m?.meta_media) return Promise.resolve();
      const info = JSON.parse(m.meta_media) as { kind: MediaKind; filename?: string };
      const job = fetchInboundMedia(n, keyId, messageId, loc, { kind: info.kind, mime: '', name: info.filename ?? '' }).finally(() => opening.delete(messageId));
      opening.set(messageId, job);
      return job;
    };

    // --- foto de perfil do WhatsApp (Fork, só com a função ligada) ---------------------------
    const AVATAR_DAYS = 7;
    const fetchAvatar = async (loc: string, contactId: string): Promise<string> => {
      const c = db.get<{ phone: string | null }>('SELECT phone FROM contacts WHERE location_id = ? AND id = ?', loc, contactId);
      const digits = String(c?.phone ?? '').replace(/\D/g, '');
      const open = connected(loc);
      if (!digits || !open.length) return '';
      const mapped = db.get<{ number_id: string }>('SELECT number_id FROM evo_contacts WHERE location_id = ? AND contact_id = ?', loc, contactId);
      const n = open.find((x: EvoNumber) => x.id === mapped?.number_id) ?? open[0];
      let file = '';
      try {
        const r = await evo<any>('POST', `/chat/fetchProfilePictureUrl/${n.instance}`, { number: digits });
        const url = new URL(String(r?.profilePictureUrl ?? ''));
        // Só o endereço de fotos do WhatsApp: a resposta nunca manda o servidor buscar em outro lugar.
        if (url.protocol === 'https:' && url.hostname.endsWith('.whatsapp.net')) {
          const res = await fetcher()(url.href, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
          const buf = Buffer.from(await res.arrayBuffer());
          if (res.ok && buf.length && buf.length < 1024 * 1024) file = saveFile(buf, 'image/jpeg');
        }
      } catch {
        /* sem foto ou foto escondida pela pessoa: ficam as iniciais */
      }
      db.run('INSERT INTO evo_avatars (contact_id, location_id, file, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT(contact_id) DO UPDATE SET file = excluded.file, checked_at = excluded.checked_at', contactId, loc, file, now());
      return file;
    };
    router.get('/api/messages/evo-avatar/:id', 'location', async (ctx) => {
      if (!folego(ctx.locationId) || !db.get('SELECT 1 FROM contacts WHERE location_id = ? AND id = ?', ctx.locationId, ctx.params.id)) throw notFound('Sem foto');
      const cached = db.get<{ file: string; checked_at: string }>('SELECT file, checked_at FROM evo_avatars WHERE location_id = ? AND contact_id = ?', ctx.locationId, ctx.params.id);
      const fresh = cached && Date.now() - new Date(cached.checked_at).getTime() < AVATAR_DAYS * 86_400_000;
      const file = fresh ? cached.file : (await fetchAvatar(ctx.locationId, ctx.params.id)) || cached?.file || '';
      if (!file) throw notFound('Sem foto');
      return serve({ file, mime: 'image/jpeg', name: 'foto.jpg' });
    });

    /** "Apagar para todos": a mensagem continua no CRM, só ganha a marca. */
    const markDeleted = (n: EvoNumber, keyId: unknown): number => {
      if (!keyId || !folego(n.location_id)) return 0;
      return db.run('UPDATE messages SET deleted_at = ? WHERE location_id = ? AND external_id = ? AND deleted_at IS NULL', now(), n.location_id, `evo:${n.id}:${String(keyId)}`).changes;
    };

    const receive = (n: EvoNumber, data: any, jobs: (() => Promise<void>)[] = []): boolean => {
      const key = data?.key ?? {};
      const fromMe = !!key.fromMe; // enviada pelo próprio número: celular, WhatsApp Web ou o próprio HyperLevel
      if (String(key.remoteJid ?? '').endsWith('@g.us') || String(key.remoteJid ?? '').includes('status@broadcast')) return false; // grupos e status
      const digits = jidNumber(key);
      if (!/^\d{8,20}$/.test(digits)) return false;
      const keyId = String(key.id ?? '');
      if (!keyId) return false;
      const revoke = data?.message?.protocolMessage;
      if (revoke && (revoke.type === 'REVOKE' || revoke.type === 0)) return (markDeleted(n, revoke.key?.id), false);
      const ad = fromMe ? undefined : evolutionAd(data);
      const body = messageText(data?.message) || (ad ? '📣 Mensagem de anúncio' : '');
      if (!body) return false;
      if (fromMe && (teamEcho.get(echoKey(n.id, digits, body)) ?? 0) > Date.now()) return false;
      const loc = n.location_id;
      const externalId = `evo:${n.id}:${keyId}`;
      if (db.get('SELECT id FROM messages WHERE location_id = ? AND external_id = ?', loc, externalId)) return false;
      // Em mensagens enviadas por nós o pushName é o NOSSO nome, nunca o do contato.
      const contact = contactFor(loc, digits, fromMe ? '' : String(data?.pushName ?? '').slice(0, 120));
      const conversationId = getOrCreateConversation(app, loc, contact.id);
      const ts = Number(data?.messageTimestamp) ? new Date(Number(data.messageTimestamp) * 1000).toISOString() : now();
      const at = Date.now() - new Date(ts).getTime() > 120_000 ? ts : now();
      const media = mediaOf(data?.message);
      const msg: Record<string, any> = fromMe
        ? { id: id(), location_id: loc, conversation_id: conversationId, contact_id: contact.id, channel: 'whatsapp', direction: 'out', subject: '', body, status: 'sent', error: '', source: `celular · ${n.label}`, provider_id: keyId, external_id: externalId, created_at: at }
        : { id: id(), location_id: loc, conversation_id: conversationId, contact_id: contact.id, channel: 'whatsapp', direction: 'in', subject: '', body, status: 'received', error: '', source: `WhatsApp · ${n.label}`, external_id: externalId, created_at: at };
      if (media) msg.meta_media = JSON.stringify({ kind: media.kind, filename: media.name, evo: true });
      if (ad) msg.folego_ad = ad.title || 'Anúncio da Meta';
      try {
        db.insert('messages', msg);
      } catch (err) {
        if (/UNIQUE/i.test((err as Error).message)) return false;
        throw err;
      }
      db.run('INSERT INTO evo_contacts (location_id, contact_id, number_id, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(location_id, contact_id) DO UPDATE SET number_id = excluded.number_id, updated_at = excluded.updated_at', loc, contact.id, n.id, now());
      if (media && folego(loc)) db.run('INSERT OR IGNORE INTO evo_raw (message_id, location_id, raw) VALUES (?, ?, ?)', msg.id, loc, JSON.stringify({ key: data.key, message: data.message }));
      if (media) jobs.push(() => fetchInboundMedia(n, keyId, msg.id, loc, media));
      if (fromMe) {
        // Resposta dada pelo celular: aparece na conversa, mas não é mensagem nova do cliente (sem não lida, sem evento, sem "PARAR").
        const newerOut = db.get('SELECT 1 FROM messages WHERE conversation_id = ? AND created_at > ? AND id != ? LIMIT 1', conversationId, msg.created_at, msg.id);
        if (!newerOut) db.run('UPDATE conversations SET last_message = ?, last_message_at = ? WHERE id = ?', preview(body), msg.created_at, conversationId);
        logActivity(app, loc, contact.id, 'whatsapp.sent', `WhatsApp enviado pelo celular (${n.label})`);
        return true;
      }
      const newer = db.get('SELECT 1 FROM messages WHERE conversation_id = ? AND created_at > ? AND id != ? LIMIT 1', conversationId, msg.created_at, msg.id);
      if (newer) db.run('UPDATE conversations SET unread = unread + 1 WHERE id = ?', conversationId);
      else db.run('UPDATE conversations SET unread = unread + 1, last_message = ?, last_message_at = ? WHERE id = ?', preview(body), msg.created_at, conversationId);
      if (/^\s*(stop|stopp|parar|sair|descadastrar)\s*$/i.test(body)) db.run('UPDATE contacts SET dnd = 1 WHERE id = ?', contact.id);
      if (ad) jobs.push(async () => void (await app.services.adSource?.(loc, contact.id, ad)));
      const claim = inboundGate(app, { locationId: loc, contactId: contact.id, channel: 'whatsapp' });
      if (claim) return (claim.archive(conversationId, msg.id), true);
      logActivity(app, loc, contact.id, 'whatsapp.received', `WhatsApp recebido (${n.label})`);
      app.events.emit(loc, 'message.inbound', { contactId: contact.id, contact: getContact(app, loc, contact.id), message: msg });
      return true;
    };

    const applyUpdate = (n: EvoNumber, data: any): number => {
      const status = mapAck(data?.status);
      const keyId = String(data?.keyId ?? data?.key?.id ?? '');
      if (!status || !keyId) return 0;
      const m = db.get(`SELECT id, status, contact_id FROM messages WHERE location_id = ? AND external_id = ? AND direction = 'out'`, n.location_id, `evo:${n.id}:${keyId}`);
      if (!m) return 0;
      if (status === 'failed') {
        db.run(`UPDATE messages SET status = 'failed', error = ? WHERE id = ?`, 'O WhatsApp não entregou a mensagem', m.id);
        return 1;
      }
      if ((STATUS_RANK[status] ?? 0) <= (STATUS_RANK[m.status] ?? 0)) return 0;
      return db.run('UPDATE messages SET status = ? WHERE id = ?', status, m.id).changes;
    };

    router.post('/hooks/evolution/:id/:secret', 'public', async (ctx) => {
      const n = db.get<EvoNumber>('SELECT * FROM evo_numbers WHERE id = ?', ctx.params.id);
      if (!n || !sameSecret(ctx.params.secret, n.secret)) throw new HttpError(403, 'Segredo do webhook inválido');
      db.run('UPDATE evo_numbers SET last_webhook_at = ? WHERE id = ?', now(), n.id);
      const event = String(ctx.body?.event ?? '').toLowerCase().replace(/_/g, '.');
      const data = ctx.body?.data;
      const result = { messages: 0, statuses: 0 };
      const jobs: (() => Promise<void>)[] = [];
      try {
        if (event === 'messages.delete') {
          for (const d of Array.isArray(data) ? data : [data]) if (d) result.statuses += markDeleted(n, d.key?.id ?? d.keyId ?? d.id);
        } else if (event === 'messages.upsert') {
          for (const d of Array.isArray(data) ? data : [data]) if (d && receive(n, d, jobs)) result.messages++;
        } else if (event === 'messages.update') {
          for (const d of Array.isArray(data) ? data : [data]) {
            if (!d) continue;
            result.statuses += String(d.status).toUpperCase() === 'DELETED' ? markDeleted(n, d.keyId ?? d.key?.id) : applyUpdate(n, d);
          }
        } else if (event === 'connection.update') {
          const state = String(data?.state ?? '').toLowerCase();
          if (state === 'open') setStatus(n.id, 'open', String(data?.wuid ?? data?.ownerJid ?? ctx.body?.sender ?? '').split('@')[0].replace(/\D/g, ''));
          else if (state === 'connecting') setStatus(n.id, 'connecting');
          else if (state === 'close') setStatus(n.id, 'close');
        }
      } catch (err) {
        // Responde 200 mesmo assim: a Evolution repetiria o lote inteiro.
        console.error('[evolution] evento falhou', err);
        noteError(n.id, `Entrada falhou: ${(err as Error).message}`);
      }
      for (const j of jobs) await j();
      return { ok: true, ...result };
    });

    // --- Fork: histórico e webhook ------------------------------------------------------------
    /** Pede à Evolution que sincronize o histórico na próxima leitura do QR code. */
    const askHistory = (n: EvoNumber) =>
      evo('POST', `/settings/set/${n.instance}`, { rejectCall: false, msgCall: '', groupsIgnore: true, alwaysOnline: false, readMessages: false, readStatus: false, syncFullHistory: true }).catch(() => undefined);

    app.onTick(async () => {
      if (!enabled()) return;
      for (const n of db.all<EvoNumber>(`SELECT * FROM evo_numbers WHERE hook_v < ? AND status = 'open'`, HOOK_VERSION)) {
        if (!folego(n.location_id)) continue;
        try {
          await evo('POST', `/webhook/set/${n.instance}`, { webhook: webhookConfig(n) });
          db.run('UPDATE evo_numbers SET hook_v = ? WHERE id = ?', HOOK_VERSION, n.id);
        } catch (e) {
          noteError(n.id, `Webhook não atualizado: ${(e as Error).message}`);
        }
      }
    });

    /**
     * Traz as conversas que a Evolution guardou. Entra em silêncio: sem evento, sem "não lida", sem automação e sem IA.
     * Mídia antiga aparece só como rótulo.
     */
    const importHistory = async (n: EvoNumber, days: number, createContacts: boolean) => {
      const loc = n.location_id;
      const since = Date.now() - days * 86_400_000;
      const touched = new Set<string>();
      let imported = 0;
      let found = 0;
      let created = 0;
      let more = false;
      for (let page = 1; page <= 50; page++) {
        const r = await evo<any>('POST', `/chat/findMessages/${n.instance}`, { where: {}, page, offset: 100 }, 60_000);
        const records: any[] = Array.isArray(r) ? r : (r?.messages?.records ?? []);
        if (!records.length) break;
        found += records.length;
        let recent = 0;
        db.tx(() => {
          for (const data of records) {
            const key = data?.key ?? {};
            const jid = String(key.remoteJid ?? '');
            if (jid.endsWith('@g.us') || jid.includes('status@broadcast')) continue;
            const digits = jidNumber(key);
            const keyId = String(key.id ?? '');
            const body = messageText(data?.message);
            const at = Number(data?.messageTimestamp) * 1000;
            if (!/^\d{8,20}$/.test(digits) || !keyId || !body || !at || at < since) continue;
            recent++;
            const externalId = `evo:${n.id}:${keyId}`;
            const media = mediaOf(data?.message);
            const metaMedia = media ? JSON.stringify({ kind: media.kind, filename: media.name, evo: true }) : null;
            const old = db.get<{ id: string }>('SELECT id FROM messages WHERE location_id = ? AND external_id = ?', loc, externalId);
            if (old) {
              // Importada antes sem a mídia: agora passa a abrir.
              if (metaMedia) db.run('UPDATE messages SET meta_media = ? WHERE id = ? AND meta_media IS NULL', metaMedia, old.id);
              continue;
            }
            const phone = normalizePhone(`+${digits}`);
            let c = db.get<{ id: string }>('SELECT id FROM contacts WHERE location_id = ? AND phone = ?', loc, phone);
            if (!c) {
              if (!createContacts) continue;
              c = upsertContact(app, loc, { phone, name: key.fromMe ? undefined : String(data?.pushName ?? '').slice(0, 120) || undefined }, { source: 'WhatsApp', tags: ['whatsapp'], quiet: true }).contact;
              created++;
            }
            const conversationId = getOrCreateConversation(app, loc, c.id);
            db.insert('messages', { id: id(), location_id: loc, conversation_id: conversationId, contact_id: c.id, channel: 'whatsapp', direction: key.fromMe ? 'out' : 'in', subject: '', body, status: key.fromMe ? 'sent' : 'received', error: '', source: `histórico · ${n.label}`, external_id: externalId, created_at: new Date(at).toISOString(), ...(metaMedia ? { meta_media: metaMedia } : {}) });
            db.run('INSERT OR IGNORE INTO evo_contacts (location_id, contact_id, number_id, updated_at) VALUES (?, ?, ?, ?)', loc, c.id, n.id, now());
            touched.add(conversationId);
            imported++;
          }
        });
        // Vem da mais nova para a mais antiga: uma página inteira fora do período encerra.
        const pages = Number(r?.messages?.pages ?? 0);
        const oldest = Math.max(...records.map((x) => Number(x?.messageTimestamp) * 1000 || 0));
        if ((!recent && oldest < since) || (pages && page >= pages)) break;
        if (page === 50) more = true;
      }
      for (const conv of touched) {
        const last = db.get<{ body: string; created_at: string }>('SELECT body, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 1', conv);
        if (last) db.run('UPDATE conversations SET last_message = ?, last_message_at = ? WHERE id = ?', preview(last.body), last.created_at, conv);
      }
      return { found, imported, contacts: created, conversations: touched.size, more };
    };

    router.post('/api/settings/evolution/numbers/:id/history', 'location', async (ctx) => {
      if (!folego(ctx.locationId)) throw notFound('Indisponível nesta subconta');
      const n = need(ctx, ctx.params.id);
      const days = Math.min(365, Math.max(1, Math.round(Number(ctx.body.days) || 90)));
      return importHistory(n, days, ctx.body.create_contacts === true);
    });

    // Fork Fôlego: "Importar contatos do WhatsApp" – um clique, sem arquivo. Só cria quem ainda não existe.
    router.post('/api/settings/evolution/numbers/:id/contacts', 'location', async (ctx) => {
      if (!folego(ctx.locationId)) throw notFound('Indisponível nesta subconta');
      const loc = ctx.locationId;
      const n = need(ctx, ctx.params.id);
      const r = await evo<any>('POST', `/chat/findContacts/${n.instance}`, { where: {} }, 60_000);
      // Pessoas com número visível: grupos, listas, status, membros de grupo ficam de fora.
      const people = new Map<string, string>();
      for (const x of (Array.isArray(r) ? r : (r?.contacts ?? [])) as any[]) {
        if (x?.isGroup || x?.type === 'group_member') continue;
        const digits = jidNumber({ remoteJid: x?.remoteJid ?? x?.id });
        if (digits) people.set(digits, String(x?.pushName ?? x?.name ?? ''));
      }
      // Quem conversou com o número também entra, mesmo que o servidor do WhatsApp não tenha guardado a agenda.
      for (let page = 1; page <= 50; page++) {
        const h = await evo<any>('POST', `/chat/findMessages/${n.instance}`, { where: {}, page, offset: 100 }, 60_000);
        const records: any[] = Array.isArray(h) ? h : (h?.messages?.records ?? []);
        for (const data of records) {
          if (String(data?.key?.remoteJid ?? '').endsWith('@g.us')) continue;
          const digits = jidNumber(data?.key);
          if (digits && !people.get(digits)) people.set(digits, data?.key?.fromMe ? '' : String(data?.pushName ?? ''));
        }
        const pages = Number(h?.messages?.pages ?? 0);
        if (!records.length || Array.isArray(h) || (pages && page >= pages)) break;
      }
      people.delete(n.phone.replace(/\D/g, ''));
      const touched: string[] = [];
      let existing = 0;
      db.tx(() => {
        for (const [digits, raw] of [...people].slice(0, 20_000)) {
          if (!/^\d{8,15}$/.test(digits)) continue;
          const phone = normalizePhone(`+${digits}`);
          if (db.get('SELECT id FROM contacts WHERE location_id = ? AND phone = ?', loc, phone)) {
            existing++;
            continue;
          }
          const name = raw.trim().slice(0, 120);
          const c = upsertContact(app, loc, { phone, name: /^[+\d\s()-]*$/.test(name) ? undefined : name }, { source: 'WhatsApp', tags: ['whatsapp', 'importado do WhatsApp'], quiet: true }).contact;
          db.run('INSERT OR IGNORE INTO evo_contacts (location_id, contact_id, number_id, updated_at) VALUES (?, ?, ?, ?)', loc, c.id, n.id, now());
          touched.push(c.id);
        }
      });
      app.services.consent?.importBatch?.(loc, touched, { mode: 'legacy', note: '', label: 'Contatos do WhatsApp', actor: ctx.user?.id });
      return { found: people.size, created: touched.length, existing };
    });

    // --- configurações (Configurações → Canais) --------------------------------------------
    const need = (ctx: Ctx, nid: string) => {
      const n = numberOf(ctx.locationId, nid);
      if (!n) throw notFound('Número não encontrado');
      return n;
    };

    // Conversas: filtrar pelo número conectado (quem tem mais de um).
    router.get('/api/conversations/wa-numbers', 'location', (ctx) => numbersOf(ctx.locationId).map((n) => ({ id: n.id, label: n.label, phone: n.phone })));
    app.services.conversationFilters = [
      ...(app.services.conversationFilters ?? []),
      (ctx: { query: URLSearchParams }, where: string[], params: unknown[]) => {
        const nid = ctx.query.get('wa_number') ?? '';
        if (!/^[\w-]{1,64}$/.test(nid)) return;
        where.push(`(EXISTS (SELECT 1 FROM evo_contacts e WHERE e.location_id = v.location_id AND e.contact_id = v.contact_id AND e.number_id = ?)
          OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = v.id AND substr(m.external_id, 1, ?) = ?))`);
        params.push(nid, nid.length + 5, `evo:${nid}:`);
      },
    ];

    // Cada linha da lista diz por qual número conectado a conversa anda.
    app.services.conversationRows = [
      ...(app.services.conversationRows ?? []),
      (ctx: { locationId: string }, rows: any[]) => {
        const labels = new Map(
          db
            .all<{ contact_id: string; label: string; phone: string }>('SELECT e.contact_id, n.label, n.phone FROM evo_contacts e JOIN evo_numbers n ON n.id = e.number_id WHERE e.location_id = ?', ctx.locationId)
            .map((x) => [x.contact_id, x.label || x.phone]),
        );
        return rows.map((r) => (labels.has(r.contact_id) ? { ...r, wa_number_label: labels.get(r.contact_id) } : r));
      },
    ];

    router.get('/api/settings/evolution', 'location', (ctx) => ({ enabled: enabled(), history: folego(ctx.locationId), max_numbers: MAX_NUMBERS, numbers: numbersOf(ctx.locationId).map(numberOut) }));

    router.post('/api/settings/evolution/numbers', 'location', async (ctx) => {
      if (!enabled()) throw bad('Evolution API não configurada no servidor (PGHL_EVOLUTION_URL e PGHL_EVOLUTION_KEY)');
      if (numbersOf(ctx.locationId).length >= MAX_NUMBERS) throw bad(`No máximo ${MAX_NUMBERS} números por subconta`);
      const label = str(ctx.body.label, 'Nome do número', { required: true, max: 60 });
      const nid = id();
      const n: EvoNumber = { id: nid, location_id: ctx.locationId, label, instance: `hl-${nid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}`, secret: token(24), phone: '', status: 'new', last_error: null, last_webhook_at: null, created_at: now() };
      // Primeiro a instância na Evolution; só então a linha local (sem número órfão se a Evolution recusar).
      await evo('POST', '/instance/create', { instanceName: n.instance, qrcode: true, integration: 'WHATSAPP-BAILEYS', rejectCall: false, groupsIgnore: true, readMessages: false, webhook: webhookConfig(n) });
      db.insert('evo_numbers', { ...n, hook_v: HOOK_VERSION });
      if (folego(ctx.locationId)) await askHistory(n);
      return numberOut(n);
    });

    /** QR code (ou código de pareamento por telefone) e estado atual. */
    router.get('/api/settings/evolution/numbers/:id/qr', 'location', async (ctx) => {
      const n = need(ctx, ctx.params.id);
      let state: EvoNumber['status'] = 'close';
      try {
        state = stateOf(await evo('GET', `/instance/connectionState/${n.instance}`));
      } catch (e) {
        if (isGone((e as Error).message)) await ensureInstance(n);
      }
      if (state === 'open') {
        setStatus(n.id, 'open');
        return { status: 'open' };
      }
      if (folego(ctx.locationId)) await askHistory(n);
      const phone = String(ctx.query.get('phone') ?? '').replace(/\D/g, '');
      const connect = () => evo<any>('GET', `/instance/connect/${n.instance}${phone ? `?number=${phone}` : ''}`);
      let r: any;
      try {
        r = await connect();
      } catch (e) {
        if (!isGone((e as Error).message)) throw e;
        await ensureInstance(n);
        r = await connect();
      }
      setStatus(n.id, 'connecting');
      const base64 = typeof r?.base64 === 'string' ? (r.base64.startsWith('data:') ? r.base64 : `data:image/png;base64,${r.base64}`) : null;
      return { status: 'connecting', qr: base64, pairing_code: r?.pairingCode ?? null };
    });

    router.get('/api/settings/evolution/numbers/:id/status', 'location', async (ctx) => {
      const n = need(ctx, ctx.params.id);
      let state: EvoNumber['status'] = 'close';
      try {
        state = stateOf(await evo('GET', `/instance/connectionState/${n.instance}`));
      } catch (e) {
        if (!isGone((e as Error).message)) throw e;
        noteError(n.id, GONE_MSG);
      }
      setStatus(n.id, state);
      return numberOut(numberOf(ctx.locationId, n.id)!);
    });

    router.patch('/api/settings/evolution/numbers/:id', 'location', (ctx) => {
      const n = need(ctx, ctx.params.id);
      db.run('UPDATE evo_numbers SET label = ? WHERE id = ?', str(ctx.body.label, 'Nome do número', { required: true, max: 60 }), n.id);
      return numberOut(numberOf(ctx.locationId, n.id)!);
    });

    /** Registra de novo o webhook (se o endereço do HyperLevel mudou). */
    router.post('/api/settings/evolution/numbers/:id/webhook', 'location', async (ctx) => {
      const n = need(ctx, ctx.params.id);
      await evo('POST', `/webhook/set/${n.instance}`, { webhook: webhookConfig(n) });
      return { ok: true, url: `${hookBase()}/hooks/evolution/${n.id}/••••` };
    });

    router.post('/api/settings/evolution/numbers/:id/disconnect', 'location', async (ctx) => {
      const n = need(ctx, ctx.params.id);
      await evo('DELETE', `/instance/logout/${n.instance}`).catch(() => undefined);
      setStatus(n.id, 'close');
      return numberOut(numberOf(ctx.locationId, n.id)!);
    });

    router.delete('/api/settings/evolution/numbers/:id', 'location', async (ctx) => {
      const n = need(ctx, ctx.params.id);
      await evo('DELETE', `/instance/delete/${n.instance}`).catch(() => undefined);
      db.run('DELETE FROM evo_numbers WHERE id = ?', n.id);
      return { ok: true };
    });
  },
};
