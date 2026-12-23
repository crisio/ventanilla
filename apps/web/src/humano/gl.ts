/**
 * El dibujo de un rostro hecho de fotos. Cada punto de la malla se mueve hacia donde está en cada
 * foto, según cuánto pese, y los colores se mezclan ya alineados: por eso no se ve doble.
 *
 * Los labios y los párpados se abren sobre algo que no se mueve con ellos: los dientes y los ojos
 * se quedan en su lugar, como en una cara de verdad.
 */
import { type Box, PHOTOS, type HumanPack } from '@ventanilla/core';
import type { Layer, Weights } from './life.ts';
import type { Mesh } from './mesh.ts';

/** Las que puede traer un paquete: caben todas a la vez, así nunca se cambia una por otra a la vista. */
export const LAYERS = PHOTOS.length;

export interface Pose {
  layers: readonly Layer[];
  /** Giro de la cabeza en radianes: a los lados, arriba y abajo, y ladeada. */
  turn: readonly [yaw: number, pitch: number, roll: number];
  /** Corrimiento de la cabeza y del pecho, en píxeles del retrato. */
  head: readonly [number, number];
  chest: readonly [number, number];
  /** Corrimiento de los iris, en píxeles del retrato. */
  gaze: readonly [number, number];
  view: Box;
  near: readonly number[];
  far: readonly number[];
}

const MOVE = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;
layout(location = 0) in vec4 aPlace;
layout(location = 1) in vec4 aRegion;
uniform mat3 uTurn;
uniform vec3 uPivot;
uniform vec2 uHead, uChest, uSize;
uniform vec4 uView;
/** Dónde empiezan los hombros: centro, altura, cuánto bajan hacia los lados. */
uniform vec3 uShoulders;
vec2 move(vec3 p, float obeys) {
  vec2 turned = (uPivot + uTurn * (p - uPivot)).xy + uHead;
  float below = p.y - uShoulders.y - abs(p.x - uShoulders.x) * uShoulders.z;
  float torso = smoothstep(-0.05, 0.04, below / uSize.y) * (1.0 - smoothstep(0.72, 0.97, p.y / uSize.y));
  return mix(p.xy + uChest * torso, turned, obeys);
}
vec4 onScreen(vec2 p) {
  vec2 t = (p - uView.xy) / uView.zw;
  return vec4(t.x * 2.0 - 1.0, 1.0 - t.y * 2.0, 0.0, 1.0);
}
`;

const BACK_VS = MOVE + /* glsl */ `
out vec2 vAt;
void main() {
  vAt = aPlace.xy;
  gl_Position = onScreen(move(aPlace.xyz, aPlace.w));
}`;

const LIGHT = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2D uBase;
uniform vec2 uSize;
uniform vec4 uFace;
uniform vec3 uNear, uFar;
vec3 light(vec3 c, vec2 p) {
  vec2 d = (p - uFace.xy) / (uFace.zw * 3.2);
  return c * mix(uFar, uNear, exp(-dot(d, d)));
}
`;

const BACK_FS = LIGHT + /* glsl */ `
in vec2 vAt;
out vec4 color;
void main() { color = vec4(light(texture(uBase, vAt / uSize).rgb, vAt), 1.0); }`;

const FACE_VS = MOVE + /* glsl */ `
uniform sampler2D uPhotos;
uniform highp int uWho[${LAYERS}];
uniform vec4 uForm[${LAYERS}], uInk[${LAYERS}];
out vec2 vBase;
out vec2 vHere;
out float vShow;
/** x, y en la foto y cuánto se ve. */
out vec3 vPhoto[${LAYERS}];
void main() {
  vec4 region = vec4(max(0.0, 1.0 - aRegion.x - aRegion.y - aRegion.z), aRegion.xyz);
  vec2 p = aPlace.xy;
  for (int k = 0; k < ${LAYERS}; k++) {
    if (uWho[k] < 0) { vPhoto[k] = vec3(0.0); continue; }
    vec4 there = texelFetch(uPhotos, ivec2(gl_VertexID, uWho[k]), 0);
    p += dot(uForm[k], region) * (there.zw - aPlace.xy);
    vPhoto[k] = vec3(there.xy, dot(uInk[k], region));
  }
  vBase = aPlace.xy;
  vHere = p;
  vShow = aRegion.w;
  gl_Position = onScreen(move(vec3(p, aPlace.z), aPlace.w));
}`;

