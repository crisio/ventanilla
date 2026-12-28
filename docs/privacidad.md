# Privacidad

Qué ve, oye y guarda Ventanilla, qué dice hoy la ley hondureña y qué avisar en el tótem. **No es asesoría legal**: un abogado hondureño debe revisar los avisos y los plazos antes de abrir al público.

## Qué pasa con cada dato

| Dato | A dónde va | Se guarda |
|---|---|---|
| Video de la cámara, sin llamada | A ninguna parte. Un detector dentro del propio navegador dice si hay una cara y dónde. No reconoce a nadie. | No |
| Video y audio de la llamada | Del tótem al asesor, cifrado entre los dos equipos. En redes cerradas pasa por un servidor de Cloudflare que lo retransmite sin poder abrirlo. | No. No hay función de grabar. |
| Lo que el cliente le dice a Lucía | Solo la frase, de cuando empieza a hablar a cuando calla, a Cloudflare Workers AI para pasarla a texto. Lucía no escucha mientras habla. | El audio no. El texto vive mientras dura la atención, para que el asesor sepa de qué viene; al terminar se borra. |
| Frases que las reglas no entienden | El texto y las últimas 6 líneas de la conversación, a un modelo de lenguaje en Workers AI, para clasificarlas. En esas líneas se tapan los números de 4 cifras o más: código, teléfono y deuda. Sí pueden ir su primer nombre y los números dichos en palabras. | No |
| Lo que Lucía contesta | El texto, a Workers AI para convertirlo en voz. | Las frases fijas, sí: quedan en caché hasta 30 días sin uso. Las que nombran al cliente, repiten su código o dicen lo que debe, **no se guardan**. |
| Código, nombre, lugar, plan, teléfono, facturas | Base de datos (Cloudflare D1). El teléfono completo nunca sale de ahí: el asesor ve los últimos 4. | Sí, sin fecha de borrado |
| Pagos | D1: monto, autorización, marca, últimos 4. Nunca la tarjeta. | Sí, sin fecha de borrado |
| App del cliente | Para mandar el código de seis cifras, **el número de teléfono va a Twilio**, y de ahí a la telefónica; nada más del cliente. Twilio hace el código y lo comprueba: en la base solo queda el número de ese envío, diez minutos. En el teléfono del cliente, su primer nombre con una inicial y una ficha al azar que lo mantiene adentro. | La ficha, hasta que salga o pasen unos 400 días sin usarla; 5 teléfonos por cliente como mucho |
| Visitas | D1: hora, tótem, motivo, código, si habló con alguien, estrellas. Sin lo conversado. | Un año |
| Pedidos de llamada y fallas reportadas | D1: teléfono dictado, código, motivo. | Un año después de resolverse |
| Bitácora | D1: quién buscó, abrió o cobró. Incluye lo que el asesor escribió al buscar, que puede ser un nombre. | Dos años |
| Rostro realista de Lucía | A Higgsfield, solo al crear uno: la descripción escrita de una persona inventada, su retrato y la foto que sale de él. Nada de los clientes, ni durante la atención. | En D1, hasta que un supervisor lo borre. El de la demostración va con el sitio. |
| Nombre, puesto y usuario o correo de quien atiende | D1. En el navegador de un equipo recordado queda una ficha al azar que lo mantiene adentro, y en su historial, el enlace con que se entró. | Las sesiones y los enlaces, hasta que vencen o se cierran; 20 equipos por persona como mucho. El nombre y el usuario siguen después de la baja, para poder leer la bitácora. |
| Registros técnicos | Cloudflare: ruta, hora y errores. Sin los parámetros de la dirección, donde van boletos y llaves. | Lo que retenga su plan |

En la pantalla del tótem el cliente ve su primer nombre y una inicial, su plan y lo que debe. No su apellido completo, ni su teléfono, ni su dirección. Alcanza el código de 4 números para ver eso: es un compromiso consciente, y está en [SECURITY.md](../SECURITY.md).

**Demostración.** Todo corre en el navegador con clientes inventados, salvo la voz. No use datos reales en ella.

