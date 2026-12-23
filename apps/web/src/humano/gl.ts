/**
 * El dibujo, en WebGL 2 y sin bibliotecas: la toma, la unión entre dos tomas con las
 * cabezas alineadas, y encima la boca. Todo se calcula en píxeles del video.
 */
import type { Affine, Box, HumanMouth, HumanPack } from '@ventanilla/core';
import { compose, headAt, invert, mix } from './affine.ts';

/** Un cuadro ya subido a la tarjeta gráfica y dónde está la cabeza en él. */
export interface Plate {
  texture: WebGLTexture;
  head: readonly number[];
  /** Segundo exacto del cuadro que tiene la textura. */
  time: number;
  /** Por cuánto multiplicar cada color para que se vea como el retrato. */
  gain: readonly number[];
}

export interface Picture {
  now: Plate;
  /** Lo que se está yendo, durante una unión. */
  before: Plate | null;
  /** Cuánto se ha acercado la cabeza a la de `now`: 0–1. */
  join: number;
  /** Cuánto se ve ya de `now`: 0–1. */
  blend: number;
  mouth: { from: number; to: number; mix: number; alpha: number } | null;
  /** Qué rectángulo del video llena la pantalla: izquierda, arriba, ancho, alto. */
  view: Box;
  /** Cuánto se corre la cabeza por seguir a la persona, en píxeles. */
  lean: readonly [number, number];
  /** Tinte de la luz sobre la cara y en las orillas. */
  near: readonly number[];
  far: readonly number[];
}

const RING = 32;

