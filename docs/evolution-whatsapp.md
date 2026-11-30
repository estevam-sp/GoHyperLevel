# WhatsApp by QR code (Evolution API)

Fork feature: connect WhatsApp numbers by scanning a QR code, through your own [Evolution API](https://github.com/EvolutionAPI/evolution-api) v2 (unofficial WhatsApp Web protocol, so numbers can be banned – avoid bulk sending). The official Cloud API in [meta-channels.md](meta-channels.md) keeps working next to it.

- **Numbers:** up to 6 per sub-account under **Settings → Channels → WhatsApp por QR code**. Each is an Evolution instance (`hl-…`). Replies go out through the number the contact last wrote to.
- **Messages:** channel `whatsapp`, source "WhatsApp · <number name>". Free text has no 24-hour window; templates still need the Cloud API. Photos, videos, audio and documents work both ways (up to 16 MB, the WhatsApp limit); received files are downloaded from Evolution and kept on the server.
- **Server setup:** `PGHL_EVOLUTION_URL`, `PGHL_EVOLUTION_KEY`, `PGHL_EVOLUTION_WEBHOOK_BASE` (see `.env.example`); Docker profile `evolution` runs Evolution + Postgres + Redis next to HyperLevel.
- **API:** `GET /api/settings/evolution` (state and numbers), `POST /api/settings/evolution/numbers`, `GET /api/settings/evolution/numbers/:id/qr`, `GET …/status`, `PATCH …/numbers/:id`, `POST …/webhook`, `POST …/disconnect`, `DELETE …/numbers/:id`. The Evolution webhook is `POST /hooks/evolution/<numberId>/<secret>`.

## Media, library and scheduled messages

- **Media library** (Settings → Channels): store photos, videos and PDFs under a name; reuse them in the inbox or in a workflow.
- **Inbox:** under the composer, *Mídia / Agendar WhatsApp* sends text, a library item or a file now or at a chosen time. A scheduled message is not sent if the contact replied in the meantime (option, on by default).
- **Workflows:** the step *WhatsApp: enviar foto/vídeo/arquivo (QR code)* (`whatsapp_media`) sends a library item by name with an optional caption (`{{contact.first_name}}` works). For follow-up sequences combine it with *Warten*; stop the sequence when the contact answers with a workflow triggered by *Nachricht empfangen* and the step *Aus Workflow entfernen*, or with *Warten auf Antwort*.
- **API:** `POST /api/messages/evolution/send` (`contact_id`, `body`, `library_id` or `name` + `data` as `data:` URL, `save_label`, `send_at`, `cancel_on_reply`, `number_id`), `GET /api/messages/evolution/status?contact_id=` (connected numbers and pending messages), `DELETE /api/messages/evolution/scheduled/:id`, `GET /api/messages/evo-media/:messageId` (the file of a message), `GET|POST /api/settings/evolution/library`, `DELETE /api/settings/evolution/library/:id`, `GET /api/settings/evolution/library/:id/file`.
