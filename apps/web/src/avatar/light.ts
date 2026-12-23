/**
 * Luz de la ventanilla: un entorno pequeño para los reflejos (se genera, no se
 * descarga) y tres luces que cambian con la hora: principal, contraluz y una
 * lámpara cálida que toma el relevo de noche.
 */
import {
  BackSide,
  BoxGeometry,
  Color,
  DirectionalLight,
  type Material,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PCFShadowMap,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import type { SharedUniforms } from './materials.ts';

interface HourKey {
  h: number;
  /** Principal: color, intensidad, azimut y altura en grados (azimut + = derecha de la pantalla). */
  key: [string, number, number, number];
  /** Ambiente: tinte e intensidad. */
  env: [string, number];
  rim: [string, number];
  lamp: [string, number];
  exposure: number;
}

/**
 * Horas clave. Entre una y otra se interpola en lineal; el día es circular.
 * De noche baja el ambiente pero la lámpara mantiene la cara legible.
 */
const HOURS: HourKey[] = [
  { h: 0, key: ['#b7c4ee', 0.95, -38, 34], env: ['#a3aed4', 0.6], rim: ['#86a4ff', 2.6], lamp: ['#ffc48c', 4.0], exposure: 1.08 },
  { h: 4.8, key: ['#b7c4ee', 0.95, -38, 34], env: ['#a3aed4', 0.6], rim: ['#86a4ff', 2.6], lamp: ['#ffc48c', 4.0], exposure: 1.08 },
  { h: 6.4, key: ['#ffcb92', 3.1, -46, 22], env: ['#f3dccb', 0.78], rim: ['#ffd9b0', 2.1], lamp: ['#ffc48c', 1.1], exposure: 1.0 },
  { h: 8.5, key: ['#ffdfb8', 2.7, -40, 32], env: ['#f3ebe2', 0.78], rim: ['#dfeaff', 1.5], lamp: ['#ffc995', 0.25], exposure: 0.98 },
  { h: 12.5, key: ['#fff3e2', 2.75, -30, 46], env: ['#f1f4fb', 0.86], rim: ['#e3eeff', 1.4], lamp: ['#ffc995', 0.15], exposure: 0.96 },
  { h: 15.5, key: ['#ffe9cc', 2.7, -36, 36], env: ['#f4efe8', 0.8], rim: ['#dfeaff', 1.5], lamp: ['#ffc995', 0.25], exposure: 0.98 },
  { h: 17.8, key: ['#ffbb88', 3.2, -48, 20], env: ['#f0cfc8', 0.8], rim: ['#ffb9a8', 2.4], lamp: ['#ffc48c', 1.3], exposure: 1.02 },
  { h: 19.2, key: ['#d9b6d6', 1.6, -40, 28], env: ['#bba9cf', 0.66], rim: ['#c2a4ff', 2.4], lamp: ['#ffc088', 3.4], exposure: 1.07 },
  { h: 21, key: ['#b7c4ee', 0.95, -38, 34], env: ['#a3aed4', 0.6], rim: ['#86a4ff', 2.6], lamp: ['#ffc48c', 4.0], exposure: 1.08 },
];

interface LightState {
  keyColor: Color;
  keyPower: number;
  az: number;
  el: number;
  env: Color;
  rimColor: Color;
  rimPower: number;
  lampColor: Color;
  lampPower: number;
  exposure: number;
}

export function lightAt(hour: number): LightState {
  const h = ((hour % 24) + 24) % 24;
  let i = HOURS.length - 1;
  for (let k = 0; k < HOURS.length; k++) if ((HOURS[k]?.h ?? 0) <= h) i = k;
  const a = HOURS[i] as HourKey;
  const b = HOURS[(i + 1) % HOURS.length] as HourKey;
  const span = (b.h - a.h + 24) % 24 || 24;
  const x = Math.min(1, Math.max(0, (h - a.h) / span));
  const t = x * x * (3 - 2 * x);
  const mix = (p: number, q: number) => p + (q - p) * t;
  const col = (p: string, q: string) => new Color(p).lerp(new Color(q), t);
  return {
    keyColor: col(a.key[0], b.key[0]),
    keyPower: mix(a.key[1], b.key[1]),
    az: mix(a.key[2], b.key[2]),
    el: mix(a.key[3], b.key[3]),
    env: col(a.env[0], b.env[0]).multiplyScalar(mix(a.env[1], b.env[1])),
    rimColor: col(a.rim[0], b.rim[0]),
    rimPower: mix(a.rim[1], b.rim[1]),
    lampColor: col(a.lamp[0], b.lamp[0]),
    lampPower: mix(a.lamp[1], b.lamp[1]),
    exposure: mix(a.exposure, b.exposure),
  };
}

/** Oficina abstracta: techo claro, piso tibio y dos ventanales que se reflejan en los ojos. */
function environmentScene(): { scene: Scene; dispose(): void } {
  const scene = new Scene();
  const mats: Material[] = [];
  const dome = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vec3 d = normalize( vDir );
        float up = d.y * 0.5 + 0.5;
        vec3 floorC = vec3( 0.34, 0.285, 0.235 );
        vec3 wallC = vec3( 0.52, 0.52, 0.53 );
        vec3 ceilC = vec3( 0.92, 0.95, 1.0 );
        vec3 c = mix( floorC, wallC, smoothstep( 0.18, 0.52, up ) );
        c = mix( c, ceilC, smoothstep( 0.55, 0.95, up ) );
        // Un poco menos de luz por detrás: da volumen a los lados de la cara.
        c *= mix( 0.62, 1.08, smoothstep( -0.8, 0.8, d.z ) );
        gl_FragColor = vec4( c, 1.0 );
      }`,
  });
  mats.push(dome);
  const sphere = new SphereGeometry(20, 32, 20);
  scene.add(new Mesh(sphere, dome));
  const box = new BoxGeometry(1, 1, 1);
  const panel = (color: string, power: number, pos: [number, number, number], size: [number, number]) => {
    const m = new MeshBasicMaterial({ color: new Color(color).multiplyScalar(power) });
    mats.push(m);
    const mesh = new Mesh(box, m);
    mesh.position.set(...pos);
    mesh.scale.set(size[0], size[1], 0.1);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  };
  // Ventanal principal arriba a la izquierda, relleno a la derecha y tira trasera.
  panel('#fff4e4', 8, [-5.2, 4.2, 7.2], [3.4, 4.2]);
  panel('#eef4ff', 3.2, [6.8, 2.2, 5.4], [2.2, 4.6]);
  panel('#e8f0ff', 5, [5.5, 4.5, -7], [2.2, 5]);
  panel('#fff0dc', 3, [-7, 3, -5.5], [1.6, 5]);
  return {
    scene,
    dispose() {
      sphere.dispose();
      box.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

export class Lighting {
  readonly group = new Object3D();
  private readonly key = new DirectionalLight('#ffffff', 1);
  private readonly rim = new DirectionalLight('#ffffff', 1);
  private readonly lamp = new DirectionalLight('#ffffff', 1);
  private envTarget: WebGLRenderTarget | null = null;
  private hour = 10;
  private shown = 10;
  private readonly focus = new Vector3(0, 1.55, 0);

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
    private readonly shared: SharedUniforms,
  ) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    for (const l of [this.key, this.rim, this.lamp]) {
      this.group.add(l, l.target);
      l.target.position.copy(this.focus);
    }
    const s = this.key.shadow;
    this.key.castShadow = true;
    s.mapSize.set(1536, 1536);
    s.camera.left = -0.42;
    s.camera.right = 0.42;
    s.camera.top = 0.34;
    s.camera.bottom = -0.55;
    s.camera.near = 0.5;
    s.camera.far = 4;
    s.bias = -0.0006;
    s.normalBias = 0.004;
    s.radius = 5;
    this.rim.position.set(0.95, 2.35, -1.5);
    this.lamp.position.set(1.5, 1.85, 1.25);
    scene.add(this.group);
    this.buildEnvironment();
    this.apply(lightAt(this.hour));
  }

  /** También se llama al recuperar el contexto WebGL: la textura se pierde con él. */
  buildEnvironment(): void {
    this.envTarget?.dispose();
    const pmrem = new PMREMGenerator(this.renderer);
    const env = environmentScene();
    this.envTarget = pmrem.fromScene(env.scene, 0.02);
    env.dispose();
    pmrem.dispose();
    this.scene.environment = this.envTarget.texture;
  }

  setHour(hour: number, immediate = false): void {
    this.hour = ((hour % 24) + 24) % 24;
    if (immediate) {
      this.shown = this.hour;
      this.apply(lightAt(this.shown));
    }
  }

  update(dt: number): void {
    let d = this.hour - this.shown;
    if (Math.abs(d) < 1e-4) return;
    // Por el camino corto del reloj.
    if (d > 12) d -= 24;
    if (d < -12) d += 24;
    const step = d * (1 - Math.exp(-dt / 0.9));
    this.shown = Math.abs(d) < 0.002 ? this.hour : (this.shown + step + 24) % 24;
    this.apply(lightAt(this.shown));
  }

  private apply(s: LightState): void {
    const az = (s.az * Math.PI) / 180;
    const el = (s.el * Math.PI) / 180;
    this.key.position
      .set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el))
      .multiplyScalar(2)
      .add(this.focus);
    this.key.color.copy(s.keyColor);
    this.key.intensity = s.keyPower;
    this.rim.color.copy(s.rimColor);
    this.rim.intensity = s.rimPower;
    this.lamp.color.copy(s.lampColor);
    this.lamp.intensity = s.lampPower;
    this.shared.uEnvTint.value.copy(s.env);
    this.renderer.toneMappingExposure = s.exposure;
  }

  dispose(): void {
    this.envTarget?.dispose();
    this.key.shadow.dispose();
    for (const l of [this.key, this.rim, this.lamp]) l.dispose();
    this.group.removeFromParent();
  }
}
