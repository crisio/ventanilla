#!/usr/bin/env bash
# Reconstruye apps/web/public/avatar/lucia.glb desde cero. Ver README.md.
#   bash tools/avatar/build.sh [carpeta de trabajo]
# Necesita: git, python 3.13 con venv, node 20+. Tarda unos cuatro minutos.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
work="${1:-${TMPDIR:-/tmp}/lucia}"
commit=0943055db6ec570bcef9f2c8b41c9e5467c808f9
mkdir -p "$work"
work="$(cd "$work" && pwd)"

if [ ! -d "$work/rbx/.git" ]; then
  git clone --filter=blob:none --no-checkout https://github.com/microsoft/Microsoft-Rocketbox "$work/rbx"
fi
anim=Assets/Animations/all_animations_max_motextr_static
git -C "$work/rbx" checkout "$commit" -- LICENSE.md \
  Assets/Avatars/Adults/Female_Adult_11/Export/Female_Adult_11_facial.fbx \
  Assets/Avatars/Adults/Female_Adult_11/Textures \
  Assets/Avatars/Professions/Business_Female_01/Export/Business_Female_01_facial.fbx \
  Assets/Avatars/Professions/Business_Female_01/Textures \
  $anim/f_idle_breathe_03.max.fbx $anim/f_idle_neutral_02.max.fbx $anim/f_gestic_listen_neutral_01.max.fbx \
  $anim/f_gestic_talk_neutral_01.max.fbx $anim/f_gestic_talk_relaxed_01.max.fbx \
  $anim/f_gestic_talk_relaxed_02.max.fbx $anim/f_gestic_talk_self-assured_01.max.fbx

if [ ! -x "$work/venv/bin/python" ]; then
  python3 -m venv "$work/venv"
  "$work/venv/bin/pip" install --quiet bpy==5.3.1 pillow numpy
fi
"$work/venv/bin/python" -I "$here/build_lucia.py" --rbx "$work/rbx" --out "$work/build"

bash "$here/compress.sh" "$work/build/lucia-raw.glb" "$repo/apps/web/public/avatar/lucia.glb"
cp "$work/rbx/LICENSE.md" "$repo/apps/web/public/avatar/LICENSE-rocketbox.txt"
