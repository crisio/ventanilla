"""
Construye a Lucía (lucia-raw.glb) a partir de Microsoft RocketBox (MIT).

  python -I build_lucia.py --rbx <clon de Microsoft-Rocketbox> --out <carpeta de trabajo>

Qué hace:
  1. Cabeza y pelo de Female_Adult_11 + saco y camisa de Business_Female_01.
     Los dos usan el mismo esqueleto y el mismo tamaño, así que encajan debajo
     del cuello de la camisa sin costura visible.
  2. Subdivide una vez la malla con sus 67 formas faciales (Catmull-Clark es
     lineal: se evalúa cada forma por separado y el orden de vértices no cambia).
  3. Cambia los globos oculares por esferas limpias con un iris propio.
  4. Tiñe el saco de azul añil, iguala la piel de las manos con la del cuello.
  5. Esculpe la sonrisa y el reposo del rostro.
  6. Copia la captura de movimiento (mismo Biped) y crea los ademanes propios.

Se corre sin interfaz con `pip install bpy==5.3.1 pillow`. Ver README.md.
"""
import argparse
import glob
import math
import os
import re
import sys

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from PIL import Image, ImageDraw, ImageFilter

HEAD_SRC = 'Assets/Avatars/Adults/Female_Adult_11'
BODY_SRC = 'Assets/Avatars/Professions/Business_Female_01'
ANIM_SRC = 'Assets/Animations/all_animations_max_motextr_static'
FPS = 30

# Se corta por debajo de la cadera: ningún encuadre la muestra.
CUT_Z = 0.84

# (nombre, archivo). Todos los clips de RocketBox empiezan y terminan en la misma
# postura neutra, así que ciclan y se funden entre sí sin saltos.
CLIPS = [
    ('idle_breathe', 'f_idle_breathe_03'),
    ('idle_shift', 'f_idle_neutral_02'),
    ('listen', 'f_gestic_listen_neutral_01'),
    ('talk_calm', 'f_gestic_talk_neutral_01'),
    ('talk_open', 'f_gestic_talk_relaxed_01'),
    ('talk_sure', 'f_gestic_talk_self-assured_01'),
]

# El peso del cuerpo se balancea hasta 15 cm en la captura; en una pantalla
# vertical eso la saca de cuadro. Las piernas no se ven, así que se amortigua.
SWAY = 0.4

DROP_BONES = re.compile(
    r'(MJaw|BottomLip|MTongue|MouthBottom|Masseter|UpperLip|Upperlip|Caninus|EyeBlink|MouthCorner|Cheek|Eyebrow|MNose'
    r'|Thigh|Calf|Foot|Toe)')


# ---------------------------------------------------------------- utilidades

def log(*a):
    print('[lucia]', *a, flush=True)


def import_fbx(rbx, src):
    before = set(bpy.data.objects)
    path = glob.glob(os.path.join(rbx, src, 'Export', '*_facial.fbx'))[0]
    bpy.ops.import_scene.fbx(filepath=path, use_image_search=False, use_anim=False)
    new = [o for o in bpy.data.objects if o not in before]
    arm = next(o for o in new if o.type == 'ARMATURE')
    mesh = next(o for o in new if o.type == 'MESH')
    for o in (arm, mesh):
        o.animation_data_clear()
    bpy.ops.object.select_all(action='DESELECT')
    for o in (arm, mesh):
        o.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return arm, mesh


def normalize_key(name):
    m = re.match(r'AA_VI_\d+_(\w+)$', name)
    if m:
        v = m.group(1)
        return 'viseme_' + {'Sil': 'sil', 'TH': 'TH'}.get(v, v)
    m = re.match(r'AK_\d+_(\w+)$', name)
    if m:
        v = m.group(1)
        return v[0].lower() + v[1:]
    return None


def split_by_material(src, name, pred):
    """Copia `src` y conserva solo las caras cuyo material cumple `pred`."""
    ob = src.copy()
    ob.data = src.data.copy()
    ob.name = ob.data.name = name
    bpy.context.collection.objects.link(ob)
    names = [m.name for m in ob.data.materials]
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if not pred(names[f.material_index])], context='FACES')
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def components(me):
    parent = list(range(len(me.vertices)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for p in me.polygons:
        r = find(p.vertices[0])
        for v in p.vertices[1:]:
            parent[find(v)] = r
    out = {}
    for v in range(len(me.vertices)):
        out.setdefault(find(v), []).append(v)
    return list(out.values())


def delete_verts(ob, idx):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in idx], context='VERTS')
    bm.to_mesh(ob.data)
    bm.free()


def filter_keys(ob):
    """Deja solo ARKit + visemas, con nombres normalizados."""
    kb = ob.data.shape_keys.key_blocks
    for k in list(kb)[1:]:
        n = normalize_key(k.name)
        if n is None:
            ob.shape_key_remove(k)
        else:
            k.name = n
            k.value = 0


def drop_keys(ob):
    if ob.data.shape_keys:
        ob.shape_key_clear()


def merge_facial_weights(ob, arm):
    """Los huesos de la cara y las piernas no se animan: su peso pasa al ancestro que queda."""
    def target(b):
        while DROP_BONES.search(b.name):
            b = b.parent
        return b.name
    remap = {b.name: target(b) for b in arm.data.bones}
    me = ob.data
    names = {g.index: g.name for g in ob.vertex_groups}
    acc = []
    for v in me.vertices:
        d = {}
        for g in v.groups:
            n = remap[names[g.group]]
            d[n] = d.get(n, 0) + g.weight
        s = sum(d.values()) or 1
        acc.append({k: w / s for k, w in d.items()})
    ob.vertex_groups.clear()
    groups = {}
    for i, d in enumerate(acc):
        for n, w in d.items():
            if n not in groups:
                groups[n] = ob.vertex_groups.new(name=n)
            groups[n].add([i], w, 'REPLACE')


def to_quads(ob):
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.tris_convert_to_quads(face_threshold=math.radians(45), shape_threshold=math.radians(50),
                                       uvs=True, materials=True, sharp=False, seam=False)
    bpy.ops.object.mode_set(mode='OBJECT')


