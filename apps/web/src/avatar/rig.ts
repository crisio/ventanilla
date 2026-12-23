/**
 * Carga de lucia.glb: malla, esqueleto, formas faciales y clips. Aquí no hay
 * comportamiento, solo un acceso cómodo y con tipos a las piezas.
 */
import {
  type AnimationClip,
  type Bone,
  type Group,
  Mesh,
  type SkinnedMesh,
  Vector3,
} from 'three';
import { type GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createMaterials, EYE_THETA_MAX, type LuciaMaterials, type SharedUniforms } from './materials.ts';

/** Formas faciales del modelo. Los nombres son los de ARKit y Oculus. */
export const VISEME_NAMES = [
  'viseme_sil', 'viseme_PP', 'viseme_FF', 'viseme_TH', 'viseme_DD', 'viseme_KK', 'viseme_CH', 'viseme_SS',
  'viseme_nn', 'viseme_RR', 'viseme_aa', 'viseme_E', 'viseme_I', 'viseme_O', 'viseme_U',
] as const;

export const ARKIT_NAMES = [
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight', 'cheekPuff',
  'cheekSquintLeft', 'cheekSquintRight', 'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight',
  'eyeLookInLeft', 'eyeLookInRight', 'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight',
  'eyeSquintLeft', 'eyeSquintRight', 'eyeWideLeft', 'eyeWideRight', 'jawForward', 'jawLeft', 'jawOpen', 'jawRight',
  'mouthClose', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel',
  'mouthLeft', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight', 'mouthPucker',
  'mouthRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper', 'mouthSmileLeft',
  'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight', 'mouthUpperUpLeft', 'mouthUpperUpRight',
  'noseSneerLeft', 'noseSneerRight', 'tongueOut',
] as const;

export type MorphName = (typeof VISEME_NAMES)[number] | (typeof ARKIT_NAMES)[number];

/** Pesos de la cara de un cuadro. Se acumulan por capas y al final se vuelcan a las mallas. */
export class MorphWeights {
  private readonly w = new Map<MorphName, number>();

  clear(): void {
    this.w.clear();
  }

  get(name: MorphName): number {
    return this.w.get(name) ?? 0;
  }

  set(name: MorphName, v: number): void {
    this.w.set(name, v);
  }

  add(name: MorphName, v: number): void {
    this.w.set(name, (this.w.get(name) ?? 0) + v);
  }

  scale(name: MorphName, k: number): void {
    const v = this.w.get(name);
    if (v !== undefined) this.w.set(name, v * k);
  }

  entries(): IterableIterator<[MorphName, number]> {
    return this.w.entries();
  }
}

export type BoneName =
  | 'Pelvis' | 'Spine' | 'Spine1' | 'Spine2' | 'Neck' | 'Head' | 'LEye' | 'REye'
  | 'L Clavicle' | 'R Clavicle' | 'L UpperArm' | 'R UpperArm' | 'L Forearm' | 'R Forearm' | 'L Hand' | 'R Hand';

export interface Rig {
  root: Group;
  head: SkinnedMesh;
  hair: SkinnedMesh;
  /** Segunda pasada del pelo, con las puntas translúcidas. Comparte geometría y formas. */
  hairSoft: SkinnedMesh;
  eyes: SkinnedMesh;
  body: SkinnedMesh;
  materials: LuciaMaterials;
  clips: Map<string, AnimationClip>;
  bone(name: BoneName): Bone;
  /** Punto medio entre los ojos en reposo, en metros. */
  eyeLevel: Vector3;
  applyMorphs(weights: MorphWeights): void;
  dispose(): void;
}

