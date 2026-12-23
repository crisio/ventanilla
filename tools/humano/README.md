# Un rostro realista: de las fotos al tótem

El tótem puede mostrar a una persona que se ve real en lugar del modelo 3D. Es inventada: se describe
con palabras, nunca con la foto de alguien. Son 13 fotos fijas, sin video, y el tótem las mezcla en
vivo. Qué lleva cada una y cómo se pide está en `packages/core/src/humano.ts`.

| Foto | Para qué |
|---|---|
| `base` | El retrato escogido, con la pared lisa y los labios juntos. De ella salen todas las demás. |
| `a` `e` `o` `u` `f` `s` | La boca de cada sonido. Indispensables. |
| `cerrados` | Parpadear. Indispensable. |
| `sonrisa` `alegre` `preocupada` `atenta` `piensa` | Expresiones. La que falte se queda en la cara de siempre. |

Lo normal es hacerlo en la consola, *Administrar → Rostro*, con la llave de Higgsfield o sin ella, y no
hace falta nada de esta carpeta. Esto sirve para cambiar el rostro que trae el sitio, o para probar.

## Hacer las fotos a mano

```bash
node tools/humano/procesar.mjs --recetas persona.json    # sin archivo, las de Lucía
```

Imprime los textos en orden, con el modelo de Higgsfield para cada uno. Lo que no se escriba sale de Lucía:

```json
{
  "name": "Rosa",
  "gender": "mujer",
  "age": 45,
  "look": "hondureña, piel morena, cabello negro corto, rostro tranquilo",
  "clothes": "blusa verde lisa, sin logotipos",
  "wall": "pared blanca lisa"
}
```

1. Haga cuatro retratos y escoja uno de frente, con los labios juntos, los hombros completos y el cabello lejos de la boca.
2. Con ese retrato haga `base`. **Con `base`, y no con el retrato, haga las otras doce.**
3. Todo en vertical 9:16. Guárdelas en una carpeta con su nombre: `base.png`, `a.png`, `cerrados.png`… También sirven `.jpg` y `.webp`.

## Armar el paquete

```bash
node tools/humano/procesar.mjs ~/rosa --id rosa --nombre Rosa
```

Queda en `apps/web/public/humanos/rosa/`, o en la carpeta que diga `--salida`. Se ve en
`/totem/?humano=rosa`. Con `--activo` es el que muestra la demostración: lo anota en
`apps/web/public/humanos/activo.json`. **Eso no cambia los tótems conectados a un servidor:** ahí manda
lo que se escoja en la consola.

De cada foto dice si quedó bien, `REVISAR` (se usa, pero véala antes) o `NO SIRVE` (se deja fuera). Si
falta una indispensable no guarda nada. Lo más común:

| Dice | Qué hacer |
|---|---|
| Debe estar en vertical 9:16 | Se pidió en otra proporción. |
| En el retrato la boca está abierta | Repetir `base`, y con ella las demás. |
| La cabeza está en otro lugar o de otro tamaño | Repetirla. Suele pasar si se partió de otra foto y no de `base`. |
| La boca quedó casi cerrada, los ojos no quedaron cerrados | El modelo casi no cambió nada: repetirla. |
| Cambió la luz o el color de la piel | El color se empareja solo, pero tanto se nota: repetirla. |

## De un paquete a sus fotos

```bash
node tools/humano/imagenes.mjs /tmp/lucia                  # las 13 de Lucía, completas
node tools/humano/imagenes.mjs /tmp/rosa --paquete carpeta
```

El paquete solo guarda el pedazo de la cara de cada foto. Esto lo pega sobre el retrato y devuelve las
imágenes enteras, sin gastar. Con ellas:

- se lleva a Lucía a un servidor propio: en *Administrar → Rostro* se sube `base.png` como retrato y después las trece, con *Subir varias*;
- `apps/web/e2e/rostro.mjs` prueba la consola con un Higgsfield de mentira que las entrega.

Los dos programas usan Playwright, que no es dependencia del repo: `npm i -D playwright && npx playwright
install chromium`, o `PLAYWRIGHT=/ruta/a/playwright/index.js` si ya lo tiene en otra parte.

## Cómo se procesa

`apps/web/src/humano/process.ts`, el mismo código en la consola y aquí:

- **Cara.** MediaPipe ubica 478 puntos. Con los que no se mueven al hablar se comprueba que la cabeza siga
  donde estaba en `base`; con los labios y los párpados, que la foto muestre lo que tenía que mostrar.
- **Color.** Se compara la piel en veinte puntos de la frente, la nariz y las mejillas, y se iguala a la de `base`.
- **Recorte.** De cada foto queda la cara con un margen. Lo demás se toma del retrato.

## Origen y licencia

| | |
|---|---|
| Modelo | `apps/web/public/vision/face_landmarker.task`, Face Landmarker de [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker), versión 1, `float16` |
| Licencia | Apache 2.0, igual que `face.tflite` y el resto de esa carpeta |

Corre en el equipo de quien arma el rostro, nunca en el tótem. El sitio le quita el aviso de uso a Google
(`quietVision` en `vite.config.ts`).