def subdivide(ob, boundary='PRESERVE_CORNERS', passes=6):
    """
    Un nivel de subdivisión que conserva pesos, UV y formas faciales.

    Catmull-Clark encoge: abre los labios y descubre los ojos. Para evitarlo se
    corrige la malla de control hasta que la superficie pasa por los vértices
    originales. Todo es lineal, así que vale igual para cada forma.
    """
    me = ob.data
    n = len(me.vertices)
    keys = []
    if me.shape_keys:
        for k in me.shape_keys.key_blocks:
            co = np.empty(n * 3, np.float32)
            k.data.foreach_get('co', co)
            keys.append((k.name, co))
        ob.shape_key_clear()
    else:
        co = np.empty(n * 3, np.float32)
        me.vertices.foreach_get('co', co)
        keys.append(('Basis', co))
    has_keys = len(keys) > 1
    for m in list(ob.modifiers):
        ob.modifiers.remove(m)
    mod = ob.modifiers.new('sub', 'SUBSURF')
    mod.levels = mod.render_levels = 1
    mod.boundary_smooth = boundary
    mod.uv_smooth = 'PRESERVE_BOUNDARIES'
    dg = bpy.context.evaluated_depsgraph_get()

    def evaluate(co):
        me.vertices.foreach_set('co', co)
        me.update()
        dg.update()
        ev = ob.evaluated_get(dg)
        em = ev.to_mesh()
        out = np.empty(len(em.vertices) * 3, np.float32)
        em.vertices.foreach_get('co', out)
        ev.to_mesh_clear()
        return out

    def control(co):
        c = co.copy()
        for _ in range(passes):
            c += 0.9 * (co - evaluate(c)[:n * 3])
        return c

    base = control(keys[0][1])
    results = [('Basis', evaluate(base))]
    err0 = np.abs(evaluate(keys[0][1])[:n * 3] - keys[0][1]).max()
    err1 = np.abs(results[0][1][:n * 3] - keys[0][1]).max()
    log(f'subdivisión de {ob.name}: desvío {err0 * 1000:.2f} mm -> {err1 * 1000:.2f} mm')
    for name, co in keys[1:]:
        results.append((name, evaluate(control(co))))
    me.vertices.foreach_set('co', base)
    me.update()
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier='sub')
    if has_keys:
        for name, co in results:
            k = ob.shape_key_add(name=name, from_mix=False)
            k.data.foreach_set('co', co)
        ob.data.shape_keys.name = ob.name


def shade(ob, angle=None):
    me = ob.data
    for a in ('custom_normal', 'sharp_edge', 'sharp_face'):
        if a in me.attributes:
            me.attributes.remove(me.attributes[a])
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    if angle is not None:
        me.set_sharp_from_angle(angle=math.radians(angle))


# ---------------------------------------------------------------- modelado del rostro

def mouth_mask(me):
    """Vértices del interior de la boca, por su zona del atlas."""
    uv = me.uv_layers[0].data
    out = np.zeros(len(me.vertices), bool)
    for l in me.loops:
        u, w = uv[l.index].uv
        if u < 0.325 and w < 0.372 and not (u > 0.205 and w < 0.13):
            out[l.vertex_index] = True
    return out


def smile_field(P, side):
    """
    Sonrisa de un lado, en metros. La original del modelo solo sube la comisura
    y se lee como una mueca. Al sonreír de verdad la comisura va hacia afuera,
    arriba y atrás, el labio la sigue, y la mejilla sube y se abulta, con el
    surco que baja de la nariz entre las dos.
    """
    x, z, f = P[:, 0] * side, P[:, 2], -P[:, 1]
    D = np.zeros_like(P)
    g = lambda v, c, s: np.exp(-((v - c) / s) ** 2)
    mid = smooth(-0.002, 0.010, x)
    # Labios: se estiran en proporción a la distancia al centro y se curvan.
    u = np.clip(x / 0.0225, 0, 1)
    along = np.where(x > 0.0225, g(x, 0.0225, 0.0135), 1.0) * smooth(-0.001, 0.004, x)
    band = np.where(z > 1.5525, g(z, 1.5525, 0.0145), g(z, 1.5525, 0.0165)) * smooth(0.0, 0.02, f)
    lip = along * band
    D[:, 0] += 0.0082 * u ** 1.1 * lip
    D[:, 2] += (0.0074 * u ** 2.3 - 0.0010 * (1 - u) * smooth(0.0, 0.006, x)) * lip
    D[:, 1] += 0.0046 * u ** 1.8 * lip
    # Mejilla: sube, sale hacia adelante y se junta bajo el ojo.
    apple = g(x, 0.041, 0.0165) * g(z, 1.5795, 0.0150) * smooth(0.0, 0.03, f) * mid
    D[:, 0] += 0.0012 * apple
    D[:, 1] -= 0.0042 * apple
    D[:, 2] += 0.0046 * apple
    # Surco nasolabial: la piel junto a la comisura se hunde un poco.
    ax, az, bx, bz = 0.0195, 1.5725, 0.0335, 1.5530
    t = np.clip(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2), 0, 1)
    d = np.hypot(x - ax - t * (bx - ax), z - az - t * (bz - az))
    D[:, 1] += 0.0014 * np.exp(-(d / 0.0042) ** 2) * np.sin(np.pi * np.clip(0.15 + 0.8 * t, 0, 1)) * mid
    # Aletas de la nariz, apenas.
    D[:, 0] += 0.0010 * g(x, 0.0165, 0.006) * g(z, 1.5765, 0.008) * smooth(0.03, 0.045, f)
    D[:, 0] *= side
    return D


def sculpt_face(ob):
    """
    Ajustes sobre la cabeza de RocketBox: comisuras en reposo sin caída,
    maxilar un poco más fino y una sonrisa propia.
    """
    me = ob.data
    kb = me.shape_keys.key_blocks
    n = len(me.vertices)

    def read(k):
        a = np.empty(n * 3, np.float32)
        k.data.foreach_get('co', a)
        return a.reshape(-1, 3).astype(np.float64)

    P = read(kb[0])
    # Dentro de la boca solo sigue lo que está pegado a los labios; los dientes no se mueven.
    x, f = np.abs(P[:, 0]), -P[:, 1]
    front = np.interp(x, [0, 0.008, 0.016, 0.0225, 0.03], [0.0560, 0.0550, 0.0490, 0.0420, 0.0400])
    follow = np.where(mouth_mask(me), 1 - smooth(0.0015, 0.0065, front - f), 1.0)[:, None]
    smile = {s: smile_field(P, s) * follow for s in (1, -1)}
    rest = 0.24 * (smile[1] + smile[-1])
    z = P[:, 2]
    jaw = np.exp(-((z - 1.532) / 0.030) ** 2) * smooth(0.020, 0.052, x) * smooth(-0.075, -0.02, f)
    rest[:, 0] -= P[:, 0] * 0.065 * jaw
    old = {k.name: read(k) - P for k in kb[1:]}
    Q = P + rest
    # El pliegue que baja de la comisura da cara de disgusto: se alisa.
    e = np.array([ed.vertices[:] for ed in me.edges])
    fold = np.exp(-(((np.abs(Q[:, 0]) - 0.0275) / 0.0060) ** 2 + ((z - 1.5475) / 0.0075) ** 2)) * smooth(0.02, 0.03, f)
    fold = (fold * smooth(0.0225, 0.0255, np.abs(Q[:, 0])) * ~mouth_mask(me))[:, None]
    deg = np.bincount(e.ravel(), minlength=n)[:, None]
    for _ in range(14):
        acc = np.zeros_like(Q)
        np.add.at(acc, e[:, 0], Q[e[:, 1]])
        np.add.at(acc, e[:, 1], Q[e[:, 0]])
        Q = Q + 0.6 * fold * (acc / np.maximum(deg, 1) - Q)
    kb[0].data.foreach_set('co', Q.astype(np.float32).ravel())
    me.vertices.foreach_set('co', Q.astype(np.float32).ravel())
    for k in kb[1:]:
        d = old[k.name]
        if k.name == 'mouthSmileLeft':
            d = smile[1]
        elif k.name == 'mouthSmileRight':
            d = smile[-1]
        k.data.foreach_set('co', (Q + d).astype(np.float32).ravel())
    me.update()
    log(f'rostro: reposo hasta {np.linalg.norm(rest, axis=1).max() * 1000:.1f} mm, sonrisa hasta {np.linalg.norm(smile[1], axis=1).max() * 1000:.1f} mm')


