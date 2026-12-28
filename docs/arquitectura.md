# Arquitectura

Una sola idea ordena todo: **hay una única autoridad**. La fila, las llamadas y los cobros viven en un solo objeto del servidor (el *hub*). El tótem, el asesor y Lucía le mandan intenciones; él decide y les avisa. Ninguna pantalla decide que algo se pagó.

## Piezas

```mermaid
flowchart LR
    subgraph totem["Equipo del tótem"]
        T["Página del tótem<br/>Lucía, cámara, voz"]
        P["Puente del pinpad<br/>127.0.0.1"]
        L["Terminal de tarjetas"]
    end
    C["App del cliente<br/>/pagar/, en su teléfono"]
    A["Consola del asesor<br/>/asesor/"]
    subgraph cf["Cloudflare"]
        W["Worker<br/>API y permisos"]
        H["Hub<br/>Durable Object"]
        D[("D1<br/>clientes, facturas,<br/>pagos, bitácora")]
        I["Workers AI<br/>voz, oído, lenguaje"]
        R["TURN<br/>solo redes cerradas"]
    end
    S["Páginas estáticas"]
    B["Banco"]

    S -.-> T
    S -.-> A
    T <-->|"WebSocket"| H
    A <-->|"WebSocket"| H
    C <-->|"WebSocket"| H
    T -->|"HTTPS"| W
    A -->|"HTTPS"| W
    W --- H
    H --- D
    W --- I
    H --- I
    T <-->|"video directo, cifrado"| A
    T -.-> R
    R -.-> A
    T <-->|"cobro y resultado firmado"| P
    P <--> L
    L <--> B
```

| Carpeta | Qué contiene | Depende de |
|---|---|---|
| `packages/core` | Las reglas: hub, cobros, Lucía, comprensión de frases, horario, mensajes. Sin red ni navegador. | Nada |
| `apps/api` | Worker, Durable Object, D1, voz, permisos. Le pone cuerpo al hub. | `core` |
| `apps/web` | Portada, tótem, consola, demostración y recibo. | `core` |
| `tools/pinpad-bridge` | Programa del equipo del tótem que maneja la terminal. | Nada |

El hub es el mismo código en producción y en la demostración. En la demostración corre dentro del navegador, con clientes inventados y guardado en ese navegador; en producción, dentro de un Durable Object. Por eso la demostración enseña el comportamiento real y no una maqueta.

## El recorrido completo

```mermaid
sequenceDiagram
    autonumber
    actor C as Cliente
    participant T as Tótem
    participant H as Hub
    participant A as Asesor
    participant P as Puente y terminal

    C->>T: Se acerca
    T->>H: presencia
    H-->>T: Lucía saluda
    C->>T: "Quiero hablar con una persona"
    T->>H: dice
    H-->>A: fila: quién espera y qué dijo
    A->>H: atender
    H-->>T: llamada
    H-->>A: llamada
    Note over T,A: Se ven y se hablan: video directo entre los dos, cifrado
    C->>A: "Mi código es 1002"
    A->>H: abrir_cuenta
    H-->>A: nombre, plan, facturas
    A->>H: cobrar (facturas, sin monto)
    Note over H: Suma las facturas guardadas
    H-->>T: cobro: L 999.99, esperando tarjeta
    Note over T,A: El tótem deja de enviar video
    T->>P: cobrar
    C->>P: Pone su tarjeta
    P-->>T: con tarjeta
    T->>H: pago_avance
    P-->>T: aprobado, firmado
    T->>H: pago_resultado
    Note over H: Comprueba la firma con su propio monto
    H->>H: Paga las facturas y activa el servicio
    H-->>T: aprobado y recibo con QR
    H-->>A: aprobado, cuenta activa
    A->>H: colgar
    H-->>T: Lucía se despide
```

De noche es igual sin la columna del asesor: Lucía pide el código, dice cuánto debe, pregunta y enciende la terminal solo si el cliente acepta.

## El rostro

Lucía tiene dos cuerpos, y el resto del tótem no distingue cuál está puesto: los dos cumplen con `AvatarStage` (`apps/web/src/avatar/types.ts`).

- **Realista** (`apps/web/src/humano`). Una foto base y 12 ediciones de ella: seis bocas, los ojos cerrados y cinco expresiones. Cada una trae anotado dónde quedaron 478 puntos de la cara. Con ellos se arma una malla, y en cada cuadro se deforma y se mezclan las fotos que tocan: la boca según el sonido, los párpados, la expresión. La mirada, los giros de la cabeza y la respiración se calculan ahí mismo, con WebGL 2.
- **En 3D** (`apps/web/src/avatar`). Un modelo hecho con three.js, que solo se descarga si hace falta.

Quién atiende lo decide `apps/web/src/humano/find.ts`:

