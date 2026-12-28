# API de Ventanilla

Un Worker de Cloudflare. Decide quién entra, guarda los datos, hace hablar a Lucía y corre el *hub*: la única pieza que sabe quién está en la fila, qué llamada está abierta y qué cobro está vivo.

Para ponerla en marcha por primera vez siga el [README principal](../../README.md). Aquí está lo que hace falta para trabajar en ella o conectarle algo.

## En su máquina

Desde la raíz del repositorio, con Node 22.19 o más nuevo:

```bash
npm ci
cp apps/api/.dev.vars.example apps/api/.dev.vars     # ponga valores
npm run migrate:local -w @ventanilla/api
cd apps/api
npx wrangler d1 execute DB --local --file seed/demo.sql   # clientes inventados: 1002, 2045, 3310, 4127
npm run dev                                                # http://localhost:8787, sin cuenta de Cloudflare
```

`--local` hace que funcione sin cuenta de Cloudflare. Lo único que falta así es la inteligencia artificial: `/api/voz/*` responde 503, el tótem usa la voz del navegador y Lucía entiende solo las frases comunes. Con una sesión iniciada (`npx wrangler login`) quite `--local`: la voz y el modelo corren en su cuenta y se cobran.

```bash
npm run typecheck -w @ventanilla/api
npm test -w @ventanilla/api            # Worker, Durable Object y D1 de verdad; la IA, TURN, Higgsfield y el despliegue, imitados
```

## Dónde está cada cosa

| Archivo | Qué hace |
|---|---|
| `src/index.ts` | Rutas, orígenes permitidos y cabeceras |
| `src/hub-do.ts` | Durable Object: conexiones, boletos, estado que sobrevive a la hibernación, firma de los cobros |
| `src/data-d1.ts` | El único archivo que conoce las tablas de clientes, facturas y pagos |
| `src/outbox.ts` | Lo que D1 no pudo guardar se reintenta solo |
| `src/auth.ts`, `src/admin.ts` | Entradas, enlaces, equipos recordados, vinculación, asesores, pendientes, recibos |
| `src/clientes.ts` | La app del cliente: el código que llega al teléfono, los teléfonos recordados y su cuenta. |
| `src/sms.ts` | El código por SMS, con Twilio Verify. **Aquí se gasta.** |
| `src/vault.ts` | La bóveda: llaves de otros servicios, cifradas en D1. Se escriben en la consola y no vuelven a salir. |
| `src/voice.ts`, `src/interpret.ts`, `src/ice.ts` | Voz, lenguaje y TURN |
| `src/humans.ts` | Rostros realistas: crearlos, publicarlos, ponerlos en uso y lo que bajan los tótems |
| `src/photos.ts` | Los retratos y las fotos que se piden a Higgsfield. **Aquí se gasta.** |
| `src/higgsfield.ts` | Lo único que habla con Higgsfield: la llave, los pedidos y la descarga |
| `src/human-files.ts` | Archivos en D1, en partes de 1 MB |
| `src/config.ts` | Modelos, plazos y límites: lo que se ajusta sin tocar la lógica |
| `src/company.ts` | Lee y revisa `COMPANY`. También la usa el despliegue. |
| `scripts/desplegar.sh` | El despliegue completo. Se puede repetir sin riesgo. |
| `scripts/direccion.sh` | Dónde quedó publicada la API, según GitHub. Con eso se compila el sitio. |

Las reglas del negocio no están aquí sino en `packages/core`, y son las mismas de la demostración.

## Configuración

| Nombre | Tipo | Para qué |
|---|---|---|
| `AUTH_PEPPER` | secreto | Protege contraseñas, códigos, secretos de puente y la bóveda. Sin él nadie entra con contraseña. Si no se define, el primer despliegue inventa uno que nadie llega a ver. |
| `SETUP_TOKEN` | secreto | Crea a la primera supervisora. Después no sirve para nada. |
| `TURN_KEY_ID`, `TURN_KEY_API_TOKEN` | secreto, opcional | Videollamada en redes cerradas. Lo normal es escribirla en *Administrar → Llaves*; si está ahí, manda esa. |
| `ALLOWED_ORIGINS` | variable | Páginas que pueden usar la API, separadas por coma, sin ruta |
| `PAYMENTS_MODE` | variable | `simulado` acepta cobros sin firma. Cualquier otro valor exige la firma del puente. |
| `COMPANY` | variable | Nombre, horario y conocimientos de Lucía, en JSON |

