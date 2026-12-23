# La marca de ASI Network en Ventanilla

Todo lo que se ve sale de [asi.hn](https://asi.hn): logo, colores, letra, planes, oficinas y horario (consultado en diciembre de 2026).

## Logo

`apps/web/src/ui/logo.tsx`: `Logo` (solo ASI) y `Wordmark` (ASI | Ventanilla). Trazado sobre el PNG original; coincide en más del 99 %.

- Marino sobre claro (`tone="color"`), blanco sobre azul (`tone="claro"`). El punto y las ondas, siempre amarillos.
- No se estira, no se gira, no se le pone sombra ni contorno. Aire alrededor: al menos el alto del punto.
- El lema es **ASI ME CONECTO**: el logo hace de «ASI» y debajo va ME CONECTO en Poppins 800, amarillo, al mismo ancho.

## Idea central: el punto de la i

En el logo, del punto de la *i* salen dos ondas. En Ventanilla ese punto es la persona: Lucía o el asesor aparecen dentro de un círculo y las ondas amarillas salen de ahí. El círculo se abre cuando alguien llega y se cierra cuando la atención termina.

## Color

| Token | Valor | Uso |
|---|---|---|
| `--marino` | `#0b1b5e` | Títulos, barras, botón secundario |
| `--noche` | `#0a1444` | Fondo más oscuro, pie |
| `--azul` | `#1237d8` | Enlaces, foco, selección |
| `--cielo` / `--cian` | `#0e8df2` / `#33c6ff` | Hilos de fibra, acentos. No para letra sobre blanco |
| `--amarillo` | `#ffc800` | Botón principal, realces. Nunca letra amarilla sobre claro |
| `--boton` | degradado | Fondo del botón principal, con letra marino |
| `--cielo-asi`, `--real` | degradado | Fondos grandes |
| `--fondo`, `--fondo-2`, `--linea` | grises azulados | Superficies y bordes |
| `--verde`, `--rojo` | | Solo estados: activo y pagado; suspendido, error y colgar |

## Letra

Poppins, con pesos 400, 500, 600, 700 y 800. Títulos en 700 u 800, apretados (`-0.02em`). Dos tonos en un mismo título, como en asi.hn: blanco y amarillo sobre azul; marino y azul sobre claro.

## Formas

- Botones en pastilla (`--pastilla`). El principal es amarillo con letra marino; el secundario, marino con letra blanca; el tercero, borde marino sobre blanco.
- Tarjetas blancas de 28 px, sombra suave. Las de color llevan el borde inferior en curva, como las de los planes.
- Hilos de fibra: líneas finas de luz, cian y blanco, que cruzan los fondos azules.

## Lo que no es

Es un prototipo. En todo lo que se publica se dice que los clientes y los cobros son simulados, y que el sitio oficial es asi.hn. Las páginas llevan `noindex`.