const FACE_FS = LIGHT + /* glsl */ `
uniform sampler2DArray uSheets;
uniform vec4 uCrop;
uniform highp int uWho[${LAYERS}];
uniform float uHole[${LAYERS}];
/** De la cara quieta a cada foto. */
uniform vec3 uFit[${LAYERS * 2}];
/** 0: piel. 1: dentro de la boca. 2: el ojo. */
uniform highp int uPart;
uniform vec3 uIris[2];
uniform vec2 uGaze;
in vec2 vBase, vHere;
in float vShow;
in vec3 vPhoto[${LAYERS}];
out vec4 color;
vec3 sheet(int k, vec2 p) { return texture(uSheets, vec3((p - uCrop.xy) / uCrop.zw, float(uWho[k]))).rgb; }
void main() {
  vec3 c = vec3(0.0);
  if (uPart == 0) {
    float left = 1.0;
    for (int k = 0; k < ${LAYERS}; k++) {
      float w = vPhoto[k].z;
      if (uWho[k] < 0 || w <= 0.0) continue;
      c += sheet(k, vPhoto[k].xy) * w;
      left -= w;
    }
    c += texture(uBase, vBase / uSize).rgb * left;
  } else if (uPart == 1) {
    float sum = 0.0;
    for (int k = 0; k < ${LAYERS}; k++) {
      if (uWho[k] < 0 || uHole[k] <= 0.0) continue;
      vec3 q = vec3(vHere, 1.0);
      // Los dientes no se estiran con los labios: se ven donde están en la foto.
      vec2 still = vec2(dot(uFit[2 * k], q), dot(uFit[2 * k + 1], q));
      c += sheet(k, mix(vPhoto[k].xy, still, 0.65)) * uHole[k];
      sum += uHole[k];
    }
    c = sum > 0.0 ? c / sum : texture(uBase, vBase / uSize).rgb;
  } else {
    vec2 p = vHere;
    for (int i = 0; i < 2; i++) {
      float d = distance(vHere, uIris[i].xy + uGaze) / uIris[i].z;
      // El iris se corre entero; lo blanco se estira hacia las esquinas, que no se mueven.
      p -= uGaze * (1.0 - smoothstep(1.05, 2.6, d));
    }
    c = texture(uBase, p / uSize).rgb;
  }
  color = vec4(light(c, vHere), vShow);
}`;

type Uniforms = Record<string, WebGLUniformLocation | null>;
interface Program {
  id: WebGLProgram;
  at: Uniforms;
}

function build(gl: WebGL2RenderingContext, vs: string, fs: string): Program {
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

/** Yaw a la derecha de la pantalla, pitch hacia arriba, roll hacia su hombro derecho. Por columnas, para WebGL. */
export function turning(yaw: number, pitch: number, roll: number): number[] {
  const [cy, sy, cp, sp, cr, sr] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)];
  // R = roll · pitch · yaw. `z` crece hacia atrás: la nariz tiene z negativa.
  const y = [[cy, 0, -sy], [0, 1, 0], [sy, 0, cy]];
  const x = [[1, 0, 0], [0, cp, sp], [0, -sp, cp]];
  const z = [[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]];
  const mul = (a: number[][], b: number[][]) => a.map((row) => [0, 1, 2].map((c) => row.reduce((s, v, k) => s + v * b[k]![c]!, 0)));
  const m = mul(z, mul(x, y));
  return [0, 1, 2].flatMap((c) => m.map((row) => row[c]!));
}

export class Painter {
  private readonly gl: WebGL2RenderingContext;
  private back!: Program;
  private face!: Program;
  private grid!: WebGLVertexArrayObject;
  private skin!: WebGLVertexArrayObject;
  private base: WebGLTexture | null = null;
  private sheets: WebGLTexture | null = null;
  private rows!: WebGLTexture;
  /** En qué capa está cada foto. */
  private readonly order: string[];
  private readonly loaded = new Set<string>();

