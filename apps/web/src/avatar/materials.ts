/**
 * Materiales de Lucía: piel, ojos, tela y pelo. Las texturas finas (poros,
 * trama, córnea) se generan aquí; no se pide nada por red.
 */
import {
  Color,
  DataTexture,
  DoubleSide,
  FrontSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  RGBAFormat,
  ShaderChunk,
  type SkinnedMesh,
  type Texture,
  UnsignedByteType,
  Vector2,
  Vector4,
  type WebGLProgramParametersWithUniforms,
} from 'three';

/** Valores que comparten todos los materiales y que cambian cuadro a cuadro. */
export interface SharedUniforms {
  /** Color e intensidad de la luz ambiente, según la hora. */
  uEnvTint: { value: Color };
  /** Párpados de cada ojo, en radianes desde el centro: (arriba I, abajo I, arriba D, abajo D). */
  uLids: { value: Vector4 };
  /** Giro de cada ojo respecto a la cabeza (izquierdo, derecho). */
  uEyeRot: { value: [Matrix3, Matrix3] };
  /** Centro (xyz) y radio (w) de cada globo en la postura de reposo. */
  uEyeBall: { value: [Vector4, Vector4] };
}

export function createSharedUniforms(): SharedUniforms {
  return {
    uEnvTint: { value: new Color(1, 1, 1) },
    uLids: { value: new Vector4(0.5, -0.5, 0.5, -0.5) },
    uEyeRot: { value: [new Matrix3(), new Matrix3()] },
    uEyeBall: { value: [new Vector4(0, 0, 0, 1), new Vector4(0, 0, 0, 1)] },
  };
}

// ---------------------------------------------------------------- texturas procedurales

/** Generador determinista: el ruido sale igual en todos los tótems. */
function mulberry(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalFromHeight(h: Float32Array, n: number, strength: number): DataTexture {
  const data = new Uint8Array(n * n * 4);
  const at = (x: number, y: number) => h[((y + n) % n) * n + ((x + n) % n)] ?? 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
      const l = 1 / Math.hypot(dx, dy, 1);
      const i = (y * n + x) * 4;
      data[i] = (dx * l * 0.5 + 0.5) * 255;
      data[i + 1] = (dy * l * 0.5 + 0.5) * 255;
      data[i + 2] = (l * 0.5 + 0.5) * 255;
      data[i + 3] = Math.min(255, Math.max(0, at(x, y) * 255));
    }
  }
  const t = new DataTexture(data, n, n, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Poros: celdas irregulares (Worley) con algo de grano, repetibles. */
function poreTexture(): DataTexture {
  const n = 256;
  const cells = 26;
  const rnd = mulberry(7);
  const px: number[] = [];
  const py: number[] = [];
  for (let i = 0; i < cells * cells; i++) {
    px.push(rnd());
    py.push(rnd());
  }
  const h = new Float32Array(n * n);
  const s = n / cells;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const cx = Math.floor(x / s);
      const cy = Math.floor(y / s);
      let d1 = 9;
      let d2 = 9;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const k = ((cy + j + cells) % cells) * cells + ((cx + i + cells) % cells);
          const d = Math.hypot(cx + i + (px[k] ?? 0) - x / s, cy + j + (py[k] ?? 0) - y / s);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) d2 = d;
        }
      }
      h[y * n + x] = Math.min(1, (d2 - d1) * 0.9) * 0.8 + rnd() * 0.12;
    }
  }
  return normalFromHeight(h, n, 1.1);
}

/** Trama de tela tejida: dos hilos cruzados con pequeñas irregularidades. */
function weaveTexture(): DataTexture {
  const n = 128;
  const threads = 16;
  const rnd = mulberry(21);
  const wob = Array.from({ length: threads }, () => 0.75 + rnd() * 0.5);
  const h = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = (x / n) * threads;
      const v = (y / n) * threads;
      // Sarga: cada hilo pasa por encima de dos y se corre uno por fila.
      const over = (Math.floor(u) + Math.floor(v)) % 4 < 2;
      const a = Math.sin((u % 1) * Math.PI) * (wob[Math.floor(u)] ?? 1);
      const b = Math.sin((v % 1) * Math.PI) * (wob[Math.floor(v)] ?? 1);
      h[y * n + x] = (over ? a : b * 0.8) * 0.7 + rnd() * 0.14;
    }
  }
  return normalFromHeight(h, n, 1.0);
}