# ---------------------------------------------------------------- texturas

def load_rgb(path, size=None):
    im = Image.open(path).convert('RGB')
    if size and im.size[0] != size:
        im = im.resize((size, size), Image.LANCZOS)
    return np.asarray(im).astype(np.float32) / 255


def save(arr, path):
    Image.fromarray((np.clip(arr, 0, 1) * 255 + 0.5).astype(np.uint8)).save(path)


def blur(a, r):
    """Gaussiano por FFT (bordes cíclicos); acepta canales extra."""
    a = np.asarray(a, np.float32)
    h, w = a.shape[:2]
    gy = np.exp(-2 * (math.pi * r * np.fft.fftfreq(h)) ** 2)
    gx = np.exp(-2 * (math.pi * r * np.fft.rfftfreq(w)) ** 2)
    g = gy[:, None] * gx[None]
    if a.ndim == 3:
        return np.stack([blur(a[..., i], r) for i in range(a.shape[2])], -1)
    return np.fft.irfft2(np.fft.rfft2(a) * g, s=(h, w)).astype(np.float32)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def lum(a):
    return a @ np.array([0.2126, 0.7152, 0.0722], np.float32)


def ellipse(shape, cx, cy, rx, ry, soft):
    h, w = shape
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2)
    return 1 - smooth(1 - soft, 1 + soft, d)


def build_head_textures(rbx, out):
    t = os.path.join(rbx, HEAD_SRC, 'Textures', 'f011_head_')
    c = load_rgb(t + 'color.tga')
    n = load_rgb(t + 'normal.tga')
    s = lum(load_rgb(t + 'specular.tga'))
    h, w = s.shape
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    L = lum(c)
    hi, lo = c.max(2), c.min(2)
    sat = (hi - lo) / np.maximum(hi, 1e-3)
    # Piel: tono cálido y claro; se descarta el pelo (oscuro) y la boca/ojos/moño.
    skin = smooth(0.22, 0.38, L) * smooth(0.18, 0.30, sat) * (c[..., 0] > c[..., 2])
    lower = np.ones_like(L)
    lower[(y > 1270) & (x < 700)] = 0          # boca, lengua y globo ocular
    lower[(y > 1330) & ((x < 860) | (x > 1330))] = 0  # rizos del moño
    lower[y < 230] = 0                          # cinta
    skin *= lower
    skin = blur(skin, 3)
    # Un poco más canela y menos rosada que el original.
    tone = np.array([0.975, 0.925, 0.885], np.float32)
    c = c * (1 - skin[..., None] * (1 - tone))
    # Cejas con más cuerpo: se oscurecen los pelos y se rellena un poco entre ellos.
    ref = blur(L, 26)
    for cx in (868, 1160):
        m = ellipse(L.shape, cx, 505, 112, 30, 0.35)
        hairs = smooth(0.02, 0.13, ref - L)
        k = m * np.clip(0.75 * blur(hairs, 2.2) + 0.25 * hairs, 0, 1)
        c = c * (1 - k[..., None] * np.array([0.27, 0.32, 0.35], np.float32))
    # Labios con color natural.
    lips = ellipse(L.shape, 1022, 838, 104, 47, 0.32)
    c = c * (1 - lips[..., None] * (1 - np.array([0.93, 0.76, 0.76], np.float32)))
    # Rubor muy suave en los pómulos.
    for cx in (735, 1310):
        m = ellipse(L.shape, cx, 740, 150, 100, 0.9) * skin * 0.5
        c = c * (1 - m[..., None] * (1 - np.array([1.03, 0.90, 0.88], np.float32)))
    # La cinta dorada del pelo pasa al azul de la casa.
    rib = smooth(0.3, 0.5, sat) * (y < 188) * smooth(0.12, 0.3, L)
    rib = blur(rib, 2)
    c = c * (1 - rib[..., None]) + rib[..., None] * (L[..., None] * np.array([0.16, 0.30, 0.86], np.float32) * 1.1)
    # Dientes un poco más limpios (el atlas los trae amarillentos y oscuros).
    teeth = ((y > 1500) & (y < 1820) & (x < 300)) * smooth(0.30, 0.42, L)
    teeth = blur(teeth.astype(np.float32), 2)
    g = lum(c)[..., None]
    c = c * (1 - teeth[..., None]) + teeth[..., None] * (c * 0.45 + g * 0.55) * np.array([1.12, 1.09, 1.04], np.float32)
    # Lengua y paladar: en el atlas son casi negros y la boca abierta parecía un hueco.
    inner = ((y > 1270) & (x < 420)).astype(np.float32) * (1 - teeth)
    c = c * (1 + inner[..., None] * np.array([1.5, 1.15, 1.15], np.float32)) + inner[..., None] * np.array([0.05, 0.014, 0.014], np.float32)
    save(c, os.path.join(out, 'head_color.png'))
    save(n, os.path.join(out, 'head_normal.png'))
    # Rugosidad a partir del especular original. R = máscara de piel (para el shader).
    rough = 0.60 - 0.62 * np.clip(s, 0, 0.45)
    hair = (1 - skin) * lower
    rough = rough * (1 - hair) + 0.52 * hair
    rough = rough * (1 - lips) + (0.40 - 0.35 * np.clip(s, 0, 0.4)) * lips
    mouth = ((y > 1270) & (x < 700)).astype(np.float32)
    rough = rough * (1 - mouth) + 0.30 * mouth
    save(np.stack([skin, rough, np.zeros_like(rough)], -1), os.path.join(out, 'head_orm.png'))
    neck = (y > 1050) & (y < 1250) & (skin > 0.9)
    return c[neck].reshape(-1, 3)


