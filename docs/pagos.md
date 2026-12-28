# Pagos

El asesor (o Lucía, fuera de horario) enciende la terminal de **ese** tótem por el monto exacto de las facturas. El cliente pone su tarjeta. Al aprobarse, las facturas quedan pagadas y el servicio pasa a activo sin que nadie toque nada más.

> **Hoy el cobro es simulado.** La lógica, la firma y el puente están completos y probados; falta el protocolo de la terminal, que entrega el banco con el contrato. La "reactivación" cambia el estado del cliente en la base de Ventanilla: todavía no le avisa a los equipos de la red. Ver [siguiente.md](siguiente.md).

## Quién decide qué

| Pieza | Decide | No puede |
|---|---|---|
| Servidor (hub) | El monto, sumando las facturas guardadas. Si el cobro existe, venció o se aprobó. | — |
| Asesor | Qué facturas cobrar, solo durante la llamada y solo de la cuenta que abrió. | Escribir un monto. Cancelar con la tarjeta ya puesta. |
| Página del tótem | Solo avisa si la orden de cobrar no llegó a encender el lector. Lo demás lo transporta. | Aprobar: no conoce el secreto que firma. |
| Puente | Si la terminal está libre. Firma lo que contestó el banco. | Cambiar el monto sin que la firma falle. |
| Banco | Si se aprueba. | — |

## Estados de un cobro

```mermaid
stateDiagram-v2
    [*] --> esperando_tarjeta: el asesor o Lucía cobran
    esperando_tarjeta --> procesando: la terminal leyó una tarjeta
    esperando_tarjeta --> cancelado: cliente o asesor
    esperando_tarjeta --> vencido: 2 minutos
    procesando --> aprobado
    procesando --> rechazado
    procesando --> vencido: 3 minutos sin respuesta
    cancelado --> aprobado: aprobación tardía, por revisar
    vencido --> aprobado: aprobación tardía, por revisar
    vencido --> rechazado: rechazo tardío de uno sin confirmar
    cancelado --> rechazado: rechazo tardío de uno sin confirmar
    aprobado --> [*]
    rechazado --> [*]
```

- Un cobro a la vez por tótem, y un solo tótem a la vez por factura.
- Apagado un cobro, otro tótem espera a que el primer lector confirme que no cobró: casi siempre uno o dos segundos. A quien lo intente antes se le dice cuánto esperar (`cobro_en_otro_totem`). Mientras tanto, la consola dice *Apagando el lector*, no que no se cobró.
- Si a los dos minutos no ha confirmado, el cobro queda sin confirmar en *Pendientes*. La factura nunca se suelta solo porque pasó el tiempo.
- Si el puente está apagado y la orden de cobrar ni salió, es seguro que no se cobró: el tótem lo avisa y la factura queda libre enseguida. Si tampoco había internet, lo avisa al volver, aunque el cobro ya esté en *Pendientes*.
- En `procesando` no se cancela: el banco ya puede haber cobrado.
- Mientras hay un cobro en marcha la atención no se cierra, aunque el cliente se aleje o se corte la red, y la cámara deja de enviar video al asesor.
- Un resultado repetido no cambia nada.
- El servicio se reactiva cuando no queda **ninguna** factura pendiente. Si se cobra una de dos, el cliente sigue suspendido.

## Cuando el banco contesta tarde

**Aprobado manda siempre.** Si la aprobación llega cuando el cobro ya figuraba vencido o cancelado, el dinero ya salió de la cuenta del cliente: el sistema lo registra, paga las facturas, reactiva y lo deja en *Cobros por revisar*. El puente guarda el resultado y lo ofrece hasta que el servidor lo registre, aunque pasen días.

Un cobro va a revisión (`needs_review`) cuando:

| Caso | Qué hacer |
|---|---|
| Aprobado después de vencer o cancelarse | Confirmar en el reporte del banco. Si el cliente pagó otra vez, devolverle uno. |
| Aprobado, pero alguna factura ya estaba pagada | Pago doble: devolver o dejar como saldo a favor. |
| **Sin confirmar:** terminó con la tarjeta puesta, con el tótem sin conexión y el lector encendido, o el lector no confirmó en dos minutos que se apagó | Primero, comprobar que el lector de ese tótem esté apagado: puede seguir esperando una tarjeta, aunque nadie haya puesto una. Después, buscarlo en el reporte del banco y contestar en *Pendientes*. Ver abajo. |
| La base no contestó justo al aprobar | El cliente vio su aprobación; las facturas se marcan solas al volver la base, y mientras tanto no se pueden cobrar otra vez. Comprobar que así fue. |