  constructor(readonly canvas: HTMLCanvasElement, private readonly pack: HumanPack, private readonly mesh: Mesh) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, depth: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('Este equipo no tiene WebGL 2.');
    this.gl = gl;
    this.order = [...mesh.photos.keys()];
    this.prepare();
  }

  /** También al recuperar el contexto, que se lleva programas, mallas e imágenes. */
  prepare(): void {
    const { gl, mesh } = this;
    this.loaded.clear();
    this.base = this.sheets = null;
    this.back = build(gl, BACK_VS, BACK_FS);
    this.face = build(gl, FACE_VS, FACE_FS);
    this.grid = this.shape(mesh.grid.place, mesh.grid.region, mesh.grid.index);
    this.skin = this.shape(mesh.place, mesh.region, mesh.index);
    this.rows = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.rows);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, mesh.count, Math.max(1, this.order.length));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.order.forEach((id, i) => gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, i, mesh.count, 1, gl.RGBA, gl.FLOAT, mesh.photos.get(id)!));
  }

  private shape(place: Float32Array, region: Float32Array, index: Uint16Array): WebGLVertexArrayObject {
    const { gl } = this;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    [place, region].forEach((data, i) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 0, 0);
    });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return vao;
  }

  private smooth(target: number): void {
    const { gl } = this;
    gl.generateMipmap(target);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  setPortrait(image: ImageBitmap): void {
    const { gl } = this;
    if (this.base) gl.deleteTexture(this.base);
    this.base = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.base);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    this.smooth(gl.TEXTURE_2D);
  }

  /** Todas del mismo tamaño. Lo que no haya llegado no se dibuja. */
  setPhotos(images: ReadonlyMap<string, ImageBitmap>): void {
    const { gl } = this;
    const first = images.values().next().value;
    if (!first) return;
    if (this.sheets) gl.deleteTexture(this.sheets);
    this.sheets = gl.createTexture()!;
    this.loaded.clear();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.sheets);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1 + Math.floor(Math.log2(Math.max(first.width, first.height))), gl.RGBA8, first.width, first.height, this.order.length);
    for (const [id, image] of images) {
      const layer = this.order.indexOf(id);
      if (layer < 0 || image.width !== first.width || image.height !== first.height) continue;
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, image.width, image.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, image);
      this.loaded.add(id);
    }
    this.smooth(gl.TEXTURE_2D_ARRAY);
  }

  has(id: string): boolean {
    return this.loaded.has(id);
  }

  draw(p: Pose): void {
    const { gl, mesh, back, face } = this;
    if (!this.base) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.base);

    gl.useProgram(back.id);
    this.common(back, p);
    gl.bindVertexArray(this.grid);
    gl.drawElements(gl.TRIANGLES, mesh.grid.index.length, gl.UNSIGNED_SHORT, 0);

    const { at } = face;
    gl.useProgram(face.id);
    this.common(face, p);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.rows);
    gl.uniform1i(at.uPhotos!, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.sheets);
    gl.uniform1i(at.uSheets!, 2);
    const layers = p.layers.filter((l) => this.loaded.has(l.id) && (l.hole > 0 || l.form.some(Boolean)));
    const pad = <T>(list: T[], fill: T): T[] => [...list, ...new Array<T>(LAYERS - list.length).fill(fill)];
    const none: Weights = [0, 0, 0, 0];
    gl.uniform1iv(at.uWho!, pad(layers.map((l) => this.order.indexOf(l.id)), -1));
    gl.uniform4fv(at.uForm!, pad(layers.map((l) => l.form), none).flat());
    gl.uniform4fv(at.uInk!, pad(layers.map((l) => l.ink), none).flat());
    gl.uniform1fv(at.uHole!, pad(layers.map((l) => l.hole), 0));
    const still = [1, 0, 0, 0, 1, 0];
    gl.uniform3fv(at.uFit!, pad(layers.map((l) => mesh.fits.get(l.id) ?? still), still).flat());
    gl.uniform4fv(at.uCrop!, this.pack.crop);
    gl.uniform3fv(at.uIris!, mesh.iris.flat());
    gl.uniform2f(at.uGaze!, p.gaze[0], p.gaze[1]);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.skin);
    // Primero lo de adentro: si un labio lo tapa, gana el labio.
    ([[1, ...mesh.mouth], [2, ...mesh.eyes], [0, 0, mesh.skin]] as const).forEach(([part, start, n]) => {
      gl.uniform1i(at.uPart!, part);
      gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_SHORT, start * 2);
    });
    gl.bindVertexArray(null);
  }

  private common({ at }: Program, p: Pose): void {
    const { gl, pack, mesh } = this;
    const f = pack.face;
    gl.uniform1i(at.uBase!, 0);
    gl.uniformMatrix3fv(at.uTurn!, false, turning(...p.turn));
    gl.uniform3fv(at.uPivot!, mesh.pivot);
    gl.uniform2f(at.uHead!, p.head[0], p.head[1]);
    gl.uniform2f(at.uChest!, p.chest[0], p.chest[1]);
    gl.uniform3fv(at.uShoulders!, mesh.shoulders);
    gl.uniform2f(at.uSize!, pack.width, pack.height);
    gl.uniform4fv(at.uView!, p.view);
    gl.uniform4f(at.uFace!, f[0] + f[2] / 2, f[1] + f[3] / 2, f[2] / 2, f[3] / 2);
    gl.uniform3fv(at.uNear!, p.near);
    gl.uniform3fv(at.uFar!, p.far);
  }

  dispose(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
