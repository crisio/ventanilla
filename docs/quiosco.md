# El quiosco: equipo e instalación

Qué comprar, cómo montarlo y cómo dejar Chrome para que arranque solo y nunca le pregunte nada a un cliente.

## Equipo

| Pieza | Qué pedir | Por qué |
|---|---|---|
| Pantalla | Táctil, vertical (9:16), brillo alto y mate | La interfaz está hecha solo para vertical. Junto a una ventana, el brillo decide si se lee. |
| Computadora | PC pequeña con gráficos integrados recientes, 8 GB de RAM o más, sin ventilador expuesto al polvo | Lucía se dibuja en tiempo real, con fotos o en 3D, y luego hay videollamada. Pruebe el equipo exacto antes de comprar varios. |
| Cámara | 1080p, horizontal normal, a la altura de los ojos y apuntando hacia adentro del local | La llamada usa la franja vertical del centro (unos 608 × 1080). Más resolución hoy no mejora nada; más luz sí. |
| Micrófono | Direccional o arreglo de micrófonos con cancelación de eco propia | Es lo que más se nota en una oficina con ruido. |
| Parlante | Uno, de frente al cliente y lejos del micrófono | Menos eco. |
| Red | **Cable**, no wifi | La llamada usa hasta 3.5 Mbps en cada sentido. Pida al menos 5 de subida y 5 de bajada reales, reservados para el tótem. |
| Respaldo de energía | UPS para computadora, router y terminal | Un corte con la tarjeta puesta deja un cobro incierto. |
| Terminal de tarjetas | La que homologue el banco **para uso desatendido**, PCI PTS 6.x o 7.x | Ver [qué pedir al banco](../tools/pinpad-bridge/README.md#qué-pedir-al-banco). No la compre antes de esa respuesta. |

Pregunte primero al banco qué sistema operativo exige su terminal: los productos integrados que encontramos en Honduras son programas de Windows. Eso puede decidir la computadora.

## Medidas

Honduras no tiene, que sepamos, una norma para quioscos (no se investigó a fondo). Estas medidas vienen de la norma de Estados Unidos ([ADA 2010](https://www.ada.gov/law-and-regs/design-standards/2010-stds/)) y la europea ([EN 301 549](https://www.etsi.org/deliver/etsi_en/301500_301599/301549/03.02.01_60/en_301549v030201p.pdf)), y son buena guía.

| Qué | Medida |
|---|---|
| Todo lo que se toca, incluida la terminal | Entre 380 y 1120 mm del piso; 1220 mm es el máximo absoluto |
| Lo esencial se lee desde | Ojos a 1015 mm del piso (persona sentada) |
| Espacio libre enfrente | 760 × 1220 mm, sin gradas ni muebles |
| Fuerza para tocar o insertar | 22 N como máximo, con una mano y sin girar la muñeca |
| Botones | 20 mm o más, con 6 mm entre ellos |

En una pantalla vertical alta, lo que quede arriba de 1220 mm está fuera del alcance de alguien en silla de ruedas. Por eso la interfaz deja arriba a la persona o a Lucía, y los botones abajo. **Monte la pantalla para que su franja de botones caiga entre 380 y 1120 mm.**

Tamaño de letra: altura de una mayúscula según la distancia (regla de 0.7°).

| Distancia | Mínimo | Para qué |
|---|---|---|
| 0.6 m | 7.3 mm | Texto normal. Apunte a 8 mm. |
| 0.7 m | 8.6 mm | Botones y montos. Apunte a 12 mm. |
| 1 m | 12.2 mm | Subtítulos |
| 2 m | 24.4 mm | La invitación a acercarse. Apunte a 25 mm. |

La interfaz escala con el ancho de la pantalla, así que mida con una regla en el equipo real: lo que alcanza en 32 pulgadas puede no alcanzar en 24.

## Sonido y eco

- Pruebe con el volumen final, una persona a 60 cm y la puerta abierta. Es lo primero que falla y lo último que se prueba.
- Chrome cancela el eco de la llamada. En Windows y macOS suele poder cancelar también el resto del sonido del equipo; en Linux probamos la versión 159 y no lo ofrece. Un micrófono con cancelación propia evita depender de eso.
- Lucía no escucha mientras habla, así que no se contesta sola. Quien la interrumpe debe tocar la pantalla.
- Desactive los "efectos" y "mejoras" de sonido del sistema: pelean con los del navegador.

## Vincular el tótem

1. En `/asesor/`, un supervisor toca *Agregar un tótem*: el primero, en la misma pantalla de espera; los demás, en *Administrar → Tótems*. Sale un código de 8 caracteres que sirve una vez y dura 15 minutos.
2. En el tótem, abra `https://totem.su-dominio.hn/totem/`, escriba el código y toque *Encender*.
3. Llame desde otra computadora con sesión en `/asesor/` y compruebe video, sonido en los dos sentidos y un cobro simulado.

**Con lector de tarjetas de verdad:** en el tótem, el botón de ajustes de arriba a la derecha (en la pantalla de *Encender*, o abriendo `/totem/?ajustes`) pide el puerto y la clave que muestra el [puente](../tools/pinpad-bridge/README.md) y dice ahí mismo si contestó o qué falta.

**Un teléfono o una tableta como tótem de prueba:** `/demo/` en un teléfono es el tótem y nada más: pide la cámara y el micrófono al empezar, y quien contesta si se pide una persona es un asesor simulado. Un teléfono baja el sonido mientras el micrófono está abierto, así que Lucía y usted hablan por turnos. Se oye aunque el iPhone esté en silencio, si tiene volumen. Abierta desde su ícono, un iPhone vuelve a preguntar por la cámara y el micrófono cada vez. Para uno de verdad, abra `/totem/` en el teléfono y vincúlelo como arriba. En iPhone, *Compartir → Agregar a inicio* lo abre sin las barras de Safari; vincúlelo ya abierto desde ahí, porque Safari y el ícono no comparten lo guardado.

En un equipo sin tarjeta de video, `?avatar=fijo` deja un retrato quieto de la Lucía en 3D. Sirve para probar; para atender, consiga un equipo que mueva a Lucía con soltura.

Cambiar de computadora es lo mismo: código nuevo. En cuanto se usa, el equipo anterior queda fuera. No se puede cambiar con un cobro en marcha.

## Chrome en modo quiosco

La dirección del tótem ya vinculado lleva `?auto`: así se enciende solo después de un corte de luz.

```bash
google-chrome --kiosk --no-first-run --no-default-browser-check \
  --autoplay-policy=no-user-gesture-required \
  --user-data-dir=/home/totem/chrome \
  "https://totem.su-dominio.hn/totem/?auto"
```

En Windows es igual con `chrome.exe`, en un acceso directo dentro de la carpeta Inicio del usuario del quiosco. Use siempre el mismo `--user-data-dir`: ahí vive la vinculación.

Si no puede poner políticas, agregue `--auto-accept-camera-and-microphone-capture`. **Nunca** junto con `--use-fake-ui-for-media-stream`: Chrome no abre.

### Políticas de Chrome

Son la forma correcta de dar permisos en un quiosco. Sin ellas, la pregunta de permiso puede aparecerle a un cliente, y él puede decir que no.

Linux: `/etc/opt/chrome/policies/managed/ventanilla.json`

```json
{
  "VideoCaptureAllowedUrls": ["https://totem.su-dominio.hn"],
  "AudioCaptureAllowedUrls": ["https://totem.su-dominio.hn"],
  "AutoplayAllowlist": ["https://totem.su-dominio.hn"],
  "LoopbackNetworkAllowedForUrls": ["https://totem.su-dominio.hn"],
  "URLBlocklist": ["*"],
  "URLAllowlist": ["https://totem.su-dominio.hn"],
  "PasswordManagerEnabled": false,
  "TranslateEnabled": false,
  "DefaultNotificationsSetting": 2,
  "BrowserSignin": 0
}
```

Windows: las mismas, en el registro, bajo `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome`. Las que son listas van como subclave con valores numerados:

```reg
Windows Registry Editor Version 5.00

[HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Google\Chrome\VideoCaptureAllowedUrls]
"1"="https://totem.su-dominio.hn"
```

| Política | Para qué |
|---|---|
| `VideoCaptureAllowedUrls`, `AudioCaptureAllowedUrls` | Cámara y micrófono sin preguntar. No aceptan `*`. |
| `AutoplayAllowlist` | Lucía puede hablar sin que nadie haya tocado antes. |
| `LoopbackNetworkAllowedForUrls` | Hablar con el puente del pinpad. Chrome 146 o más nuevo. |
| `URLBlocklist`, `URLAllowlist` | No se puede navegar a ningún otro sitio. |

Compruébelas en `chrome://policy` antes de poner la lista de bloqueo, que también tapa esa página. Al final, cuando ya no necesite F12, agregue `"DeveloperToolsAvailability": 2`.

Probado con Chrome 159 en Linux: todas quedan activas, la cámara, el micrófono y el puente se conceden sin preguntar, y otros sitios no abren. **Sin probar:** Windows, macOS y una ventana `--kiosk` en un equipo real.

**Use un dominio propio.** Los permisos se dan por origen. En `usuario.github.io`, todos los proyectos de esa cuenta comparten origen: lo que le permita al tótem se lo permite a todos.

## El sistema operativo

- Usuario propio para el quiosco, sin permisos de administrador y con inicio de sesión automático.
- Pantalla y disco sin suspensión. La página pide mantener la pantalla encendida, pero el sistema puede ignorarla.
- Actualizaciones de madrugada, con reinicio. Chrome debe seguir actualizándose: es la pared entre el tótem e internet.
- Sin notificaciones, sin teclado en pantalla, sin gestos de borde.
- Disco cifrado: la vinculación y `puente.json` están ahí. Si roban el equipo, quite el tótem en *Administrar → Tótems*: queda fuera en el acto. Si le avisa que hay un cobro en curso, toque *Quitarlo de todos modos*.
- Puertos USB que no se usen, tapados.

## Antes de abrir al público

- [ ] Desconectar la red en plena llamada: el tótem avisa y se recupera al volver.
- [ ] Cortar la energía: vuelve solo a la pantalla de reposo, sin que nadie toque nada.
- [ ] Usarlo desde una silla: todo se alcanza y se lee.
- [ ] La cámara no ve el teclado de la terminal.
- [ ] El aviso de [privacidad](privacidad.md#avisos-para-el-tótem) está a la vista.
- [ ] Un teléfono escrito en el mueble, por si todo falla.
- [ ] Con pinpad real: cobrar, rechazar, cancelar, y **desconectar la terminal con la tarjeta puesta**.