- **En un teléfono**, el micrófono se abre solo cuando Lucía termina de hablar y se cierra en cuanto usted calla. Esa frase va a `POST /api/demo/escuchar`, que la pasa a texto en Workers AI y no la guarda. Es una dirección pública, sin cuenta: acepta 30 frases por minuto de cada conexión y unos 31 minutos de voz al día entre todos.
- **En una computadora**, el reconocimiento de voz y algunas voces de Chrome son servicios de Google, que no controlamos: mandan audio o texto a sus servidores.
- **La cámara** solo nota que hay una cara, igual que en el tótem. Nadie se reconoce por su cara.

**La app sin servidor** (`/pagar/?demo`) recuerda en el teléfono el código y las facturas inventadas; *Cambiar cuenta* borra el código. En ninguna de las dos hay dónde escribir una tarjeta.

### La caché de voz

Para no pagar dos veces la misma frase, el audio de las frases fijas ("Buenos días. Soy Lucía…") se guarda en D1 y en la caché de Cloudflare. El núcleo marca como *personal* todo lo que nombra al cliente o repite un número suyo; eso se genera en el momento y no se guarda en ningún lado, ni en el tótem.

### Lo que no mandamos a terceros

- **Deepgram** (transcribe dentro de Workers AI): se le pide con `mip_opt_out` que no use el audio para mejorar sus modelos. Falta confirmar con Cloudflare que lo respeta en su plataforma.
- **MediaPipe** (los dos modelos de abajo): trae un aviso de uso a Google. La compilación se lo quita, y la política de seguridad de la página bloquea cualquier otro destino.

### Dos modelos que ven caras, y solo uno ve al cliente

| | Qué hace | Dónde corre | Sobre quién |
|---|---|---|---|
| `face.tflite` | Dice si hay una cara y en qué parte de la imagen. Con eso Lucía saluda y sigue a la persona con la mirada. | En el tótem (`apps/web/src/totem/eyes.ts`) | El cliente. No se guarda nada. |
| `face_landmarker.task` | Ubica 478 puntos de la cara: labios, párpados, contorno. Con eso se anima un rostro hecho de fotos. | En el taller de rostros (`apps/web/src/humano/process.ts`), en el navegador del supervisor o con `tools/humano` | Las imágenes de la persona inventada. **Nunca el cliente:** el tótem no lo descarga. |

Los puntos que baja el tótem dentro de un rostro son los de esa persona inventada. El sistema no puede notar si alguien sube la foto de una persona real: no lo haga.

## Cuando alguien pide ver o borrar sus datos

La Constitución reconoce el hábeas data también sobre registros privados, así que esto hay que poder hacerlo. Guarde las consultas en un archivo y córralas con `npx wrangler d1 execute ventanilla --remote --file …` desde `apps/api`. En los ejemplos el código es `1002`.

Ver todo lo de una persona:

```sql
SELECT code, name, phone, town, plan, status FROM customers WHERE code = '1002';
SELECT id, period, amount_cents / 100.0 AS lempiras, status FROM invoices WHERE customer_code = '1002';
SELECT id, state, amount_cents / 100.0 AS lempiras, auth_code, last4, datetime(created_at / 1000, 'unixepoch', '-6 hours') AS hora FROM payments WHERE customer_code = '1002';
SELECT phone, reason, datetime(at / 1000, 'unixepoch', '-6 hours') AS hora FROM callbacks WHERE customer_code = '1002';
SELECT id, datetime(at / 1000, 'unixepoch', '-6 hours') AS hora FROM outages WHERE customer_code = '1002';
SELECT goal, stars, datetime(started_at / 1000, 'unixepoch', '-6 hours') AS hora FROM visits WHERE customer_code = '1002';
SELECT actor, action, detail, datetime(at / 1000, 'unixepoch', '-6 hours') AS hora FROM audit WHERE subject = '1002' OR detail LIKE '%1002%';
```

Borrar lo que se puede borrar. Facturas y pagos se conservan sin nombre, porque hacen falta para la contabilidad; confirme con su contador por cuánto tiempo. Lo que los asesores escribieron al buscar no está enlazado a nadie, así que ese texto se limpia completo:

```sql
UPDATE customers SET name = 'Cliente retirado', phone = '', town = '' WHERE code = '1002';
DELETE FROM callbacks WHERE customer_code = '1002';
DELETE FROM outages WHERE customer_code = '1002';
UPDATE visits SET customer_code = NULL WHERE customer_code = '1002';
DELETE FROM app_sessions WHERE customer_code = '1002';
DELETE FROM app_pins WHERE customer_code = '1002';
UPDATE audit SET detail = NULL WHERE action = 'cliente.buscar';
```

D1 guarda un historial para restaurar la base a un momento anterior (Time Travel), donde lo borrado sigue existiendo unos días más.

**Plazos.** Todas las madrugadas el servidor borra las visitas y los pendientes resueltos de hace más de un año, y la bitácora de hace más de dos. Son valores de partida, no un criterio legal: se cambian en `apps/api/src/config.ts` (`visitDays`, `auditDays`). Clientes, facturas y pagos no vencen solos.

## La ley en Honduras, a diciembre de 2026

Investigado el 22 de diciembre de 2026, en buena parte con extractos de buscador y no con los textos completos. Vuelva a la fuente antes de citar un artículo.

- **No hay una ley general de protección de datos vigente.** En 2026 se presentaron dos proyectos: el 29 de abril ([Kritza Pérez](https://www.elpais.hn/diputada-kritza-perez-presenta-ley-para-proteger-datos-personales-en-honduras/)) y el 28 de octubre ([Sara Zavala](https://extradigital.hn/sara-zavala-propone-ley-para-proteger-los-datos-personales-de-los-hondurenos/)), que cubriría también a empresas. No encontramos dictamen ni votación.
- **Sí obliga hoy la [Constitución](https://www.oas.org/dil/esp/constitucion_de_honduras.pdf):** intimidad e imagen (art. 76), secreto de las comunicaciones (art. 100) y hábeas data sobre registros públicos y privados (art. 182).
- **Grabar sin consentimiento puede ser delito.** El art. 272 del Código Penal (Decreto 130-2017) castiga usar medios técnicos de escucha, transmisión o grabación, sin consentimiento, para vulnerar la intimidad. El [Decreto 84-2026](https://www.tsc.gob.hn/web/leyes/Decreto-84-2026.pdf) (La Gaceta 37,148, 22 de mayo de 2026) subió las penas. No encontramos una fuente que autorice con claridad a una empresa a grabar con el permiso de un solo lado.
- **Cámaras en un negocio:** no encontramos que estén prohibidas si apuntan hacia adentro y no a la vía pública. Ponga el aviso igual.

Diseñar con consentimiento previo, lo mínimo necesario, borrado a petición y cero plantillas de rostros cubre lo que hoy rige y la dirección de los dos proyectos.

## La app del cliente

Antes de comprobar que es él, solo se dicen las dos últimas cifras de su teléfono: ni el nombre ni lo que debe. La cámara y el micrófono se piden hasta que toca *Hable con Lucía* o *Hable con una persona*. En la llamada, el asesor ve lo mismo que con un tótem, y además que el cliente ya comprobó su teléfono.

Quien tenga ese teléfono desbloqueado puede abrir la app y ver la cuenta. *Salir* lo olvida.

## Avisos para el tótem

Fijo y visible, junto a la cámara:

> Esta pantalla usa una cámara para saber si hay alguien enfrente. No reconoce rostros ni guarda imágenes. Lucía es una asistente virtual. Para entenderle, lo que usted le dice se convierte en texto; el audio no se guarda.

Al pedir una persona:

> Va a hablar por video con alguien de nuestro equipo. La llamada no se graba. Mientras usa su tarjeta, el asesor no lo ve.

Solo si algún día se graba, **antes** de empezar y con tres opciones del mismo tamaño:

> ¿Nos permite grabar la llamada para [finalidad]? La guardamos [N] días y puede pedir que la borremos en [contacto].
>
> [Sí, puede grabar] · [Continuar sin grabar] · [Cancelar]

Se registra la hora, la versión del texto, la opción elegida y el número de la llamada. Sin nombre ni identidad. Negarse no puede quitarle la atención a nadie.