**Lo que no se define al desplegar sigue como está publicado**, y el registro lo avisa. Así una instalación que ya exige firmas no vuelve a `simulado` por omisión. Para volver atrás hay que escribirlo: `PAYMENTS_MODE=simulado`, `COMPANY={}`. La primera vez valen las de `wrangler.jsonc`: cobros simulados y empresa de demostración.

Desde GitHub se usan las variables del repositorio. Si no define `ALLOWED_ORIGINS`, va la dirección donde se publica el sitio.

Una `COMPANY` mal escrita detiene el despliegue antes de tocar nada. Si está incompleta se publica, con un aviso: lo que falta sale de la empresa de demostración.

Borrar un secreto de GitHub **no** lo borra del Worker. Para quitar el de instalación, desde esta carpeta: `npx wrangler secret delete SETUP_TOKEN`.

**Si cambia `AUTH_PEPPER`:** las contraseñas dejan de servir. Los equipos recordados y los enlaces no dependen de él y siguen entrando. Si no queda ninguna supervisora adentro, hay que [ponerle un enlace a mano](../../README.md#si-nadie-puede-entrar). Los cobros con pinpad se rechazan hasta darle a cada tótem un secreto de puente nuevo, y las llaves de la bóveda hay que escribirlas otra vez. Los tótems ya vinculados siguen conectados, y los clientes, las facturas y los pagos no se tocan.

Un supervisor con sesión ve en `GET /api/estado` un `diagnostico` con lo que falta o quedó mal escrito.

### Desplegar a mano

```bash
CLOUDFLARE_API_TOKEN=… ALLOWED_ORIGINS=https://su-usuario.github.io apps/api/scripts/desplegar.sh
```

`ALLOWED_ORIGINS` y `COMPANY` solo hacen falta la primera vez o para cambiarlas. Sin una dirección del sitio, ni aquí ni publicada, el script se detiene.

**No use `npx wrangler deploy`.** Publica lo que dice `wrangler.jsonc`: el sitio perdería la conexión, porque `ALLOWED_ORIGINS` apunta a `localhost`, saldría la empresa de demostración y los cobros volverían a `simulado`.

Si la cuenta nunca ha tenido un subdominio `workers.dev`, el script registra uno: desde GitHub, con el nombre del dueño del repositorio; a mano, con lo que diga `SUBDOMINIO`. Es de toda la cuenta y se cambia en el panel.

## Rutas

Todo es JSON, con `Authorization: Bearer <ficha>`. Los errores son `{"error":{"code","message"}}`; `message` se le puede mostrar a la persona tal cual. Las horas son milisegundos desde 1970 y el dinero, centavos.

| Ruta | Quién | Respuesta |
|---|---|---|
| `GET /api/estado` | cualquiera | `{ok, installed, company, simulated}` |
| `POST /api/instalacion` `{setupToken, user, name, title, key, remember?}` | la primera vez | `{token, operator, role, expiresAt, remembered}` |
| `POST /api/sesion` `{user, key, remember?}` | cualquiera | lo mismo |
| `POST /api/sesion/enlace` `{token}` | quien tenga el enlace | lo mismo, con el equipo recordado; si no sirve, 401 `enlace_invalido` |
| `GET /api/sesion` | asesor | `{operator, role, expiresAt, remembered}`, y `last: true` si es la última puerta |
| `DELETE /api/sesion` | asesor | `{ok}`: cierra esta sesión. Si es la última puerta, 409 `ultima_puerta` y no cierra nada; con `?aun=1`, la cierra igual. |
| `GET /api/totems` | supervisor | `{totems: [{id, name, place, paired, online, bridge, codeExpiresAt}]}` |
| `POST /api/totems` `{name, place}` | supervisor | 201 `{kiosk, code, expiresAt}` |
| `POST /api/totems/:id/codigo` | supervisor | `{code, expiresAt}` |
| `POST /api/totems/:id/puente` | supervisor | `{secret}`, una sola vez; el anterior deja de valer |
| `DELETE /api/totems/:id` | supervisor | `{ok}` y se corta la conexión. Con `?forzar=1`, aunque haya un cobro abierto. |
| `POST /api/totems/vincular` `{code}` | equipo nuevo | `{token, kiosk}` |
| `GET /api/asesores` | supervisor | `{asesores: [{id, user, name, title, role, createdAt, devices, link, linkExpiresAt}]}`; `link` es `siempre`, `pendiente` o `null` |
| `POST /api/asesores` `{user, name, title, role, key?}` | supervisor | 201 `{operator}`. Sin `key`, esa persona solo entra con enlace. |
| `DELETE /api/asesores/:id` | supervisor | `{ok}` y se corta la conexión. Se borran sus sesiones y enlaces. |
| `POST /api/asesores/:id/enlace` `{always?}` | supervisor | 201 `{token, expiresAt}`, una sola vez; los enlaces anteriores de esa persona dejan de valer. Con `always: true` sirve siempre y `expiresAt` es `null`; para un supervisor, 400 `enlace_de_supervisor`. |
| `DELETE /api/asesores/:id/equipos` | supervisor | `{closed}`: cuántas sesiones cerró. También anula sus enlaces y corta la conexión. Sobre uno mismo conserva la que se está usando. |
| `GET /api/boveda` | supervisor | `{turn, sms, higgsfield}`, cada una `{source, hint?, savedAt?, savedBy?, unreadable?}`; nunca la llave |
| `POST /api/boveda/turn` `{id, token}` | supervisor | lo mismo, si Cloudflare la acepta; si no, 400 `llave_rechazada` o 503 `sin_respuesta` y queda la anterior |
| `POST /api/boveda/turn/probar` | supervisor | `{ok}`, o los mismos errores; 404 si no hay llave |
| `DELETE /api/boveda/turn` | supervisor | `{turn}`; 404 si ya no estaba |
| `POST /api/boveda/sms` `{service, id, secret}`, `DELETE` | supervisor | igual que las de TURN, con `{sms}`. Comprobarla no manda nada. |
| `POST /api/boveda/sms/probar` `{phone}` | supervisor | `{ok}`. Manda un SMS de verdad, y se cobra. |
| `POST /api/boveda/higgsfield` `{id, secret}`, `POST …/probar`, `DELETE` | supervisor | igual que las de TURN, con `{higgsfield}`. Comprobarla no gasta créditos. |
| `GET /api/pendientes` | asesor | `{llamadas, fallas, cobros, total}`: hasta 200 de cada uno, los más viejos primero; `total` dice cuántos hay |
| `POST /api/pendientes/:tipo/:id/resolver` | asesor | `{ok}`, o 409 si alguien ya lo resolvió |
| `POST /api/ticket` | tótem, asesor o cliente | `{ticket}`: un uso, 30 segundos. Si esa persona atiende una llamada con otra sesión, 409 `en_llamada`; con `?tomar=1` se le da igual y la llamada pasa aquí. |
| `POST /api/app/codigo` `{code}` | cualquiera | `{request, ends, expiresAt, test?}`. `test` es el número, y solo va con cobros simulados y un cliente de prueba (`demo = 1`); a uno real le llega por SMS. 409 `sin_telefono` si el anotado no es un celular de Honduras; 503 `sin_mensajes` si no hay llave de Twilio, no lo mandó o se llegó al tope del día. |
| `POST /api/app/entrar` `{request, pin}` | quien recibió el número | `{token, name, expiresAt}` |
| `GET /api/app/cuenta` | cliente | `{account, history, company, simulated, pays, demo}` |
| `GET /api/app/recibos/:id` | cliente | su recibo |
| `POST /api/app/reiniciar` | cliente de prueba | `{ok}`: vuelve a deber, para repetir la demostración |
| `DELETE /api/app/sesion` | cliente | `{ok}`: olvida este teléfono |
| `GET /api/ws?ticket=…` | con boleto | WebSocket; los mensajes están en `packages/core/src/protocol.ts` |
| `POST /api/voz/decir` `{text}` | tótem o cliente | `audio/mpeg`, hasta 600 letras |
| `POST /api/voz/escuchar` (WAV, hasta 2 MB) | tótem o cliente | `{text}` |
| `POST /api/demo/escuchar` (WAV, hasta 480 KB) | nadie, solo con `PAYMENTS_MODE=simulado` | `{text}`. El oído de la demostración en un teléfono. |
| `GET /api/recibos/:id?k=…` | quien tenga el enlace | el recibo |

### Rostros realistas

Los tipos (`HumanProject`, `HumanPack`, `StillId`) están en `packages/core/src/humano.ts`.

| Ruta | Quién | Respuesta |
|---|---|---|
| `GET /api/humanos` | supervisor | `{humanos: [HumanSummary]}` |
| `POST /api/humanos` `{persona}` | supervisor | 201 `HumanProject` |
| `GET /api/humanos/:id` | supervisor | `HumanProject`. Antes le pregunta a Higgsfield por lo pedido, cada 4 segundos como mucho. |
| `DELETE /api/humanos/:id` | supervisor | `{ok}` y se borra todo lo suyo; 409 `en_uso` si es el que se ve |
| `POST /api/humanos/:id/retratos` `{cents, seen?}` | supervisor | Pide 4 retratos. **Gasta.** `seen` es el `at` de los que ya se veían; si cambió, 409 `ya_pedida`. |
| `GET /api/humanos/:id/retratos/:n` | supervisor, o con firma | la imagen; `n` empieza en 1 y nunca cambia de imagen |
| `POST /api/humanos/:id/retrato` `{n}` | supervisor | Escoge uno; 409 `ya_hay_fotos` si ya hay alguna que salió de otro |
| `POST /api/humanos/:id/retrato/propio` (PNG, JPEG o WebP, hasta 1.5 MB) | supervisor | Agrega uno hecho afuera y lo deja escogido |
| `POST /api/humanos/:id/fotos` `{photos, cents, seen}` | supervisor | Pide esas fotos. **Gasta.** `seen` es el `at` de cada una que ya tenía: `{a: 1767225600000}`; si cambió, 409 `ya_pedida` o `ya_lista`. La `base` va sola; las otras 12, cuando ya está `lista` (si no, 409 `sin_base`). Para repetir una ya `lista`, también sola. |
| `GET /api/humanos/:id/fotos/:foto` | supervisor | la imagen tal como la entregó Higgsfield, sin guardarla |
| `POST /api/humanos/:id/fotos/:foto` (`multipart/form-data`, hasta 1 MB): `image` (WebP), `data` (JSON), `at`, `from`, `own?` | supervisor | `HumanProject`, con la foto `lista`. Sin `image` cambia solo sus datos. `at` es el de la foto que se vio; `from`, de dónde salió: el número del retrato escogido para la base, o el `at` de la base. Si algo cambió, 409 `cambio_la_foto` y no se toca nada. `own` va si la imagen no es la que entregó Higgsfield. |
| `POST /api/humanos/:id/fotos/:foto/fallo` `{problem, at}` | supervisor | La consola la revisó y no sirve. `at` es el de la que revisó; si ya cambió, 409 `sin_foto`. |
| `GET /api/humanos/:id/base?hasta=…&firma=…` | solo con firma | la base, para que Higgsfield saque de ella las demás |
| `POST /api/humanos/:id/publicar` `{pack, seen}` | supervisor | `seen`: el `at` de cada foto lista que veía la consola. 409 `cambio_una_foto` si alguna es otra, `faltan_archivos` si alguno no está completo |
| `POST /api/humanos/:id/usar`, `POST /api/humanos/usar-3d` | supervisor | `{humanos}`; cambia lo que muestran los tótems |
| `GET /api/humanos/activo` | tótem o asesor | `{version, pack}`; `pack: null` es la Lucía en 3D. Con `If-None-Match`, 304 si no cambió. |
| `GET /api/humanos/:id/archivos/:nombre?v=<version>` | tótem o asesor: solo el que está en uso | el archivo, guardable para siempre; 409 `cambio_el_rostro` si esa versión ya no está |

**Un pedido no se paga dos veces.** Se anota en la base antes de llamar a Higgsfield, y mientras esté pedido o sin revisar no se puede volver a pedir: ni con dos clics, ni desde otra consola. `cents` es el estimado que vio la persona; si no coincide con el del servidor, 409 `cambio_el_estimado` y no se pide nada. El servidor nunca reintenta: si Higgsfield no contestó, la foto queda en `fallo` y dice que se revise en su cuenta antes de repetirla. Para pedir hay que decir qué se estaba viendo (`seen`): una pantalla que quedó vieja, o que perdió la respuesta, no paga otra vez por lo que no ha visto. Guardar y descartar siguen la misma regla, así una consola no daña lo que otra ya guardó.

**Repetir una foto no arriesga la que sirve.** Si la nueva no sale o no pasa la revisión, la foto vuelve a `lista` con la imagen anterior, y `problem` dice qué pasó.

**Un pedido se da por perdido** a la hora si Higgsfield dice que todavía lo está haciendo. Si no contesta, se le sigue preguntando hasta 24 horas: la foto puede estar hecha y pagada.

**Lo que se sube no se ve hasta publicarlo.** Cada publicación sube `version` y los tótems siguen con lo anterior hasta que vuelven a preguntar.

**Higgsfield tiene que ver la imagen de la que parte**: el retrato para la base, y la base para las demás. Si la hizo él y sigue donde la entregó, se le da esa dirección. Si no, una de esta API con firma (`?hasta=…&firma=…`), que abre solo esa imagen y por un día. Por eso con `wrangler dev` no se le puede pedir nada a partir de una imagen propia.

**La contraseña nunca llega.** `key` es `hex(PBKDF2-SHA256(contraseña, "ventanilla:v1:" + usuario, 600000, 256 bits))`, con el usuario en minúsculas. El servidor guarda solo un HMAC de esa clave.

**Un enlace no se gasta al abrirlo.** La consola lo arma como `<sitio>/asesor/#entrar=ve_…`. Lo que va después de `#` no llega a ningún servidor, así que la vista previa de un chat o de un correo no lo consume: se usa solo cuando la persona toca el botón y la página manda `POST /api/sesion/enlace`. Si dos lo usan a la vez, entra uno.

**Un equipo recordado no vuelve a pedir nada.** Con `remember: true`, o al entrar con enlace, la sesión dura 400 días y cada uso la vuelve a llevar a 400, escribiendo en la base como mucho una vez al día. Sin `remember`, 12 horas y no se alarga. La página guarda la ficha recordada en el navegador (`localStorage`); la otra, solo en la pestaña.

**La última puerta.** Un supervisor sin contraseña que sale de su único equipo no tiene quién le haga otro enlace. Por eso `DELETE /api/sesion` se niega si, al cerrarla, ningún supervisor activo tendría contraseña, otra sesión recordada vigente ni un enlace sin usar.

**Lo que escribe un supervisor sobre otras personas** (agregar, quitar, hacer un enlace, cerrar equipos) comprueba su sesión otra vez dentro de la misma transacción. Si se la cerraron mientras el pedido venía en camino, responde 401 y no escribe nada. Por eso, si dos se sacan uno al otro a la vez, queda uno.

**Una llamada no cambia de equipo sin preguntar.** La misma sesión la retoma sola al recargar o tras un corte. Otra sesión de esa persona recibe `en_llamada` antes de conectarse, y a quien atiende no le pasa nada.

**Un código nuevo no desconecta al tótem.** El equipo anterior sigue atendiendo hasta que alguien usa el código; en ese momento pierde el acceso. Mientras hay un cobro abierto en un tótem, darlo de baja o cambiarle el código o el secreto responde 409 `cobro_en_curso`. Si se lo robaron, la baja con `?forzar=1` no espera: si ya había una tarjeta puesta, ese cobro queda en *Pendientes*.

**Cierres del WebSocket:**

| Código | Qué pasó | Qué hace la pantalla |
|---|---|---|
| 4000 | Dejó de dar señales: 35 s en una llamada; si no, 50 s un tótem y 130 s un asesor | Vuelve a conectarse |
| 4001 | Se abrió en otra pantalla | Se detiene |
| 4002 | Una consola lleva 12 horas conectada, o venció su sesión. Nunca a media llamada. | Vuelve a conectarse; si la sesión ya no sirve, el boleto responde 401 |
| 4003 | Se le retiró el acceso | Se detiene |

Mande `ping` cada 15 segundos; contesta `pong` sin despertar al objeto.

## La firma de un cobro

Con el pinpad real, cada resultado viene firmado por el puente con el secreto de ese tótem:

```
HMAC-SHA256(secreto, id | nonce | centavos | aprobado (1 o 0) | autorización | últimos 4)
```

Los campos van unidos con `|`; lo que no exista queda vacío. La llave son los 64 caracteres del secreto **como texto**, no los bytes que representan. El resultado va en hexadecimal, en minúsculas. El servidor lo calcula con su propia copia del monto y del nonce: cambiar algo en la pantalla o reusar un aprobado viejo no pasa.

Para comprobar otra implementación, con un secreto de 64 ceros:

| Texto firmado | Firma |
|---|---|
| `pago-1\|nonce-1\|89900\|1\|482913\|4242` | `0824d14d015aad3b26c6136db5288dfd5e91333a6dd2e6ae06ad149c8d0f3c61` |
| `pago-1\|nonce-1\|89900\|0\|\|` | `c7fc7488f6ef51bc81b6ad982d4716821a5ecf3817b034f840efee6983b8a5ca` |

La tabla escapa las barras por ser Markdown; el texto lleva `|` sin nada antes.

## Cuando algo falla

- **D1 no responde justo cuando el banco aprueba.** El cliente ve su pago aprobado, el cobro queda en *Pendientes* y la factura se marca sola cuando la base vuelve. Mientras tanto nadie puede volver a cobrarla.
- **El aprobado llega tarde**, con el cobro ya vencido. El dinero ya salió, así que se paga la factura y se reactiva, y queda en *Pendientes → Cobros* para que una persona lo compare con el banco.
- **El banco nunca contesta**, con la tarjeta puesta. El cobro queda *sin confirmar* y esas facturas no se pueden cobrar otra vez hasta que alguien lo aclare. Ver [pagos](../../docs/pagos.md#cuando-el-banco-contesta-tarde).
- **Se quiere cobrar en otro tótem una factura que el primero aún no suelta.** Responde `cobro_en_otro_totem` con los minutos que faltan: los que quedan para que ese lector confirme que no cobró. Todavía no está en *Pendientes*; si a los dos minutos de apagado no confirma, pasa ahí y la factura sigue bloqueada (`cobro_por_confirmar`).
- **El mismo resultado llega varias veces.** Se aplica una.
- **Se va la luz en una oficina, o el asesor cierra la laptop.** Nadie avisa: se nota por el silencio, a los tiempos del código 4000. Se revisa cada 10 segundos en una llamada, cada 30 si hay alguien enfrente y cada 5 minutos si la oficina está quieta y un asesor mira la lista. De ahí corren 15 segundos para volver a donde iba. En una llamada, el tótem no espera tanto: a los 20 segundos sin imagen ni sonido lo dice (`sin_senal`) y el cliente vuelve al frente de la fila.
- **La IA falla o tarda.** La voz pasa al navegador y Lucía ofrece los botones. El modelo de lenguaje no puede encender el lector ni confirmar nada: eso lo decide el cliente con un toque o una frase que el núcleo reconoce por sí mismo.

## Límites

Están en `src/config.ts` y `wrangler.jsonc`.

| Qué | Cuánto |
|---|---|
| Contraseñas equivocadas | 5 en 15 minutos por usuario y dirección; 25 por usuario entre todas. Cada dirección suma como mucho 5 a esos 25. |
| Sesión de asesor | 12 horas. No se corta a media llamada. |
| Sesión en un equipo recordado | 400 días desde el último uso; 20 por persona. Al sumar otra se borra la que lleva más días sin usarse (el uso se anota una vez al día). |
| Enlace para entrar | Una vez y antes de 7 días. El que sirve siempre, hasta que se cambie; solo para asesores. Cada supervisor puede hacer 20 por minuto. |
| Código de vinculación | 15 minutos, un uso |
| Voz nueva por tótem | 60,000 letras al día (unos $2). Lo ya grabado no cuenta. |
| Audio escuchado por tótem | 200 MB al día (unas 2 horas) |
| Peticiones de voz | 30 por minuto y tótem, de cada tipo |
| Oído de la demostración pública | 30 por minuto y dirección, y 60 MB al día entre todos |
| SMS | 100 en 24 horas entre todos, contando las pruebas |
| Pedidos a Higgsfield | $5 por rostro y $10 al día entre todos, según el estimado; 20 solicitudes por minuto y supervisor |
| Rostros | 8 guardados, con 24 retratos cada uno. Un archivo, hasta 1 MB; el paquete que baja un tótem, hasta 8 MB; todo lo guardado de un rostro sin contar retratos, hasta 60 MB. |

Los de "por minuto" los lleva Cloudflare, son aproximados y se cuentan por ubicación. Los demás son exactos. En IPv6, todo el bloque de una conexión (/64) cuenta como una sola dirección.

## Cambiar las tablas

Agregue un archivo nuevo en `migrations/`; no edite uno que ya se aplicó. El despliegue corre las migraciones **antes** de publicar el código, así que por un momento el código viejo trabaja con las tablas nuevas: agregue columnas primero y quítelas en otro despliegue.

Tres cosas de D1 que sorprenden: una consulta acepta como máximo 5 `SELECT` unidos con `UNION`; la columna `search` de los clientes la calcula la base, no se escribe; y un `BLOB` viaja como arreglo de números, así que leer 1 MB gasta unos 20 ms de procesador (medido en Node), contra menos de 1 ms si va como texto en base64. Por eso los archivos de los rostros son `TEXT`.