def match_color(px, ref):
    """Reinhard en log-RGB: iguala media y contraste."""
    lp, lr = np.log(np.maximum(px, 0.01)), np.log(np.maximum(ref, 0.01))
    k = np.clip(lr.std(0) / lp.std(0), 0.6, 1.0)
    return np.exp((lp - lp.mean(0)) * k + lr.mean(0))


def build_body_textures(rbx, out, neck_px):
    t = os.path.join(rbx, BODY_SRC, 'Textures', 'f014_body_')
    c = load_rgb(t + 'color.tga')
    n = load_rgb(t + 'normal.tga')
    s = lum(load_rgb(t + 'specular.tga'))
    h, w = s.shape
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    L = lum(c)
    hands = ((y < 625) & ((x < 640) | (x > 1410))) & (L > 0.12)
    c2 = c.copy()
    c2[hands] = match_color(c[hands], neck_px)
    hm = blur(hands.astype(np.float32), 1.5)
    # Camisa: clara y azulada -> blanco cálido, conservando sus pliegues.
    shirt = smooth(0.32, 0.52, L) * (1 - hm)
    cloth = (1 - smooth(0.32, 0.52, L)) * (1 - hm)
    Ls = np.clip(L / 0.80, 0, 1.12)
    white = np.stack([Ls * 0.90, Ls * 0.885, Ls * 0.86], -1)
    # Saco: añil. El detalle sale de la luz de la textura original.
    # (solo el fino: las arrugas grandes ya las da la luz sobre el mapa de normales).
    base = np.maximum(blur(L, 10), 0.03)
    detail = np.clip(L / base, 0.5, 1.8) ** 0.6
    shade_low = np.clip(blur(L, 40) / 0.115, 0.6, 1.3) ** 0.18
    anil = np.array([0.086, 0.158, 0.425], np.float32)
    blazer = anil * (detail * shade_low)[..., None]
    c = c2 * hm[..., None] + white * shirt[..., None] + blazer * cloth[..., None]
    save(c, os.path.join(out, 'body_color.png'))
    save(n, os.path.join(out, 'body_normal.png'))
    rough = 0.86 * cloth + 0.78 * shirt + (0.62 - 0.35 * np.clip(s, 0, 0.6)) * hm
    metal_btn = smooth(0.35, 0.6, s) * (1 - hm)
    rough = rough * (1 - metal_btn) + 0.38 * metal_btn
    # R = piel; el shader usa (1 - R) para la trama de la tela.
    save(np.stack([hm, rough, np.zeros_like(rough)], -1), os.path.join(out, 'body_orm.png'))


def build_hair_texture(rbx, out):
    im = Image.open(os.path.join(rbx, HEAD_SRC, 'Textures', 'f011_opacity_color.tga')).convert('RGBA')
    a = np.asarray(im).astype(np.float32) / 255
    rgb, al = a[..., :3], a[..., 3]
    # Se extiende el color del pelo por debajo de lo transparente: sin halos oscuros.
    acc, wgt = rgb * al[..., None], al.copy()
    filled = rgb.copy()
    done = al > 0.6
    for r in (2, 4, 8, 16, 32, 64):
        ba, bw = blur(acc, r), blur(wgt, r)
        ok = (bw > 0.02) & ~done
        filled[ok] = ba[ok] / bw[ok][:, None]
        done |= ok
    out_im = np.concatenate([np.clip(filled, 0, 1), al[..., None]], -1)
    Image.fromarray((out_im * 255 + 0.5).astype(np.uint8), 'RGBA').save(os.path.join(out, 'hair_color.png'))


