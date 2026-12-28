import { render } from 'preact';
import { useState } from 'preact/hooks';
import '../styles/base.css';
import './portada.css';
import { API_URL, page } from '../lib/config.ts';
import { Check } from '../ui/icons.tsx';
import { Logo, Wordmark } from '../ui/logo.tsx';
import { Calculadora } from './calculadora.tsx';
import { Calle } from './dibujo/calle.tsx';
import { Turno } from './dibujo/escena.tsx';
import { Hilos } from './dibujo/hilos.tsx';
import { Camino, Conector, SobreElHombro } from './dibujo/obra.tsx';
import { Totem } from './dibujo/totem.tsx';

const DEMO = page('demo/').replace(/\?.*$/, '');
/** Desde aquí siempre se abre la demostración, aunque el sitio tenga servidor. */
const local = (path: string): string => `${page(path).replace(/\?.*$/, '')}?demo`;

const SECTIONS = [['#visita', 'Cómo funciona'], ['#costos', 'Costos'], ['#avance', 'Qué es real'], ['#confianza', 'Seguridad']] as const;

function Barra() {
  const [open, setOpen] = useState(false);
  return (
    <div class="barra" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <a class="marca" href="#inicio" aria-label="ASI Ventanilla, inicio"><Wordmark alto={38} /></a>
      <button class="menu" type="button" aria-expanded={open} aria-controls="secciones" onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d={open ? 'M5 5l14 14M19 5 5 19' : 'M3 6h18M3 12h18M3 18h12'} /></svg>
        Menú
      </button>
      <nav id="secciones" aria-label="Principal" data-abierto={open}>
        <ul>
          {SECTIONS.map(([href, label]) => <li key={href}><a href={href} onClick={() => setOpen(false)}>{label}</a></li>)}
        </ul>
      </nav>
    </div>
  );
}

const Flecha = () => <svg class="flecha" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" /></svg>;

