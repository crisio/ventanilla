import { render } from 'preact';
import '../styles/base.css';
import './portada.css';
import { API_URL, page } from '../lib/config.ts';
import { Wordmark } from '../ui/logo.tsx';
import { Calculadora } from './calculadora.tsx';
import { Calle } from './dibujo/calle.tsx';
import { Escena, Turno } from './dibujo/escena.tsx';
import { Alero, Cerros } from './dibujo/fachada.tsx';
import { Bloques, Borde, Camino, Postigos, Rodillo } from './dibujo/obra.tsx';

const DEMO = page('demo/').replace(/\?.*$/, '');
/** Desde aquí siempre se abre la demostración, aunque el sitio tenga servidor. */
const local = (path: string): string => `${page(path).replace(/\?.*$/, '')}?demo`;

function Portada() {
  return (
    <>
      <a class="saltar" href="#visita">Saltar al contenido</a>
      <header class="hero">
        <div class="cielo">
          <Cerros altura={0.6} sol={760} />
          <nav aria-label="Principal">
            <a class="marca" href="#inicio" aria-label="Ventanilla, inicio"><Wordmark size={34} /></a>
            <ul>
              <li><a href="#visita">Cómo funciona</a></li>
              <li><a href="#costos">Costos</a></li>
              <li><a href="#avance">Qué es real</a></li>
              <li><a href="#confianza">Seguridad</a></li>
            </ul>
          </nav>
        </div>
        <Alero class="alero" />
        <div class="pared" id="inicio">
          <div class="rotulo">
            <h1><span>La oficina</span> <span>está sola.</span> <span>La ventanilla,</span> <span>no.</span></h1>
            <p class="entrada">Su cliente habla por video con una persona de su equipo, paga con tarjeta y se va con el internet de vuelta.</p>
            <div class="acciones">
              <a class="boton" href={DEMO}>Ver la demostración</a>
              <p>O abra cada pantalla aparte: <a href={local('totem/')} target="_blank" rel="noopener">el tótem</a> y <a href={local('asesor/')} target="_blank" rel="noopener">la consola del asesor</a>.</p>
            </div>
          </div>
          <Escena class="escena" />
        </div>
      </header>

      <main>
        <section id="visita" class="visita" aria-labelledby="t-visita">
          <div class="ancho">
            <h2 id="t-visita">Don Ramón vino a pagar y no hay nadie en la oficina</h2>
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
            <div class="cielo"><Cerros vista="izquierda" sol={240} /></div>
            <Alero class="alero" />
            <div class="cuerpo">
              <div>
                <h2>De día, una persona</h2>
                <p>Un solo equipo atiende todas las oficinas desde donde esté. Contesta quien esté libre. Si todos están ocupados, el cliente guarda su lugar y Lucía lo acompaña.</p>
              </div>
              <Turno />
            </div>
          </div>
          <div class="turno noche">
            <div class="cielo"><Cerros vista="derecha" noche /></div>
            <Alero class="alero" sombra="#070f2b" tono={['#5a2b3f', '#43203a', '#2c1530']} />
            <div class="cuerpo">
              <Turno noche />
              <div>
                <h2>De noche, Lucía</h2>
                <p>Cuando el equipo ya se fue, ella busca la cuenta, cobra y reactiva el servicio. Siempre dice que es una asistente virtual. Si hace falta una persona, anota el número para que le llamen.</p>
              </div>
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

        <section id="avance" class="avance" aria-labelledby="t-avance">
          <div class="pintado">
            <div class="dentro">
              <h2 id="t-avance">Lo que ya funciona</h2>
              <ul>
                <li><b>La videollamada</b> entre el tótem y el asesor, con imagen y sonido.</li>
                <li><b>La cámara</b> que nota cuando alguien se para enfrente.</li>
                <li><b>Lucía</b>, que saluda, escucha, busca la cuenta y cobra.</li>
                <li><b>La fila, los montos y los cobros</b>, con las mismas reglas que llevaría en sus oficinas.</li>
                <li><b>El recibo</b>, que se abre en el teléfono con un código QR.</li>
              </ul>
            </div>
            <Borde class="borde" color="#1f3fa8" />
          </div>
          <div class="gris">
            <Bloques class="bloques" />
            <Rodillo class="rodillo" color="#1f3fa8" />
            <div class="dentro">
              <h2>Lo que sigue en obra gris</h2>
              <ul>
                <li><b>El lector de tarjetas</b> es simulado: no mueve dinero. Falta conectar el de su banco.</li>
                <li><b>Los clientes y las facturas</b> son inventados. Falta conectar su sistema de cobros.</li>
                <li><b>La reactivación</b> cambia la cuenta de prueba, no un servicio de verdad.</li>
                <li><b>Fibra del Valle</b>, la empresa del ejemplo, no existe.</li>
              </ul>
            </div>
          </div>
        </section>

        <section id="confianza" class="confianza" aria-labelledby="t-confianza">
          <div class="ancho">
            <div class="lado">
              <h2 id="t-confianza">Lo que la gente pregunta antes de confiar</h2>
              <Postigos class="postigos" />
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
        <div class="cielo"><Cerros noche /></div>
        <div class="pie">
          <div class="ancho">
            <div>
              <h2>Pruébelo ahora mismo</h2>
              <p>Se abren el tótem y la consola del asesor en este navegador. No hay que instalar nada.</p>
            </div>
            <a class="boton" href={DEMO}>Ver la demostración</a>
          </div>
          <div class="ancho base">
            <Wordmark size={26} tone="claro" />
            <p>Prototipo. La empresa, los clientes y los cobros de la demostración son ficticios.</p>
            <p class="enlaces">
              <a href={local('totem/')} target="_blank" rel="noopener">Tótem de prueba</a>
              <a href={local('asesor/')} target="_blank" rel="noopener">Consola de prueba</a>
              {API_URL !== '' && <><a href={page('asesor/')}>Entrar como asesor</a> <a href={page('totem/')}>Vincular un tótem</a></>}
            </p>
          </div>
        </div>
      </footer>
    </>
  );
}

render(<Portada />, document.getElementById('app')!);