def build_eye_texture(out, size=1024, theta_max=1.25, theta_iris=0.385):
    """Ojo dibujado: proyección polar equidistante, iris café con fibras y anillo limbal."""
    rng = np.random.default_rng(11)
    y, x = np.mgrid[0:size, 0:size].astype(np.float32)
    dx, dy = (x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1
    r = np.sqrt(dx * dx + dy * dy) * theta_max
    a = np.arctan2(dy, dx)
    ri = r / theta_iris
    # Fibras: suma de senos con fase aleatoria, moduladas en radio.
    fib = np.zeros_like(r)
    for k in rng.integers(14, 130, 46):
        fib += np.sin(a * int(k) + rng.uniform(0, 6.28) + rng.uniform(-3, 3) * ri + 0.6 * np.sin(5 * ri + rng.uniform(0, 6.28))) / 46 ** 0.5
    fib = np.clip(0.5 + 0.23 * fib, 0, 1)
    crypt = np.zeros_like(r)
    for k in (5, 7, 9, 13):
        crypt += np.sin(a * k + rng.uniform(0, 6.28) + 2.0 * ri)
    crypt = 0.5 + crypt / 8
    inner, mid, outer = (np.array(v, np.float32) for v in ([0.42, 0.245, 0.105], [0.30, 0.160, 0.070], [0.085, 0.045, 0.026]))
    t1, t2 = smooth(0.42, 0.72, ri + 0.10 * (crypt - 0.5))[..., None], smooth(0.76, 1.02, ri)[..., None]
    iris = (inner * (1 - t1) + mid * t1) * (1 - t2) + outer * t2
    iris = iris * (0.55 + 0.95 * fib)[..., None]
    pupil = smooth(0.355, 0.40, ri + 0.012 * (fib - 0.5))[..., None]
    iris = iris * pupil + np.array([0.012, 0.009, 0.008], np.float32) * (1 - pupil)
    # Esclerótica: marfil, más rosada y oscura hacia los bordes.
    far = smooth(0.45, 1.15, r)[..., None]
    scl = np.array([0.83, 0.79, 0.755], np.float32) * (1 - far) + np.array([0.68, 0.50, 0.45], np.float32) * far
    noise = blur(rng.random((size, size)), 9)
    scl = scl * (1 + 1.6 * (noise - noise.mean()))[..., None]
    veins = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(veins)
    for _ in range(26):
        side = rng.choice([0.0, math.pi]) + rng.normal(0, 0.5)
        rr = 0.95
        px, py = math.cos(side) * rr, math.sin(side) * rr
        ang = side + math.pi + rng.normal(0, 0.3)
        pts = [((px + 1) / 2 * size, (py + 1) / 2 * size)]
        for _ in range(int(rng.integers(6, 15))):
            ang += rng.normal(0, 0.35)
            px += math.cos(ang) * 0.03
            py += math.sin(ang) * 0.03
            pts.append(((px + 1) / 2 * size, (py + 1) / 2 * size))
        d.line(pts, fill=int(rng.integers(60, 150)), width=int(rng.integers(1, 3)))
    v = np.asarray(veins.filter(ImageFilter.GaussianBlur(1.6))).astype(np.float32)[..., None] / 255
    scl = scl * (1 - 0.35 * v * np.array([0.25, 1, 1], np.float32))
    limb = smooth(0.93, 1.09, ri)[..., None]
    c = iris * (1 - limb) + scl * limb
    # Sombra suave alrededor del limbo.
    c *= (1 - 0.18 * np.exp(-((ri - 1.05) / 0.10) ** 2))[..., None]
    save(c, os.path.join(out, 'eye_color.png'))


# ---------------------------------------------------------------- materiales

def material(name, color, normal=None, orm=None, alpha=False, normal_strength=1.0):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    nt.nodes.clear()
    o = nt.nodes.new('ShaderNodeOutputMaterial')
    p = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(p.outputs[0], o.inputs[0])

    def tex(path, data):
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = bpy.data.images.load(path)
        if data:
            t.image.colorspace_settings.name = 'Non-Color'
        return t
    c = tex(color, False)
    nt.links.new(c.outputs[0], p.inputs['Base Color'])
    if alpha:
        nt.links.new(c.outputs[1], p.inputs['Alpha'])
    if normal:
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nm.inputs['Strength'].default_value = normal_strength
        nt.links.new(tex(normal, True).outputs[0], nm.inputs['Color'])
        nt.links.new(nm.outputs[0], p.inputs['Normal'])
    if orm:
        sp = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(tex(orm, True).outputs[0], sp.inputs[0])
        nt.links.new(sp.outputs[1], p.inputs['Roughness'])
        nt.links.new(sp.outputs[2], p.inputs['Metallic'])
    else:
        p.inputs['Roughness'].default_value = 0.5
    return m


def set_material(ob, m):
    ob.data.materials.clear()
    ob.data.materials.append(m)
    ob.data.polygons.foreach_set('material_index', [0] * len(ob.data.polygons))


# ---------------------------------------------------------------- ojos

def fit_sphere(P):
    A = np.c_[2 * P, np.ones(len(P))]
    b = (P ** 2).sum(1)
    x = np.linalg.lstsq(A, b, rcond=None)[0]
    return x[:3], math.sqrt(x[3] + x[:3] @ x[:3])


def make_eyes(head, arm, mat, theta_max=1.25):
    """Quita los globos originales y pone casquetes esféricos en el mismo lugar."""
    me = head.data
    V = np.array([v.co for v in me.vertices])
    names = {g.index: g.name for g in head.vertex_groups}
    verts, faces, uvs, groups = [], [], [], []
    kill = []
    for comp in components(me):
        gs = {names[g.group] for v in comp for g in me.vertices[v].groups}
        if len(gs) != 1 or not gs & {'Bip01 LEye', 'Bip01 REye'}:
            continue
        bone = gs.pop()
        c, r = fit_sphere(V[comp])
        log('ojo', bone, 'centro', np.round(c, 4), 'radio', round(r, 5), 'hueso', np.round(arm.data.bones[bone].head_local[:], 4))
        kill += comp
        rings, segs = 20, 40
        base = len(verts)
        verts.append(c + np.array([0, -r, 0]))
        uvs.append((0.5, 0.5))
        for i in range(1, rings + 1):
            th = theta_max * i / rings
            for j in range(segs):
                ph = 2 * math.pi * j / segs
                verts.append(c + r * np.array([math.sin(th) * math.cos(ph), -math.cos(th), math.sin(th) * math.sin(ph)]))
                k = 0.5 * i / rings
                uvs.append((0.5 + k * math.cos(ph), 0.5 + k * math.sin(ph)))
        for j in range(segs):
            faces.append((base, base + 1 + j, base + 1 + (j + 1) % segs))
        for i in range(rings - 1):
            for j in range(segs):
                a, b = base + 1 + i * segs + j, base + 1 + i * segs + (j + 1) % segs
                faces.append((a, a + segs, b + segs, b))
        groups.append((bone, range(base, len(verts)), c))
    delete_verts(head, kill)
    nm = bpy.data.meshes.new('Eyes')
    nm.from_pydata([tuple(v) for v in verts], [], faces)
    ul = nm.uv_layers.new(name='UVMap')
    for l in nm.loops:
        ul.data[l.index].uv = uvs[l.vertex_index]
    ob = bpy.data.objects.new('Eyes', nm)
    bpy.context.collection.objects.link(ob)
    for bone, idx, c in groups:
        ob.vertex_groups.new(name=bone).add(list(idx), 1.0, 'REPLACE')
    ob.data.materials.append(mat)
    shade(ob)
    return {b: c for b, _, c in groups}


def bake_ao(targets, occluders, rays=128, reach=0.22):
    """
    Oclusión ambiental por vértice (atributo `_ao`). Con ella el cuello queda
    en sombra bajo el mentón, la camisa bajo la solapa y la boca por dentro
    oscura, sin gastar un mapa más.
    """
    from mathutils.bvhtree import BVHTree
    V, F = [], []
    for ob in occluders:
        b = len(V)
        V += [v.co[:] for v in ob.data.vertices]
        F += [tuple(b + i for i in p.vertices) for p in ob.data.polygons]
    tree = BVHTree.FromPolygons(V, F)
    rng = np.random.default_rng(3)
    u, v = (np.arange(rays) + 0.5) / rays, (np.arange(rays) * 0.61803398875) % 1
    r, a = np.sqrt(u), 2 * math.pi * v
    dirs = np.stack([r * np.cos(a), r * np.sin(a), np.sqrt(1 - u)], -1)
    for ob in targets:
        me = ob.data
        out = np.ones(len(me.vertices), np.float32)
        for i, vert in enumerate(me.vertices):
            n = vert.normal
            t = n.orthogonal().normalized()
            basis = np.array([t[:], n.cross(t)[:], n[:]])
            ang = rng.uniform(0, 6.28)
            c, s = math.cos(ang), math.sin(ang)
            D = (dirs @ np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])) @ basis
            o = vert.co + n * 0.0012
            occ = 0.0
            for d in D:
                hit = tree.ray_cast(o, d, reach)
                if hit[0] is not None:
                    occ += (1 - hit[3] / reach) ** 0.7
            out[i] = 1 - occ / rays
        # Un paso de suavizado entre vecinos quita el grano.
        for _ in range(2):
            acc, cnt = out.copy(), np.ones_like(out)
            for e in me.edges:
                x, y = e.vertices
                acc[x] += out[y]
                acc[y] += out[x]
                cnt[x] += 1
                cnt[y] += 1
            out = acc / cnt
        if ob.name == 'Head':
            # Boca por dentro: cerrada está tapada del todo, pero al hablar se
            # tienen que ver los dientes y la lengua. Oscurece hacia la garganta.
            mouth = mouth_mask(me)
            depth = np.array([v.co.y for v in me.vertices])
            front = depth[mouth].min()
            inside = np.interp(depth - front, [0.0, 0.012, 0.045], [0.95, 0.80, 0.50])
            out = np.where(mouth, np.maximum(out, inside), out)
            # Las comisuras quedarían casi negras.
            d = np.array([math.hypot(abs(v.co.x) - 0.0255, v.co.z - 1.5515) for v in me.vertices])
            out = np.maximum(out, 0.62 * np.exp(-(d / 0.0065) ** 2))
        at = me.attributes.new('_ao', 'FLOAT', 'POINT')
        at.data.foreach_set('value', out.astype(np.float32))
        log('oclusión', ob.name, f'mín {out.min():.2f} media {out.mean():.2f}')


