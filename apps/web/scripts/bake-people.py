"""
People on foot for the 3D view: bakes src/assets/people/{man,woman,child}.{bin,webp} and their normal maps.

Source: the character data of MakeHuman (base mesh, shapes, clothes, hair, skins), released under CC0 1.0 by Data Collection AB,
Joel Palmius and Jonas Hauquier, as packed in the npm package `ara3d-data` 1.4.0 (only data files are read, nothing of it is run):

    npm pack ara3d-data@1.4.0 && tar xzf ara3d-data-1.4.0.tgz
    python3 -I apps/web/scripts/bake-people.py package/assets apps/web/src/assets/people

A figure is one closed set of clothes, shoes, hair, skin and eyes with one picture (atlas). Its vertices hang on the segments
of the computed body (see personMesh.ts), not on the skeleton of MakeHuman.

File: u32 vertices, u32 indices, f32 points[19 x 3] (rest), i16 position[3n] (1/16384 of the height), i8 normal[3n], u16 uv[2n],
u8 bone[4n], u8 weight[4n], u16 index[m]; axes: forward, left, up.
"""
import gzip, json, os, struct, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SRC, OUT = sys.argv[1], sys.argv[2]
TYPES = {'Uint32Array': '<u4', 'Float32Array': '<f4', 'Uint8Array': 'u1', 'Uint16Array': '<u2'}


def pack(name):
    d = gzip.decompress(open(os.path.join(SRC, name), 'rb').read())
    n = struct.unpack('<I', d[4:8])[0]
    h = json.loads(d[8 : 8 + n])
    return h['meta'], {a['name']: np.frombuffer(d, TYPES[a['type']], a['length'], 8 + n + a['offset']) for a in h['arrays']}


def shape(name):
    """A MakeHuman target: displacement of every vertex (differences, low and high bytes apart)."""
    m, a = pack(f'web/targets/macrodetails_{name}.pack')
    ((_, _, s),) = m['targets'].values()
    out = np.zeros((m0['vertexCount'], 3))
    idx = np.cumsum(a['idx'].astype(int)) % 65536
    for k, c in enumerate('xyz'):
        v = np.cumsum(a[c + 'lo'].astype(int) | (a[c + 'hi'].astype(int) << 8)) & 0xFFFF
        out[idx, k] = np.where(v > 32767, v - 65536, v) * s
    return out


m0, base = pack('base.pack')
BASE = base['positions'].reshape(-1, 3).astype(float)
NAMES = [b['name'] for b in m0['bones']]

# segments of the computed body, as in personMesh.ts
PELVIS, BELLY, CHEST, NECK, HEAD, ARM, FORE, THIGH, SHANK, FOOT = 0, 1, 2, 3, 4, 5, 7, 9, 11, 13
SEGMENTS = 15


def segment(name):
    side = 1 if name.endswith('.R') else 0
    n = name.split('.')[0]
    if n.startswith(('upperarm',)): return {ARM + side: 1}
    if n == 'shoulder01': return {ARM + side: 0.4, CHEST: 0.6}
    if n.startswith(('lowerarm', 'wrist', 'finger', 'metacarpal')): return {FORE + side: 1}
    if n.startswith('upperleg'): return {THIGH + side: 1}
    if n.startswith('lowerleg'): return {SHANK + side: 1}
    if n.startswith(('foot', 'toe')): return {FOOT + side: 1}
    if n in ('root', 'pelvis', 'spine05'): return {PELVIS: 1}
    if n == 'spine04': return {PELVIS: 0.5, BELLY: 0.5}
    if n == 'spine03': return {BELLY: 1}
    if n in ('spine02', 'spine01', 'clavicle', 'breast'): return {CHEST: 1}
    if n in ('neck01',): return {CHEST: 0.4, NECK: 0.6}
    if n in ('neck02',): return {NECK: 1}
    if n in ('neck03',): return {NECK: 0.5, HEAD: 0.5}
    return {HEAD: 1}


TO_SEG = np.zeros((len(NAMES), SEGMENTS))
for k, n in enumerate(NAMES):
    for s, w in segment(n).items():
        TO_SEG[k, s] = w
