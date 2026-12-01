#!/usr/bin/env bash
# Deploy do fork da agência (HyperLevel + Evolution API + visual Fôlego) em um VPS Linux (Contabo, Ubuntu 22.04/24.04).
#
#   curl -fsSL https://raw.githubusercontent.com/estevam-sp/GoHyperLevel/main/scripts/deploy-contabo.sh | sudo bash
#   # ou, sem perguntas:
#   FOLEGO_DOMAIN=crm.seudominio.com FOLEGO_ADMIN_EMAIL=voce@email.com sudo -E bash scripts/deploy-contabo.sh --yes
#
# Faz: instala Docker e firewall, clona o fork em /opt/gohigh, gera o .env com senhas aleatórias, constrói a imagem do
# SEU código (não a oficial), sobe HyperLevel + Caddy (HTTPS automático) + Evolution API e aplica o visual Fôlego como
# padrão da agência. Pode ser rodado de novo para atualizar: mantém o .env e faz git pull + rebuild.
#
# Variáveis: FOLEGO_DOMAIN, FOLEGO_ADMIN_EMAIL, FOLEGO_COMPANY, FOLEGO_REPO (padrão: o fork), FOLEGO_REF (padrão: main),
# FOLEGO_DIR (padrão: /opt/gohigh), FOLEGO_NO_EVOLUTION=1 (sem WhatsApp por QR), FOLEGO_NO_LOOK=1 (não aplica o visual).
set -euo pipefail

REPO="${FOLEGO_REPO:-https://github.com/estevam-sp/GoHyperLevel.git}"
REF="${FOLEGO_REF:-main}"
DIR="${FOLEGO_DIR:-/opt/gohigh}"
IMAGE="hyperlevel-folego:local"
YES=0
for a in "$@"; do case "$a" in -y|--yes) YES=1 ;; esac; done

