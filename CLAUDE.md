# Fork da agência: guia para vibecoding

Fork do HyperLevel (AGPL-3.0). Responder ao usuário em pt-BR.

## Mapa rápido
- Front: `web/src` (React 19 + Vite). Telas em `web/src/pages/`, uma por área.
- Visual/tema: `web/src/theme/` (`theme.css`, `themes.ts`, `look.css`). O visual é por variáveis CSS; prefira mudar variáveis a mexer em componentes.
- Idiomas: `web/src/i18n/` (só `de` e `en`). Alemão é a língua-fonte e os textos no código são os ids (`t('Speichern')`). Para pt-BR, ver `docs/translating.md`.
- Servidor: `server/modules/*.ts`. Testes: `tests/` (vitest).

## Regras
- Mudanças mínimas e isoladas, para facilitar `git merge upstream/main`. Evite reformatar ou renomear arquivos.
- Antes de criar tela/recurso, confira se já existe em Agência → White-Label ou *Stil & Fenster*.
- Rodar local: `npm ci && npm run dev`. Antes de commitar: `npx tsc -p tsconfig.web.json --noEmit` e `npm test`.
- Nunca commitar `.env`, `secret` nem a pasta de dados.
- Manter LICENSE e NOTICE (AGPL).

## Tradução pt-BR (em andamento)
- Idioma `pt` registrado em `web/src/i18n/registry.ts` (`LOCALES.pt`, `CATALOGS.pt`) e em `server/modules/language.ts`.
- Traduzidos: core, errors, shell, login, dashboard, contacts, deals, inbox, calendar, settings, invoices (`web/src/i18n/pt/`).
- Namespaces sem arquivo em `pt/` caem no catálogo em inglês e depois no alemão (`load()` em `web/src/i18n/index.ts`).
- Para traduzir um namespace: copie `en/<ns>.ts` para `pt/<ns>.ts`, traduza só os valores (mantenha chaves e `{placeholders}`), registre em `CATALOGS.pt`.
- Ver o que falta: `node scripts/i18n-check.mjs --todo pt`. Validar: `node scripts/i18n-check.mjs` e `npx vitest run tests/i18n.test.ts`.
- Handbook/Academia continuam em inglês para pt; mensagens de erro do servidor saem em inglês para pt (header `x-pghl-lang`).

## WhatsApp por QR code (Evolution API)
- Módulo `server/modules/evolution-wa.ts` + tela `web/src/pages/EvolutionNumbers.tsx` (slot `channels.meta`) + testes `tests/evolution-wa.test.ts`.
- Mensagens usam o canal `whatsapp` (source "WhatsApp · <número>"). Ganchos mínimos em `server/modules/meta-channels.ts`: `waOverride`, `waStatus`, `waAlways` (marcados "Fork:").
- Mídia: biblioteca (`evo_library`), arquivos das mensagens (`evo_media`, pasta `evo-media` no data dir), envio/agendamento (`/api/messages/evolution/send`, tick via `app.onTick`), ação de workflow `whatsapp_media`, slot `composer.extra` (`EvolutionComposer.tsx`).
- Textos novos do módulo e da tela são em português direto (fora dos namespaces do i18n:check).
- Env: `PGHL_EVOLUTION_URL`, `PGHL_EVOLUTION_KEY`, `PGHL_EVOLUTION_WEBHOOK_BASE`. Compose: perfil `evolution`.