WB = np.zeros((len(BASE), len(NAMES)))
for v in range(len(BASE)):
    for q in range(base['wOff'][v], base['wOff'][v + 1]):
        WB[v, base['wBone'][q]] += base['wVal'][q]
W = WB @ TO_SEG


def worn(name, P):
    """Clothes, hair, body: laid onto the shaped body by three of its vertices each."""
    m, a = pack(name)
    ref, w, off = a['refs'].reshape(-1, 3), a['weights'].reshape(-1, 3).astype(float), a['offsets'].reshape(-1, 3).astype(float)
    sc = [1.0 if s is None else abs(P[s[0], k] - P[s[1], k]) / s[2] for k, s in enumerate(m['scale'])]
    p = (P[ref] * w[:, :, None]).sum(1) + off * sc
    weight = np.maximum(0, (W[ref] * w[:, :, None]).sum(1))
    return p, weight, a, ref


def relaxed(P):
    """Hands hanging loosely: the fingers bent towards the palm, not spread."""
    P = P.copy()
    at = lambda n: P[m0['joints'][n]].mean(0)
    for e, sg in (('L', 1), ('R', -1)):
        palm = np.cross(at(f'finger2-1.{e}____head') - at(f'wrist.{e}____head'), at(f'finger5-1.{e}____head') - at(f'wrist.{e}____head'))
        for finger in range(5, 0, -1):
            for j in (3, 2, 1):  # from the tip: what lies beyond goes along
                head, tail = at(f'finger{finger}-{j}.{e}____head'), at(f'finger{finger}-{j}.{e}____tail')
                along = (tail - head) / np.linalg.norm(tail - head)
                axis = np.cross(palm, along); axis /= np.linalg.norm(axis)
                w = sum(WB[:, NAMES.index(f'finger{finger}-{i}.{e}')] for i in range(j, 4))[:, None]
                turns = [(axis, sg * (0.16 if finger == 1 else [0.3, 0.42, 0.3][j - 1]))]
                if j == 1 and finger > 1:  # closer together
                    turns.append((palm / np.linalg.norm(palm), (finger - 3) * -0.085))
                for ax, by in turns:
                    q = P - head
                    r = q * np.cos(by) + np.cross(ax, q) * np.sin(by) + ax * (q @ ax)[:, None] * (1 - np.cos(by))
                    P = P + (r - q) * w
    return P


def triangles(a):
    """Corner lists (vertex, uv) of the triangles."""
    out, at = [], 0
    for s in a['faceSizes'].tolist():
        c = [(int(a['faceVerts'][at + k]), int(a['faceUVs'][at + k])) for k in range(s)]
        out += [(c[0], c[k], c[k + 1]) for k in range(1, s - 1)]
        at += s
    return out


def texture(name, size):
    return Image.open(os.path.join(SRC, 'textures', name)).convert('RGBA').resize((size, size), Image.LANCZOS)


SIZE = 1024
#            x    y   size
SPOT = {'outfit': (0, 0, 600), 'skin': (600, 0, 424), 'hair': (600, 424, 424), 'shoes': (0, 600, 424), 'eyes': (424, 600, 88), 'brows': (424, 700, 160)}


def dyed(img, colour, plain):
    """The blue top of the outfit in another colour, its print taken off."""
    a = np.asarray(img).astype(float)
    h = a.shape[0]
    top = np.zeros(a.shape[:2], bool)
    top[: int(0.415 * h)] = True
    top[int(0.55 * h) : int(0.88 * h), int(0.725 * h) :] = True  # sleeves
    if not plain: return img
    lum = a[..., :3] @ [0.3, 0.59, 0.11]
    blue = top & (a[..., 2] > a[..., 0] + 25) & (lum > 20)
    mid = np.median(lum[blue])
    # stripes and print: as light as the cloth round them
    grain = np.where(blue, lum / mid, 1.0)
    grain = np.clip(grain, 0.72, 1.3)
    a[top, :3] = (np.array(colour)[None] * grain[top][:, None]).clip(0, 255)
    return Image.fromarray(a.astype('uint8'))


