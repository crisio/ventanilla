# Lo que sigue

Lo que falta para pasar de una buena demostración a un tótem que atiende gente, en el orden en que lo haría. Lo que ya funciona está en el [README](../README.md#qué-es-real-y-qué-es-simulado).

## Antes del primer cliente real

### 1. El banco

Es lo que más tarda y no depende de programar. Escriba esta semana: BAC primero, porque es el único con la figura de "POS desatendido" publicada. [Las ocho preguntas](../tools/pinpad-bridge/README.md#qué-pedir-al-banco) ya están listas. La respuesta decide el sistema operativo, la terminal y si hace falta este puente o un equipo aparte.

Cuando llegue el manual: un archivo nuevo, `terminales/banco.ts`. Lo demás ya está probado, incluida la terminal que se desconecta con la tarjeta puesta.

### 2. Conectar los sistemas de la empresa

Hoy Ventanilla tiene su propia tabla de clientes y facturas, y "reactivar" cambia un estado en esa tabla. Falta:

- Traer clientes y facturas del sistema de cobro, y devolverle los pagos.
- Avisar al equipo que corta y da el servicio (el router o el programa que administra la red).

Un solo archivo conoce la base de datos: `apps/api/src/data-d1.ts`. Ahí se conecta. Que la reactivación sea una tarea que se reintenta sola, como ya se hace con D1: el cliente que pagó no puede quedarse sin internet porque un router no contestó.

### 3. Sacar el sitio de GitHub Pages

GitHub Pages sirve para la demostración, no para operar. [Sus reglas](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) dicen que no es para llevar un negocio ni transacciones comerciales, ni para enviar contraseñas; aquí se entra con contraseña y se cobra. Además no permite cabeceras de seguridad propias.

El cambio es chico: el sitio son archivos estáticos y ya hay cuenta de Cloudflare. Workers con archivos estáticos lo sirve en el mismo dominio, con cabeceras de verdad (CSP con `frame-ancestors`, HSTS). El código no cambia, solo el flujo que publica.

### La app del cliente

Ya funciona de punta a punta con clientes de prueba. Para uno real faltan tres cosas:

1. **La cuenta de Twilio.** El código por SMS ya está hecho, con Twilio Verify; falta [ponerle la llave](../README.md#7-el-código-por-sms) y probarlo con un teléfono de verdad en Tigo y en Claro. Mientras no esté, a un cliente real se le contesta que todavía no se puede; nunca se le enseña el código en la pantalla. Para otro proveedor o WhatsApp, el cambio va en `apps/api/src/sms.ts`.
2. **Quién cobra.** Un banco o procesador que acepte Apple Pay y Google Pay en una página web. Qué preguntarle: [pagos.md](pagos.md#pagar-desde-el-teléfono).
3. **Un dominio propio.** Apple pide un archivo de verificación en la raíz del dominio, y en GitHub Pages esa raíz no es de este proyecto. Es el mismo cambio del punto 3.

Y dos decisiones de la empresa:

- **Dejar pasar la app a quien está suspendido.** Si se le cortó el internet y no tiene datos en el teléfono, no puede abrirla para pagar. El equipo que corta el servicio tiene que permitir la dirección del sitio, la de la API y las del procesador.
- **Cuántos asesores hacen falta.** A un tótem llega quien pasa por la oficina; a la app, cualquier cliente a cualquier hora del horario.

### 4. Una semana en una oficina de verdad

Con una persona al lado y cobros simulados. Hay cosas que solo se saben ahí: si el micrófono entiende el acento de la zona con la puerta abierta, si la gente mayor se acerca o le da vergüenza, cuánto tardan en contestar los asesores.

## Después

### Subtítulos en la videollamada

Para quien oye poco y para oficinas ruidosas. Lucía ya tiene subtítulos; la llamada con una persona, no. Transcribir a los dos lados de forma continua con Nova-3 por WebSocket cuesta $0.0092 el minuto por lado: una llamada de 5 minutos, unos $0.09. Es el audio de una conversación privada: exige avisarlo antes.

### Un avatar por streaming

Lucía ya se ve como una persona y se dibuja en el tótem: cuesta cero por minuto y sigue ahí si falla un servicio. Lo que no hace es mover las manos, porque sale de fotos. Los avatares por streaming prometen eso y cobran por minuto de conexión. Solo valen la pena si en la prueba con clientes eso se echa de menos.

| Servicio | Precio aproximado por minuto | Nota |
|---|---|---|
| [Simli](https://www.simli.com/pricing) Trinity-2 | $0.01 | Recibe el audio que ya generamos (16 kHz). Admite 9:16. **Probaría este primero.** |
| [HeyGen LiveAvatar](https://www.liveavatar.com) Lite | $0.08 a $0.10 | Recibe audio (24 kHz). Desde $99 al mes. |
| [bitHuman](https://docs.bithuman.ai/pricing) | $0.02 a $0.04 | Se puede correr en equipo propio. |
| [Anam](https://anam.ai/pricing) | $0.11 a $0.12 | Desde $299 al mes, unos 2,000 minutos. |
| [Tavus](https://www.tavus.io/pricing) | $0.26 a $0.37 | Las fuentes no coinciden. |
| D-ID | — | No recomendado: pide una dirección pública por cada audio. |

Precios leídos en extractos de buscador en diciembre de 2026. **No se compararon la calidad ni el movimiento de labios en español**: haga esa prueba, con las mismas frases, antes de decidir.

Se conecta escribiendo otro `AvatarStage` (`apps/web/src/avatar/types.ts`); el resto del tótem no se entera. Conviene dejar a la Lucía actual de respaldo, y encender la otra solo cuando hay alguien enfrente: se paga por minuto conectado, hable o no.

### Grabar llamadas

Solo con un motivo claro y permiso **previo** de quien llama y del asesor; en Honduras, grabar sin consentimiento puede ser delito. El texto y las reglas están en [privacidad.md](privacidad.md#avisos-para-el-tótem). Técnicamente: grabar en el equipo del asesor, detenerse durante el cobro, guardar cifrado con fecha de borrado. "Continuar sin grabar" tiene que funcionar igual de bien.

### Varias empresas

Hoy es una instalación por empresa, y es lo más seguro mientras sean pocas: datos separados sin esfuerzo. Para vender esto como servicio haría falta un hub por empresa, la empresa en cada tabla y en cada consulta, y un secreto de cifrado propio para cada una. No lo adelante: es una reescritura de permisos, no un ajuste.

### Más chico, igual de útil

- Descuento de tercera edad, si aplica a su servicio: el asesor ve la identidad por la cámara y elige la factura con descuento.
- Código de cliente de otro largo: hoy son 4 números fijos (`CODE_LENGTH` en `packages/core/src/assistant.ts`).
- Un aviso al supervisor si un tótem pasa más de 10 minutos desconectado en horario de oficina.
- Una segunda verificación para entrar a la consola.
- Una pantalla para cargar clientes y facturas; hoy se hace con un archivo SQL.
