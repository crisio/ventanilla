#!/usr/bin/env bash
# Despliega la API en Cloudflare. Sirve para la primera vez (cuenta vacía) y para todas las demás:
# cada paso revisa qué falta y no repite lo que ya está. Lo usa .github/workflows/api.yml y también
# se puede correr a mano desde cualquier carpeta.
#
# Obligatoria:  CLOUDFLARE_API_TOKEN
# Opcionales:   CLOUDFLARE_ACCOUNT_ID (si la ficha ve más de una cuenta), SUBDOMINIO (para workers.dev)
#               ALLOWED_ORIGINS, PAYMENTS_MODE, COMPANY           -> configuración visible
#               AUTH_PEPPER, SETUP_TOKEN, TURN_KEY_ID, TURN_KEY_API_TOKEN -> secretos
#               CARGAR_DEMO=true                                   -> clientes de demostración
set -euo pipefail
cd "$(dirname "$0")/.."
export WRANGLER_HIDE_BANNER=true WRANGLER_SEND_METRICS=false CI=true

BASE=ventanilla
API=${CLOUDFLARE_API_BASE_URL:-https://api.cloudflare.com/client/v4}
: "${CLOUDFLARE_API_TOKEN:?Falta CLOUDFLARE_API_TOKEN}"
tmp=$(mktemp -d)
chmod 700 "$tmp"
trap 'rm -rf "$tmp"' EXIT

aviso() { if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::$1 title=$2::$3"; else echo "[$1] $2: $3" >&2; fi; }
falla() { aviso error "$1" "$2"; exit 1; }
# La ficha va por la entrada estándar: así no aparece en la lista de procesos.
cf() { printf 'header = "Authorization: Bearer %s"\n' "$CLOUDFLARE_API_TOKEN" | curl -sS --max-time 30 --retry 2 -K - "$@"; }

echo "== Cuenta"
if [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
  cuentas=$(cf "$API/accounts?per_page=5")
  case $(jq -r '.result // [] | length' <<<"$cuentas") in
    1) CLOUDFLARE_ACCOUNT_ID=$(jq -r '.result[0].id' <<<"$cuentas") ;;
    0) falla 'Ficha sin cuenta' 'CLOUDFLARE_API_TOKEN no sirve o no ve ninguna cuenta. Revise los permisos en README.md, paso 2.' ;;
    *) falla 'Varias cuentas' 'La ficha ve más de una cuenta. Agregue el secreto CLOUDFLARE_ACCOUNT_ID con la que quiere usar.' ;;
  esac
  if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$CLOUDFLARE_ACCOUNT_ID"; fi
fi
export CLOUDFLARE_ACCOUNT_ID

# Una cuenta nueva no tiene subdominio workers.dev y wrangler solo lo crea si hay alguien contestando preguntas.
echo "== Subdominio workers.dev"
sub=$(cf "$API/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/subdomain")
if [ "$(jq -r '.result.subdomain // empty' <<<"$sub")" = "" ]; then
  if [ "$(jq -r '.errors[0].code // empty' <<<"$sub")" != 10007 ]; then
    falla 'No se pudo leer el subdominio' "Cloudflare respondió: $(jq -c '.errors // []' <<<"$sub")"
  fi
  nombre=$(tr '[:upper:]' '[:lower:]' <<<"${SUBDOMINIO:-$BASE}" | tr -cs 'a-z0-9-\n' '-' | sed 's/^-*//; s/-*$//' | cut -c1-50)
  listo=
  for n in "$nombre" "$nombre-$(od -An -N3 -tx1 /dev/urandom | tr -d ' \n')"; do
    r=$(cf -X PUT -H 'content-type: application/json' --data "$(jq -nc --arg s "$n" '{subdomain: $s}')" "$API/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/subdomain")
    if [ "$(jq -r '.success' <<<"$r")" = true ]; then listo=$n; break; fi
  done
  if [ -z "$listo" ]; then falla 'Falta el subdominio' 'Abra Workers y Pages una vez en el panel de Cloudflare para escoger su subdominio workers.dev y vuelva a correr esto.'; fi
  aviso notice 'Subdominio creado' "Su cuenta quedó con $listo.workers.dev. Se puede cambiar en el panel de Cloudflare."
fi