| | |
|---|---|
| Demostración, sin servidor | El que diga `apps/web/public/humanos/activo.json`: hoy, la Lucía realista |
| Tótem con servidor | El que el supervisor puso en uso. Si no hay ninguno, la 3D |
| El servidor no contesta | El último que dijo, guardado en el navegador del tótem |

Las fotos se convierten en paquete en el navegador del supervisor (`process.ts`): ubica la cara, avisa si algo no sirve, iguala el color de la piel y recorta. El servidor guarda y entrega archivos; no toca las imágenes. La receta de cada foto y el formato del paquete están en `packages/core/src/humano.ts`.

## Decisiones y su porqué

| Decisión | Motivo |
|---|---|
| Un Durable Object para toda la organización | Dos asesores no pueden tomar la misma llamada, ni un tótem tener dos cobros, si todo pasa por el mismo lugar en orden. Aguanta de sobra decenas de tótems. |
| El asesor manda facturas, nunca un monto | Nadie puede cobrar de más, ni por error ni a propósito. |
| La app es un tótem más, sin vincular | Al hub le llega un cliente ya comprobado en lugar de un equipo vinculado. La fila, la llamada y el cobro son los mismos, así que no hay dos sistemas que mantener. Solo cambia que atiende una cuenta, la suya. |
| Reglas primero, modelo de lenguaje después | "Quiero pagar" no necesita IA: es inmediato, gratis y siempre igual. El modelo solo clasifica lo que las reglas no entienden, nunca mueve dinero, y si no contesta en 4 segundos Lucía sigue sin él. |
| Lucía se dibuja en el equipo | Sin costo por minuto y sin depender de otro servicio. |
| Su rostro son 13 fotos, no un video | Un video se repite y no puede decir un nombre ni un monto. Mezcladas en vivo dicen cualquier frase, siguen con la mirada a quien está enfrente y pesan menos de 1 MB. Ver [El rostro](#el-rostro). |
| El tótem ofrece la llamada y el asesor contesta | Un solo lado prepara el video; que lo hicieran los dos fallaba en Chrome. |
| Escribir en disco del hub si D1 falla | El banco no repite una aprobación. Lo pendiente se reintenta hasta que entra. |
| La clave se deriva en el navegador | PBKDF2 con 600,000 vueltas: el Worker no puede pasar de 100,000. El servidor guarda solo una huella. |
| Entrar al WebSocket con un boleto de 30 s | La dirección no lleva la credencial de verdad. |

## Cuando algo falla

| Falla | Qué pasa |
|---|---|
| Se corta la red del tótem | 15 segundos para volver a la misma atención. Con un cobro en marcha se espera más. |
| Se corta el teléfono de la app | 45 segundos para volver a su lugar en la fila: la gente contesta un mensaje y regresa. |
| Se desconecta la cámara, el micrófono o el lector | La consola del asesor dice qué le falta a ese tótem. Al conectarlo otra vez, vuelve solo. |
| Se corta el asesor | 15 segundos para volver. Si no, el cliente regresa a la fila con su hora de llegada, no al final. |
| No hay asesores | Lucía ofrece seguir ella o pedir que lo llamen. |
| No hay Workers AI | Voz del navegador, subtítulos y botones. |
| No hay TURN | La llamada conecta en la mayoría de las redes; en las muy cerradas, no. |
| No carga el rostro realista | Atiende la Lucía en 3D. Si solo falta la foto de una expresión, sigue sin ella. |
| No carga el 3D | Un retrato fijo. La atención funciona igual. |
| Se cae la tarjeta gráfica | Queda su retrato quieto y la atención sigue. Si el navegador no la devuelve en 5 segundos, el tótem vuelve a montar el rostro en cuanto queda libre, y si no puede lo intenta cada 2 minutos. |
| Se abre el mismo tótem dos veces | Gana el más nuevo; el anterior lo dice en pantalla. |

Esos 15 segundos corren desde que el servidor nota el corte. Si alguien cierra o recarga la página, lo nota enseguida. Si se cae el internet o el asesor cierra la laptop, nadie avisa y se nota por el silencio. En una llamada, el tótem reclama a los 20 segundos sin imagen ni sonido y el cliente vuelve al frente de la fila; si es el tótem el que se quedó sin red, el servidor lo nota en 35 segundos. Mientras tanto el cliente ve "Conectando…" y puede terminar la llamada. Sin llamada se espera más.

A quien la cámara deja de ver se le espera 15 segundos; 90 si tiene su recibo en pantalla y 3 minutos si está en la fila, para que pueda sentarse. Hablar o tocar la pantalla también cuenta como estar ahí.

Los mensajes entre pantallas y hub están en `packages/core/src/protocol.ts`, y todo lo que llega por la red pasa por ese validador antes de usarse.
