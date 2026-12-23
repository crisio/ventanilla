#!/usr/bin/env bash
# lucia-raw.glb -> lucia.glb: texturas WebP y geometría/animación con meshopt.
#   compress.sh <entrada.glb> <salida.glb>
# GLTF_TRANSFORM permite apuntar a un binario ya instalado.
set -euo pipefail
gt=${GLTF_TRANSFORM:-"npx --yes @gltf-transform/cli@4.5.1"}
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
$gt resample "$1" "$tmp/a.glb" --tolerance 0.00012
# Los mapas de rugosidad y el normal del cuerpo aguantan la mitad de resolución.
$gt resize "$tmp/a.glb" "$tmp/b.glb" --pattern '*_orm*' --width 1024 --height 1024
$gt webp "$tmp/b.glb" "$tmp/c.glb" --slots 'baseColorTexture' --quality 92
$gt webp "$tmp/c.glb" "$tmp/d.glb" --slots '{normalTexture,metallicRoughnessTexture}' --quality 90
$gt prune "$tmp/d.glb" "$tmp/e.glb" --keep-attributes true
$gt meshopt "$tmp/e.glb" "$2" --level medium --quantize-position 16 --quantize-normal 12 --quantize-texcoord 14
ls -l "$2"