# Las migraciones necesitan que la base exista; wrangler deploy la crearía, pero después.
echo "== Base de datos"
id_base() { npx wrangler d1 list --json | jq -r --arg n "$BASE" 'map(select(.name == $n))[0].uuid // empty'; }
base=$(id_base)
if [ -z "$base" ]; then
  # Este de Norteamérica: lo más cerca de Honduras.
  npx wrangler d1 create "$BASE" --location enam --update-config=false >"$tmp/crear.txt" 2>&1 || { cat "$tmp/crear.txt"; falla 'No se pudo crear la base' 'Revise que la ficha tenga el permiso D1: Edit.'; }
  base=$(id_base)
  echo "Base de datos $BASE creada."
fi
# En un repositorio público, el registro de Actions lo lee cualquiera.
if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$base"; fi
npx wrangler d1 migrations apply DB --remote
if [ "${CARGAR_DEMO:-}" = true ]; then
  echo "== Clientes de demostración"
  npx wrangler d1 execute DB --remote --yes --file seed/demo.sql
fi

echo "== Worker"
# Una instalación que ya exige firmas no vuelve a "simulado" porque alguien borró la variable o
# desplegó a mano sin ella: aprobaría cobros que el banco nunca vio. Hay que pedirlo por su nombre.
if [ -z "${PAYMENTS_MODE:-}" ]; then
  vivo=$(cf "$API/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/scripts/ventanilla-api/settings")
  if [ "$(jq -r .success <<<"$vivo")" != true ] && [ "$(jq -r '.errors[0].code // empty' <<<"$vivo")" != 10007 ]; then
    falla 'No se pudo revisar el modo de cobro' "Defina PAYMENTS_MODE (simulado o puente) y vuelva a intentar. Cloudflare respondió: $(jq -c '.errors // []' <<<"$vivo")"
  fi
  modo=$(jq -r '[.result.bindings[]? | select(.name == "PAYMENTS_MODE") | .text][0] // empty' <<<"$vivo")
  if [ -n "$modo" ] && [ "$modo" != simulado ]; then
    PAYMENTS_MODE=$modo
    aviso notice 'Se conserva el modo de cobro' "Sigue en \"$modo\": solo valen cobros firmados. Para volver a simular, defina PAYMENTS_MODE=simulado."
  fi
fi
# Solo los que tienen valor. Los que ya estaban en Cloudflare y no vienen aquí se conservan.
jq -n '[env | to_entries[] | select(.key | IN("AUTH_PEPPER", "SETUP_TOKEN", "TURN_KEY_ID", "TURN_KEY_API_TOKEN")) | select(.value != "")] | from_entries' >"$tmp/secretos.json"
extra=()
if [ "$(jq length "$tmp/secretos.json")" -gt 0 ]; then extra+=(--secrets-file "$tmp/secretos.json"); fi
for v in ALLOWED_ORIGINS PAYMENTS_MODE COMPANY; do
  if [ -n "${!v:-}" ]; then extra+=(--var "$v:${!v}"); fi
done
WRANGLER_OUTPUT_FILE_PATH="$tmp/salida.ndjson" npx wrangler deploy ${extra[@]+"${extra[@]}"}

echo "== Revisión"
url=$(jq -r 'select(.type == "deploy") | .targets[]? | select(startswith("https://"))' "$tmp/salida.ndjson" | head -n 1)
url=${url%/}
if [ -z "$url" ]; then url=$(jq -r 'select(.type == "deploy") | .targets[]?' "$tmp/salida.ndjson" | head -n 1 | sed 's/ .*//; s#^#https://#'); fi
estado=
for espera in 0 5 10 20 30; do
  sleep "${PAUSA:-$espera}"
  if estado=$(curl -fsS --max-time 15 "$url/api/estado" 2>/dev/null); then break; fi
  estado=
done
if [ -z "$estado" ]; then
  aviso warning 'Desplegada, sin respuesta todavía' "Una dirección nueva puede tardar unos minutos. Pruebe $url/api/estado más tarde."
elif [ "$(jq -r .ok <<<"$estado")" != true ]; then
  aviso warning 'Falta AUTH_PEPPER' 'La API está arriba pero nadie puede entrar. Agregue los secretos AUTH_PEPPER y SETUP_TOKEN y vuelva a desplegar.'
elif [ "$(jq -r .installed <<<"$estado")" != true ]; then
  aviso notice 'Falta crear al supervisor' 'Abra la página de asesores e instale el sistema con el valor de SETUP_TOKEN.'
fi
aviso notice 'API desplegada' "$url"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  # shellcheck disable=SC2016
  printf '### API desplegada\n\n`%s`\n\nPóngala en la variable `API_URL` del repositorio y vuelva a publicar el sitio.\n' "$url" >>"$GITHUB_STEP_SUMMARY"
fi
