#!/usr/bin/env bash
# Despliega la API en Cloudflare. Sirve para la primera vez (cuenta vacía) y para todas las demás:
# cada paso revisa qué falta y no repite lo que ya está. Lo usa .github/workflows/api.yml y también
# se puede correr a mano desde cualquier carpeta.
#
# Obligatorias: CLOUDFLARE_API_TOKEN y, la primera vez, ALLOWED_ORIGINS (la dirección del sitio)
# Opcionales:   CLOUDFLARE_ACCOUNT_ID (si la ficha ve más de una cuenta), SUBDOMINIO (para workers.dev)
#               ALLOWED_ORIGINS, PAYMENTS_MODE, COMPANY           -> configuración visible; si no vienen, sigue la publicada
#               SETUP_TOKEN (para crear a la primera supervisora), TURN_KEY_ID, TURN_KEY_API_TOKEN -> secretos
#               AUTH_PEPPER (si no viene, la primera vez se inventa una y solo la conoce el Worker) -> secreto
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
# Con un error de dedo en COMPANY, Lucía atendería clientes de verdad con el nombre y los precios de la demostración.
revisar_empresa() {
  local r mal falta
  if [ "$COMPANY" = '{}' ]; then return; fi # la de demostración, pedida a propósito
  r=$(node --no-warnings --input-type=module -e "
    import { readCompany } from './src/company.ts';
    const { given, wrong } = readCompany(process.env.COMPANY);
    console.log(JSON.stringify({ mal: wrong.join(', '), falta: ['name', 'schedule', 'knowledge'].filter((k) => !(k in given)).join(', ') }));") \
    || falla 'No se pudo revisar COMPANY' 'Hace falta Node 22.19 o más nuevo.'
  mal=$(jq -r .mal <<<"$r")
  falta=$(jq -r .falta <<<"$r")
  if [ "$mal" = COMPANY ]; then falla 'COMPANY no es JSON válido' 'Revise comillas y comas; los saltos de línea dentro de un texto se escriben \n. No se publicó nada.'; fi
  if [ -n "$mal" ]; then falla 'COMPANY tiene datos que no sirven' "Revise $mal con el ejemplo de README.md, paso 3. No se publicó nada."; fi
  if [ -n "$falta" ]; then aviso warning 'COMPANY está incompleta' "No trae $falta: eso sale de la empresa de demostración. En knowledge van sus planes y precios."; fi
}
# La ficha va por la entrada estándar: así no aparece en la lista de procesos.
# Al copiar y pegar en GitHub suele colarse un salto de línea al final.
CLOUDFLARE_API_TOKEN=$(tr -d '[:space:]' <<<"${CLOUDFLARE_API_TOKEN:-}"); export CLOUDFLARE_API_TOKEN
cf() { printf 'header = "Authorization: Bearer %s"\n' "$CLOUDFLARE_API_TOKEN" | curl -sS --max-time 30 --retry 2 -K - "$@"; }

if [ -n "${COMPANY:-}" ]; then export COMPANY; revisar_empresa; fi
# El navegador manda solo https://dominio: con una ruta pegada, ninguna página podría conectarse.
if [ -n "${ALLOWED_ORIGINS:-}" ] && ! grep -qxE '(https?://[A-Za-z0-9.-]+(:[0-9]+)?/?)(,(https?://[A-Za-z0-9.-]+(:[0-9]+)?/?))*' <<<"${ALLOWED_ORIGINS// /}"; then
  falla 'ALLOWED_ORIGINS no sirve' 'Va solo https:// y el dominio, sin ruta y separadas por comas (por ejemplo https://totem.su-dominio.hn). No se publicó nada.'
fi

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

# Lo que no viene en esta corrida se queda como está publicado. wrangler pondría lo de wrangler.jsonc: el sitio
# perdería la conexión (localhost), Lucía sería la de la demostración y los cobros volverían a "simulado", que
# aprueba lo que el banco nunca vio.
echo "== Lo que ya está publicado"
vivo=$(cf "$API/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/scripts/ventanilla-api/settings")
if [ "$(jq -r .success <<<"$vivo")" != true ] && [ "$(jq -r '.errors[0].code // empty' <<<"$vivo")" != 10007 ]; then
  if [ -z "${PAYMENTS_MODE:-}" ] || [ -z "${ALLOWED_ORIGINS:-}" ] || [ -z "${COMPANY:-}" ]; then
    falla 'No se pudo leer lo publicado' "Vuelva a intentar, o defina PAYMENTS_MODE, ALLOWED_ORIGINS y COMPANY. Cloudflare respondió: $(jq -c '.errors // []' <<<"$vivo")"
  fi
fi
# Solo texto: el COMPANY vacío de wrangler.jsonc queda publicado como un objeto y no hay nada que conservar.
publicado() { jq -r --arg n "$1" '[.result.bindings[]? | select(.name == $n and .type == "plain_text") | .text][0] // empty' <<<"$vivo"; }
if [ -z "${PAYMENTS_MODE:-}" ]; then
  modo=$(publicado PAYMENTS_MODE)
  if [ -n "$modo" ] && [ "$modo" != simulado ]; then
    PAYMENTS_MODE=$modo
    aviso notice 'Se conserva el modo de cobro' "Sigue en \"$modo\": solo valen cobros firmados. Para volver a simular, defina PAYMENTS_MODE=simulado."
  fi
fi
if [ -z "${ALLOWED_ORIGINS:-}" ]; then
  ALLOWED_ORIGINS=$(publicado ALLOWED_ORIGINS)
  # "localhost" es lo que deja un despliegue hecho sin este script: no hay ningún sitio que conservar.
  case $ALLOWED_ORIGINS in
    *https://*) aviso notice 'Se conserva la dirección del sitio' "$ALLOWED_ORIGINS" ;;
    *) falla 'Falta ALLOWED_ORIGINS' 'Defina la dirección del sitio, por ejemplo https://su-usuario.github.io. Sin ella, los tótems y los asesores no podrían conectarse.' ;;
  esac