say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31mxx\033[0m %s\n' "$*" >&2; exit 1; }
rand() { openssl rand -base64 64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
sed_escape() { printf '%s' "$1" | sed -e 's/[\\\/&#]/\\&/g'; }
valid_domain() { [[ "$1" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]; }
valid_email() { [[ "$1" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]]; }
ask() { # $1 pergunta, $2 padrão
  local answer=""
  if [ "$YES" = "1" ] || [ ! -r /dev/tty ]; then printf '%s' "${2:-}"; return; fi
  printf '%s%s: ' "$1" "${2:+ [$2]}" > /dev/tty
  IFS= read -r answer < /dev/tty || true
  printf '%s' "${answer:-${2:-}}"
}
env_get() { grep -E "^$1=" .env | head -1 | cut -d= -f2- || true; }
env_set() { # $1 chave, $2 valor – remove a linha (ativa ou comentada) e acrescenta a nova (portável, sem sed -i)
  { grep -vE "^#? ?$1=" .env || true; printf '%s=%s\n' "$1" "$2"; } > .env.tmp
  mv .env.tmp .env
  chmod 600 .env
}

[ "$(id -u)" = "0" ] || die "Rode como root (sudo)."
command -v openssl > /dev/null 2>&1 || { apt-get update -y && apt-get install -y openssl; }

# --- 1. servidor: Docker, git, firewall ---------------------------------------------------------------
if ! command -v docker > /dev/null 2>&1; then
  say "Instalando o Docker"
  curl -fsSL https://get.docker.com | sh
fi
docker compose version > /dev/null 2>&1 || die "Falta o plugin 'docker compose'."
command -v git > /dev/null 2>&1 || { apt-get update -y && apt-get install -y git; }
if command -v ufw > /dev/null 2>&1 || apt-get install -y ufw > /dev/null 2>&1; then
  say "Configurando o firewall (SSH, 80, 443)"
  ufw allow OpenSSH > /dev/null && ufw allow 80/tcp > /dev/null && ufw allow 443/tcp > /dev/null && ufw allow 443/udp > /dev/null
  ufw --force enable > /dev/null
fi

# --- 2. código ------------------------------------------------------------------------------------------
if [ -d "$DIR/.git" ]; then
  say "Atualizando o código em $DIR"
  git -C "$DIR" fetch --depth 1 origin "$REF" && git -C "$DIR" checkout -q FETCH_HEAD
else
  [ -z "$(ls -A "$DIR" 2> /dev/null)" ] || die "$DIR já existe e não é um clone do fork."
  say "Clonando $REPO"
  git clone --depth 1 --branch "$REF" "$REPO" "$DIR"
fi
cd "$DIR"

# --- 3. configuração (.env) -------------------------------------------------------------------------------
NEW_PASSWORD=""
if [ -f .env ]; then
  say "Mantendo o .env existente"
  DOMAIN="$(env_get PGHL_DOMAIN)"
  EMAIL="$(env_get PGHL_ADMIN_EMAIL)"
else
  DOMAIN="${FOLEGO_DOMAIN:-}"
  while :; do
    DOMAIN="$(ask 'Domínio do sistema (o DNS já deve apontar para este servidor, ex.: crm.seudominio.com)' "$DOMAIN")"
    DOMAIN="$(printf '%s' "$DOMAIN" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#/.*$##')"
    valid_domain "$DOMAIN" && break
    [ "$YES" = "1" ] && die "Defina FOLEGO_DOMAIN com um domínio válido."
    warn "Isso não parece um domínio."
  done
  EMAIL="${FOLEGO_ADMIN_EMAIL:-}"
  while :; do
    EMAIL="$(ask 'E-mail do administrador (seu login)' "$EMAIL")"
    valid_email "$EMAIL" && break
    [ "$YES" = "1" ] && die "Defina FOLEGO_ADMIN_EMAIL com um e-mail válido."
    warn "Informe um e-mail válido."
  done
  COMPANY="$(ask 'Nome da empresa' "${FOLEGO_COMPANY:-Fôlego Marketing}" | tr -d '#"')"
  NEW_PASSWORD="$(rand 20)"
  umask 077
  cp .env.example .env
  env_set PGHL_BASE_URL "https://$DOMAIN"
  env_set PGHL_DOMAIN "$DOMAIN"
  env_set PGHL_ADMIN_EMAIL "$EMAIL"
  env_set PGHL_ADMIN_PASSWORD "$NEW_PASSWORD"
  env_set PGHL_COMPANY_NAME "$COMPANY"
  env_set PGHL_SECRET "$(rand 64)"
  say "Gerado $DIR/.env (modo 600)"
fi
# remove linhas soltas (nem comentário, nem CHAVE=valor): o .env.example traz uma, e o Docker se recusa a ler o arquivo
awk '/^#/ || /^$/ || /^[A-Za-z_][A-Za-z0-9_]*=/' .env > .env.clean && mv .env.clean .env && chmod 600 .env
env_set GOHIGH_IMAGE "$IMAGE" # constrói o código do fork em vez de baixar a imagem oficial

# Visual Fôlego como padrão para todos (o admin ainda pode mudar em Agência → White-Label)
[ -n "$(env_get PGHL_DEFAULT_LOOK)" ] || env_set PGHL_DEFAULT_LOOK "folego"
PROFILES=(--profile caddy)
EVO_URL="$(env_get PGHL_EVOLUTION_URL)"
if [ "${FOLEGO_NO_EVOLUTION:-0}" = "1" ]; then
  say "Evolution API: não será instalada (FOLEGO_NO_EVOLUTION=1); o .env fica como está"
elif [ -n "$EVO_URL" ] && [ "$EVO_URL" != "http://evolution:8080" ]; then
  # Já existe uma Evolution configurada (outra instalação no servidor ou externa): não sobe uma segunda nem mexe no .env.
  say "Usando a Evolution API já configurada ($EVO_URL) – nenhuma outra será instalada"
else
  PROFILES+=(--profile evolution)
  [ -n "$(env_get PGHL_EVOLUTION_KEY)" ] || env_set PGHL_EVOLUTION_KEY "$(rand 48)"
  [ -n "$(env_get EVOLUTION_DB_PASSWORD)" ] || env_set EVOLUTION_DB_PASSWORD "$(rand 32)"
  env_set PGHL_EVOLUTION_URL "http://evolution:8080"
  [ -n "$(env_get PGHL_EVOLUTION_WEBHOOK_BASE)" ] || env_set PGHL_EVOLUTION_WEBHOOK_BASE "http://gohigh:4700"
fi

# --- 4. build e subida -------------------------------------------------------------------------------------
say "Construindo a imagem do fork (alguns minutos na primeira vez)"
docker compose "${PROFILES[@]}" build gohigh
say "Subindo os serviços"
docker compose "${PROFILES[@]}" up -d

say "Aguardando o HyperLevel ficar saudável"
OK=0
for _ in $(seq 1 90); do
  if docker compose exec -T gohigh node -e "fetch('http://127.0.0.1:4700/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" > /dev/null 2>&1; then OK=1; break; fi
  sleep 2
done
[ "$OK" = "1" ] || die "O HyperLevel não respondeu. Veja: cd $DIR && docker compose logs gohigh"

# --- 5. visual Fôlego como padrão da agência (só na primeira instalação) -----------------------------------------
[ -n "$NEW_PASSWORD" ] || NEW_PASSWORD="$(env_get PGHL_ADMIN_PASSWORD)" # reexecução: a senha da primeira subida ainda está no .env
if [ -n "$NEW_PASSWORD" ] && [ "${FOLEGO_NO_LOOK:-0}" != "1" ]; then
  say "Aplicando o visual Fôlego como padrão da agência"
  JAR="$(mktemp)"
  LOGIN="$(jq -nc --arg e "$EMAIL" --arg p "$NEW_PASSWORD" '{email:$e,password:$p}' 2> /dev/null || printf '{"email":"%s","password":"%s"}' "$EMAIL" "$NEW_PASSWORD")"
  if curl -fsS -c "$JAR" -H 'x-pghl: 1' -H 'content-type: application/json' -d "$LOGIN" http://127.0.0.1:4700/api/auth/login > /dev/null 2>&1 &&
    curl -fsS -b "$JAR" -X PATCH -H 'x-pghl: 1' -H 'content-type: application/json' \
      -d '{"defaults":{"theme":"folego","surface":"soft","typeface":"modern","side_style":"floating","header":"clear","backdrop":"gradient","dept":"off","icons":"fine"}}' \
      http://127.0.0.1:4700/api/agency/branding/look > /dev/null 2>&1; then
    say "Visual Fôlego aplicado."
  else
    warn "Não consegui aplicar o visual automaticamente. Faça em Agentur → White-Label → Standard-Darstellung (Theme e Estilo Fôlego)."
  fi
  rm -f "$JAR"
fi

echo
say "Pronto."
echo "    Abra: https://$DOMAIN  (o primeiro acesso HTTPS leva alguns segundos enquanto o Caddy emite o certificado)"
if [ -n "$NEW_PASSWORD" ]; then
  echo "    Login: $EMAIL"
  echo "    Senha: $NEW_PASSWORD   ← guarde no gerenciador de senhas agora (também está em $DIR/.env)"
  echo "    Depois do primeiro login, apague PGHL_ADMIN_PASSWORD do .env: só vale na primeira subida."
fi
echo "    WhatsApp: Configurações → Canais → WhatsApp por QR code.   Logs: cd $DIR && docker compose logs -f gohigh evolution"
echo "    Atualizar: sudo bash $DIR/scripts/deploy-contabo.sh --yes   ·   Backup: volumes gohigh_gohigh-data, gohigh_evolution-instances e gohigh_evolution-db"
