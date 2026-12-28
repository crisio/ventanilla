# Costos

Cómo estimar la cuenta mensual. Precios en dólares, tomados el **22 de diciembre de 2026** de la documentación de Cloudflare; confírmelos en las páginas de abajo antes de presupuestar. No incluye el equipo, el internet de la oficina, la comisión del banco ni a los asesores.

**En corto:** unos **$12 al mes por un tótem** con 40 visitas diarias. Casi todo es la voz de Lucía. Un [rostro realista](#un-rostro-realista) cuesta unos $0.29 una sola vez, y nada por visita.

## Precios

| Servicio | Para qué | Precio | Gratis |
|---|---|---|---|
| Workers Paid | El servidor | $5.00 al mes | — |
| Aura-2 en español | Voz de Lucía | $0.030 por 1,000 letras | neurons |
| Nova-3 (HTTP) | Entender lo que se dice | $0.0052 por minuto | neurons |
| Whisper large v3 turbo | Respaldo del anterior | $0.0005 por minuto | neurons |
| Gemma 4 26B | Frases que las reglas no entienden | $0.10 por millón de tokens de entrada, $0.30 de salida | neurons |
| TURN | Video en redes cerradas | $0.05 por GB | 1,000 GB al mes |

Los cuatro modelos comparten 10,000 *neurons* gratis al día, que valen $0.11 (10,000 × $0.011 ÷ 1,000). Alcanzan para unas 3,667 letras de voz: entre cinco visitas (sin caché) y quince (con ella), no un día. **Con el plan gratuito, al agotarse Lucía deja de oír y pasa a la voz del navegador, si el equipo tiene una en español**, hasta las 6 de la tarde, hora de Honduras. Los botones y los subtítulos siguen.

## Una visita

Medido corriendo el núcleo real con el recorrido de quien llega de noche, paga y se va: **7 frases, 710 letras**. De esas, 234 llevan el código, el nombre o lo que debe ese cliente; se generan cada vez y no se guardan; el resto se repite entre clientes y sale de la caché.

| | Cuenta | Costo |
|---|---|---|
| Voz, con caché | 234 × $0.030 ÷ 1,000 | $0.0070 |
| Oído | 5 frases × 4 s = 20 s → 0.33 min × $0.0052 | $0.0017 |
| Modelo de lenguaje, 1 frase | 900 × $0.10 ÷ 1 M + 60 × $0.30 ÷ 1 M | $0.0001 |
| **Total** | | **$0.0089** |

Sin caché, la voz costaría 710 × $0.030 ÷ 1,000 = $0.0213: el triple. Los 4 segundos por frase y los tokens son supuestos; el resto es medido o publicado.

Una llamada de 5 minutos que pase completa por TURN: 3.5 Mbps × 2 sentidos × 300 s ÷ 8 = **0.26 GB**. En la mayoría de las redes el video va directo y no consume nada.

## Un mes

Supuestos: 30 días, 40 visitas y 10 llamadas de 5 minutos por tótem al día, **todo** el video por TURN (el peor caso).

| | 1 tótem | 5 tótems | 20 tótems |
|---|---:|---:|---:|
| Visitas | 1,200 | 6,000 | 24,000 |
| Workers Paid | $5.00 | $5.00 | $5.00 |
| Voz | $8.42 | $42.12 | $168.48 |
| Oído | $2.08 | $10.40 | $41.60 |
| Modelo de lenguaje | $0.13 | $0.65 | $2.59 |
| Neurons gratis | −$3.30 | −$3.30 | −$3.30 |
| TURN | 79 GB, $0 | 394 GB, $0 | 1,575 GB, $28.75 |
| **Total** | **$12.33** | **$54.87** | **$243.12** |

Para sus números: `5 + visitas × 0.0089 − 3.30 + (GB − 1,000) × 0.05`, sin contar lo que dé negativo.

Peticiones, base de datos y conexiones quedan, con estos volúmenes, muy por debajo de lo que incluye el plan; no se calcularon. El objeto que coordina todo duerme cuando no hay nadie, y durante una llamada despierta cada 10 segundos. Aunque pasara despierto el mes entero serían unos 332,000 GB-s, y el plan incluye 400,000.

## Un rostro realista

El que trae la demostración ya está hecho: usarlo no cuesta nada, y la Lucía en 3D tampoco. Crear otro se paga **una vez** a Higgsfield y queda guardado; los tótems lo bajan y lo dibujan ellos. **Nada de esto se paga por visita**, y la voz cuesta lo mismo que en la tabla de arriba.

| | Con la llave de la API | A mano, con suscripción |
|---|---:|---:|
| 4 retratos para escoger | 4 × $0.0057 = $0.03 | 4 × 0.12 = 0.48 créditos |
| La foto base | 1 × $0.02 = $0.02 | 1 × 0.25 = 0.25 créditos |
| Las 12 fotos | 12 × $0.02 = $0.24 | 12 × 0.25 = 3.00 créditos |
| **Completo** | **$0.29** | **3.73 créditos** |

Cada pedido se redondea hacia arriba, al centavo. Con la base y las siete indispensables ya atiende, por $0.19; las otras cinco le dan expresiones. Repetir una foto son $0.02 más. Las que Higgsfield rechaza o no logra hacer no se cobran; una que salió pero no sirve, sí.

- Los precios son los que usa la consola para el estimado (`MODELS` y `BY_HAND`, en `packages/core/src/humano.ts`), anotados en diciembre de 2026. El de las fotos va redondeado hacia arriba. Manda lo que cobre Higgsfield, y **la API se paga aparte de la suscripción**.
- El servidor deja de pedir a los $5 por rostro y a los $10 por día entre todos (`FACE`, en `apps/api/src/config.ts`). Son estimados nuestros: no recargue allá más saldo del que piensa usar.
- Los archivos viven en D1, donde ocupan un tercio más. El paquete que bajan los tótems pesa unos 0.6 MB. Lo que más ocupa son los retratos para escoger, de unos 3 MB cada uno: un rostro con cuatro son unos 16 MB en la base. **Cuide el espacio con el plan gratuito: si la base se llena, tampoco se guardan los cobros.** Borre los rostros que no use.

## La app del cliente

Entrar a la app cuesta un SMS, **una sola vez por teléfono**: después queda recordado. Lo cobra Twilio, aparte.

| | Precio |
|---|---:|
| Verify, por cada código que se comprueba bien | $0.05 |
| El SMS a Honduras, llegue a usarse o no | $0.33 |
| **Un cliente que entra a la primera** | **$0.38** |

Mil clientes son unos $380. El precio del SMS es el más alto de los dos que publica Twilio: su [página de Honduras](https://www.twilio.com/en-us/sms/pricing/hn) dice $0.3296 y su lista descargable, $0.0847, con lo que serían $0.13 por cliente. No sabemos cuál cobra Verify: mírelo en su cuenta después de los primeros mensajes.

- El servidor deja de mandar a los **100 mensajes en 24 horas** entre todos (`smsPerDay`, en `apps/api/src/config.ts`): $38 en el peor caso. Solo manda a celulares de Honduras.
- Ponga también un tope en Twilio: saldo prepagado y sin recarga automática.

## Cómo gastar menos

1. **Frases más cortas.** Cada letra que Lucía no dice se ahorra en cada visita. También se agradece del otro lado.
2. **Whisper en lugar de Nova-3** cuesta la décima parte. Compare los dos con clientes reales, acento y ruido incluidos, antes de cambiar.
3. **Un tope de gasto.** Configure una alerta de facturación en Cloudflare. El servidor ya corta a cada tótem en 60,000 letras nuevas de voz y 200 MB de audio al día, y en 24 frases por minuto para el modelo de lenguaje. En el peor caso, con una ficha robada usada sin parar, son unos $6 diarios: $2.40 de voz y oído y $3.50 de lenguaje. El oído de la demostración pública tiene su propio tope, aparte: 60 MB al día entre todos, unos $0.17. Los números están en `apps/api/src/config.ts` y `hub-do.ts`.

## Dónde confirmar

- Workers AI: <https://developers.cloudflare.com/workers-ai/platform/pricing/>
- TURN: <https://developers.cloudflare.com/realtime/turn/>
- Workers: <https://developers.cloudflare.com/workers/platform/pricing/>
- Verify: <https://www.twilio.com/en-us/verify/pricing>

No se ha hecho ninguna llamada a una cuenta real. Después de la primera semana, compare con *Billing* en el panel y corrija los supuestos.
