# Ventanilla

Tótem de atención remota para las oficinas de un proveedor de internet. Alguien llega y **Lucía**, una asistente virtual con cara de persona, lo saluda. Si pide una persona, un asesor aparece de tamaño natural en videollamada, encuentra su cuenta y enciende el lector de tarjetas de **ese** tótem por el monto exacto. Al aprobarse el pago, el servicio se reactiva solo. Cuando la oficina está cerrada, Lucía hace todo el recorrido.

## Verlo en un minuto

Con Node 22.19 o más nuevo:

```bash
npm install
npm run dev
```

Abra <http://localhost:5173/demo/>: el tótem y el asesor lado a lado, en su navegador, sin servidor ni cuentas. Permita la cámara y el micrófono. Pruebe con el código **1002**: don Ramón, suspendido por una factura de L 999.99.

También puede abrir `/totem/` y `/asesor/` en dos pestañas del mismo navegador. En un teléfono, `/demo/` es solo el tótem: se toca «Empezar», se le deja usar la cámara y el micrófono, y Lucía le ve y le contesta. Sin permisos también se usa, tocando. De día, «Hablar con una persona» lo contesta un asesor simulado; de noche atiende Lucía sola.

**La app del cliente**, en `/pagar/`, es lo mismo desde su propio teléfono, donde esté y sin que nadie lo vincule. Entra con su código de cliente y un número de seis cifras que se le manda al teléfono que tiene registrado; después queda recordado. Ve lo que debe, paga con Apple Pay o Google Pay, habla con Lucía o llama por video a un asesor, que lo recibe en la misma fila que los tótems. Sin servidor, o con `/pagar/?demo`, todo pasa en el teléfono. El número llega por SMS cuando [se pone la llave de Twilio](#7-el-código-por-sms); a los clientes de prueba les sale en la pantalla. Los pagos son simulados: [qué falta](docs/siguiente.md#la-app-del-cliente).

Las dos se instalan: en un iPhone, *Compartir → Agregar a inicio*; en Android, el botón *Instalar*. Abren a pantalla completa y también sin red.

## Qué es real y qué es simulado

| Funciona | Simulado o pendiente |
|---|---|
| Videollamada directa y cifrada, fila de espera, traspaso de Lucía a la persona | **El cobro.** El lector es simulado: ninguna tarjeta, ningún dinero. |
| Lucía: detecta que hay alguien, escucha, contesta, busca la cuenta, cobra, reporta fallas, toma teléfonos | **La reactivación.** Cambia el estado en la base de Ventanilla; todavía no avisa a los equipos de la red. |
| Reglas de cobro, firma de resultados, aprobaciones tardías y puente del pinpad, con pruebas | **El protocolo de la terminal.** Lo entrega el banco con el contrato. |
| Usuarios, tótems, pendientes, bitácora y recibos con QR | **Los clientes.** Todos los de la demostración son inventados. |
| App del cliente: código de un solo uso por SMS, teléfono recordado, saldo, recibos y videollamada a la misma fila | **Apple Pay y Google Pay.** Falta un procesador de pagos. El SMS pide una cuenta de Twilio, y con una real no se ha probado. |

Lo que falta, en orden: [docs/siguiente.md](docs/siguiente.md).

## Mapa

```
packages/core          Las reglas: fila, cobros, Lucía, mensajes. Sin red ni navegador.
apps/api               Cloudflare Worker: permisos, base de datos, voz. El hub corre aquí.
apps/web               /  portada    /totem/    /asesor/    /demo/    /pagar/    /recibo/
tools/pinpad-bridge    Programa del equipo del tótem que maneja la terminal de tarjetas.
tools/humano           Hacer un rostro realista sin la consola.
tools/avatar           Rehacer a la Lucía en 3D.
```

| Documento | |
|---|---|
| [arquitectura.md](docs/arquitectura.md) | Piezas, recorrido completo y por qué está hecho así |
| [apps/api](apps/api/README.md) | Rutas, configuración y límites del servidor |
| [quiosco.md](docs/quiosco.md) | Equipo, medidas, Chrome y lista antes de abrir |
| [pagos.md](docs/pagos.md) | Estados de un cobro, conciliación diaria, PCI |
| [pinpad-bridge](tools/pinpad-bridge/README.md) | Puente, protocolo y qué pedir al banco |
| [privacidad.md](docs/privacidad.md) | Qué se guarda, ley hondureña, avisos para el tótem |
| [rostros](tools/humano/README.md) | De qué fotos sale un rostro realista y cómo hacerlo a mano |
| [costos.md](docs/costos.md) | Cuánto cobran Cloudflare y Higgsfield, con las cuentas |
| [SECURITY.md](SECURITY.md) | Amenazas, qué las frena y qué no |

## Publicarlo

Cada `push` a `main` prueba y publica. Lo de abajo se hace una sola vez.

> **GitHub Pages es para la demostración.** [Sus reglas](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) no permiten usarlo para operar un negocio ni para enviar contraseñas. Antes de atender clientes, pase el sitio a Cloudflare: [cómo y por qué](docs/siguiente.md#3-sacar-el-sitio-de-github-pages).

### 1. El sitio, como demostración

En GitHub: *Settings → Pages → Source: GitHub Actions*. Luego *Actions → Sitio web → Run workflow*. Queda en `https://<usuario>.github.io/<repositorio>/`. Con un plan gratuito, el repositorio tiene que ser público. Hasta que active Pages, el flujo *Sitio web* sale en rojo; es normal.

Hasta aquí ya se puede enseñar. Lo que sigue agrega el servidor.

### 2. La ficha de Cloudflare

En Cloudflare: *My Profile → API Tokens → Create Token*, plantilla **Edit Cloudflare Workers**, y agréguele **Account → D1 → Edit**, que la plantilla no trae. Los permisos que se usan:

| Permiso | Para qué |
|---|---|
| Account → Workers Scripts → Edit | Publicar el servidor |
| Account → D1 → Edit | Crear la base y sus tablas |
| Account → Account Settings → Read | Encontrar la cuenta |
| Zone → Workers Routes → Edit | Solo si la API lleva dominio propio |

Limite la ficha a su cuenta. Si el despliegue se queja de Workers AI, agregue *Account → Workers AI → Read*; no pudimos confirmar si hace falta.

Recomendado: **Workers Paid**, $5 al mes. Con el plan gratuito, la voz de Lucía alcanza para unas pocas visitas al día.

### 3. Secretos y variables

En GitHub: *Settings → Secrets and variables → Actions*. Solo dos son obligatorios:

| Secreto | Valor |
|---|---|
| `CLOUDFLARE_API_TOKEN` | La ficha del paso 2 |
| `SETUP_TOKEN` | Una clave larga que usted inventa. Se usa una sola vez, en el paso 5; después no sirve para nada. |

Los demás, solo si le hacen falta:

| Secreto | Valor |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | Solo si la ficha ve varias cuentas. Está en el panel de Cloudflare. |
| `AUTH_PEPPER` | Protege las contraseñas. Si no la pone, el primer despliegue inventa una que solo conoce el Worker, y es lo recomendado. **No la agregue ni la cambie después:** nadie podría entrar. |

| Variable | Valor |
|---|---|
| `COMPANY` | Su empresa, en JSON. Mientras no la ponga, sale la empresa de demostración. |
| `API_URL` | Nada: el sitio encuentra solo la dirección del paso 4. Se usa si la API lleva dominio propio, o con el valor `demo` para que el sitio siga como demostración. |
| `ALLOWED_ORIGINS` | Nada, salvo que el sitio viva en más de una dirección: `https://uno.hn,https://dos.hn`. Solo el dominio, sin lo que va después de la `/`. |
| `PAGES_DOMAIN` | Solo con dominio propio: `totem.su-dominio.hn` |
| `PAYMENTS_MODE` | Nada por ahora. `puente` cuando haya pinpad real; borrarla después no regresa a simulado. |

`COMPANY` lleva los días de domingo a sábado y las horas en minutos desde la medianoche (480 = 8:00 a. m.). Lucía solo da los precios y plazos que estén en `knowledge`:

```json
{
  "name": "Su Empresa",
  "assistantName": "Lucía",
  "schedule": {
    "timeZone": "America/Tegucigalpa",
    "days": [null, {"open":480,"close":1020}, {"open":480,"close":1020}, {"open":480,"close":1020}, {"open":480,"close":1020}, {"open":480,"close":1020}, {"open":480,"close":720}]
  },
  "knowledge": "Plan Hogar 500 Mbps a L 999.99 al mes.\nLas facturas vencen el día 5."
}
```

Lo que falte sale de la empresa de demostración, precios incluidos: ponga siempre `name`, `schedule` y `knowledge`. Si algo está mal escrito, el despliegue se detiene y sigue lo publicado. Los cambios entran al volver a correr *API*. Borrar la variable no quita su empresa; para volver a la de demostración, ponga `{}`.

### 4. El servidor

*Actions → API → Run workflow*. Crea la base, las tablas y el Worker; si la cuenta es nueva, también su subdominio, con el nombre de su usuario de GitHub. Marque *Cargar los clientes de demostración* si todavía no va a usar los suyos. Al terminar, *Sitio web* se vuelve a publicar solo, ya conectado. La dirección, algo como `https://ventanilla-api.<subdominio>.workers.dev`, queda en el resumen y en el entorno *servidor* del repositorio.

### 5. La primera supervisora

Abra `/asesor/` en el sitio publicado. Mientras no exista nadie, pide el `SETUP_TOKEN`, su usuario o correo y una contraseña. Hágalo de una vez: quien tenga ese valor y llegue primero se queda con el sistema. Los demás no llevan contraseña: [entran con un enlace](#cómo-entra-la-gente).

### 6. TURN, para redes cerradas

En Cloudflare: *Realtime → TURN Server → Create*. Sin cerrar esa página, copie el identificador (*Turn Token ID*) y la llave (*API Token*) en *Administrar → Llaves*. Se comprueba con Cloudflare y queda cifrada en la bóveda: después nadie la puede volver a ver, y no hay que guardarla en otra parte. Si se pierde, se crea otra.

Sin esto las llamadas funcionan en la mayoría de las redes, pero no en todas.

### 7. El código por SMS

Es lo que deja entrar a sus clientes a la app. Lo manda Twilio Verify, con el remitente que Twilio use en Honduras (suele ser *AUTHMSG*). Sin esto, en la app solo entran los clientes de prueba.

1. En Twilio, suba la cuenta de prueba a una de pago. Una de prueba solo manda a los teléfonos que usted verificó ahí.
2. *Verify → Services → Create*, con el nombre de la empresa: es el que sale en el mensaje. Active SMS y deje el código en 6 números. Copie el *Service SID*, que empieza con `VA`.
3. *Verify → Settings → Geo permissions*: permita Honduras y bloquee los demás países.
4. *API keys → Create*, de tipo *Standard*. Copie el SID, que empieza con `SK`, y el secreto, que se muestra una sola vez.
5. En *Administrar → Llaves*, escriba los tres. Después toque *Probar* y mándese un mensaje.

Cada mensaje cuesta: [docs/costos.md](docs/costos.md#la-app-del-cliente).

### 8. El primer tótem

En `/asesor/`: *Agregar un tótem* (después del primero, en *Administrar → Tótems*). En el equipo del tótem, abra `/totem/` y escriba el código de 8 caracteres antes de 15 minutos. Después, deje el equipo listo con [docs/quiosco.md](docs/quiosco.md).

### 9. Sus clientes

Todavía no hay pantalla para cargarlos ni conexión con su sistema de cobro. Mientras tanto se cargan con SQL. No hay que instalar nada: en el panel de Cloudflare, *D1 → ventanilla → Console*, se pega y se ejecuta.

Si en el paso 4 cargó los clientes de demostración, quítelos antes; si no, sus códigos (1002, 2045, 3310 y 4127) chocan con los de usted y siguen abriendo cuentas inventadas:

```sql
DELETE FROM payment_invoices WHERE payment_id IN (SELECT id FROM payments WHERE customer_code IN (SELECT code FROM customers WHERE demo = 1));
DELETE FROM invoices WHERE customer_code IN (SELECT code FROM customers WHERE demo = 1);
DELETE FROM payments WHERE customer_code IN (SELECT code FROM customers WHERE demo = 1);
DELETE FROM customers WHERE demo = 1;
```

Después, los suyos. El código son 4 números, los montos van en **centavos** y el teléfono es el celular al que le llega el código de la app:

```sql
INSERT INTO customers (code, name, phone, town, plan, status) VALUES
  ('5001', 'Nombre de Prueba', '99990000', 'Santa Rosa de Copán', 'Familiar Favorito 500 Mbps', 'activo');
INSERT INTO invoices (id, customer_code, period, amount_cents, due_date) VALUES
  ('F-5001-202612', '5001', '2026-12', 99999, '2026-12-05');
```

## Cómo entra la gente

Se entra una sola vez, con un enlace, y el equipo queda recordado. No hay correo configurado: el supervisor copia el enlace y lo manda por donde quiera.

1. En *Administrar → Asesores → Agregar un asesor*, ponga nombre, puesto, usuario o correo y qué puede hacer. Sale su enlace: cópielo ahí mismo, porque después ya no se ve.
2. La persona lo abre en el navegador donde va a trabajar y toca *Entrar en este equipo*. Abrirlo no lo gasta; el botón sí. Si lo vuelve a abrir en ese mismo navegador, entra directo.
3. De ahí en adelante entra directo, aunque apague la computadora. Para terminar el día basta cerrar la ventana: *Salir* quita su cuenta de ese equipo. Si sale sin internet, la sesión se cierra en el servidor cuando ese navegador vuelva a abrir la consola con conexión.

| Enlace | Cómo sirve |
|---|---|
| De una vez | El normal. Un solo equipo, y vence a los 7 días. |
| Que sirve siempre | Para una cuenta de demostración: en cualquier equipo, las veces que sea, hasta que se cambie. Solo para asesores. |

En la fila de cada persona:

- **Enlace nuevo** anula el anterior. Los equipos recordados siguen entrando. En la suya se llama *Enlace para otro equipo*.
- **Cerrar en todos sus equipos** la saca en el acto y anula su enlace. Úselo si se pierde una computadora.

Lo que conviene saber:

- **Tenga dos supervisores.** Si la única que queda entra con enlace, *Salir* le advierte que después nadie podría administrar. Hágase antes un enlace para otro equipo.
- Para probar el enlace de otra persona, ábralo en una ventana privada. En su propio navegador, entrar con él cierra la sesión de usted; la página lo advierte antes.
- Cada persona atiende desde una sola ventana. Si la misma cuenta se abre en dos equipos, manda el último y el otro ofrece seguir ahí. Por eso, dos personas a la vez con el mismo enlace que sirve siempre se quitan el puesto. Si el primero está en una llamada, el segundo pregunta antes de tomarla y de encender su cámara.
- Lo recuerda el navegador, para esa dirección. Si se borran sus datos, en ventana privada o con otra dirección, hace falta un enlace que todavía sirva. Safari los borra por su cuenta si pasa una semana sin abrir la consola.
- Cada persona puede tener hasta 20 equipos recordados. Al sumar otro, se olvida el que lleva más días sin usarse; si todos entraron el mismo día, el primero, aunque esté en uso.
- El navegador guarda el enlace en su historial. En una computadora ajena, ábralo en una ventana privada, sobre todo si sirve siempre.
- Contraseña tiene quien hizo la instalación. En una computadora compartida, entre con ella y quite *Recordar este equipo*: así dura 12 horas y solo en esa pestaña.

Qué se gana y qué se arriesga: [SECURITY.md](SECURITY.md#enlaces-y-equipos-recordados).

## El rostro de Lucía

Parece una persona, pero no existe: es un retrato inventado y 12 ediciones de ese mismo retrato, con la boca de cada sonido, los ojos cerrados o una expresión. El tótem las mezcla en vivo, con los labios al paso de la voz y la mirada en quien tiene enfrente. No hay video. Pesa 0.6 MB y no cuesta nada por visita.

- **La demostración** ya lo trae, en `apps/web/public/humanos/lucia`.
- **Un tótem conectado a su servidor** empieza con la Lucía en 3D, hasta que un supervisor ponga un rostro en *Administrar → Rostro*. La 3D queda de respaldo: si el realista no carga, atiende ella.

Para crear otro se describe a la persona, se escoge uno de cuatro retratos y de ahí salen la foto base y las 12 demás:

- **Con la llave de Higgsfield** (*Administrar → Llaves*), todo se pide desde la consola. Cada pedido dice antes cuánto cuesta: unos **$0.29 por el rostro completo**, una sola vez. Lo cobra la API de Higgsfield, que tiene su propio saldo, aparte de la suscripción de higgsfield.ai.
- **Sin la llave**, se copian las recetas, se hacen con su propia cuenta (unos 3.73 créditos) y se suben.
- **Sin la consola**, con [tools/humano](tools/humano/README.md).

Con la base, las seis bocas y los ojos cerrados ya puede atender; las otras cinco le dan expresiones. El navegador del supervisor las revisa y las prepara: hágalo en una computadora con Chrome o Edge. Al usarlo, cada tótem cambia cuando está libre, y se puede volver a la Lucía en 3D en cualquier momento.

**No suba la foto de una persona real:** el sistema no puede notarlo.

Los tótems hablan siempre con voz de mujer y se presentan como «la asistente virtual». Con un hombre, la cara y la voz no van a coincidir.

**La voz de la demostración** está grabada en `apps/web/public/voz`: son las 145 frases que Lucía dice con los clientes de ejemplo, en la misma voz del tótem de verdad: 46 si se toca la pantalla (`indice.json`) y 99 más si se le habla (`hablado.json`). Si cambia alguna, `npm run voz` dice cuáles faltan, sin gastar nada; para grabarlas, las instrucciones están en `tools/voz/grabar.mjs`. Mientras tanto, esa frase la dice la voz del navegador. Las siete del asesor simulado están en `apps/web/src/totem/asesor-simulado.ts`; también él es inventado, cara y voz.

## Dominio propio

Vale la pena: los permisos de cámara y del pinpad se dan por dominio, y en `github.io` los comparten todos sus proyectos. También lo que recuerda a cada equipo: otra página suya en `github.io` podría leerlo. Ejemplo con el DNS en Cloudflare.

**Hágalo antes de vincular tótems (paso 8).** La vinculación y los ajustes del lector se guardan por dirección. Si ya tiene alguno, cambie la dirección con la oficina cerrada y en cada equipo:

- abra la dirección nueva y vincúlelo con un código nuevo;
- vuelva a poner el puerto y la clave del lector;
- cambie `origenes` en `puente.json` y reinicie el puente;
- actualice las políticas y el acceso directo de Chrome.

Los equipos recordados de la consola también van por dirección: antes del cambio, hágale un enlace nuevo a cada persona y uno para usted.

1. En GitHub, en la configuración **de su cuenta**: *Pages → Add a domain*, y verifíquelo. Impide que otra persona publique en él.
2. En Cloudflare, *DNS*: `CNAME`, nombre `totem`, destino `<usuario>.github.io` (sin el repositorio), con la nube en **gris: DNS only**.
3. En el repositorio: *Settings → Pages → Custom domain* → `totem.su-dominio.hn` → *Save*.
4. Espere el certificado; puede tardar una hora. Entonces marque *Enforce HTTPS*.
5. Cree la variable `PAGES_DOMAIN` con ese nombre. Vuelva a correr *API*, que así acepta la dirección nueva, y luego *Sitio web*.

**Déjelo en gris.** Con la nube naranja, GitHub ve las direcciones de Cloudflare en lugar de las suyas y no puede emitir ni renovar el certificado; parece funcionar y se cae meses después. Si la necesita naranja, primero espere el certificado, use *SSL/TLS: Full (strict)* y vigile la renovación. Si su dominio tiene registros CAA, uno debe permitir `letsencrypt.org`.

El archivo `CNAME` que genera el flujo no configura nada cuando se publica con Actions: manda *Settings → Pages*. Si los dos no coinciden, el flujo se detiene y lo explica.

Para la API con dominio propio, `api.su-dominio.hn`, el dominio tiene que estar en la misma cuenta de Cloudflare: descomente `routes` en `apps/api/wrangler.jsonc` y ponga esa dirección en la variable `API_URL`. Revise antes que ese nombre esté libre: el despliegue lo toma sin preguntar.

## Trabajar en el código

```bash
npm test                 # núcleo, sitio y API
npm run typecheck
cd tools/pinpad-bridge && npm test
```

Tres recorridos en un navegador de verdad (necesitan Playwright):

```bash
npm run e2e              # la demostración: de día con una persona, de noche con Lucía
npm run e2e:servidor     # con Worker, base y puente: instala, agrega a alguien con enlace, vincula, cobra, recarga y se cae a medio pago
npm run e2e:app          # la app del cliente y la consola: entra con código, paga, llama a una persona y sale
```

Y dos del rostro realista, que no se conectan a Higgsfield ni gastan:

```bash
npm run e2e:rostro -w @ventanilla/web    # crear uno de principio a fin en la consola, con llave y sin ella
npm run e2e:humano -w @ventanilla/web    # el que trae el sitio, en el tótem; HUMANO=carpeta prueba otro
```

En la dirección del tótem, `?avatar=3d` usa la Lucía en 3D aunque haya un rostro en uso, y `?avatar=fijo` deja solo un retrato de ella, para equipos sin tarjeta gráfica.

Con el servidor en su máquina, sin cuenta de Cloudflare:

```bash
cd apps/api
cp .dev.vars.example .dev.vars                          # ponga valores
npx wrangler d1 migrations apply DB --local
npx wrangler d1 execute DB --local --file seed/demo.sql
npm run dev                                             # http://localhost:8787
```

```bash
VITE_API_URL=http://localhost:8787 npm run dev          # en otra terminal, desde la raíz
```

Así funciona todo menos los modelos: Lucía usa la voz del navegador y se le contesta con los botones. Para oír los modelos de verdad, `npx wrangler login` y `npx wrangler dev`: gastan de su cuenta.

## Si nadie puede entrar

Si una supervisora todavía tiene un equipo recordado, desde ahí puede hacerse un enlace para otro. Si no, se pone uno a mano en la base. No borra nada, y sirve aunque haya olvidado la contraseña o cambiado `AUTH_PEPPER`.

1. En una terminal con Node, invente el enlace. Cambie `SU-SITIO` por la dirección donde está publicado, por ejemplo `usuario.github.io/repositorio`:

   ```bash
   node -e "const c=require('crypto'),t='ve_'+c.randomBytes(32).toString('base64url');console.log('Enlace: https://SU-SITIO/asesor/#entrar='+t);console.log('Huella: '+c.createHash('sha256').update(t).digest('hex'))"
   ```

2. En el panel de Cloudflare, *D1 → ventanilla → Console*, con esa huella y su usuario:

   ```sql
   INSERT INTO operator_links (token_hash, operator_id, created_at, expires_at)
   SELECT 'LA_HUELLA', id, unixepoch() * 1000, (unixepoch() + 3600) * 1000 FROM operators
   WHERE user = 'su-usuario' AND role = 'supervisor' AND disabled_at IS NULL;
   ```

   Si no agrega ninguna fila, ese usuario no es de una supervisora activa. Vea quiénes hay: `SELECT user, name FROM operators WHERE role = 'supervisor' AND disabled_at IS NULL;`

3. Antes de una hora, abra el enlace en el navegador donde va a trabajar. Sirve una vez.

Si ya no hay ninguna supervisora activa, hay que volver al paso 5. Si ya borró el secreto `SETUP_TOKEN`, ponga otro y vuelva a correr *API*. Esto borra a los usuarios, no a los clientes ni los pagos:

```sql
DELETE FROM operator_sessions;
DELETE FROM operator_links;
DELETE FROM operators;
```

Las llaves de la bóveda se cierran con `AUTH_PEPPER`: si lo cambió, vuelva a escribirlas. También los secretos del puente del pinpad.

Todo el SQL de esta página se puede correr igual desde una terminal, con el repositorio descargado, Node 22.19, `npm install` en la raíz y `npx wrangler login`: desde `apps/api`, `npx wrangler d1 execute ventanilla --remote --file archivo.sql`.

Para un asesor es más simple: *Administrar → Asesores → Enlace nuevo*, y se lo manda.