function Portada() {
  return (
    <>
      <a class="saltar" href="#inicio">Saltar al contenido</a>
      <p class="aviso"><span><b>Prototipo.</b> Clientes y cobros simulados.</span> <span>El sitio oficial es <a href="https://asi.hn" rel="noopener">asi.hn</a></span></p>
      <header class="cabeza"><Barra /></header>

      <main>
        <section class="hero" id="inicio" aria-labelledby="t-inicio">
          <Hilos class="hilos-hero" box={[1440, 800]} curve={[[1500, 40], [1120, 260], [760, 560], [-60, 700]]} spread={[190, 120]} count={22} />
          <div class="hero-dentro">
            <div class="rotulo">
              <h1 id="t-inicio"><span>La oficina</span> <span>está sola.</span> <span class="amarillo">La ventanilla, no.</span></h1>
              <p class="entrada">Su cliente habla por video con una persona de su equipo, paga con tarjeta y se va con el internet de vuelta.</p>
              <div class="acciones">
                <a class="boton" href={DEMO}>Ver la demostración <Flecha /></a>
                <p>O abra cada pantalla aparte: <a href={local('totem/')} target="_blank" rel="noopener">el{'\u00a0'}tótem</a>, <a href={local('asesor/')} target="_blank" rel="noopener">la consola del asesor</a> o <a href={local('pagar/')}>la{'\u00a0'}app para pagar desde el teléfono</a>.</p>
              </div>
            </div>
            <div class="vitrina">
              <Totem href={local('totem/')} />
              <div class="ficha">
                <span class="ficha-visto"><Check size="100%" /></span>
                <p><span>Pago aprobado</span> <b class="cifra">L 999.99</b> <em>Internet activo</em></p>
              </div>
            </div>
          </div>
        </section>

        <section id="visita" class="visita" aria-labelledby="t-visita">
          <div class="ancho">
            <h2 id="t-visita">Don Ramón vino a pagar <span class="azul">y no hay nadie en la oficina</span></h2>
            <p class="bajada">Así va su visita, de principio a fin.</p>
          </div>
          <div class="calle" tabIndex={0} role="region" aria-label="La visita en cinco momentos">
            <div class="cuadra">
              <Calle />
              <ol>
                <li><h3>Llega</h3><p>La cámara nota que hay alguien y Lucía, la asistente virtual, lo saluda. No tiene que tocar nada.</p></li>
                <li><h3>Pide una persona</h3><p>Lo dice en voz alta o toca el botón. El asesor que esté libre recibe el aviso, con lo que don Ramón ya contó.</p></li>
                <li><h3>La persona aparece</h3><p>De tamaño natural y de frente. Encuentra la cuenta con el código de cliente.</p></li>
                <li><h3>Paga ahí mismo</h3><p>El asesor enciende el lector de ese tótem por el monto exacto de la factura. Don Ramón acerca su tarjeta.</p></li>
                <li><h3>El internet vuelve</h3><p>Al aprobarse el pago, el servicio se reactiva solo. Se lleva el recibo en el teléfono.</p></li>
              </ol>
            </div>
          </div>
        </section>

        <section class="turnos" aria-label="De día y de noche">
          <div class="turno dia">
            <div>
              <h2>De día, <span>una persona</span></h2>
              <p>Un solo equipo atiende todas las oficinas desde donde esté. Contesta quien esté libre. Si todos están ocupados, el cliente guarda su lugar y Lucía lo acompaña.</p>
            </div>
            <Turno />
          </div>
          <div class="turno noche">
            <Turno night />
            <div>
              <h2>De noche, <span>Lucía</span></h2>
              <p>Cuando el equipo ya se fue, ella busca la cuenta, cobra y reactiva el servicio. Siempre dice que es una asistente virtual. Si hace falta una persona, anota el número para que le llamen.</p>
            </div>
          </div>
        </section>

        <section id="costos" class="costos" aria-labelledby="t-costos">
          <div class="ancho">
            <h2 id="t-costos">¿Cuánto le cuesta hoy mandar a alguien?</h2>
            <Calculadora />
            <p class="letra">La cuenta no incluye el salario de quien viaja ni el trabajo que deja pendiente en su oficina. Y con Ventanilla no desaparecen todos los viajes: instalar, limpiar y reparar el equipo sigue siendo tarea de alguien.</p>
          </div>
          <Camino class="camino" />
        </section>

        <section id="avance" class="avance ancho" aria-labelledby="t-avance">
          <div class="listo">
            <h2 id="t-avance">Lo que <span>ya funciona</span></h2>
            <ul>
              <li><b>La videollamada</b> entre el tótem y el asesor, con imagen y sonido.</li>
              <li><b>La cámara</b> que nota cuando alguien se para enfrente.</li>
              <li><b>Lucía</b>, que saluda, escucha, busca la cuenta y cobra.</li>
              <li><b>La fila, los montos y los cobros</b>, con las mismas reglas que llevaría en sus oficinas.</li>
              <li><b>El recibo</b>, que se abre en el teléfono con un código QR.</li>
            </ul>
          </div>
          <Conector class="conector" />
          <div class="falta">
            <h2>Lo que sigue <span>en obra</span></h2>
            <ul>
              <li><b>Los sistemas de ASI</b> todavía no están conectados: ni el de cobros ni el que activa el servicio.</li>
              <li><b>El lector de tarjetas</b> es simulado: no mueve dinero. Falta conectar el de su banco.</li>
              <li><b>Los clientes y las facturas</b> son inventados. Los planes, los precios y las oficinas son los publicados en asi.hn.</li>
              <li><b>La reactivación</b> cambia la cuenta de prueba, no un servicio de verdad.</li>
            </ul>
          </div>
        </section>

        <section id="confianza" class="confianza" aria-labelledby="t-confianza">
          <div class="ancho">
            <div class="lado">
              <h2 id="t-confianza">Lo que la gente pregunta <span class="amarillo">antes de confiar</span></h2>
              <figure>
                <SobreElHombro />
                <figcaption>Lo que alcanza a leer quien está detrás en la fila.</figcaption>
              </figure>
            </div>
            <dl>
              <div><dt>¿Me están grabando?</dt><dd>No. De la videollamada no se guarda ni la imagen ni el sonido.</dd></div>
              <div><dt>¿Quién ve la cámara cuando no hay llamada?</dt><dd>Nadie. El mismo tótem revisa si hay una persona enfrente, y esa imagen no sale del equipo.</dd></div>
              <div><dt>¿Qué pasa con los datos de mi tarjeta?</dt><dd>Se quedan en el lector del banco. Ventanilla solo sabe si el pago pasó y los últimos cuatro números.</dd></div>
              <div><dt>¿Me pueden cobrar de más?</dt><dd>El monto sale de la factura. El asesor no lo escribe ni lo puede cambiar.</dd></div>
              <div><dt>¿Alguien puede meterse en la llamada?</dt><dd>El video va cifrado y directo entre los dos equipos. Si la red no lo permite, pasa por un repetidor que tampoco puede verlo.</dd></div>
              <div><dt>¿Qué alcanza a leer el que está detrás?</dt><dd>El primer nombre, la inicial del apellido y el monto. Ni el teléfono ni la dirección salen en esa pantalla.</dd></div>
            </dl>
          </div>
        </section>
      </main>

      <footer>
        <div class="ancho">
          <div class="cierre">
            <Hilos box={[1240, 300]} curve={[[-40, 250], [420, 330], [760, 40], [1300, 90]]} spread={[60, 110]} count={14} />
            <div>
              <h2>Pruébelo <span class="amarillo">ahora mismo</span></h2>
              <p>Se abren el tótem y la consola del asesor en este navegador. No hay que instalar nada.</p>
            </div>
            <a class="boton" href={DEMO}>Ver la demostración <Flecha /></a>
          </div>
          <div class="base">
            <Logo alto={64} tone="claro" />
            <div>
              <p class="base-aviso"><b>Esto es un prototipo, no el sitio oficial de ASI Network.</b> Los clientes y los cobros son inventados y nadie le va a cobrar nada aquí. Para contratar, pagar o pedir ayuda, vaya a <a href="https://asi.hn" rel="noopener">asi.hn</a>.</p>
              <ul class="enlaces">
                <li><a href={local('totem/')} target="_blank" rel="noopener">Tótem de prueba</a></li>
                <li><a href={local('asesor/')} target="_blank" rel="noopener">Consola de prueba</a></li>
                <li><a href={local('pagar/')}>App de pagos de prueba</a></li>
                {API_URL !== '' && <><li><a href={page('asesor/')}>Entrar como asesor</a></li><li><a href={page('totem/')}>Vincular un tótem</a></li><li><a href={page('pagar/')}>App del cliente</a></li></>}
              </ul>
            </div>
          </div>
        </div>
      </footer>
    </>
  );
}

render(<Portada />, document.getElementById('app')!);