def bake(out, shapes, body, outfit, shoes, hair, skin, brows, colour=None, hair_colour=None):
    P = relaxed(BASE + sum(shape(s) for s in shapes))
    parts = []
    hidden = np.zeros(len(BASE), bool)
    for kind, name in (('outfit', f'outfit_{outfit}'), ('shoes', f'shoes_{shoes}')):
        p, w, a, _ = worn(f'proxies/{name}.pack', P)
        hidden[a['deleteVerts']] = True
        parts.append((kind, p, w, a, triangles(a)))
    p, w, a, ref = worn(f'proxies/body_{body}.pack', P)
    gone = hidden[ref].all(1)
    parts.append(('skin', p, w, a, [t for t in triangles(a) if not all(gone[c[0]] for c in t)]))
    for kind, name in (('eyes', 'eyes_low-poly'), ('brows', f'eyebrows_{brows}'), ('hair', f'hair_{hair}')):
        p, w, a, _ = worn(f'proxies/{name}.pack', P)
        parts.append((kind, p, w, a, triangles(a)))

    low = min(q[1][:, 1].min() for q in parts if q[0] == 'shoes')
    skin_p = parts[2][1]
    H = skin_p[:, 1].max() - low
    # socks that would show through narrow trousers
    kind, p, w, a, tri = parts[1]
    parts[1] = (kind, p, w, a, [t for t in tri if min(p[c[0]][1] for c in t) - low < 0.062 * H])
    local = lambda q: np.stack([q[..., 2], q[..., 0], q[..., 1] - low], -1) / H
    joint = lambda n: local(P[m0['joints'][n]].mean(0))
    mid = lambda a, b, u: a + (b - a) * u
    pts = np.zeros((19, 3))
    pts[0] = mid(joint('head____head'), joint('head____tail'), 0.25)
    pts[1] = mid(joint('neck01____head'), joint('spine01____head'), 0.2)
    pts[9] = joint('spine03____head')
    pts[2] = mid(pts[9], pts[1], 0.45) + [0.05, 0, 0]
    for s, e in enumerate('LR'):
        pts[3 + s], pts[5 + s] = joint(f'upperarm01.{e}____head'), joint(f'lowerarm01.{e}____head')
        pts[7 + s] = mid(joint(f'wrist.{e}____head'), joint(f'finger3-1.{e}____head'), 0.9)
        pts[11 + s], pts[13 + s], pts[15 + s] = (joint(f'{b}.{e}____head') for b in ('upperleg01', 'lowerleg01', 'foot'))
        pts[17 + s] = joint(f'toe1-2.{e}____tail')
    pts[10] = (pts[11] + pts[12]) / 2 + [-0.045, 0, 0.025]

    pos, nor, uv, bone, weight, index = [], [], [], [], [], []
    used = {}
    for kind, p, w, a, tri in parts:
        q = local(p)
        n = np.zeros_like(q)
        for t in tri:
            A, B, C = (q[c[0]] for c in t)
            f = np.cross(B - A, C - A)
            for c in t: n[c[0]] += f
        n /= np.maximum(1e-12, np.linalg.norm(n, axis=1))[:, None]
        x0, y0, size = SPOT[kind]
        st = a['uvs'].reshape(-1, 2)
        # only what the figure shows stays in the picture
        used[kind] = Image.new('L', (size, size))
        draw = ImageDraw.Draw(used[kind])
        for t in tri: draw.polygon([(st[u][0] * size, (1 - st[u][1]) * size) for _, u in t], fill=255, outline=255)
        used[kind] = used[kind].filter(ImageFilter.MaxFilter(7))
        seen = {}
        for t in tri:
            for v, u in t:
                if (v, u) not in seen:
                    seen[(v, u)] = len(pos)
                    pos.append(q[v]); nor.append(n[v])
                    s, r = np.clip(st[u], 0.002, 0.998)
                    uv.append(((x0 + s * size) / SIZE, (y0 + (1 - r) * size) / SIZE))
                    if kind in ('hair', 'eyes', 'brows'):
                        ids, ww = [HEAD, 0, 0, 0], [255, 0, 0, 0]
                    else:
                        ids = np.argsort(-w[v])[:4]
                        k = w[v][ids] / w[v][ids].sum()
                        ww = np.round(k * 255).astype(int); ww[0] += 255 - ww.sum()
                    bone.append(ids); weight.append(ww)
                index.append(seen[(v, u)])
    n = len(pos)
    assert n < 65536
    with open(f'{OUT}/{out}.bin', 'wb') as f:
        f.write(struct.pack('<II', n, len(index)))
        f.write(pts.astype('<f4').tobytes())
        f.write(np.round(np.array(pos) * 16384).astype('<i2').tobytes())
        f.write(np.round(np.array(nor) * 127).astype('i1').tobytes())
        if n % 2: f.write(b'\0')
        f.write(np.round(np.array(uv) * 65535).astype('<u2').tobytes())
        f.write(np.array(bone).astype('u1').tobytes())
        f.write(np.array(weight).astype('u1').tobytes())
        f.write(np.array(index).astype('<u2').tobytes())

    atlas = Image.new('RGBA', (SIZE, SIZE), (120, 110, 105, 255))
    full = Image.open(os.path.join(SRC, 'textures', f'outfit_{outfit}.jpg')).convert('RGBA')
    pics = {
        'outfit': dyed(full, colour, colour is not None).resize((600, 600), Image.LANCZOS),
        'skin': texture(f'skin_{skin}.jpg', 424),
        'shoes': texture(f'outfit_{shoes}.jpg', 424),
        'eyes': texture('eyes_brown.png', 88),
        'brows': texture(f'eyebrows_{brows}.png', 160),
        'hair': texture(f'hair_{hair}.png', 424),
    }
    for kind, im in pics.items():
        if kind == 'hair' and hair_colour:
            h = np.asarray(im).astype(float)
            lum = h[..., :3] @ [0.3, 0.59, 0.11]
            m = np.median(lum[h[..., 3] > 128])
            h[..., :3] = (np.array(hair_colour)[None, None] * (lum / m)[..., None]).clip(0, 255)
            im = Image.fromarray(h.astype('uint8'))
        if kind in ('eyes',): im.putalpha(255)
        q = np.asarray(im)
        m = np.asarray(used[kind]) > 0
        fill = np.append(np.median(q[m & (q[..., 3] > 128)][:, :3], axis=0), 0 if kind in ('hair', 'brows') else 255).astype('uint8')
        atlas.paste(Image.fromarray(np.where(m[..., None], q, fill)), SPOT[kind][:2])
    atlas.save(f'{OUT}/{out}.webp', quality=80, alpha_quality=70, method=6)
    flat = Image.new('RGB', (SIZE // 2, SIZE // 2), (128, 128, 255))
    try:
        flat.paste(Image.open(os.path.join(SRC, 'textures', f'outfit_{outfit}_normal.jpg')).convert('RGB').resize((300, 300), Image.LANCZOS), (0, 0))
    except FileNotFoundError: print('no normal map', outfit)
    flat.save(f'{OUT}/{out}-normal.webp', quality=78, method=6)
    print(out, n, 'vertices', len(index) // 3, 'triangles, H', H, {f: os.path.getsize(f'{OUT}/{f}') for f in (out + '.bin', out + '.webp', out + '-normal.webp')})
    print(np.round(pts, 3).tolist())


os.makedirs(OUT, exist_ok=True)
bake('man', ['caucasian-male-young'], 'male1591', 'male_casualsuit03', 'shoes02', 'short02', 'middleage_caucasian_male', 'eyebrow001')
bake('woman', ['caucasian-female-young'], 'female1605', 'female_casualsuit01', 'shoes06', 'bob02', 'young_caucasian_female', 'eyebrow002', (58, 104, 108), (74, 48, 32))
bake('child', ['caucasian-male-child'], 'male1591', 'male_casualsuit04', 'shoes05', 'short04', 'young_caucasian_male', 'eyebrow003', (186, 134, 44), (92, 66, 42))