fi
if [ -z "${COMPANY:-}" ]; then
  COMPANY=$(publicado COMPANY)
  if [ -n "$COMPANY" ] && [ "$COMPANY" != '{}' ]; then
    aviso notice 'Se conserva la empresa' 'COMPANY no vino y sigue la que está publicada. Para volver a la de demostración, defina COMPANY={}.'
    export COMPANY
    revisar_empresa
  fi
fi

# Con AUTH_PEPPER se protegen las contraseñas: si cambia, nadie puede entrar. Por eso solo se inventa cuando es
# seguro que el Worker no tiene una; si no se pudo leer lo publicado, no se toca.
secreto_puesto() { jq -e --arg n "$1" 'any(.result.bindings[]?; .name == $n)' <<<"$vivo" >/dev/null; }
leido=no
if [ "$(jq -r .success <<<"$vivo")" = true ] || [ "$(jq -r '.errors[0].code // empty' <<<"$vivo")" = 10007 ]; then leido=si; fi
if [ -z "${AUTH_PEPPER:-}" ] && [ "$leido" = si ] && ! secreto_puesto AUTH_PEPPER; then
  AUTH_PEPPER=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
  if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$AUTH_PEPPER"; fi
  export AUTH_PEPPER
  aviso notice 'AUTH_PEPPER creada' 'Quedó guardada en el Worker y nadie la puede leer. No la defina después en GitHub: cambiarla deja a todos afuera.'
fi

# Las migraciones necesitan que la base exista; wrangler deploy la crearía, pero después.
echo "== Base de datos"
# Al fallar, wrangler imprime por la salida normal el correo de la cuenta; el registro de Actions puede ser público.
# El error en sí sale aparte y siempre se ve.
id_base() { npx wrangler d1 list --json | jq -r --arg n "$BASE" 'map(select(.name == $n))[0].uuid // empty' 2>/dev/null; }
# La revisión va aquí y no adentro de id_base: en Actions el mensaje sale por donde sale el id, y se perdería.
leer_base() { base=$(id_base) || falla 'No se pudo leer D1' 'Agregue a la ficha el permiso Account → D1 → Edit (README.md, paso 2).'; }
leer_base
if [ -z "$base" ]; then
  # Este de Norteamérica: lo más cerca de Honduras.
  npx wrangler d1 create "$BASE" --location enam --update-config=false >/dev/null || falla 'No se pudo crear la base' 'Revise que la ficha tenga el permiso Account → D1 → Edit (README.md, paso 2).'
  leer_base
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
if [ -z "$url" ]; then url=$(jq -r 'select(.type == "deploy") | .targets[]?' "$tmp/salida.ndjson" | head -n 1 | sed -E 's/ .*//; /^https?:/!s#^#https://#'); fi
estado=
for espera in 0 5 10 20 30; do
  sleep "${PAUSA:-$espera}"
  if estado=$(curl -fsS --max-time 15 "$url/api/estado" 2>/dev/null); then break; fi
  estado=
done
if [ -z "$estado" ]; then
  aviso warning 'Desplegada, sin respuesta todavía' "Una dirección nueva puede tardar unos minutos. Pruebe $url/api/estado más tarde."
elif [ "$(jq -r .ok <<<"$estado")" != true ]; then
  aviso warning 'Falta AUTH_PEPPER' 'La API está arriba pero nadie puede entrar. Agregue el secreto AUTH_PEPPER y vuelva a desplegar.'
elif [ "$(jq -r .installed <<<"$estado")" != true ]; then
  if [ -n "${SETUP_TOKEN:-}" ] || secreto_puesto SETUP_TOKEN; then
    aviso notice 'Falta crear a la supervisora' 'Abra la página de asesores y escriba el valor de SETUP_TOKEN.'
  else
    aviso warning 'Falta SETUP_TOKEN' 'Sin él no se puede crear a la primera supervisora. Agréguelo en los secretos y vuelva a desplegar.'
  fi
fi
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "url=$url" >>"$GITHUB_OUTPUT"; fi
aviso notice 'API desplegada' "$url"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  # shellcheck disable=SC2016
  printf '### API desplegada\n\n`%s`\n\nEl sitio la toma de aquí; no hay que copiarla.\n' "$url" >>"$GITHUB_STEP_SUMMARY"
fi
