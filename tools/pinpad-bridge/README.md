# Puente del pinpad

Programa pequeño que corre **en el mismo equipo del tótem**. Recibe de la pantalla la orden de cobro, enciende la terminal de tarjetas, y devuelve el resultado firmado. No tiene dependencias: solo Node 22.18 o más nuevo.

```
Página del tótem ──ws://127.0.0.1──▶ puente ──USB / serie / TCP──▶ terminal ──▶ banco
       │                                │
       └──── resultado firmado ◀────────┘
       ▼
   Worker: comprueba la firma, aplica el pago y reactiva el servicio
```

**Lo que hay hoy:** el puente completo y una terminal simulada. **Lo que falta:** el protocolo de la terminal del banco, que solo se obtiene con el contrato de afiliación ([qué pedir](#qué-pedir-al-banco)). El adaptador del banco (`src/terminales/banco.ts`) está vacío a propósito y se niega a cobrar.

## Probarlo en dos minutos

```bash
cd tools/pinpad-bridge
node puente.mjs iniciar --origen http://localhost:5173   # crea puente.json; https:// en producción
node puente.mjs                                          # lo enciende
```

`iniciar` muestra el puerto y la clave que lleva la pantalla del tótem. Con la terminal simulada, al llegar un cobro escriba una tecla y Enter:

| Tecla | Qué pasa |
|---|---|
| `a` | aprobada |
| `r` | rechazada |
| `f` | sin fondos |
| `c` | se corta la comunicación con la tarjeta puesta: queda *incierto* y luego se averigua |
| `e` | estado |

Las autorizaciones simuladas empiezan con `SIM`. La terminal simulada rechaza los cobros de un servidor en modo real: no se puede aprobar de mentira por descuido.

Pruebas: `npm test` y `npm run typecheck`, en esta carpeta, con el repositorio ya instalado.

## Ponerlo en un tótem

1. Copie la carpeta `tools/pinpad-bridge` al equipo e instale Node (LTS actual).
2. `node puente.mjs iniciar --origen https://totem.su-dominio.hn` — el origen es exactamente la dirección que abre el tótem.
3. En la consola del asesor, un supervisor abre *Administrar → Tótems → Conectar lector*. Sale el secreto de **ese** tótem, una sola vez; péguelo aquí con `node puente.mjs secreto`. Pedirlo otra vez invalida el anterior.
4. En el tótem, *Ajustes del lector de tarjetas*: escriba el puerto y la clave, y toque *Conectar el lector*.
5. En GitHub, cree la variable `PAYMENTS_MODE` con el valor `puente` y vuelva a correr el flujo *API*: desde ahí solo valen resultados firmados. Vale para **todos** los tótems de la instalación.
6. Déjelo encendido al arrancar el equipo ([servicio](#que-arranque-solo)) y dé el permiso de Chrome ([abajo](#permiso-de-chrome)).

### puente.json

| Campo | Qué es |
|---|---|
| `puerto` | 47611 por defecto. Solo escucha en 127.0.0.1: nadie de la red llega a él. |
| `origenes` | Páginas que pueden usarlo. Cualquier otra se rechaza antes de abrir la conexión. |
| `token` | Clave que presenta la página del tótem. |
| `secreto` | Firma los resultados. Lo tienen el puente y el servidor; la página nunca. |
| `terminal` | `simulada` o `banco`. |
| `montoMaximo` | Tope por cobro, en centavos. 2,000,000 = L 20,000. |
| `datos` | Carpeta del cuaderno de cobros (`cobros.json`). |
| `simularCobrosReales` | Solo para ensayar con `PAYMENTS_MODE=puente` y la terminal simulada. Con `true`, el puente **firma aprobados falsos**. Quítelo antes de atender clientes. |

El archivo nace legible solo para su dueño (en Linux y macOS). En Windows, deje la carpeta accesible solo para el usuario del servicio. `puente.json` y `datos/` están en `.gitignore`.

### Permiso de Chrome

Desde Chrome 142 una página pública necesita permiso para hablar con programas del mismo equipo; desde la 145 el permiso se llama `loopback-network`. Sin él la conexión falla con `ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`. En un quiosco se concede por política, para que un cliente nunca vea la pregunta:

```json
{ "LoopbackNetworkAllowedForUrls": ["https://totem.su-dominio.hn"] }
```

Probado con Chrome 159 en Linux: con la política (o con el permiso dado) conecta y cobra; sin ella, no. Dónde van las políticas: [docs/quiosco.md](../../docs/quiosco.md#políticas-de-chrome).

### Que arranque solo

Ejemplos de partida, **sin probar en un equipo real**:

```ini
# Linux: /etc/systemd/system/ventanilla-puente.service
[Unit]
Description=Puente del pinpad
[Service]
User=totem
WorkingDirectory=/opt/ventanilla-puente
ExecStart=/usr/bin/node puente.mjs
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
```

```bat
:: Windows: tarea al iniciar sesión el usuario del quiosco
schtasks /Create /TN "Ventanilla puente" /SC ONLOGON /TR "node C:\ventanilla-puente\puente.mjs --config C:\ventanilla-puente\puente.json"
```

## La regla: nunca adivinar

Un cobro puede quedar sin respuesta *después* de que el cliente puso la tarjeta. Decir "no se cobró" en ese momento es la forma más común de cobrar dos veces. Por eso:

- Cada cobro se escribe en disco **antes** de encender la terminal, y cada resultado antes de avisarlo.
- Si se va la luz o se corta el cable con la tarjeta puesta, el cobro queda **incierto**. El puente le sigue preguntando a la terminal y no acepta otro cobro hasta saber.
- Repetir la orden con el mismo identificador nunca cobra otra vez: devuelve lo que ya pasó.
- Todo resultado se ofrece a la pantalla, aunque se reinicie todo y pasen días, hasta que el servidor confirme que lo registró.
- Un cobro que se canceló en el lector también sale firmado: así el servidor sabe que no se cobró y suelta la factura.
- Si la terminal no puede averiguarlo, lo cierra una persona con el reporte del banco a la vista y el puente apagado:

```bash
node puente.mjs estado
node puente.mjs resolver <cobro> --aprobado --autorizacion 551234 --ultimos4 4242
node puente.mjs resolver <cobro> --rechazado
```

## Escribir el adaptador del banco

Un banco es un archivo: `src/terminales/banco.ts`, con la interfaz de `src/terminal.ts`.

| Método | Qué debe cumplir |
|---|---|
| `start(onReady)` | Abre el puerto y avisa cada vez que la terminal aparece o desaparece. |
| `sale(cobro, onCard, stop)` | Cobra. Llama a `onCard` al leer la tarjeta; si el protocolo no lo avisa, llámelo **antes** de enviar la venta. Una excepción cuenta como incierto. |
| `recover(cobro)` | Pregunta qué pasó: última transacción, consulta o reverso confirmado. Si no se sabe, `incierto`. |
| `stop()` | Cierra el puerto. |

Resultados posibles: `aprobado` (con autorización), `rechazado`, `cancelado` (es seguro que no se cobró) e `incierto`. Un tiempo agotado es `incierto`, nunca `rechazado`. De la tarjeta solo salen la marca y los últimos 4 dígitos; el puente borra cualquier otra cosa que venga en esos campos.

## Protocolo con la página

WebSocket en `ws://127.0.0.1:<puerto>`, subprotocolo `ventanilla-pinpad.v1`, mensajes JSON de hasta 16 KB. El cliente de referencia es `apps/web/src/pinpad/driver.ts`.

| Página → puente | |
|---|---|
| `{t:'hola', v:1, token}` | Primer mensaje, antes de 5 s. |
| `{t:'cobrar', payment:{id, nonce, amountCents, currency:'HNL', simulated}}` | Enciende la terminal. |
| `{t:'consultar', paymentId}` | ¿En qué va? |
| `{t:'cancelar', paymentId, nonce, amountCents, createdAt}` | Solo tiene efecto antes de la tarjeta. Si el cuaderno no conoce ese cobro y ya se usaba cuando se pidió, contesta firmado que no se cobró. |
| `{t:'registrado', paymentId}` | El servidor ya lo anotó: no hace falta ofrecerlo más. |
| `ping` (texto) | Responde `pong`. |

| Puente → página | |
|---|---|
| `{t:'lista', v:1, terminal, simulated, ready, busy, pending:[{paymentId, outcome}]}` | Al conectar. `pending` son resultados sin confirmar. |
| `{t:'terminal', ready, busy}` | La terminal cambió. |
| `{t:'cobro', paymentId, phase, outcome?, message?}` | `outcome` viene firmado en `final` y en `cancelado`. Fases: `esperando`, `con_tarjeta`, `incierto`, `final`, `cancelado`, `no_existe` o `rehusado`. |
| `{t:'error', message}` | Mensaje que no se entendió. |

Cierres: `4001` se abrió en otra pantalla, `4003` clave incorrecta, `1001` se apagó, `1013` todavía está encendiendo.

**Firma** (`outcome.signature`): HMAC-SHA256 en hexadecimal, con los bytes del secreto tal como se mostró, sobre

```
paymentId|nonce|amountCents|1 o 0|authCode|last4
```

con los dos últimos vacíos si no vienen. El servidor la recalcula con **su** monto y **su** nonce: si alguien cambió el monto en la pantalla o repite un resultado viejo, no coincide. La marca y el motivo de rechazo no van firmados; son solo texto para mostrar.

## Qué pedir al banco

No encontramos ningún banco de Honduras que publique el protocolo, SDK o DLL de su pinpad para venta presencial. Lo que sí es público, según las páginas y contratos consultados en diciembre de 2026 (leídos por extractos de buscador; confírmelo con el banco):

- **BAC Credomatic** define en su contrato de afiliación el "POS Desatendido: terminal física de punto de venta en la cual no interviene ningún operador". Es el término exacto que hay que pedir. [Contrato V13](https://www.baccredomatic.com/sites/default/files/2024-04/CONTRATO_DE_AFILIACION_Final_aprobado_V13_18032024_R11_final.pdf). Su tarifario de 2024-2025 mostraba $15 al mes de alquiler y $750 por equipo como cargo por daño o pérdida; hay uno más nuevo, del [19 de septiembre de 2026](https://www.baccredomatic.com/sites/default/files/2026-10/hn-Tarifario-Comercios-Afiliados-version-WEB-actualizado-al-19-de-sep-2026-VF-20MB-1.pdf).
- **Banco Atlántida** ofrece [VPOS Atlántida](https://bancatlan.hn/banca-de-empresas/servicios-comercios-afiliados/vpos-atlantida.php), que se integra al sistema de facturación con un pinpad externo. No menciona equipos desatendidos.
- **Ficohsa** ofrece [FicoPOS Integrado](https://www.ficohsa.hn/adquirencia/ficopos/ficopos-integrado): lector conectado a una computadora con Windows. No menciona equipos desatendidos.

Pida estas respuestas por escrito:

1. ¿El POS desatendido se puede manejar desde nuestro sistema? ¿Por USB, serie, TCP/IP o API?
2. Manual o SDK, ambiente de pruebas, tarjetas de prueba y guion de certificación: ¿plazo y costo en Honduras?
3. Modelos homologados para uso desatendido, con su versión PCI PTS y fecha de vencimiento. Pida 6.x o 7.x: las aprobaciones 5.x vencen el 30 de abril de 2027.
4. ¿El equipo anfitrión debe ser Windows? ¿Qué versión? ¿Hay terminal que se conecte directo a la red?
5. ¿La solución está en la lista P2PE del PCI SSC? ¿Qué cuestionario (SAQ) nos exigen?
6. ¿PIN en línea, sin PIN? ¿Cuál es el límite sin contacto en lempiras? No lo encontramos publicado, y decide si un lector solo sin contacto alcanza.
7. Reverso automático, consulta de la última transacción, anulación y cierre de lote **por integración**. Sin una forma de consultar o reversar, un cobro incierto siempre tendrá que cerrarlo una persona.
8. Moneda, tasa de comisión, alquiler y cargo por integración vigentes.

La pregunta 7 es la que más pesa. Si el banco solo ofrece un equipo independiente, donde el monto se teclea, este puente no sirve para eso: sería otro flujo, con el asesor dictando el monto y anotando la autorización.