# ---------------------------------------------------------------- animación

def read_clip(rbx, fname):
    """Matrices de mundo (cuadros, huesos, 4, 4) de un clip de RocketBox."""
    before = set(bpy.data.objects)
    acts = set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=os.path.join(rbx, ANIM_SRC, fname + '.max.fbx'), use_image_search=False)
    new = [o for o in bpy.data.objects if o not in before]
    arm = next(o for o in new if o.type == 'ARMATURE')
    act = next(a for a in bpy.data.actions if a not in acts and a.name.startswith('Bip01|'))
    f0, f1 = (int(round(v)) for v in act.frame_range)
    names = [b.name for b in arm.data.bones if 'Nub' not in b.name and not DROP_BONES.search(b.name)]
    W = np.zeros((f1 - f0 + 1, len(names), 4, 4))
    for i, fr in enumerate(range(f0, f1 + 1)):
        bpy.context.scene.frame_set(fr)
        mw = np.array(arm.matrix_world)
        for j, n in enumerate(names):
            W[i, j] = mw @ np.array(arm.pose.bones[n].matrix)
    for o in new:
        bpy.data.objects.remove(o, do_unlink=True)
    for a in list(bpy.data.actions):
        if a not in acts:
            bpy.data.actions.remove(a)
    R = W[:, :, :3, :3]
    R = R / np.linalg.norm(R, axis=2, keepdims=True)
    return names, R, W[:, :, :3, 3]


def mat_to_quat(R):
    return np.array([Matrix(r).to_quaternion()[:] for r in R.reshape(-1, 3, 3)]).reshape(R.shape[:-2] + (4,))


def slerp_arr(a, b, t):
    d = (a * b).sum(-1, keepdims=True)
    b = np.where(d < 0, -b, b)
    q = a * (1 - t) + b * t
    return q / np.linalg.norm(q, axis=-1, keepdims=True)


class Skeleton:
    """Jerarquía y postura de reposo, para pasar de mundo a rotaciones locales."""

    def __init__(self, arm, skip):
        self.arm = arm
        self.order = [b.name for b in arm.data.bones if b.name not in skip]
        self.parent = {b.name: b.parent.name if b.parent else None for b in arm.data.bones}
        self.rest = {b.name: np.array(b.matrix_local.to_3x3().normalized()) for b in arm.data.bones}
        self.head = {b.name: np.array(b.head_local) for b in arm.data.bones}
        self.root = self.order[0]

    def local(self, names, R):
        """Rotaciones locales (cuaterniones) de cada hueso a partir de las de mundo."""
        idx = {n: i for i, n in enumerate(names)}
        q = {}
        for b in self.order:
            p = self.parent[b]
            if p is None:
                m = self.rest[b].T @ R[:, idx[b]]
            else:
                rel = self.rest[p].T @ self.rest[b]
                m = rel.T @ (np.transpose(R[:, idx[p]], (0, 2, 1)) @ R[:, idx[b]])
            q[b] = mat_to_quat(m)
        return q

    def world(self, q, loc, f):
        """Cinemática directa de un cuadro: {hueso: (R, P)}."""
        out = {}
        for b in self.order:
            p = self.parent[b]
            m = np.array(Quaternion(q[b][f]).to_matrix())
            if p is None:
                out[b] = (self.rest[b] @ m, self.head[b] + self.rest[b] @ loc[f])
            else:
                Rp, Pp = out[p]
                rel = self.rest[p].T @ self.rest[b]
                out[b] = (Rp @ rel @ m, Pp + Rp @ self.rest[p].T @ (self.head[b] - self.head[p]))
        return out


def retarget(sk, names, R, P):
    """Clip de RocketBox -> rotaciones locales y posición de la pelvis, con el balanceo amortiguado."""
    q = sk.local(names, R)
    d = P[:, names.index(sk.root)] - sk.head[sk.root]
    d[:, :2] *= SWAY
    return q, d @ sk.rest[sk.root]


def write_clip(sk, name, q, loc):
    arm = sk.arm
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    arm.animation_data.action = act
    for b in sk.order:
        Q = q[b].copy()
        for j in range(1, len(Q)):
            if (Q[j] * Q[j - 1]).sum() < 0:
                Q[j] = -Q[j]
        for ch in range(4):
            fill(act.fcurve_ensure_for_datablock(arm, f'pose.bones["{b}"].rotation_quaternion', index=ch), Q[:, ch])
    for ch in range(3):
        fill(act.fcurve_ensure_for_datablock(arm, f'pose.bones["{sk.root}"].location', index=ch), loc[:, ch])
    # Una pista NLA por clip: es lo que el exportador convierte en animaciones.
    slot = arm.animation_data.action_slot
    arm.animation_data.action = None
    tr = arm.animation_data.nla_tracks.new()
    tr.name = name
    st = tr.strips.new(name, 0, act)
    st.action_slot = slot
    tr.mute = True
    log('clip', name, f'{(len(loc) - 1) / FPS:.2f} s')


# ------------------------------------------------ gestos de elaboración propia
#
# El saludo de RocketBox estira el brazo por encima de la cabeza: en vertical la
# mano se sale. Aquí se posan el saludo chico (codo abajo, palma al cliente), la
# mano en el pecho y las palmas que presentan, y se animan sobre la respiración.

def frame_from(a, n):
    x = a / np.linalg.norm(a)
    z = np.cross(x, n)
    z /= np.linalg.norm(z)
    return np.stack([x, np.cross(z, x), z], 1)


