#!/usr/bin/env bash
# Dice dónde quedó publicada la API, o nada si todavía no se ha publicado. GitHub lo anota en cada
# despliegue (Deployments, entorno "servidor"), así que no hace falta copiarlo a mano en una variable.
# Si GitHub no contesta termina con error: seguir de largo volvería a publicar el sitio como demostración.
set -euo pipefail
: "${GITHUB_REPOSITORY:?}"
ids=$(gh api "repos/$GITHUB_REPOSITORY/deployments?environment=servidor&per_page=20" --jq '.[].id')
for id in $ids; do
  url=$(gh api "repos/$GITHUB_REPOSITORY/deployments/$id/statuses" --jq '[.[] | select(.state == "success") | .environment_url // "" | select(startswith("https://"))][0] // ""')
  if [ -n "$url" ]; then printf '%s\n' "${url%/}"; exit 0; fi
done
