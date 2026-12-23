# Un rostro filmado: de las tomas al tótem

El tótem puede mostrar a una persona filmada en lugar del modelo 3D. La persona es inventada: se
describe con palabras, nunca con la foto de alguien. Se hace un retrato y 17 tomas cortas sin
sonido, y todas empiezan y terminan en ese retrato. La receta completa (textos, duración y para qué
sirve cada toma) está en `packages/core/src/humano.ts`.

## Filmar

**Desde la consola**, con la llave de la API de Higgsfield. Pide el retrato y las tomas, las procesa
en el navegador y las publica. No hace falta nada de esta carpeta.

**A mano**, en el sitio de Higgsfield o con un asistente conectado a su cuenta. Los textos para copiar:

```bash
node -e "import('./packages/core/src/humano.ts').then(h => { const p = h.DEFAULT_PERSONA; console.log(h.portraitPrompt(p)); for (const s of h.SHOT_LIST) console.log('\n' + s.id + ' (' + s.seconds + ' s)\n' + h.shotPrompt(p, s.id)); })"
```

1. Retrato vertical 9:16. Escoja uno de frente, con los labios juntos, los hombros completos y el cabello lejos de la boca.
2. Cada toma: imagen a video, 9:16, sin sonido, con ese retrato como **primera y última** imagen.
3. Guárdelas en una carpeta con su nombre: `retrato.png`, `reposo.mp4`, `escucha.mp4`, `habla.mp4`, `boca.mp4`…

Con esas cuatro ya atiende. Lo que falte usa la más parecida.

## Procesar

```bash
node tools/humano/procesar.mjs ~/tomas --id lucia --name Lucía
```

Deja `humano.json`, el retrato, los videos y `boca.webp` en `apps/web/public/humanos/lucia/`, o donde
diga `--out`. Se ve en `/totem/?humano=lucia`; para que sea el de la demostración, escriba
`{"id": "lucia"}` en `apps/web/public/humanos/activo.json`. De cada toma dice si quedó bien, qué revisar o por qué no sirve. Lo más común:

| Dice | Qué hacer |
|---|---|
| Mueve los labios | Repetirla. Encima va la boca de verdad y se verían dos. |
| No termina donde empezó | Repetirla, revisando que lleve el retrato también como última imagen. |
| No empieza como el retrato | Se usó otro retrato, u otra proporción. |
| Mueve mucho la cabeza (en `boca`) | Repetirla: de ahí salen todos los labios. |

## Ensayar sin gastar

```bash
node tools/humano/ensayo.mjs /tmp/tomas            # Lucía en 3D hace de persona filmada; unos 15 min
node tools/humano/ensayo.mjs /tmp/tomas boca       # solo una toma
node tools/humano/procesar.mjs /tmp/tomas --out /tmp/paquete
```

El ensayo guarda en `verdad.json` dónde estaba la cabeza en cada cuadro, y `procesar.mjs` dice cuántos
píxeles se equivocó el seguimiento en toda la caja de la boca. En el centro de los labios la mitad de
los cuadros queda a menos de 1 píxel, de 720 que tiene el video.

Los dos usan ffmpeg y Playwright, que no son dependencias del repo: `PLAYWRIGHT=/ruta/index.mjs`.

## Cómo se procesa

`apps/web/src/humano/process.ts`, el mismo código en la consola y aquí:

- **Cabeza.** MediaPipe marca 478 puntos por cuadro. Con los que no se mueven al hablar se calcula el
  giro y se guarda, 24 veces por segundo, a dónde fue a parar la boca del retrato.
- **Boca.** Cada cuadro de `boca` se endereza, se le iguala el color de la piel y se mide: abierta,
  ancha, labios apretados, labio bajo los dientes. Quedan hasta 200, en el orden en que se filmaron.

## Origen y licencia

| | |
|---|---|
| Modelo | `apps/web/public/vision/face_landmarker.task`, Face Landmarker de [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker), versión 1, `float16` |
| Licencia | Apache 2.0, igual que `face.tflite` y el resto de esa carpeta |

Corre en el equipo de quien arma el rostro. El sitio le quita el aviso de uso a Google (`quietVision` en `vite.config.ts`).
