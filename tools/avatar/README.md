# Lucía: de dónde sale y cómo se rehace

`apps/web/public/avatar/lucia.glb` se genera con los scripts de esta carpeta. No
se edita a mano.

```bash
tools/avatar/build.sh            # clona, construye y comprime (unos 4 min la primera vez)
node tools/avatar/poster.mjs     # retrato fijo lucia-poster.webp, con el mismo encuadre
```

Necesita git, Python 3.13, Node 20+ y unos 2 GB libres. `build.sh` instala
Blender como módulo (`bpy`) en un entorno aparte; no toca el sistema. `poster.mjs`
usa Playwright, que no es dependencia del repo: `PLAYWRIGHT=/ruta/index.mjs`.

## Origen y licencia

| | |
|---|---|
| Fuente | [microsoft/Microsoft-Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) |
| Commit | `0943055db6ec570bcef9f2c8b41c9e5467c808f9` |
| Licencia | MIT. Copia en `apps/web/public/avatar/LICENSE-rocketbox.txt`; hay que conservarla junto al modelo |
| Cabeza, pelo, 67 formas faciales | `Assets/Avatars/Adults/Female_Adult_11` |
| Saco, camisa, manos | `Assets/Avatars/Professions/Business_Female_01` |
| Captura de movimiento | `Assets/Animations/all_animations_max_motextr_static` |

Hecho aquí, no viene de RocketBox: el iris, la sonrisa, los tres ademanes, la
oclusión por vértice y las texturas finas (poros, trama, córnea), que se generan
al arrancar.

## Qué hace cada archivo

- `build_lucia.py`: arma el modelo en Blender sin interfaz y deja `lucia-raw.glb`.
  - Une las dos figuras. Comparten esqueleto y medidas, y el cuello de la camisa
    tapa la unión.
  - Subdivide una vez, con todas las formas faciales.
  - `sculpt_face`: sonrisa nueva, comisuras sin caída en reposo y maxilar más fino.
    La sonrisa original solo subía la comisura y parecía una mueca.
  - Copia la captura de movimiento y crea `wave`, `thanks` y `present` con
    cinemática inversa. Los saludos de RocketBox se salen de una pantalla vertical.
- `compress.sh`: texturas a WebP y geometría a meshopt. De 38 MB a 5.7 MB.
- `poster.mjs`: retrato fijo con fondo transparente.

## Clips

| Clip | Segundos | Origen |
|---|---|---|
| `idle_breathe` | 11.7 | `f_idle_breathe_03` |
| `idle_shift` | 11.2 | `f_idle_neutral_02` |
| `listen` | 21.4 | `f_gestic_listen_neutral_01` |
| `talk_calm` | 27.3 | `f_gestic_talk_neutral_01` |
| `talk_open` | 27.5 | `f_gestic_talk_relaxed_01` |
| `talk_sure` | 32.6 | `f_gestic_talk_self-assured_01` |
| `wave`, `thanks`, `present` | 3.6, 3.4, 3.8 | propios |

Todos empiezan y terminan en la misma postura, así que ciclan y se funden sin
saltos. Si se agrega uno, tiene que cumplir lo mismo.

## Si algo cambia

- **Color del saco:** `anil` en `build_body_textures`.
- **Tono de piel, cejas, rubor, labios:** `build_head_textures`.
- **Sonrisa:** `smile_field`, en metros.
- **Límite de peso:** 6 MB. Lo que más pesa son las texturas; antes de bajar
  `--quality`, conviene bajar la resolución del cuerpo.
- **No usar `meshopt --level high`:** deja las normales en 8 bits y la cara se ve
  a bandas.

El comportamiento (luz, mirada, parpadeo, voz) está en `apps/web/src/avatar/`.
