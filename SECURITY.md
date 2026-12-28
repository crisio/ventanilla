# Seguridad

Un tótem está solo, en un lugar público, con acceso a cuentas de clientes y a una terminal de tarjetas. Este documento dice contra qué protege Ventanilla hoy y contra qué no.

**¿Encontró un problema?** No abra un issue público. Use *Security → Report a vulnerability* en GitHub (hay que activarlo en *Settings → Advanced Security → Private vulnerability reporting*).

## Qué se cuida

1. Que nadie cobre de más, dos veces, ni apruebe un pago que no existió.
2. Que nadie vea cuentas ajenas ni entre a la consola.
3. Que la tarjeta nunca pase por este sistema.
4. Que nadie mire ni escuche por el tótem sin una llamada.

## Amenazas y qué las frena

| Amenaza | Qué la frena | Qué queda |
|---|---|---|
| Alterar la página del tótem para dar un pago por aprobado | Con `PAYMENTS_MODE=puente` cada resultado lleva una firma que la página no puede hacer: el secreto está en el puente y, cifrado, en el servidor. | En `simulado` cualquier tótem vinculado puede "aprobar". Es la demostración: no lo use con cuentas reales. |
| Cambiar el monto en el camino | El servidor calcula el monto y comprueba la firma con **el suyo**. | Si alguien controla la página o la PC del tótem, la terminal puede cobrar otro monto, hasta `montoMaximo`. Aquí no se da por pagado; aparece en la [conciliación con el banco](docs/pagos.md#conciliar-cada-día) y hay que devolverlo. Ponga `montoMaximo` cerca de la factura más alta. |
| Repetir un aprobado viejo | Cada cobro tiene un número único dentro de la firma. | — |
| Cobrar dos veces por un corte | Todo se escribe antes de encender la terminal, y el resultado se reenvía hasta que el servidor lo registra. Si el banco nunca contesta, ningún tótem puede volver a cobrar esas facturas. | Averiguarlo depende de que la terminal deje consultar. Si no, lo cierra una persona, y solo un supervisor puede decir que sí se cobró. |
| Robar el equipo del tótem | Su credencial solo sirve para ese tótem y se anula al vincular otro o al darlo de baja, que se puede aun con un cobro abierto. El secreto del puente se cambia aparte. | Quien tenga el equipo ve lo que se ve en pantalla. **Cifre el disco.** |
| Abrir la terminal o poner un lector falso | Nada en el software. | Inspección con bitácora, sellos y personal entrenado (PCI 9.5.1). |
| Salirse del quiosco y usar la computadora | Políticas de Chrome y usuario sin permisos: [docs/quiosco.md](docs/quiosco.md#políticas-de-chrome). | Un teclado USB en un puerto descubierto. |
| Otra página del mismo equipo usa el lector | El puente solo oye en 127.0.0.1, revisa de qué sitio viene la conexión y pide una clave. | Un programa instalado en ese equipo puede leer la clave. |
| Adivinar contraseñas | Se derivan con PBKDF2 (600,000 vueltas) en el navegador. 5 intentos por usuario y lugar cada 15 minutos, 25 por usuario en total. Un solo lugar no puede bloquear a nadie en los demás. No se delata si el usuario existe. | No hay segundo factor. A quien se crea sin contraseña no hay qué adivinarle: solo entra con enlace. Desde seis conexiones distintas sí se puede dejar fuera a un usuario por 15 minutos. |
| Robar la base de datos | Contraseñas, sesiones, enlaces, vinculaciones y recibos están como huellas; el secreto del puente y las llaves de la bóveda, cifrados. La clave que los protege (`AUTH_PEPPER`) no está en la base. | Nombres, teléfonos y facturas están en claro. |
| Robar la sesión de un asesor | Un supervisor la corta en el acto: *Administrar → Asesores → Cerrar en todos sus equipos*. Mientras se la cierran no alcanza a hacerse otro enlace ni otro usuario. Sin recordar el equipo, vence en 12 horas y vive en la pestaña. La CSP solo permite código del propio sitio. | **En un equipo recordado no vence mientras se use.** Quien se lleve la computadora, se siente en ella o logre meter código en la página, entra hasta que alguien lo corte. [Qué se gana y qué se pierde](#enlaces-y-equipos-recordados). |
| Quedarse con un enlace para entrar | Es al azar (256 bits), sirve una vez y vence a los 7 días. Va después de `#`, así que no llega a servidores, registros ni otras páginas, y no se gasta con la vista previa de un chat. Hacer otro anula el anterior. | **Quien lo abra primero entra como esa persona.** Si a ella le sale que ya se usó, cierre sus equipos y hágale otro. El que sirve siempre no da ese aviso, y [queda en el historial](#enlaces-y-equipos-recordados) de cada navegador donde se abrió. |
| Un asesor curioso o deshonesto | Solo cobra en una llamada, solo la cuenta que abrió, sin escribir montos. Cada búsqueda, cuenta y cobro queda en la bitácora. | **Ve** cualquier cuenta que busque. La bitácora la tiene que leer alguien. |
| Escribir códigos al azar en el tótem | Muestra solo primer nombre, inicial, plan y deuda. 6 búsquedas por atención, y cada hora 60 por tótem o 15 que no existan. Al llegar al tope solo queda hablar con una persona. | Con paciencia se puede seguir: son 10,000 códigos posibles. |
| Entrar a la app con la cuenta de otro | El código de cliente no alcanza: hace falta un número de seis cifras que llega al teléfono registrado, sirve una vez, vence en 10 minutos y admite 5 intentos. Por hora se piden 6 por cliente y lugar, 12 por cliente y 30 por lugar. Antes de comprobarlo solo se ven dos cifras del teléfono. El código lo hace y lo comprueba Twilio: no pasa por nuestra base ni por las respuestas. | **Con clientes de prueba y cobros simulados el número sale en la pantalla:** ahí no comprueba nada. Un cliente real nunca lo ve. Quien tenga el teléfono del cliente, o su línea, entra. Se puede averiguar qué códigos existen. |
| Llamar por molestar desde la app | Cada teléfono ocupa un lugar en la fila, con 5 teléfonos por cuenta como mucho, y el asesor ve quién es antes de contestar. | Mientras haya clientes de prueba, cualquiera que encuentre el sitio puede llamar con ellos. Los asesores solo reciben llamadas mientras están disponibles. |
| Dar un pago por aprobado desde la app | El servidor no acepta cobros de un teléfono si los pagos no son simulados. | Falta conectar un procesador: [docs/pagos.md](docs/pagos.md#pagar-desde-el-teléfono). |
| Engañar a Lucía con palabras | El modelo solo elige de una lista cerrada; no puede cobrar ni reactivar. Si contesta con una cifra que la empresa no escribió, se descarta. | Puede contestar algo torpe. |
| Escuchar la llamada | Video y audio cifrados entre los dos equipos, también al pasar por TURN. | Quien controle el servidor coordina la conexión, y en teoría podría meterse en medio. |
| Usar la API desde otro sitio | Lista de sitios permitidos, credencial en cada petición y sin cookies. | — |
| Gastar la cuenta de Cloudflare | Voz solo para tótems vinculados, con tope diario por tótem (60,000 letras y 200 MB de audio), y límites por minuto. | Los de por minuto son aproximados. Ponga una alerta de facturación. |
| Gastar el saldo de SMS pidiendo códigos | Además de los topes por hora, 100 mensajes en 24 horas entre todos, solo a celulares de Honduras y solo a teléfonos ya registrados. | Quien se lo proponga puede agotar los 100, y ese día no entra a la app nadie nuevo. Los que ya entraron siguen. |
| Gastar los créditos de Higgsfield | Solo un supervisor puede pedir, con el estimado a la vista, un tope de $5 por rostro y $10 por día, y cada pedido en la bitácora. Dos clics, dos consolas a la vez o una pantalla que quedó vieja piden una sola vez. | Quien tenga abierta la sesión de un supervisor puede gastar hasta el tope diario. |
| Meter un archivo peligroso como si fuera un rostro | Solo un supervisor sube. Se aceptan WebP y JSON, y para el retrato propio también PNG y JPEG; se revisan los primeros bytes y se entregan con su tipo y `nosniff`; nunca como página ni SVG. El servidor solo baja lo que Higgsfield indica, por https y a un dominio: nunca una dirección que mande el navegador. | Se revisa el formato, no lo que se ve. Mírelo antes de ponerlo en los tótems. |
| Una dependencia o acción de GitHub comprometida | Pocas dependencias, versiones fijadas en `package-lock.json`, flujos con permisos mínimos. El puente no tiene ninguna. | Las acciones van por versión mayor, no por huella. |

## Lo que no cubre

- **La "aprobación" simulada.** Mientras no haya terminal del banco, un pago aprobado no es dinero.
- **El alojamiento.** GitHub Pages no permite cabeceras: no hay `frame-ancestors`. Las pantallas se niegan a abrir dentro de otro sitio, pero lo hacen con código propio, que es más débil que una cabecera. Tampoco es un lugar para operar cobros: [docs/siguiente.md](docs/siguiente.md#3-sacar-el-sitio-de-github-pages).
- **Certificación.** No se ha hecho auditoría externa, prueba de penetración ni evaluación PCI.
- **Ataques de volumen.** Lo que ofrezca Cloudflare en su plan; nada propio.
- **Respaldo.** No hay copias aparte del historial de D1. Exporte la base con regularidad: `npx wrangler d1 export ventanilla --remote --output respaldo.sql`. Contiene datos personales: guárdela cifrada.
- **Borrado automático** de clientes, facturas y pagos. Visitas, pendientes y bitácora sí vencen: [docs/privacidad.md](docs/privacidad.md).

## Secretos

| Secreto | Dónde vive | Si se filtra |
|---|---|---|
| `AUTH_PEPPER` | Worker | Cámbielo. Las contraseñas dejan de servir: a cada quien hágale un enlace desde un equipo recordado o, si no queda ninguno, [ponga uno a mano](README.md#si-nadie-puede-entrar). Los equipos recordados siguen entrando; ciérrelos si duda de alguno. Cada tótem necesita un secreto de puente nuevo y las llaves de la bóveda se escriben otra vez. |
| `SETUP_TOKEN` | Worker | Nada, si ya existe la primera supervisora. Antes de eso, instale de una vez: quien lo tenga puede adelantarse. |
| Llave de TURN | Bóveda (D1, cifrada). También puede venir del Worker, como `TURN_KEY_ID` y `TURN_KEY_API_TOKEN`. | Alguien gasta su TURN. Bórrela en el panel de Cloudflare, cree otra y escríbala en la consola. |
| Llave de Twilio | Bóveda (D1, cifrada) | Alguien gasta su saldo y manda mensajes a su nombre. Bórrela en Twilio, cree otra y escríbala en la consola. |
| Llave de Higgsfield | Bóveda (D1, cifrada) | Alguien gasta sus créditos. Bórrela en su cuenta de Higgsfield, cree otra y escríbala en la consola. |
| `CLOUDFLARE_API_TOKEN` | GitHub Actions | Alguien controla su Worker y su base. Revóquelo de inmediato. |
| Secreto del puente | Puente y D1, cifrado | Alguien puede fabricar aprobados para ese tótem. Genere otro; el viejo deja de valer al instante. |
| Clave del puente | Puente y tótem | Solo sirve desde ese mismo equipo. |

### Enlaces y equipos recordados

Se entra una sola vez, con un enlace que hace un supervisor o con contraseña, y el equipo queda recordado. Es una decisión a favor de la comodidad, y tiene un costo.

**Se gana:** quien entra con enlace no tiene contraseña que adivinar, repetir en otros sitios ni dictar por teléfono. Un enlace de una vez que ya se usó no le sirve a nadie.

**Se pierde:**

- **La sesión ya no vence sola.** Antes, una sesión robada servía 12 horas como mucho. Ahora dura 400 días desde el último uso, y cada uso los renueva: sirve hasta que alguien la corte.
- **Queda guardada en el navegador.** Cerrar la ventana o apagar no la cierra. Quien se siente en esa computadora, con ese usuario, entra sin que se le pregunte nada.
- **El enlace queda en el historial del navegador**, aunque la página lo quite de la barra de direcciones. Uno de una vez ya usado no le sirve a nadie. El que sirve siempre sí, y también uno que se abrió y no se usó, hasta que venza.
- **La bitácora dice qué cuenta fue, no quién estaba sentado.**
- **No se ve cuál equipo es cuál.** La consola dice cuántos tiene cada persona, no dónde están. Son 20 como mucho: al sumar otro se olvida el que lleva más días sin usarse; si todos entraron el mismo día, el primero, aunque esté en uso.

**Cómo se corta**, siempre en *Administrar → Asesores*:

| Qué pasó | Qué hacer |
|---|---|
| Se perdió o robaron una computadora | *Cerrar en todos sus equipos*. Corta al instante, aunque esté en una llamada, y anula sus enlaces. Después, un enlace nuevo. |
| La persona ya no trabaja ahí | *Quitar*. Se borran sus sesiones y enlaces; volver a crearla no revive ninguno. |
| Se perdió una computadora suya | Desde otra, cierre los demás. Se conserva la que está usando. |
| Alguien tiene más equipos de los que debería | *Cerrar en todos sus equipos* y un enlace nuevo. |

**Qué conviene hacer:**

- En cada equipo recordado, bloqueo de pantalla con clave y disco cifrado. Más todavía en el de un supervisor: desde ahí se crean usuarios, se cambian llaves y se gasta.
- En una computadora compartida, entre con contraseña y quite *Recordar este equipo*. Entrar con enlace siempre lo recuerda.
- **En una computadora ajena, abra el enlace en una ventana privada.** Al cerrarla no quedan ahí ni el enlace ni la sesión.
- Tenga siempre dos supervisores, y usted dos equipos recordados. Al salir se advierte si después ningún supervisor podría volver a entrar. Si lo que se pierde es ese equipo, hay que [poner un enlace a mano en la base](README.md#si-nadie-puede-entrar).
- **El enlace que sirve siempre es una llave sin dueño:** quien lo tenga, o a quien se lo reenvíen, entra desde donde sea y ve lo mismo que cualquier asesor. Úselo solo para enseñar el sistema con clientes inventados, y cámbielo de vez en cuando. No se le puede hacer a un supervisor.

Un supervisor puede hacer el enlace de otra persona y entrar como ella. Queda en la bitácora: quién lo hizo (`asesor.enlace`) y cuándo se usó (`sesion.enlace`).

### La bóveda

Un supervisor escribe las llaves en *Administrar → Llaves*. Van a D1 cifradas con AES-256-GCM, con una clave que sale de `AUTH_PEPPER` por HKDF. La base sola no sirve para abrirlas.

- **Solo recibe.** Ninguna ruta devuelve una llave, ni a quien la escribió. Se ven los últimos 4 del identificador, que no es secreto.
- **Se comprueba antes de guardar.** Una llave mal copiada no reemplaza a la que sirve.
- Guardar y borrar queda en la bitácora, sin la llave.

Dos secretos no pueden vivir ahí: `AUTH_PEPPER`, que es el que la abre, y `CLOUDFLARE_API_TOKEN`, que GitHub usa para publicar antes de que exista el sistema.

Lo que no evita: quien tenga abierta la sesión de un supervisor puede cambiar o borrar una llave, aunque no leerla. Quien pueda publicar el Worker puede leerlas.

Las llaves nunca van en el repositorio. Para desarrollo use `apps/api/.dev.vars`, que ya está ignorado.

### Lo que recibe Higgsfield

Solo cuando un supervisor crea un rostro: la descripción escrita de una persona inventada, el retrato que salió de ella y la foto base que salió del retrato. **Nunca una imagen, un audio ni un dato de un cliente**: durante una atención no se le manda nada.

- Para hacer las fotos, Higgsfield tiene que poder ver el retrato o la base. Si ya no están en sus servidores, se le da una dirección de esta API con firma: abre solo esa imagen y vence en un día.
- Un retrato hecho afuera se acepta sin saber de quién es. **No use la foto de una persona real**: el sistema no puede notarlo.