def reach(sk, base, ref, side, wrist, elbow_hint, fingers, palm):
    """
    Cinemática inversa de dos huesos. `ref` es una postura capturada parecida: de
    ahí salen la torsión del brazo y los dedos. Devuelve rotaciones locales.
    """
    B = lambda n: f'Bip01 {side} {n}'
    up, fo, ha = B('UpperArm'), B('Forearm'), B('Hand')
    S0, E0, H0 = ref[up][1], ref[fo][1], ref[ha][1]
    S = base[up][1]
    l1, l2 = np.linalg.norm(E0 - S0), np.linalg.norm(H0 - E0)
    d = wrist - S
    D = min(np.linalg.norm(d), (l1 + l2) * 0.995)
    u = d / np.linalg.norm(d)
    W = S + u * D
    a = (l1 * l1 - l2 * l2 + D * D) / (2 * D)
    h = math.sqrt(max(l1 * l1 - a * a, 0))
    e = np.array(elbow_hint, float)
    e -= u * (e @ u)
    e /= np.linalg.norm(e)
    E = S + u * a + e * h
    n0, n1 = np.cross(E0 - S0, H0 - E0), np.cross(E - S, W - E)
    Ru = frame_from(E - S, n1) @ frame_from(E0 - S0, n0).T @ ref[up][0]
    Rf = frame_from(W - E, n1) @ frame_from(H0 - E0, n0).T @ ref[fo][0]
    # Eje X de la mano = dedos, eje Y = palma (en los dos lados del Biped).
    x = np.array(fingers, float)
    x /= np.linalg.norm(x)
    y = np.array(palm, float)
    y -= x * (x @ y)
    y /= np.linalg.norm(y)
    z = np.cross(x, y)
    Rh = np.stack([x, y, z], 1)
    # La mitad del giro de la muñeca la pone el antebrazo: así no se retuerce la manga.
    twist = Rf.T @ Rh
    ang = math.atan2(twist[2, 1] - twist[1, 2], twist[1, 1] + twist[2, 2])
    Rf = Rf @ np.array(Matrix.Rotation(ang * 0.55, 3, 'X'))
    out = {}
    for name, R, parent in ((up, Ru, base[sk.parent[up]][0]), (fo, Rf, Ru), (ha, Rh, Rf)):
        rel = sk.rest[sk.parent[name]].T @ sk.rest[name]
        out[name] = np.array(Matrix(rel.T @ parent.T @ R).to_quaternion())
    return out


def ease(t):
    """Mínimo tirón: arranca y frena como un brazo de verdad."""
    t = np.clip(t, 0, 1)
    return t * t * t * (10 + t * (-15 + 6 * t))


def quat_mul(a, b):
    return np.array((Quaternion(a) @ Quaternion(b))[:])


def axis_quat(axis, deg):
    return np.array(Quaternion(axis, math.radians(deg))[:])


class Gesture:
    """Capa de posturas sobre la respiración, con entradas y salidas suaves."""

    def __init__(self, sk, q, loc, seconds):
        n = int(seconds * FPS) + 1
        self.sk = sk
        self.t = np.arange(n) / FPS
        self.q = {b: q[b][:n].copy() for b in sk.order}
        self.loc = loc[:n].copy()
        self.base = sk.world(self.q, self.loc, 0)

    def window(self, t0, up, t1, down):
        return ease((self.t - t0) / up) * (1 - ease((self.t - t1) / down))

    def blend(self, bone, target, w):
        """`target`: un cuaternión o uno por cuadro."""
        T = np.asarray(target, float)
        if T.ndim == 1:
            T = np.repeat(T[None], len(self.t), 0)
        self.q[bone] = slerp_arr(self.q[bone], T, w[:, None])

    def add(self, bone, axis, deg):
        """Giro añadido, en grados por cuadro, sobre un eje local."""
        for i, d in enumerate(deg):
            if abs(d) > 1e-4:
                self.q[bone][i] = quat_mul(self.q[bone][i], axis_quat(axis, d))


def author_gestures(sk, breathe, talk, relaxed):
    q0, loc0 = breathe
    V = np.array
    side_bones = lambda side: [b for b in sk.order if f'Bip01 {side} Finger' in b]

    def ref_pose(clip, seconds):
        f = int(seconds * FPS)
        return sk.world(clip[0], clip[1], f), {b: clip[0][b][f] for b in sk.order}

    # --- Saludo: codo cerca del cuerpo, palma al cliente, tres vaivenes.
    g = Gesture(sk, q0, loc0, 3.6)
    ref, ref_q = ref_pose(relaxed, 12.4)
    wave = {}
    for k, lean in ((-1, -0.28), (1, 0.14)):
        x = -0.170 + 0.022 * k
        wave[k] = reach(sk, g.base, ref, 'R', V([x, -0.225, 1.372 - 0.006 * k]), (-0.62, 0.25, -1.0),
                        (lean, -0.10, 1.0), (0.10, -1.0, -0.04))
    beat = np.sin((g.t - 0.78) * 2 * math.pi * 1.55)
    grow = ease((g.t - 0.62) / 0.35) * (1 - ease((g.t - 2.35) / 0.5))
    s_ = (0.5 + 0.5 * beat * grow)[:, None]
    for bone, lag in (('Bip01 R UpperArm', 0.0), ('Bip01 R Forearm', 0.03), ('Bip01 R Hand', 0.09)):
        T = slerp_arr(np.repeat(wave[-1][bone][None], len(g.t), 0), np.repeat(wave[1][bone][None], len(g.t), 0),
                      np.interp(g.t - lag, g.t, s_[:, 0])[:, None])
        g.blend(bone, T, g.window(0.05 + lag, 0.78, 2.45 + lag, 0.95))
    w = g.window(0.15, 0.6, 2.55, 0.8)
    open_q = ref_q
    for b in side_bones('R'):
        g.blend(b, open_q[b], w)
    g.add('Bip01 R Clavicle', (0, 0, 1), -5 * w)
    g.add('Bip01 Spine1', (1, 0, 0), 1.5 * w)
    write_clip(sk, 'wave', g.q, g.loc)

    # --- Gracias: mano abierta en el pecho y una inclinación pequeña.
    g = Gesture(sk, q0, loc0, 3.4)
    ref, ref_q = ref_pose(talk, 8.2)
    pose = reach(sk, g.base, ref, 'R', V([-0.085, -0.150, 1.330]), (-1.0, 0.25, -0.85), (0.90, 0.10, 0.42), (0.12, 1.0, 0.02))
    for bone, lag in (('Bip01 R UpperArm', 0.0), ('Bip01 R Forearm', 0.02), ('Bip01 R Hand', 0.08)):
        g.blend(bone, pose[bone], g.window(0.05 + lag, 0.85, 2.05 + lag, 1.0))
    w = g.window(0.1, 0.8, 2.1, 0.9)
    for b in side_bones('R'):
        g.blend(b, open_q[b], w * 0.9)
    bow = g.window(0.55, 0.7, 1.45, 0.9)
    for b, d in (('Bip01 Spine1', 2.5), ('Bip01 Spine2', 2.5), ('Bip01 Neck', 3.5), ('Bip01 Head', 4.0)):
        g.add(b, (0, 0, 1), d * bow)
    write_clip(sk, 'thanks', g.q, g.loc)

    # --- Presentar: las dos palmas se abren hacia adelante, sobre el panel.
    g = Gesture(sk, q0, loc0, 3.8)
    ref, ref_q = ref_pose(talk, 1.6)
    for side, sx, delay, amt in (('R', -1, 0.0, 1.0), ('L', 1, 0.07, 0.96)):
        pose = reach(sk, g.base, ref, side, V([0.112 * sx, -0.205, 1.318]), (sx * 0.75, 0.40, -1.0),
                     (sx * 0.62, -0.62, 0.50), (-sx * 0.10, -0.62, 0.80))
        for bone, lag in ((f'Bip01 {side} UpperArm', 0.0), (f'Bip01 {side} Forearm', 0.04), (f'Bip01 {side} Hand', 0.10)):
            g.blend(bone, pose[bone], g.window(0.05 + delay + lag, 0.8, 2.3 + delay + lag, 1.05) * amt)
        w = g.window(0.2 + delay, 0.6, 2.4 + delay, 0.9)
        for b in side_bones(side):
            g.blend(b, ref_q[b], w)
    write_clip(sk, 'present', g.q, g.loc)


