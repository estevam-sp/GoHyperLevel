# Deploy na Contabo (fork da agência)

Fork: https://github.com/estevam-sp/GoHyperLevel · upstream: BAISESYSTEMS/GoHyperLevel

## Caminho rápido (um comando)

No VPS (Ubuntu 22.04/24.04), como root, com o DNS do subdomínio já apontando para o IP:

```bash
curl -fsSL https://raw.githubusercontent.com/estevam-sp/GoHyperLevel/main/scripts/deploy-contabo.sh | sudo bash
```

O script pergunta o domínio e o seu e-mail, instala Docker e firewall, clona o fork, gera o `.env` com senhas aleatórias,
constrói o **seu** código, sobe HyperLevel + HTTPS (Caddy) + Evolution API e aplica o visual Fôlego. Ao final mostra o login e a
senha uma única vez. Para atualizar depois: `sudo bash /opt/gohigh/scripts/deploy-contabo.sh --yes`. As seções abaixo explicam
cada passo, caso prefira fazer manualmente.

**Checklist antes de rodar:** domínio com registro A para o IP do VPS · portas 80/443 liberadas no painel da Contabo ·
fork atualizado no GitHub (`git push`) · e-mail do administrador à mão.

**Depois de subir:** entrar → ativar 2FA (Configurações → Minha conta) → remover `PGHL_ADMIN_PASSWORD` do `.env` →
Configurações → Canais → WhatsApp por QR code → adicionar e escanear os números → configurar e-mail de envio (SMTP).

## 0. Pré-requisitos

- VPS Contabo (Ubuntu 24.04, mínimo 2 vCPU / 4 GB) e IP público.
- Domínio com acesso ao DNS. Exemplo: `crm.seudominio.com`.
- No DNS, crie um registro **A** `crm` → IP do VPS (e um **wildcard** `*.crm` → IP se quiser subdomínios por cliente).
- Libere as portas 80, 443 (TCP) e 443 (UDP) no firewall da Contabo.

## 1. Preparar o servidor (uma vez)

```bash
ssh root@IP_DO_VPS
apt update && apt upgrade -y
curl -fsSL https://get.docker.com | sh
apt install -y git ufw
ufw allow OpenSSH && ufw allow 80,443/tcp && ufw allow 443/udp && ufw enable
```

## 2. Subir o fork (build local, com as suas mudanças de UI)

```bash
git clone https://github.com/estevam-sp/GoHyperLevel.git /opt/gohigh && cd /opt/gohigh
cp .env.example .env
nano .env     # preencha o bloco abaixo
docker compose --profile caddy up -d --build
```

Variáveis mínimas no `.env`:

```
PGHL_BASE_URL=https://crm.seudominio.com
PGHL_DOMAIN=crm.seudominio.com
PGHL_ADMIN_EMAIL=seu@email.com
PGHL_ADMIN_PASSWORD=<senha forte, troque depois do 1º login>
PGHL_SECRET=<gere com: openssl rand -base64 48>
```

Importante: o compose usa `image: ${GOHIGH_IMAGE:-ghcr.io/baisesystems/hyperlevel:latest}` + `build: .`.
Para garantir que roda o SEU código, force o build local:

```bash
docker compose --profile caddy build gohigh && docker compose --profile caddy up -d
```

(e, para não puxar a imagem oficial por engano, defina `GOHIGH_IMAGE=hyperlevel-agencia:local` no `.env`).

## 3. Conferir

```bash
curl https://crm.seudominio.com/api/version
docker compose logs -f gohigh
```

Abra o domínio, entre como admin, ative 2FA (Configurações → Minha conta).

## 4. Fluxo de atualização (vibecoding)

Local (neste repo): `npm ci && npm run dev` → edite → teste → commit → `git push`.

No servidor:

```bash
cd /opt/gohigh && git pull && docker compose --profile caddy up -d --build
```

Migrações rodam sozinhas. Para puxar novidades do projeto original:

```bash
git fetch upstream && git merge upstream/main   # resolva conflitos nas suas telas
```

## 5. Backup (não pule)

Tudo fica no volume `gohigh_gohigh-data` (banco, uploads e o arquivo `secret`, sem o qual as credenciais salvas ficam ilegíveis).
Backup diário automático em `/data/backups`; copie para fora do servidor:

```bash
docker compose cp gohigh:/data/backups ./gohigh-backups
```

## 6. Domínio dos clientes (white-label)