**Un cobro sin confirmar bloquea sus facturas.** Nadie sabe si el banco cobró, así que al cliente se le pide que no pague otra vez y ningún tótem puede volver a cobrarlas. Se libera de tres formas:

- llega la respuesta firmada del lector, aunque sea días después. Si nadie puso la tarjeta, o la orden nunca llegó al lector, el puente también lo firma y la factura se suelta sola al volver la conexión. Hay dos excepciones, y las dos esperan a una persona: un puente recién instalado, que con el cuaderno vacío no puede asegurar que el equipo anterior no haya cobrado, y uno viejo que apaga el lector pero no lo firma. Con ese, cada cobro cancelado o vencido termina en *Pendientes*: actualícelo;
- alguien marca *No se cobró* en *Pendientes*, con el lector de ese tótem apagado y el reporte del banco a la vista. Con el lector todavía encendido, la factura se podría cobrar dos veces. Si después entra una tarjeta en él, el cobro vuelve a *Pendientes* y la factura se bloquea otra vez, pero no hay que contar con eso: no pasa si la página del tótem se recargó, si el puente estaba caído o si la tarjeta entró justo antes de contestar, y el lector de otro tótem que ya la estuviera cobrando sigue encendido;
- un **supervisor** marca *Sí se cobró*: la factura queda pagada y el servicio se reactiva.

Si el cliente sigue frente al tótem, lo que se conteste en *Pendientes* sale enseguida en la pantalla y Lucía lo dice. La duda no interrumpe:

- con otro cobro encendido en ese tótem, o ya pagado después, en la pantalla queda ese y la duda va a *Pendientes*;
- si ese otro termina sin cobrar y era por la misma factura, lo último que se ve y se oye es que no pague otra vez. Si era de otra factura, se dice cómo terminó y Lucía recuerda, una vez, que el anterior sigue sin confirmar;
- a quien está marcando un número o viendo otra cuenta no se le quita de la pantalla: Lucía se lo dice al terminar. Si lo que está viendo es la cuenta de esa factura, sí: ya no se le ofrece pagarla;
- en la consola, el cobro que el asesor acaba de hacer se queda a la vista. La duda del anterior sale como aviso, y otra vez al terminar la llamada.