const COMMON = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2D uNow, uBefore;
uniform float uJoin;
uniform vec2 uSize;
uniform vec4 uFace;
uniform vec3 uHeadNow[2], uHeadBefore[2];
uniform vec3 uNear, uFar, uGainNow, uGainBefore;
vec2 go(vec3 m[2], vec2 p) { return vec2(dot(m[0], vec3(p, 1.0)), dot(m[1], vec3(p, 1.0))); }
vec3 light(vec3 c, vec2 p) {
  vec2 d = (p - uFace.xy) / (uFace.zw * 3.2);
  return c * mix(uFar, uNear, exp(-dot(d, d)));
}
/** p: el cuadro. q: el mismo punto en el retrato. w: cuánto obedece a la cabeza. */
vec3 plate(vec2 p, vec2 q, float w) {
  vec3 c = textureLod(uNow, mix(p, go(uHeadNow, q), w) / uSize, 0.0).rgb * uGainNow;
  if (uJoin < 1.0) c = mix(textureLod(uBefore, mix(p, go(uHeadBefore, q), w) / uSize, 0.0).rgb * uGainBefore, c, uJoin);
  return c;
}
`;

const SCREEN_VS = /* glsl */ `#version 300 es
uniform vec4 uView;
out vec2 vAt;
void main() {
  vec2 t = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0;
  vAt = uView.xy + t * uView.zw;
  gl_Position = vec4(t.x * 2.0 - 1.0, 1.0 - t.y * 2.0, 0.0, 1.0);
}`;

const SCREEN_FS = COMMON + /* glsl */ `
uniform vec3 uBack[2];
uniform vec2 uReach;
in vec2 vAt;
out vec4 color;
void main() {
  // Lejos de la cabeza no se mueve nada: la pared se queda quieta aunque la cara se acomode.
  vec2 q = go(uBack, vAt);
  float w = 1.0 - smoothstep(uReach.x, uReach.y, length((q - uFace.xy) / uFace.zw));
  color = vec4(light(plate(vAt, q, w), vAt), 1.0);
}`;

/**
 * La boca es un abanico: un centro y las orillas de su caja. En cada punto de la orilla se compara el color
 * de la toma con el de la boca en reposo, y la diferencia se reparte hacia el centro. Se usa
 * la de reposo porque también tiene los labios juntos: lo que cambia es solo la luz.
 */
const MOUTH_VS = COMMON + /* glsl */ `
uniform sampler2DArray uMouths;
uniform vec4 uBox, uView;
uniform vec3 uHead[2];
uniform float uRest;
out vec2 vCell;
out vec3 vTint;
out vec2 vAt;
const float RING = ${RING}.0;
const float TAU = 6.2831853;
vec2 spoke(float i) { float a = i / RING * TAU; return vec2(cos(a), sin(a)); }
/** Suma de comparaciones alrededor de un punto, y cuántas sirvieron. */
vec4 compare(vec2 cell) {
  vec4 sum = vec4(0.0);
  for (int k = 0; k < 9; k++) {
    float a = float(k) * 2.39996;
    vec2 c = clamp(cell + sqrt(float(k) / 9.0) * 0.085 * vec2(cos(a), sin(a)), 0.01, 0.99);
    vec2 q = uBox.xy + c * uBox.zw;
    vec3 r = (plate(q, q, 1.0) + 0.02) / (textureLod(uMouths, vec3(c, uRest), 0.0).rgb + 0.02);
    // Piel contra pared no es un cambio de luz: es que ahí la cara no coincide. Eso no cuenta.
    vec3 d = abs(log(r));
    float w = 1.0 - smoothstep(0.18, 0.42, max(d.r, max(d.g, d.b)));
    sum += vec4(r, 1.0) * w;
  }
  return sum;
}
void main() {
  vec4 all = vec4(1.0);
  for (int i = 0; i < 8; i++) all += compare(vec2(0.5) + 0.4 * spoke(float(i) * RING / 8.0));
  vec3 mean = all.rgb / all.a;
  if (gl_VertexID == 0) {
    vCell = vec2(0.5);
    vTint = mean;
  } else {
    vec2 s = spoke(float(gl_VertexID - 1));
    vCell = vec2(0.5) + 0.5 * s / max(abs(s.x), abs(s.y));
    vec4 here = compare(vec2(0.5) + 0.42 * s) + vec4(mean, 1.0) * 3.0;
    vTint = here.rgb / here.a;
  }
  vAt = go(uHead, uBox.xy + vCell * uBox.zw);
  vec2 t = (vAt - uView.xy) / uView.zw;
  gl_Position = vec4(t.x * 2.0 - 1.0, 1.0 - t.y * 2.0, 0.0, 1.0);
}`;

const MOUTH_FS = COMMON + /* glsl */ `
uniform sampler2DArray uMouths;
uniform vec4 uBox;
uniform vec3 uShow;
uniform float uAlpha, uRest;
in vec2 vCell;
in vec3 vTint;
in vec2 vAt;
out vec4 color;
void main() {
  // Abajo, una elipse: la barbilla. Arriba, casi un rectángulo: tiene que tapar las comisuras
  // de una sonrisa, que se van hacia afuera, o quedan dos puntos oscuros junto a los labios.
  vec2 d = abs(vCell - 0.5) * 2.0;
  float r = vCell.y > 0.5 ? length(d) : pow(dot(d * d, d * d), 0.25);
  float mask = 1.0 - smoothstep(0.72, 1.0, r);
  // Al girar la cabeza, la orilla de la quijada no cae donde caía en el retrato. En los costados,
  // donde la boca en reposo muestra otra cosa que la toma (pared en vez de piel), se deja la toma.
  vec2 q = uBox.xy + vCell * uBox.zw;
  vec3 seen = vec3(0.0);
  for (int k = 0; k < 4; k++) {
    vec2 o = q + 2.5 * vec2(k & 1, k >> 1) - 1.25;
    seen += plate(o, o, 1.0) * 0.25;
  }
  vec3 off = abs(seen - textureLod(uMouths, vec3(vCell, uRest), 2.0).rgb * vTint);
  float other = smoothstep(0.1, 0.24, max(off.r, max(off.g, off.b)));
  // Hacia abajo la quijada se cierra: ahí el costado empieza más adentro.
  mask *= 1.0 - other * smoothstep(0.68, 0.84, d.x + 0.9 * max(0.0, vCell.y - 0.55));
  vec3 c = mix(texture(uMouths, vec3(vCell, uShow.x)).rgb, texture(uMouths, vec3(vCell, uShow.y)).rgb, uShow.z);
  color = vec4(light(c * vTint, vAt), mask * uAlpha);
}`;

type Uniforms = Record<string, WebGLUniformLocation | null>;
export interface Program {
  id: WebGLProgram;
  at: Uniforms;
}

export function build(gl: WebGL2RenderingContext, vs: string, fs: string): Program {
  const id = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    gl.attachShader(id, s);
    gl.deleteShader(s);
  }
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS) && !gl.isContextLost()) {
    const why = gl.getAttachedShaders(id)?.map((s) => gl.getShaderInfoLog(s)).join('\n');
    throw new Error(`No se pudo preparar el dibujo: ${gl.getProgramInfoLog(id)}\n${why}`);
  }
  const at: Uniforms = {};
  for (let i = 0; i < gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS); i++) {
    const name = gl.getActiveUniform(id, i)!.name;
    at[name.replace('[0]', '')] = gl.getUniformLocation(id, name);
  }
  return { id, at };
}

const THUMB = [18, 32] as const;
/** La imagen en chiquito, para comparar colores. */
export function thumb(frame: HTMLVideoElement | ImageBitmap): Uint8ClampedArray {
  const ink = new OffscreenCanvas(...THUMB).getContext('2d', { willReadFrequently: true })!;
  ink.drawImage(frame, 0, 0, ...THUMB);
  return ink.getImageData(0, 0, ...THUMB).data;
}
/**
 * Cada toma sale con un tinte apenas distinto, y al pasar de una a otra se nota. Todas empiezan
 * en el retrato: ese primer cuadro dice cuánto se corrió cada color. Lo que se haya movido no cuenta.
 */
export function gainOf(now: Uint8ClampedArray, want: Uint8ClampedArray): number[] {
  return [0, 1, 2].map((c) => {
    const ratios: number[] = [];
    for (let i = c; i < now.length; i += 4) if (now[i]! > 16 && now[i]! < 240 && want[i]! < 240) ratios.push(want[i]! / now[i]!);
    if (ratios.length < now.length / 40) return 1;
    return Math.min(1.2, Math.max(0.83, ratios.sort((a, b) => a - b)[ratios.length >> 1]!));
  });
}

/** Hasta dónde manda la cabeza: toda la cara y la boca enteras, y de ahí se va apagando. */
export function reachOf(face: Box, box: Box | null): [inner: number, outer: number] {
  const [cx, cy] = [face[0] + face[2] / 2, face[1] + face[3] / 2];
  const corners = box ? [[box[0], box[1]], [box[0] + box[2], box[1]], [box[0], box[1] + box[3]], [box[0] + box[2], box[1] + box[3]]] : [];
  const far = corners.map(([x, y]) => Math.hypot((x! - cx) / (face[2] / 2), (y! - cy) / (face[3] / 2)));
  const inner = Math.max(1.2, ...far.map((f) => f + 0.02));
  return [inner, inner + 1.1];
}

export class Painter {
  private readonly gl: WebGL2RenderingContext;
  private screen!: Program;
  private mouth!: Program;
  private mouths: WebGLTexture | null = null;
  private readonly rows = new Float32Array(6);
  private readonly face: [number, number, number, number];
  private readonly reach: [number, number];
  private readonly textures = new Set<WebGLTexture>();

  constructor(readonly canvas: HTMLCanvasElement, private readonly pack: HumanPack) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('Este equipo no tiene WebGL 2.');
    this.gl = gl;
    const f = pack.face;
    this.face = [f[0] + f[2] / 2, f[1] + f[3] / 2, f[2] / 2, f[3] / 2];
    this.reach = reachOf(f, pack.mouth?.box ?? null);
    this.prepare();
  }

  /** También al recuperar el contexto: con él se pierden los programas y las texturas. */
  prepare(): void {
    this.textures.clear();
    this.mouths = null;
    this.screen = build(this.gl, SCREEN_VS, SCREEN_FS);
    this.mouth = build(this.gl, MOUTH_VS, MOUTH_FS);
  }

  texture(): WebGLTexture {
    const { gl } = this;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.textures.add(t);
    return t;
  }

  upload(t: WebGLTexture, frame: HTMLVideoElement | ImageBitmap): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
  }

  /** Cada boca va en su propia capa: así ninguna se mancha con la vecina al reducirla. */
  setMouths(sheet: ImageBitmap, m: HumanMouth): void {
    const { gl } = this;
    const [w, h] = m.cell;
    const rows = Math.ceil(m.count / m.columns);
    if (sheet.width < w * Math.min(m.columns, m.count) || sheet.height < h * rows) throw new Error('A la imagen de las bocas le falta un pedazo.');
    if (m.count > (gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) as number)) throw new Error('Este equipo no aguanta tantas bocas.');
    const cell = new OffscreenCanvas(w, h);
    const ink = cell.getContext('2d', { alpha: false })!;
    if (this.mouths) gl.deleteTexture(this.mouths);
    const t = (this.mouths = gl.createTexture()!);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1 + Math.floor(Math.log2(Math.max(w, h))), gl.RGBA8, w, h, m.count);
    for (let i = 0; i < m.count; i++) {
      ink.drawImage(sheet, (i % m.columns) * w, Math.floor(i / m.columns) * h, w, h, 0, 0, w, h);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, cell);
    }
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  draw(p: Picture): void {
    const { gl, pack } = this;
    const { fps } = pack;
    const now = headAt(p.now.head, fps, p.now.time);
    const before = p.before ? headAt(p.before.head, fps, p.before.time) : now;
    const lean: Affine = [1, 0, 0, 1, p.lean[0], p.lean[1]];
    const head = compose(lean, p.before ? mix(before, now, p.join) : now);

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.BLEND);
    gl.useProgram(this.screen.id);
    this.common(this.screen, p, now, before);
    this.affine(this.screen.at.uBack, invert(head));
    gl.uniform2fv(this.screen.at.uReach!, this.reach);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    const m = pack.mouth;
    if (!m || !this.mouths || !p.mouth || p.mouth.alpha <= 0) return;
    const { at } = this.mouth;
    gl.useProgram(this.mouth.id);
    this.common(this.mouth, p, now, before);
    this.affine(at.uHead, head);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.mouths);
    gl.uniform1i(at.uMouths!, 2);
    gl.uniform4fv(at.uBox!, m.box);
    gl.uniform1f(at.uRest!, m.rest);
    gl.uniform3f(at.uShow!, p.mouth.from, p.mouth.to, p.mouth.mix);
    gl.uniform1f(at.uAlpha!, p.mouth.alpha);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_FAN, 0, RING + 2);
    gl.activeTexture(gl.TEXTURE0);
  }

  private common({ at }: Program, p: Picture, now: Affine, before: Affine): void {
    const { gl, pack } = this;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, (p.before ?? p.now).texture);
    gl.uniform1i(at.uBefore!, 1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, p.now.texture);
    gl.uniform1i(at.uNow!, 0);
    gl.uniform1f(at.uJoin!, p.before ? p.blend : 1);
    gl.uniform3fv(at.uGainNow!, p.now.gain);
    gl.uniform3fv(at.uGainBefore!, (p.before ?? p.now).gain);
    gl.uniform2f(at.uSize!, pack.width, pack.height);
    gl.uniform4fv(at.uFace!, this.face);
    gl.uniform4fv(at.uView!, p.view);
    gl.uniform3fv(at.uNear!, p.near);
    gl.uniform3fv(at.uFar!, p.far);
    this.affine(at.uHeadNow, now);
    this.affine(at.uHeadBefore, before);
  }

  private affine(at: WebGLUniformLocation | null | undefined, m: Affine): void {
    this.rows.set([m[0], m[2], m[4], m[1], m[3], m[5]]);
    this.gl.uniform3fv(at!, this.rows);
  }

  dispose(): void {
    const { gl } = this;
    for (const t of this.textures) gl.deleteTexture(t);
    this.textures.clear();
    if (this.mouths) gl.deleteTexture(this.mouths);
    gl.deleteProgram(this.screen.id);
    gl.deleteProgram(this.mouth.id);
    // Sin esto el navegador guarda el contexto hasta que le dé por limpiar, y solo admite unos cuantos.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