Em Agência → White-Label defina logo, cores e domínio de login por cliente. O cliente aponta o domínio dele para o IP do
VPS e o Caddy emite o certificado automaticamente (só para domínios que o app conhece).

## 7. WhatsApp por QR code (Evolution API no mesmo VPS)

A Evolution **não deve rodar no seu Mac** (cai quando o computador dorme e a Contabo não a alcança). Ela sobe junto, no
mesmo Docker Compose, pelo perfil `evolution`: Evolution v2 + Postgres + Redis, só na rede interna e no loopback.

No `.env` do servidor (gere valores longos e aleatórios com `openssl rand -base64 36`):

```
PGHL_EVOLUTION_URL=http://evolution:8080
PGHL_EVOLUTION_KEY=<chave aleatória>
PGHL_EVOLUTION_WEBHOOK_BASE=http://gohigh:4700
EVOLUTION_DB_PASSWORD=<senha aleatória>
```

```bash
cd /opt/gohigh && docker compose --profile caddy --profile evolution up -d --build
docker compose logs -f evolution        # espere "HTTP - ON: 8080"
```

Depois, em cada subconta: **Configurações → Canais → WhatsApp por QR code** → "Adicionar número" (ex.: Comercial) →
escaneie o QR no celular (WhatsApp → Aparelhos conectados). Até 6 números por subconta (cliente com 2 a 4 números ok).

- A resposta sai pelo número com o qual o contato falou por último; novos contatos usam o primeiro número conectado.
- Texto livre vai pela Evolution (sem janela de 24 h). Templates da Meta continuam pelo WhatsApp oficial, se configurado.
- **Não exponha a porta da Evolution na internet.** A apikey controla todos os números. O compose publica só em `127.0.0.1`.
- Já tem uma Evolution rodando em outro lugar? Aponte `PGHL_EVOLUTION_URL` para ela (HTTPS) e `PGHL_EVOLUTION_WEBHOOK_BASE`
  para o endereço público do HyperLevel; ela precisa alcançar `/hooks/evolution/…`.
- **Foto, vídeo, áudio e documentos** funcionam nos dois sentidos (até 16 MB). Em Configurações → Canais há a **Biblioteca de mídia**; na conversa, o botão "📎 Mídia / 🕒 Agendar WhatsApp" envia texto ou mídia agora ou agendado (não envia se o contato responder antes).
- **Follow-up automático:** Automações → ação "WhatsApp: enviar foto/vídeo/arquivo (QR code)" (mídia da biblioteca pelo nome) + "WhatsApp senden" (texto) + "Warten". Para parar quando o contato responde: workflow com gatilho "Nachricht empfangen" (WhatsApp) + ação "Aus Workflow entfernen", ou "Warten auf Antwort".
- Os arquivos recebidos e enviados ficam em `/data/evo-media` (dentro do volume `gohigh-data`, já coberto pelo backup).
- Risco: é o protocolo não oficial do WhatsApp (Baileys). Evite disparo em massa, aqueça números novos e avise o cliente.
- Backup: inclua os volumes `gohigh_evolution-instances` e `gohigh_evolution-db` (sem eles é preciso escanear os QR de novo).

## 8. Visual Fôlego (tema e estilo novos)

O fork traz o tema **Fôlego** (claro e escuro, azul vibrante, barra lateral branca) e o estilo **Fôlego** (cartões macios, barra
flutuante, cabeçalho aberto, fundo em degradê). O padrão do código continua o original; aplique o novo visual para todos os
clientes pelo padrão da agência, uma vez:

- **Pela tela:** Agentur → White-Label → Standard-Darstellung → Theme *Fôlego* + Stil & Fenster *Fôlego* (trave os grupos se
  quiser que os clientes não mudem).
- **Pela API (admin logado):** `PATCH /api/agency/branding/look` com
  `{"defaults":{"theme":"folego","surface":"soft","typeface":"modern","side_style":"floating","header":"clear","backdrop":"gradient","dept":"off","icons":"fine"}}`.

Cada cliente ainda pode ter o próprio logo e cor em Agentur → Kunden → Branding. A fonte é a do sistema (Inter, se instalada);
para uma fonte própria é preciso embutir o arquivo no app.

## Licença (AGPL-3.0)

Pode usar e modificar para os seus clientes. Se oferecer a versão modificada como serviço de rede, as mudanças precisam
estar disponíveis sob a mesma licença (mantenha o fork público e preserve LICENSE/NOTICE).