def fill(fc, values):
    fc.keyframe_points.add(len(values))
    co = np.empty(len(values) * 2, np.float32)
    co[0::2] = np.arange(len(values))
    co[1::2] = values
    fc.keyframe_points.foreach_set('co', co)
    fc.keyframe_points.foreach_set('interpolation', [1] * len(values))
    fc.update()


# ---------------------------------------------------------------- principal

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--rbx', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--no-subdiv', action='store_true')
    ap.add_argument('--no-anim', action='store_true')
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS

    neck = build_head_textures(args.rbx, args.out)
    build_body_textures(args.rbx, args.out, neck)
    build_hair_texture(args.rbx, args.out)
    build_eye_texture(args.out)
    log('texturas listas')

    arm, src = import_fbx(args.rbx, HEAD_SRC)
    arm_b, src_b = import_fbx(args.rbx, BODY_SRC)
    for b in arm.data.bones:
        d = np.abs(np.array(b.matrix_local) - np.array(arm_b.data.bones[b.name].matrix_local)).max()
        assert d < 2e-3, (b.name, d)

    head = split_by_material(src, 'Head', lambda m: m.endswith('_head'))
    hair = split_by_material(src, 'Hair', lambda m: m.endswith('_opacity'))
    body = split_by_material(src_b, 'Body', lambda m: m.endswith('_body'))
    for o in (src, src_b):
        bpy.data.objects.remove(o, do_unlink=True)

    # Fuera piernas y pantalón.
    V = np.array([v.co for v in body.data.vertices])
    bm = bmesh.new()
    bm.from_mesh(body.data)
    bm.verts.ensure_lookup_table()
    dead = [f for f in bm.faces if all(V[v.index][2] < CUT_Z and abs(V[v.index][0]) < 0.32 for v in f.verts)]
    bmesh.ops.delete(bm, geom=dead, context='FACES')
    bm.to_mesh(body.data)
    bm.free()

    # Las tarjetas de pelo y pestañas vienen dobles (cara y revés): se deja una.
    seen, dup = set(), []
    HV = [tuple(np.round(v.co, 5)) for v in hair.data.vertices]
    for comp in components(hair.data):
        key = frozenset(HV[v] for v in comp)
        if key in seen:
            dup += comp
        seen.add(key)
    delete_verts(hair, dup)
    log('tarjetas duplicadas quitadas:', len(dup), 'vértices')

    filter_keys(head)
    filter_keys(hair)
    drop_keys(body)
    o = lambda f: os.path.join(args.out, f)
    m_eye = material('ojos', o('eye_color.png'))
    eyes = make_eyes(head, arm, m_eye)
    for ob in (head, hair, body):
        merge_facial_weights(ob, arm)
    set_material(head, material('piel', o('head_color.png'), o('head_normal.png'), o('head_orm.png')))
    set_material(hair, material('pelo', o('hair_color.png'), alpha=True))
    set_material(body, material('ropa', o('body_color.png'), o('body_normal.png'), o('body_orm.png')))

    for ob in (head, body, hair):
        n0 = len(ob.data.vertices)
        if not args.no_subdiv:
            if ob is not hair:
                to_quads(ob)
            subdivide(ob)
        if ob is head:
            sculpt_face(ob)
        shade(ob, 62 if ob is body else None)
        log(ob.name, 'vértices', n0, '->', len(ob.data.vertices), 'formas', len(ob.data.shape_keys.key_blocks) - 1 if ob.data.shape_keys else 0)

        for a in list(ob.data.color_attributes):
            ob.data.color_attributes.remove(a)
    bake_ao([head, body, hair], [head, body])

    # Esqueleto: solo lo que mueve algo visible. Los huesos de los ojos van al centro del globo.
    bpy.data.objects.remove(arm_b, do_unlink=True)
    bpy.ops.object.select_all(action='DESELECT')
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    for b in list(arm.data.edit_bones):
        if DROP_BONES.search(b.name):
            arm.data.edit_bones.remove(b)
        elif b.name in eyes:
            d = Vector(eyes[b.name]) - b.head
            b.head += d
            b.tail += d
    bpy.ops.object.mode_set(mode='OBJECT')
    arm.name = arm.data.name = 'Lucia'
    for ob in bpy.data.objects:
        if ob.type == 'MESH':
            for m in list(ob.modifiers):
                ob.modifiers.remove(m)
            ob.parent = arm
            ob.matrix_parent_inverse = Matrix()
            mod = ob.modifiers.new('arm', 'ARMATURE')
            mod.object = arm

    if not args.no_anim:
        for pb in arm.pose.bones:
            pb.rotation_mode = 'QUATERNION'
        arm.animation_data_create()
        sk = Skeleton(arm, eyes)
        clips = {}
        for name, fname in CLIPS:
            clips[name] = retarget(sk, *read_clip(args.rbx, fname))
            write_clip(sk, name, *clips[name])
        relaxed = retarget(sk, *read_clip(args.rbx, 'f_gestic_talk_relaxed_02'))
        author_gestures(sk, clips['idle_breathe'], clips['talk_sure'], relaxed)

    glb = os.path.join(args.out, 'lucia-raw.glb')
    bpy.ops.export_scene.gltf(
        filepath=glb, export_format='GLB', export_yup=True, export_apply=False,
        export_morph=True, export_morph_normal=True, export_morph_tangent=False,
        export_skins=True, export_influence_nb=4, export_def_bones=False,
        export_animations=not args.no_anim, export_animation_mode='NLA_TRACKS', export_force_sampling=True,
        export_frame_step=2, export_optimize_animation_size=True, export_morph_animation=False,
        export_image_format='AUTO', export_materials='EXPORT', export_tangents=False,
        export_attributes=True)
    log('escrito', glb, f'{os.path.getsize(glb) / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
