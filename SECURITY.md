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
| Adivinar contraseñas | Se derivan con PBKDF2 (600,000 vueltas) en el navegador. 5 intentos por usuario y lugar cada 15 minutos, 25 por usuario en total. Un solo lugar no puede bloquear a nadie en los demás. No se delata si el usuario existe. | No hay segundo factor. Desde seis conexiones distintas sí se puede dejar fuera a un usuario por 15 minutos. |
| Robar la base de datos | Contraseñas, sesiones, vinculaciones y recibos están como huellas; el secreto del puente y las llaves de la bóveda, cifrados. La clave que los protege (`AUTH_PEPPER`) no está en la base. | Nombres, teléfonos y facturas están en claro. |
| Robar la sesión de un asesor | Vence en 12 horas, vive en la pestaña y se puede cerrar. | Mientras dure, sirve: si alguien inyecta código en la página, la obtiene. La CSP solo permite código del propio sitio. |
| Un asesor curioso o deshonesto | Solo cobra en una llamada, solo la cuenta que abrió, sin escribir montos. Cada búsqueda, cuenta y cobro queda en la bitácora. | **Ve** cualquier cuenta que busque. La bitácora la tiene que leer alguien. |
| Escribir códigos al azar en el tótem | Muestra solo primer nombre, inicial, plan y deuda. 6 búsquedas por atención, y cada hora 60 por tótem o 15 que no existan. Al llegar al tope solo queda hablar con una persona. | Con paciencia se puede seguir: son 10,000 códigos posibles. |
| Engañar a Lucía con palabras | El modelo solo elige de una lista cerrada; no puede cobrar ni reactivar. Si contesta con una cifra que la empresa no escribió, se descarta. | Puede contestar algo torpe. |
| Escuchar la llamada | Video y audio cifrados entre los dos equipos, también al pasar por TURN. | Quien controle el servidor coordina la conexión, y en teoría podría meterse en medio. |
| Usar la API desde otro sitio | Lista de sitios permitidos, credencial en cada petición y sin cookies. | — |
| Gastar la cuenta de Cloudflare | Voz solo para tótems vinculados, con tope diario por tótem (60,000 letras y 200 MB de audio), y límites por minuto. | Los de por minuto son aproximados. Ponga una alerta de facturación. |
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
| `AUTH_PEPPER` | Worker | Cámbielo. Nadie podrá entrar: hay que [instalar de nuevo](README.md#si-nadie-puede-entrar) a los usuarios, cada tótem necesita un secreto de puente nuevo y las llaves de la bóveda se escriben otra vez. |
| `SETUP_TOKEN` | Worker | Nada, si ya existe la primera supervisora. Antes de eso, instale de una vez: quien lo tenga puede adelantarse. |
| Llave de TURN | Bóveda (D1, cifrada). También puede venir del Worker, como `TURN_KEY_ID` y `TURN_KEY_API_TOKEN`. | Alguien gasta su TURN. Bórrela en el panel de Cloudflare, cree otra y escríbala en la consola. |
| Llave de Higgsfield | Bóveda (D1, cifrada) | Alguien gasta sus créditos. Bórrela en su cuenta de Higgsfield, cree otra y escríbala en la consola. |
| `CLOUDFLARE_API_TOKEN` | GitHub Actions | Alguien controla su Worker y su base. Revóquelo de inmediato. |
| Secreto del puente | Puente y D1, cifrado | Alguien puede fabricar aprobados para ese tótem. Genere otro; el viejo deja de valer al instante. |
| Clave del puente | Puente y tótem | Solo sirve desde ese mismo equipo. |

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