/** Normal de la córnea: dentro del iris la superficie es más curva que el ojo. */
function corneaTexture(thetaMax: number, thetaIris: number): DataTexture {
  const n = 256;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = ((x + 0.5) / n) * 2 - 1;
      const v = ((y + 0.5) / n) * 2 - 1;
      const r = Math.hypot(u, v) * thetaMax;
      const k = r / thetaIris;
      // Inclinación extra: crece hasta el borde del iris y se desvanece en la esclerótica.
      const extra = k < 1 ? 0.55 * Math.sin(k * 1.35) : 0.55 * Math.sin(1.35) * Math.max(0, 1 - (k - 1) / 0.35);
      const l = Math.hypot(u, v) || 1;
      const nx = (u / l) * Math.sin(extra);
      const ny = (v / l) * Math.sin(extra);
      const i = (y * n + x) * 4;
      data[i] = (nx * 0.5 + 0.5) * 255;
      data[i + 1] = (ny * 0.5 + 0.5) * 255;
      data[i + 2] = (Math.cos(extra) * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  const t = new DataTexture(data, n, n, RGBAFormat, UnsignedByteType);
  t.minFilter = t.magFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- parches de shader

const AO_VERTEX_PARS = /* glsl */ `
attribute float _ao;
varying float vLuciaAo;
#include <common>`;

const AO_FRAGMENT = /* glsl */ `
{
  float luciaAo = clamp( vLuciaAo, 0.0, 1.0 );
  luciaAo = mix( 1.0, luciaAo, uAoStrength );
  reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion( luciaAo, material.diffuseContribution );
  float luciaNV = saturate( dot( geometryNormal, geometryViewDir ) );
  reflectedLight.indirectSpecular *= computeSpecularOcclusion( luciaNV, luciaAo, material.roughness );
  // La luz directa también pierde algo en los huecos que el mapa de sombras no resuelve.
  float luciaDirect = mix( 1.0, smoothstep( 0.0, 0.55, luciaAo ), 0.65 );
  reflectedLight.directDiffuse *= luciaDirect;
  reflectedLight.directSpecular *= luciaDirect * luciaDirect;
}`;

/**
 * AgX conserva bien la piel pero queda lavado. Se le devuelve contraste y color
 * con mesura, igual en todos los materiales.
 */
const GRADE = /* glsl */ `#include <tonemapping_fragment>
  {
    vec3 luciaC = gl_FragColor.rgb;
    float luciaL = dot( luciaC, vec3( 0.2126, 0.7152, 0.0722 ) );
    luciaC = max( vec3( 0.0 ), mix( vec3( luciaL ), luciaC, 1.10 ) );
    gl_FragColor.rgb = pow( luciaC, vec3( 1.16 ) ) * 1.09;
  }`;

/** Inserta la luz ambiente teñida por la hora y la oclusión por vértice. */
function patchCommon(shader: WebGLProgramParametersWithUniforms, shared: SharedUniforms, ao: number): void {
  shader.uniforms['uEnvTint'] = shared.uEnvTint;
  shader.uniforms['uAoStrength'] = { value: ao };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', AO_VERTEX_PARS)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vLuciaAo = _ao;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      '#include <common>\nuniform vec3 uEnvTint;\nuniform float uAoStrength;\nvarying float vLuciaAo;',
    )
    .replace(
      '#include <lights_fragment_maps>',
      `#include <lights_fragment_maps>
      irradiance *= uEnvTint;
      radiance *= uEnvTint;
      #ifdef USE_CLEARCOAT
        clearcoatRadiance *= uEnvTint;
      #endif`,
    )
    .replace('#include <aomap_fragment>', AO_FRAGMENT)
    .replace('#include <tonemapping_fragment>', GRADE);
}

/**
 * Piel: la luz se dispersa bajo la superficie. Se aproxima con un difuso que
 * envuelve más en rojo que en azul, una normal más suave para el rojo y una
 * penumbra cálida. Barato y sin pases extra.
 */
const SKIN_DIRECT = ShaderChunk.lights_physical_pars_fragment
  .replace(
    'vec3 irradiance = dotNL * directLight.color;',
    /* glsl */ `
    // El contraluz no tiene mapa de sombras: se limita al borde para que no
    // atraviese la cabeza y manche la nariz.
    IncidentLight luciaLight = directLight;
    float luciaBack = step( directLight.direction.z, - 0.05 );
    luciaLight.color *= mix( 1.0, luciaRim * smoothstep( 0.5, 0.92, 1.0 - saturate( dot( luciaRimNormal, geometryViewDir ) ) ), luciaBack );
    vec3 irradiance = dotNL * luciaLight.color;`,
  )
  .replace(
    'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );',
    /* glsl */ `
    float luciaNL = dot( geometryNormal, directLight.direction );
    float luciaNLs = dot( luciaSoftNormal, directLight.direction );
    vec3 luciaMix = vec3( 0.80, 0.45, 0.25 ) * luciaSkin;
    vec3 luciaN = mix( vec3( luciaNL ), vec3( luciaNLs ), luciaMix );
    vec3 luciaWrap = vec3( 0.34, 0.15, 0.09 ) * luciaSkin;
    vec3 luciaD = saturate( ( luciaN + luciaWrap ) / ( ( 1.0 + luciaWrap ) * ( 1.0 + luciaWrap ) ) );
    reflectedLight.directDiffuse += luciaD * luciaLight.color * diffuseBRDF * ( 1.0 - F );`,
  )
  .replace('void RE_Direct_Physical(', 'float luciaSkin = 0.0;\nfloat luciaRim = 1.0;\nvec3 luciaSoftNormal = vec3( 0.0, 0.0, 1.0 );\nvec3 luciaRimNormal = vec3( 0.0, 0.0, 1.0 );\nvoid RE_Direct_Physical(');

const SKIN_SHADOW = ShaderChunk.lights_fragment_begin.replace(
  /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? (getShadow\( directionalShadowMap\[ i \][^;]*?\)) : 1\.0;/,
  /* glsl */ `if ( directLight.visible && receiveShadow ) {
      float luciaShadow = $1;
      directLight.color *= mix( vec3( luciaShadow ), pow( vec3( luciaShadow ), vec3( 0.62, 0.92, 1.0 ) ), luciaSkin );
    }`,
);

interface DetailOptions {
  map: Texture;
  /** Repeticiones de la textura fina sobre el atlas. */
  repeat: number;
  strength: number;
  /** 'skin' = donde R es alto; 'cloth' = donde R es bajo. */
  where: 'skin' | 'cloth';
}

function patchSurface(
  shader: WebGLProgramParametersWithUniforms,
  detail: DetailOptions,
): void {
  shader.uniforms['uDetailMap'] = { value: detail.map };
  shader.uniforms['uDetail'] = { value: new Vector2(detail.repeat, detail.strength) };
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform sampler2D uDetailMap;\nuniform vec2 uDetail;')
    .replace('#include <lights_physical_pars_fragment>', SKIN_DIRECT)
    .replace('#include <lights_fragment_begin>', SKIN_SHADOW)
    .replace(
      '#include <normal_fragment_maps>',
      /* glsl */ `
      luciaSkin = texelRoughness.r;
      vec3 luciaGeoNormal = normal;
      vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
      mapN.xy *= normalScale;
      vec4 luciaDetail = texture2D( uDetailMap, vNormalMapUv * uDetail.x );
      float luciaWhere = ${detail.where === 'skin' ? 'luciaSkin' : '1.0 - luciaSkin'};
      mapN.xy += ( luciaDetail.xy * 2.0 - 1.0 ) * uDetail.y * luciaWhere;
      normal = normalize( tbn * mapN );
      luciaSoftNormal = normalize( mix( normal, luciaGeoNormal, 0.75 ) );
      luciaRimNormal = luciaGeoNormal;
      ${detail.where === 'skin' ? 'luciaRim = mix( 0.22, 0.55, luciaSkin );' : ''}
      ${detail.where === 'skin' ? 'diffuseColor.rgb *= mix( 1.0, 0.94 + 0.10 * luciaDetail.a, luciaSkin );' : ''}
      ${detail.where === 'cloth' ? 'diffuseColor.rgb *= mix( 1.0, 0.92 + 0.14 * luciaDetail.a, luciaWhere );' : ''}`,
    );
}

/**
 * Zona de pelo del atlas de la cabeza: un especular apagado y teñido, sin el
 * brillo de plástico que deja el contraluz sobre una superficie lisa.
 */
const SCALP_HAIR = /* glsl */ `#include <lights_physical_fragment>
  {
    float luciaHair = 1.0 - luciaSkin;
    vec3 luciaK = mix( vec3( 1.0 ), vec3( 0.36, 0.31, 0.27 ), luciaHair * smoothstep( 0.40, 0.48, texelRoughness.g ) );
    material.specularColor *= luciaK;
    material.specularColorBlended *= luciaK;
    // Sin esto la piel vista de canto refleja la sala como si fuera cera.
    material.specularF90 *= luciaK.x * mix( 1.0, 0.38, luciaSkin );
    // Las hebras claras brillan más que los huecos entre ellas.
    float luciaStrand = dot( diffuseColor.rgb, vec3( 6.0, 9.0, 4.0 ) );
    material.specularColor *= mix( 1.0, clamp( 0.35 + luciaStrand * 2.2, 0.35, 2.2 ), luciaHair * smoothstep( 0.40, 0.48, texelRoughness.g ) );
  }`;

/** Pelusa de la tela: un borde apenas más claro donde se ve de canto. */
const CLOTH_FUZZ = /* glsl */ `
  float luciaFuzz = pow( 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ), 3.0 ) * ( 1.0 - luciaSkin );
  totalDiffuse *= 1.0 + 0.9 * luciaFuzz;
  vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;`;

/** Radio angular del casquete del ojo y del iris; los mismos de build_lucia.py. */
export const EYE_THETA_MAX = 1.25;
const EYE_THETA_IRIS = 0.385;

/**
 * El ojo recibe sombra del párpado y de las pestañas. Se calcula con la
 * abertura real de los párpados, así que se mueve bien al parpadear.
 */
const EYE_VERTEX = /* glsl */ `#include <begin_vertex>
  {
    // Dirección del punto dentro de la cabeza, ya con el ojo girado.
    vec4 luciaBall = position.x > 0.0 ? uEyeBall[ 0 ] : uEyeBall[ 1 ];
    vec3 luciaDir = ( position - luciaBall.xyz ) / luciaBall.w;
    luciaDir = ( position.x > 0.0 ? uEyeRot[ 0 ] : uEyeRot[ 1 ] ) * luciaDir;
    vLuciaDir = luciaDir.xy;
    vLuciaEye = vec3( uv * 2.0 - 1.0, step( 0.0, position.x ) );
  }`;

const EYE_MAP = /* glsl */ `#include <map_fragment>
  {
    float luciaR = length( vLuciaEye.xy ) * ${EYE_THETA_MAX.toFixed(3)};
    float luciaIn = 1.0 - smoothstep( ${(EYE_THETA_IRIS * 0.8).toFixed(4)}, ${(EYE_THETA_IRIS * 1.05).toFixed(4)}, luciaR );
    // La esclerótica no es blanco puro: absorbe un poco de la piel de alrededor.
    diffuseColor.rgb *= mix( vec3( 0.90, 0.86, 0.835 ), vec3( 0.95 ), luciaIn );
  }`;

const EYE_LID = /* glsl */ `#include <aomap_fragment>
  {
    vec2 luciaLid = vLuciaEye.z > 0.5 ? uLids.xy : uLids.zw;
    float luciaY = asin( clamp( vLuciaDir.y, -1.0, 1.0 ) );
    float luciaX = vLuciaDir.x;
    float luciaTop = luciaLid.x - 0.55 * luciaX * luciaX;
    float luciaBot = luciaLid.y + 0.40 * luciaX * luciaX;
    float luciaShade = smoothstep( -0.02, 0.36, luciaTop - luciaY );
    luciaShade *= mix( 0.72, 1.0, smoothstep( -0.02, 0.16, luciaY - luciaBot ) );
    luciaShade *= mix( 1.0, 0.62, smoothstep( 0.45, 1.0, abs( luciaX ) ) );
    luciaShade = mix( 0.30, 1.0, luciaShade );
    vec3 luciaTint = mix( vec3( 0.86, 0.62, 0.52 ), vec3( 1.0 ), luciaShade ) * luciaShade;
    reflectedLight.directDiffuse *= luciaTint;
    reflectedLight.indirectDiffuse *= luciaTint;
    reflectedLight.indirectSpecular *= luciaShade;
    // La córnea refleja poco del ambiente (lavaría el iris)...
    clearcoatSpecularIndirect *= 0.32 * smoothstep( 0.35, 0.95, luciaShade );
    clearcoatSpecularDirect *= 0.0;
    // ...y a cambio lleva un reflejo de ventana nítido: es lo que da vida a la mirada.
    #if NUM_DIR_LIGHTS > 0
      vec3 luciaRefl = reflect( - geometryViewDir, geometryClearcoatNormal );
      vec3 luciaL = normalize( mix( directionalLights[ 0 ].direction, vec3( - 0.45, 0.42, 0.8 ), 0.7 ) );
      vec3 luciaU = normalize( cross( vec3( 0.0, 1.0, 0.0 ), luciaL ) );
      vec3 luciaV = cross( luciaL, luciaU );
      vec2 luciaP = vec2( dot( luciaRefl, luciaU ), dot( luciaRefl, luciaV ) );
      float luciaFront = step( 0.0, dot( luciaRefl, luciaL ) );
      vec2 luciaBox = smoothstep( vec2( 0.05 ), vec2( - 0.05 ), abs( luciaP ) - vec2( 0.17, 0.23 ) );
      float luciaCatch = luciaBox.x * luciaBox.y * luciaFront;
      luciaCatch *= mix( 0.55, 1.0, smoothstep( 0.012, 0.035, abs( luciaP.x ) ) );
      vec3 luciaR2 = normalize( vec3( 0.55, - 0.10, 0.8 ) );
      float luciaFill = smoothstep( 0.965, 0.995, dot( luciaRefl, luciaR2 ) );
      vec3 luciaKeyTone = directionalLights[ 0 ].color + directionalLights[ 2 ].color * 0.6 + uEnvTint;
      totalEmissiveRadiance += ( luciaCatch * 0.36 + luciaFill * 0.06 ) * luciaKeyTone * smoothstep( 0.42, 0.7, luciaShade );
    #endif
  }`;

export interface LuciaMaterials {
  skin: MeshPhysicalMaterial;
  cloth: MeshStandardMaterial;
  eyes: MeshPhysicalMaterial;
  hairSolid: MeshStandardMaterial;
  hairSoft: MeshStandardMaterial;
  dispose(): void;
}

function requireStandard(mesh: SkinnedMesh): MeshStandardMaterial {
  const m = mesh.material;
  if (!(m instanceof MeshStandardMaterial)) throw new Error(`Material inesperado en ${mesh.name}`);
  return m;
}

export function createMaterials(
  meshes: { head: SkinnedMesh; hair: SkinnedMesh; eyes: SkinnedMesh; body: SkinnedMesh },
  shared: SharedUniforms,
  anisotropy: number,
): LuciaMaterials {
  const pores = poreTexture();
  const weave = weaveTexture();
  const cornea = corneaTexture(EYE_THETA_MAX, EYE_THETA_IRIS);

  const srcSkin = requireStandard(meshes.head);
  const srcBody = requireStandard(meshes.body);
  const srcEyes = requireStandard(meshes.eyes);
  const srcHair = requireStandard(meshes.hair);
  for (const t of [srcSkin.map, srcSkin.normalMap, srcBody.map, srcBody.normalMap, srcHair.map]) {
    if (t) t.anisotropy = anisotropy;
  }

  const skin = new MeshPhysicalMaterial({
    map: srcSkin.map,
    normalMap: srcSkin.normalMap,
    roughnessMap: srcSkin.roughnessMap,
    roughness: 1,
    metalness: 0,
    ior: 1.42,
    side: FrontSide,
  });
  skin.normalScale.set(0.85, 0.85);
  skin.onBeforeCompile = (s) => {
    patchCommon(s, shared, 0.95);
    patchSurface(s, { map: pores, repeat: 21, strength: 0.16, where: 'skin' });
    s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_fragment>', SCALP_HAIR);
  };
  skin.customProgramCacheKey = () => 'lucia-piel';

  const cloth = new MeshStandardMaterial({
    map: srcBody.map,
    normalMap: srcBody.normalMap,
    roughnessMap: srcBody.roughnessMap,
    roughness: 1,
    metalness: 0,
    side: DoubleSide,
  });
  cloth.onBeforeCompile = (s) => {
    patchCommon(s, shared, 1);
    patchSurface(s, { map: weave, repeat: 74, strength: 0.15, where: 'cloth' });
    s.fragmentShader = s.fragmentShader.replace(
      'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;',
      CLOTH_FUZZ,
    );
  };
  cloth.customProgramCacheKey = () => 'lucia-tela';

  const eyes = new MeshPhysicalMaterial({
    map: srcEyes.map,
    roughness: 0.42,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.035,
    clearcoatNormalMap: cornea,
    // La capa de abajo casi no brilla: así la pupila queda negra de verdad.
    specularIntensity: 0.3,
    side: FrontSide,
  });
  eyes.onBeforeCompile = (s) => {
    s.uniforms['uEnvTint'] = shared.uEnvTint;
    s.uniforms['uLids'] = shared.uLids;
    s.uniforms['uEyeRot'] = shared.uEyeRot;
    s.uniforms['uEyeBall'] = shared.uEyeBall;
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform mat3 uEyeRot[ 2 ];\nuniform vec4 uEyeBall[ 2 ];\nvarying vec3 vLuciaEye;\nvarying vec2 vLuciaDir;',
      )
      .replace('#include <begin_vertex>', EYE_VERTEX);
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 uEnvTint;\nuniform vec4 uLids;\nvarying vec3 vLuciaEye;\nvarying vec2 vLuciaDir;',
      )
      .replace('#include <map_fragment>', EYE_MAP)
      .replace(
        '#include <lights_fragment_maps>',
        '#include <lights_fragment_maps>\n irradiance *= uEnvTint;\n radiance *= uEnvTint;\n clearcoatRadiance *= uEnvTint;',
      )
      .replace('#include <aomap_fragment>', EYE_LID)
      .replace('#include <tonemapping_fragment>', GRADE);
  };
  eyes.customProgramCacheKey = () => 'lucia-ojos';

  // Pelo suelto y pestañas: un pase opaco para lo denso y otro mezclado para las puntas.
  const hairSolid = new MeshStandardMaterial({
    map: srcHair.map,
    roughness: 0.55,
    metalness: 0,
    side: DoubleSide,
    alphaTest: 0.62,
  });
  const hairSoft = new MeshStandardMaterial({
    map: srcHair.map,
    roughness: 0.55,
    metalness: 0,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    alphaTest: 0.02,
  });
  for (const m of [hairSolid, hairSoft]) {
    m.onBeforeCompile = (s) => patchCommon(s, shared, 0.8);
    m.customProgramCacheKey = () => 'lucia-pelo';
  }

  for (const m of [srcSkin, srcBody, srcEyes, srcHair]) m.dispose();
  meshes.head.material = skin;
  meshes.body.material = cloth;
  meshes.eyes.material = eyes;
  meshes.hair.material = hairSolid;

  return {
    skin,
    cloth,
    eyes,
    hairSolid,
    hairSoft,
    dispose() {
      for (const m of [skin, cloth, eyes, hairSolid]) {
        m.map?.dispose();
        m.normalMap?.dispose();
        m.roughnessMap?.dispose();
      }
      for (const t of [pores, weave, cornea]) t.dispose();
      for (const m of [skin, cloth, eyes, hairSolid, hairSoft]) m.dispose();
    },
  };
}