Si aparece *El resultado del pinpad no trae una firma válida*, el secreto del puente no es el que tiene el servidor: si el banco cobró, aquí no cuenta. Deje de cobrar en ese tótem, [ponga un secreto nuevo](../tools/pinpad-bridge/README.md#ponerlo-en-un-tótem) y busque ese cobro en el banco. Haga siempre un cobro de prueba después de cambiarlo.

En los cobros ya aprobados, *Ya lo revisé* solo quita el aviso y anota quién lo revisó. No devuelve dinero ni cambia facturas: la devolución se hace en el portal o la terminal del banco.

## Pagar desde el teléfono

En la app el cliente paga solo, o el asesor le manda el cobro durante la llamada. Las reglas son las de arriba: el monto lo pone el servidor, hay un solo cobro vivo por factura y se reactiva al quedar en cero. Si la app muestra un total y el servidor cobra otro, no se cobra.

**Hoy Apple Pay y Google Pay son simulados.** Los botones no abren la billetera ni leen una tarjeta. Con `PAYMENTS_MODE` en cualquier otro valor, la app no cobra (`sin_pago_en_app`): un teléfono no tiene un puente que firme, así que su palabra no vale como aprobación.

Para cobrar de verdad:

1. El teléfono le pide a la billetera un pago por el monto que dijo el servidor, y recibe una ficha cifrada. Nunca el número de la tarjeta.
2. Esa ficha va al servidor, y el servidor la cobra con el procesador.
3. **Aprueba la respuesta del procesador al servidor**, no la del teléfono. Si tarda o se pierde, el cobro queda sin confirmar, igual que con un pinpad.

Lo que se encontró sobre Honduras, en diciembre de 2026:

| | Estado |
|---|---|
| Tarjetas hondureñas en Apple Pay | Sí: el país está en [la lista de Apple](https://support.apple.com/en-lamr/102775) |
| Cobrar con Apple Pay en una página | BAC lo ofrece a [comercios con Compra Click](https://www.baccredomatic.com/es-hn/pymes/landing/apple-pay-comercio-electronico) |
| Google Pay | BAC lo describe para [pagar sin contacto](https://www.baccredomatic.com/es-hn/personas/billetera-digital/google-pay). **No se encontró quién lo procese en una página en Honduras:** hay que preguntarlo. |

Qué preguntarle al banco o procesador:

- ¿Aceptan Apple Pay y Google Pay dentro de una página propia, o solo en una página de ustedes?
- ¿La ficha de la billetera se cobra desde nuestro servidor, y con qué documentación?
- ¿Cómo se consulta un cobro que no contestó, y cómo se devuelve uno?
- ¿Qué comisión tiene, y qué cuestionario PCI nos toca?

## Conciliar cada día

El reporte de cierre del banco es la verdad sobre el dinero; esta base es la verdad sobre las facturas. Compárelos **todos los días**: por código de autorización, monto y últimos 4.

Guarde la consulta en un archivo y córrala desde `apps/api` con `npx wrangler d1 execute ventanilla --remote --file conciliar.sql`. Cobros de hoy, hora de Honduras (UTC-6, sin horario de verano):

```sql
SELECT datetime(p.decided_at / 1000, 'unixepoch', '-6 hours') AS hora, k.name AS totem, p.customer_code AS cliente,
       printf('%.2f', p.amount_cents / 100.0) AS lempiras, p.auth_code AS autorizacion, p.last4 AS ultimos4, p.needs_review AS por_revisar, p.id
FROM payments p LEFT JOIN kiosks k ON k.id = p.kiosk_id
WHERE p.state = 'aprobado' AND p.simulated = 0
  AND date(p.decided_at / 1000, 'unixepoch', '-6 hours') = date('now', '-6 hours')
ORDER BY p.decided_at;
```

Lo que nadie sabe cómo terminó:

```sql
SELECT datetime(created_at / 1000, 'unixepoch', '-6 hours') AS hora, customer_code AS cliente,
       printf('%.2f', amount_cents / 100.0) AS lempiras, state AS estado, id
FROM payments WHERE needs_review = 1 AND simulated = 0 ORDER BY created_at;
```

| Está en el banco | Está aquí | Significa |
|---|---|---|
| Sí | Aprobado | Bien. |
| Sí | Vencido o cancelado | El tótem se apagó antes de avisar. En el equipo: `node puente.mjs estado`. |
| Sí | No existe | Alguien usó la terminal fuera de Ventanilla. |
| No | Aprobado | Grave: la firma dice que la terminal aprobó. Revise anulaciones y el puente de ese tótem. |

## El puente

La página no puede hablar con un pinpad: lo hace un programa pequeño en el mismo equipo, que además firma cada resultado con un secreto distinto por tótem. Protocolo, instalación y cómo escribir el adaptador del banco: [tools/pinpad-bridge/README.md](../tools/pinpad-bridge/README.md).

La variable `PAYMENTS_MODE` del repositorio elige el modo. `simulado`, el que viene, acepta cobros sin firma y lo dice en pantalla. `puente` exige la firma. Cualquier otro valor también: un error de dedo deja de cobrar, no aprueba de mentira.

## Alcance PCI

Por Ventanilla **no pasa** el número completo de la tarjeta, ni la banda, ni el código de seguridad, ni el PIN: la terminal los lee, los cifra y los manda al banco. Aquí solo llegan aprobado o no, autorización, marca y últimos 4. Si un mensaje trae más de 4 dígitos en ese campo, se rechaza completo.

Eso reduce el alcance; no lo elimina:

- El banco decide qué cuestionario (SAQ) aplica. Pídalo por escrito.

| Montaje | Punto de partida |
|---|---|
| Terminal dentro de una solución P2PE **listada** por el PCI SSC | SAQ P2PE |
| Terminal independiente, sin conexión con el tótem | SAQ B-IP |
| Programa de cobro en la computadora del tótem con pinpad USB | Evaluar SAQ C |
| Lo demás | SAQ D |

- Una terminal **conectada al tótem no califica automáticamente para B-IP**: ese cuestionario excluye equipos conectados a otros sistemas. Que el fabricante diga "cifrado de punta a punta" no es lo mismo que estar en la lista P2PE.
- PCI DSS 9.5.1 pide lista de terminales (marca, modelo, serie, lugar), inspección periódica contra equipos alterados o cambiados, y personal entrenado. En un equipo sin nadie al lado, la bitácora de inspección con fecha importa más, no menos.
- No compre terminales PCI PTS 5.x: su aprobación vence el 30 de abril de 2027.
- La cámara del tótem no debe ver el teclado de la terminal. El asesor nunca pide el número de tarjeta en voz alta. Si algún día se graban llamadas, la grabación se detiene durante el cobro.

La versión vigente al escribir esto es PCI DSS 4.0.1. Fuentes: [SAQ B-IP](https://listings.pcisecuritystandards.org/documents/PCI-DSS-v4-0-SAQ-B-IP.pdf), [requisito 9.5.1](https://www.pcicompliancehub.com/docs/pci-dss/requirements/9-physical-security/9-5-1), [vencimiento de PTS 5.x](https://hweurope.com/2026/06/16/pci-pts-v5-x-expiry-extended-into-2027/).