/** Descarga con avance por bytes. Si el servidor no da el tamaño, avanza al terminar. */
async function download(url: string, onProgress: (ratio: number) => void, signal: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`No se pudo cargar el avatar (${res.status}) desde ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  // Con compresión en tránsito, content-length cuenta los bytes comprimidos: solo se acota.
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.byteLength;
    if (total) onProgress(Math.min(0.98, (got / total) * 0.98));
  }
  const out = new Uint8Array(got);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out.buffer;
}

/** GLTFLoader cambia los espacios por guiones bajos. */
const nodeName = (bone: string) => `Bip01 ${bone}`.replaceAll(' ', '_');

function findSkinned(gltf: GLTF, name: string): SkinnedMesh {
  const o = gltf.scene.getObjectByName(name);
  if (!o || !('isSkinnedMesh' in o)) throw new Error(`Falta la malla ${name} en el avatar`);
  return o as SkinnedMesh;
}

/** Centro y radio de cada globo, medidos en el espacio de la geometría (que puede venir cuantizada). */
function measureEyeBalls(eyes: SkinnedMesh, shared: SharedUniforms): void {
  const pos = eyes.geometry.getAttribute('position');
  const uv = eyes.geometry.getAttribute('uv');
  ([1, -1] as const).forEach((side, k) => {
    let best = 9;
    const pole = new Vector3();
    for (let i = 0; i < pos.count; i++) {
      if (Math.sign(pos.getX(i)) !== side) continue;
      const d = Math.hypot(uv.getX(i) - 0.5, uv.getY(i) - 0.5);
      if (d < best) {
        best = d;
        pole.set(pos.getX(i), pos.getY(i), pos.getZ(i));
      }
    }
    let reach = 0;
    for (let i = 0; i < pos.count; i++) {
      if (Math.sign(pos.getX(i)) === side) reach = Math.max(reach, Math.abs(pos.getX(i) - pole.x));
    }
    const r = reach / Math.sin(EYE_THETA_MAX);
    shared.uEyeBall.value[k]?.set(pole.x, pole.y, pole.z - r, r);
  });
}

export async function loadRig(
  url: string,
  shared: SharedUniforms,
  anisotropy: number,
  onProgress: (ratio: number) => void,
  signal: AbortSignal,
): Promise<Rig> {
  const bytes = await download(url, onProgress, signal);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(bytes, '');
  signal.throwIfAborted();

  const head = findSkinned(gltf, 'Head');
  const hair = findSkinned(gltf, 'Hair');
  const eyes = findSkinned(gltf, 'Eyes');
  const body = findSkinned(gltf, 'Body');
  const materials = createMaterials({ head, hair, eyes, body }, shared, anisotropy);
  measureEyeBalls(eyes, shared);

  // El pelo se dibuja dos veces con la misma geometría.
  const hairSoft = hair.clone() as SkinnedMesh;
  hairSoft.name = 'HairSoft';
  hairSoft.material = materials.hairSoft;
  hairSoft.bind(hair.skeleton, hair.bindMatrix);
  hair.parent?.add(hairSoft);

  for (const m of [head, hair, hairSoft, eyes, body]) {
    // Se ve siempre de cerca y las formas mueven vértices: no vale la pena recortar por esfera.
    m.frustumCulled = false;
    m.castShadow = m === head || m === body || m === hair;
    m.receiveShadow = true;
  }
  eyes.castShadow = false;
  body.renderOrder = 0;
  head.renderOrder = 1;
  eyes.renderOrder = 2;
  hair.renderOrder = 3;
  hairSoft.renderOrder = 4;

  const bones = new Map<string, Bone>();
  gltf.scene.traverse((o) => {
    if ('isBone' in o) bones.set(o.name, o as Bone);
  });
  const bone = (name: BoneName): Bone => {
    const b = bones.get(nodeName(name));
    if (!b) throw new Error(`Falta el hueso ${name} en el avatar`);
    return b;
  };
  gltf.scene.updateMatrixWorld(true);
  const eyeLevel = bone('LEye').getWorldPosition(new Vector3()).add(bone('REye').getWorldPosition(new Vector3())).multiplyScalar(0.5);

  const targets = [head, hair, hairSoft].map((mesh) => ({
    influences: mesh.morphTargetInfluences ?? [],
    dict: mesh.morphTargetDictionary ?? {},
  }));

  onProgress(1);
  return {
    root: gltf.scene,
    head,
    hair,
    hairSoft,
    eyes,
    body,
    materials,
    clips: new Map(gltf.animations.map((c) => [c.name, c])),
    bone,
    eyeLevel,
    applyMorphs(weights) {
      for (const t of targets) {
        t.influences.fill(0);
        for (const [name, v] of weights.entries()) {
          const i = t.dict[name];
          if (i !== undefined) t.influences[i] = v;
        }
      }
    },
    dispose() {
      gltf.scene.traverse((o) => {
        if (o instanceof Mesh) o.geometry.dispose();
      });
      head.skeleton.dispose();
      materials.dispose();
      gltf.scene.removeFromParent();
    },
  };
}

