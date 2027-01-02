"""Offline AiGirl conversion. See docs/05-art for input, dependencies and review steps."""

import hashlib
import io
import json
import struct
import subprocess
import sys
from pathlib import Path

import numpy as np
from aigirl_tailoring import ARM_STARTS, SURFACE, tailor
from PIL import Image
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial.transform import Rotation as Rot


def matrix(n):
    if "matrix" in n:
        return np.array(n["matrix"]).reshape(4, 4).T
    m = np.eye(4)
    m[:3, :3] = Rot.from_quat(n.get("rotation", [0, 0, 0, 1])).as_matrix() * n.get("scale", [1] * 3)
    m[:3, 3] = n.get("translation", [0] * 3)
    return m


class Glb:
    def __init__(self, path):
        data = path.read_bytes()
        end = 20 + struct.unpack_from("<I", data, 12)[0]
        j = self.j = json.loads(data[20:end])
        self.bin = data[end + 8 :]
        self.world = {}

        def visit(i, parent):
            n = j["nodes"][i]
            self.world[i] = parent @ matrix(n)
            for child in n.get("children", []):
                visit(child, self.world[i])

        for i in j["scenes"][0]["nodes"]:
            visit(i, np.eye(4))

    def view(self, i):
        v = self.j["bufferViews"][i]
        return self.bin[v.get("byteOffset", 0) :][: v["byteLength"]]

    def get(self, i):
        a = self.j["accessors"][i]
        dtype = np.dtype({5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}[a["componentType"]])
        n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
        stride = self.j["bufferViews"][a["bufferView"]].get("byteStride", dtype.itemsize * n)
        return np.ndarray(
            (a["count"], n),
            dtype,
            self.view(a["bufferView"]),
            a.get("byteOffset", 0),
            (stride, dtype.itemsize),
        )

    def parts(self):
        for i, w in self.world.items():
            node = self.j["nodes"][i]
            if "mesh" in node:
                for p in self.j["meshes"][node["mesh"]]["primitives"]:
                    yield w, p


def apply(w, v):
    return v @ w[:3, :3].T + w[:3, 3]


# Measured joint centres in the supplied poses, in cm after height normalization.
# Each side lists hip, knee, ankle, shoulder, elbow, wrist and fingertip.
LANDMARKS = [
    (
        34,
        [-2, 91, 1],
        [0, 137, 1],
        [-1, 146, -2],
        [
            [5, 90, 4],
            [15, 56, 11],
            [12, 11, -4],
            [14, 134, -3],
            [14, 113, -16],
            [13, 112, 5],
            [7, 118, 14],
        ],
        [
            [-11, 90, 0],
            [-14, 51, -1],
            [-10, 10, -5],
            [-15, 135, 1],
            [-18, 112, -6],
            [-23, 91, -6],
            [-25, 79, -3],
        ],
    ),
    (
        -88,
        [9, 92, 0],
        [6, 136, -2],
        [6, 146, -2],
        [
            [16, 91, -3],
            [20, 52, -9],
            [22, 13, -12],
            [22, 136, -5],
            [24, 111, -6],
            [28, 87, -7],
            [28, 72, -6],
        ],
        [
            [1, 91, 2],
            [-9, 55, 8],
            [-23, 13, 9],
            [-8, 135, 1],
            [-17, 158, 1],
            [2, 166, -6],
            [11, 160, -9],
        ],
    ),
    (
        0,
        [0, 94, 0],
        [0, 136, 0],
        [0, 146, 0],
        [
            [7, 94, 2],
            [1, 57, 10],
            [-1, 13, 7],
            [16, 136, 0],
            [19, 110, 0],
            [28, 94, 2],
            [39, 89, 4],
        ],
        [
            [-7, 94, -2],
            [-6, 53, -6],
            [-2, 13, -15],
            [-16, 136, 0],
            [-19, 110, 0],
            [-28, 94, 2],
            [-39, 89, 4],
        ],
    ),
    (
        0,
        [0, 95, 0],
        [0, 136, -3],
        [0, 146, -1],
        [
            [8, 95, 0],
            [6, 55, 0],
            [5, 12, -4],
            [13, 136, -3],
            [15, 111, -6],
            [17, 90, -5],
            [17, 77, -2],
        ],
        [
            [-8, 95, 0],
            [-6, 55, 0],
            [-5, 12, -4],
            [-13, 136, -3],
            [-15, 111, -6],
            [-17, 90, -5],
            [-17, 77, -2],
        ],
    ),
    (
        0,
        [7, 92, -1],
        [6, 136, -2],
        [7, 146, -4],
        [
            [16, 92, -2],
            [14, 52, -6],
            [12, 9, -4],
            [22, 135, -8],
            [20, 112, -13],
            [19, 88, -13],
            [22, 81, -10],
        ],
        [
            [-2, 92, 0],
            [1, 53, 6],
            [-4, 10, -6],
            [-8, 136, 2],
            [-14, 112, 2],
            [-23, 90, 1],
            [-26, 81, 2],
        ],
    ),
]
NAMES = ["mila", "qingtian", "xiaotang", "ruoxi", "ningning", "yewu", "taotao"]
MIXAMO = ["Hips", "Spine", "Spine2", "Head"] + [
    s + p for s in ["Left", "Right"] for p in ["UpLeg", "Leg", "Foot", "Arm", "ForeArm", "Hand"]
]
PARENT = [-1, 0, 1, 2, 0, 4, 5, 2, 7, 8, 0, 10, 11, 2, 13, 14]
RIG = Glb(Path("assets/characters/Girl02.glb"))
REST = np.array([RIG.world[i][:3, 3] for i in range(1, 17)])


def align(a, b):
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    axis = np.cross(a, b)
    return Rot.from_rotvec(
        axis * np.arccos(np.clip(a @ b, -1, 1)) / max(1e-8, np.linalg.norm(axis))
    ).as_matrix()


def static_bind(index, x, faces):
    _angle, hips, chest, head, left, right = LANDMARKS[index]
    pts = (
        np.array(
            [
                hips,
                np.array(hips) * 0.6 + np.array(chest) * 0.4,
                chest,
                head,
                *left[:6],
                *right[:6],
            ]
        )
        / 100
    )
    tips = {
        3: pts[3] + [0, 0.16, 0],
        6: pts[6] + [0, -0.08, 0.075],
        12: pts[12] + [0, -0.08, 0.075],
        9: np.array(left[-1]) / 100,
        15: np.array(right[-1]) / 100,
    }
    # Seed narrow limbs independently of the torso, then smooth along the surface,
    # welding duplicate vertices across UV islands for continuous skinning.
    ends = np.array([tips[i] if i in tips else pts[i + 1] for i in range(16)])
    radii = [0.145, 0.113, 0.137, 0.123] + [
        0.081,
        0.054,
        0.046,
        0.042,
        0.033,
        0.035,
    ] * 2
    distances = []
    for a, b, r in zip(pts, ends, radii):
        v = b - a
        t = np.clip((x - a) @ v / (v @ v), 0.04, 0.96)
        distances.append(np.linalg.norm(x - a - t[:, None] * v, axis=1) - r * 0.72)
    d = np.stack(distances, axis=1)
    u, y, z = x.T
    d[:, 0] += 1.7 * np.maximum(0, pts[0, 1] - y + 0.02)
    d[:, 3] += np.maximum(0, pts[3, 1] - y)
    d[:, [4, 10]] += np.maximum(0, y[:, None] - pts[0, 1] + 0.015)
    v, weld = np.unique(x.round(5), axis=0, return_inverse=True)
    tri = faces.reshape(-1, 3)

    def islands(height):
        t = weld[tri[np.all(y[tri] < height, axis=1)]]
        g = csr_matrix((np.ones(t.size), (t.ravel(), np.roll(t, 1, axis=1).ravel())), shape=(len(v),) * 2)
        _, labels = connected_components(g, directed=False)
        return [labels[weld] == i for i in np.argsort(-np.bincount(labels))[:3]]

    # Separate the crossing legs by connectivity, not the sign of the ankle.
    legs = sorted(islands(0.76)[:2], key=lambda mask: np.mean(u[mask & (y > 0.67)]))
    if index == 2:
        legs = sorted(legs, key=lambda mask: np.mean(z[mask]))
    for mask, bone in zip(legs, [10, 4]):
        d[mask, :] += 1
        d[mask, bone : bone + 3] -= 1
    # Isolate the posed arms, including areas fused to clothing and hair.
    main = islands(1.145)[0]
    free = (~main) & (y < 1.145)
    masks = [
        (
            (u > 0.081) & (u < 0.23) & (y > 1.062) & (y < 1.29) & ((z < -0.101) | ((y < 1.15) & (z < 0.102))),
            free & (u < -0.14) & (y > 0.76),
        ),
        (
            (u > np.interp(y, [0.7, 0.82, 0.95, 1.05, 1.145, 1.3], [0.276, 0.264, 0.24, 0.18, 0.17, 0.169]))
            & (y > 0.716)
            & (y < 1.30)
            & (z < 0.016),
            (u < np.interp(y, [1.34, 1.46, 1.58, 1.71], [-0.053, -0.025, -0.038, -0.008])) & (y > 1.34),
        ),
        (free & (u > 0.10) & (y > 0.84), free & (u < -0.10) & (y > 0.84)),
        (
            (u > np.interp(y, [0.745, 0.84, 0.93, 1.04, 1.21], [0.174, 0.152, 0.145, 0.098, 0.109]))
            & (y > 0.74)
            & (y < 1.30),
            (u < -np.interp(y, [0.745, 0.84, 0.93, 1.04, 1.21], [0.174, 0.152, 0.145, 0.098, 0.109]))
            & (y > 0.74)
            & (y < 1.30),
        ),
        (
            (u > 0.138)
            & (y > 0.774)
            & (y < 1.30)
            & (z < np.interp(y, [0.775, 0.88, 0.96, 1.05, 1.26], [-0.126, -0.104, -0.068, -0.023, -0.012])),
            free & (u < -0.085) & (y > 0.77),
        ),
    ]
    remove = np.zeros(len(x), bool)
    # Where a painted strap crosses a shoulder, trim only the outer arm.
    if index == 0:
        remove |= (u < -0.14) & (y > 1.13) & (y < 1.29) & (z > -0.11)
    if index == 2:
        remove |= (np.abs(u) > 0.132) & (y > 1.13) & (y < 1.30)
    if index == 4:
        remove |= (u < -0.059) & (y > 1.135) & (y < 1.30) & (z > -0.055)

    for start, mask in zip(ARM_STARTS, masks[index]):
        remove |= mask
        d[:, start : start + 3] += 2
    d[y > 1.45, 3] -= 0.25
    if index == 1:
        remove |= (y > 1.647) & (u < 0.029) & (z < 0.024)
        remove |= ((y > 1.62) & (u < 0.016) & (z < -0.031)) | (
            (y > 0.73) & (y < 0.92) & (u > 0.258) & (z < -0.028)
        )
    if index == 0:
        remove |= (u > 0.095) & (y > 1.05) & (y < 1.16) & (z > -0.09) & (z < 0.089)

    logits = np.exp(-d / 0.008)
    weights = logits / logits.sum(1, keepdims=True)
    faces = tri[~np.any(remove[tri], axis=1)].ravel()
    a = weld[faces].reshape(-1, 3)
    graph = csr_matrix(
        (np.ones(a.size), (a.ravel(), np.roll(a, 1, axis=1).ravel())),
        shape=(weld.max() + 1,) * 2,
    )
    graph = graph + graph.T
    graph = graph.multiply(1 / np.maximum(1, graph.sum(axis=1))).tocsr()
    w = np.zeros((graph.shape[0], 16))
    w[weld] = weights
    for _ in range(10):
        w = 0.5 * (w + graph @ w)
    return pts, w[weld], ends, faces


def mixamo_bind(g, scale, offset, attrs):
    nodes = {v["name"].split(":")[-1]: i for i, v in enumerate(g.j["nodes"])}
    pts = np.array([g.world[nodes[k]][:3, 3] for k in MIXAMO]) * scale + offset
    ends = np.roll(pts, -1, axis=0)
    for k, side in [(9, "Left"), (15, "Right")]:
        ends[k] = g.world[nodes[side + "HandMiddle2"]][:3, 3] * scale + offset
    # Collapse fingertip, toe, clavicle and helper influences into the room rig.
    parent = {c: i for i, n in enumerate(g.j["nodes"]) for c in n.get("children", [])}
    mapping = []
    for i in g.j["skins"][0]["joints"]:
        while g.j["nodes"][i]["name"].split(":")[-1] not in MIXAMO:
            i = parent[i]
        mapping.append(MIXAMO.index(g.j["nodes"][i]["name"].split(":")[-1]))
    joints = np.array(mapping)[attrs["JOINTS_0"]]
    weights = np.zeros((len(joints), 16))
    np.add.at(weights, (np.arange(len(joints))[:, None], joints), attrs["WEIGHTS_0"])
    return pts, weights, ends


def fit(pts, ends, x, normals, w):
    # Bind in the room's relaxed stance. Correct limb directions and lengths
    # independently so the existing seated, walking and glass IK targets still fit.
    result = np.zeros_like(x)
    normal = np.zeros_like(normals)
    basis = []
    for i, a in enumerate(pts):
        src = ends[i] - a
        mat = np.eye(3)
        if i in (4, 5, 7, 8, 10, 11, 13, 14, 9, 15):
            dst = REST[i + 1] - REST[i] if i not in (9, 15) else np.array([0, -0.14, 0.02])
            mat = align(src, dst)
            unit = src / np.linalg.norm(src)
            stretch = np.eye(3) + (np.linalg.norm(dst) / np.linalg.norm(src) - 1) * np.outer(unit, unit)
        elif i in (6, 12):
            stretch = np.diag([1, 0.105 / max(0.05, a[1]), 1])
        elif i == 3:
            stretch = np.eye(3)
        else:
            stretch = np.diag([1, (REST[i + 1, 1] - REST[i, 1]) / src[1], 1])
        basis.append(mat)
        result += w[:, i : i + 1] * ((x - a) @ (mat @ stretch).T + REST[i])
        normal += w[:, i : i + 1] * (normals @ mat.T)
    normal /= np.maximum(1e-8, np.linalg.norm(normal, axis=1, keepdims=True))
    return result, normal, basis


def dance(g, basis, scale):
    anim = g.j["animations"][0]
    channels = {
        (c["target"]["node"], c["target"]["path"]): anim["samplers"][c["sampler"]] for c in anim["channels"]
    }
    ts = g.get(max(channels.values(), key=lambda s: g.j["accessors"][s["input"]]["count"])["input"]).ravel()
    frames = {}
    for i in g.world:
        n = g.j["nodes"][i]
        q = channels.get((i, "rotation"))
        val = g.get(q["output"]) if q else np.array([n.get("rotation", [0, 0, 0, 1])])
        rot = Rot.from_quat(val if len(val) == len(ts) else val[:1]).as_matrix()
        frames[i] = rot
    for i in g.world:
        for child in g.j["nodes"][i].get("children", []):
            frames[child] = frames[i] @ frames[child]
    nodes = {v["name"].split(":")[-1]: i for i, v in enumerate(g.j["nodes"])}
    world = []
    for i, name in enumerate(MIXAMO):
        node = nodes[name]
        rest = Rot.from_matrix(g.world[node][:3, :3] / np.linalg.norm(g.world[node][:3, 0])).as_matrix()
        world.append(frames[node] @ rest.T @ basis[i].T)
    local = [m if i == 0 else world[PARENT[i]].transpose(0, 2, 1) @ m for i, m in enumerate(world)]
    hips = g.get(channels[nodes["Hips"], "translation"]["output"])
    armature = next(m for i, m in g.world.items() if g.j["nodes"][i]["name"] == "Armature")
    travel = (hips - hips[0]) @ armature[:3, :3].T * scale
    travel -= np.linspace(0, 1, len(ts))[:, None] * travel[-1]
    positions = [travel.copy()]
    for i in range(1, 16):
        parent = PARENT[i]
        positions.append(positions[parent] + world[parent] @ (REST[i] - REST[parent]))
    travel[:, 1] += 0.105 - np.minimum(positions[6][:, 1], positions[12][:, 1])
    # Ensure a continuous quaternion hemisphere before filtering single-frame
    # wrist spikes. Keep both endpoints identical for repeated short dances.
    rotations = [Rot.from_matrix(m).as_quat() for m in local]
    for i in (9, 15):
        q = rotations[i]
        q[1:] *= np.cumprod(np.sign(np.sum(q[1:] * q[:-1], axis=1)))[:, None]
        q[1:-1] = 0.25 * (q[:-2] + 2 * q[1:-1] + q[2:])
        q /= np.linalg.norm(q, axis=1, keepdims=True)
    return np.linspace(0, ts[-1], len(ts)), rotations + [travel]


def sample_colors(atlas, uv):
    """Bilinear glTF base color in linear light at each original UV."""
    srgb = np.asarray(atlas.convert("RGB")) / 255.0
    pixels = np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)
    xy = uv * atlas.size - 0.5
    base = np.floor(xy).astype(int)
    frac = xy - base
    rgb = np.zeros((len(uv), 3))
    for dx in (0, 1):
        for dy in (0, 1):
            weight = np.prod(1 - abs(frac - [dx, dy]), axis=1)
            rgb += weight[:, None] * pixels[(base[:, 1] + dy) % atlas.height, (base[:, 0] + dx) % atlas.width]
    return rgb


def convert(index, path, destination):
    name = NAMES[index]
    g = Glb(path)
    static = index < 5
    angle = Rot.from_euler("y", LANDMARKS[index][0], degrees=True).as_matrix() if static else np.eye(3)
    parts = []
    for world, p in g.parts():
        attrs = {k: g.get(v) for k, v in p["attributes"].items()}
        if static:
            attrs["POSITION"] = apply(world, attrs["POSITION"])
            attrs["NORMAL"] = attrs["NORMAL"] @ np.linalg.inv(world[:3, :3])
        parts.append((attrs, g.get(p["indices"]).ravel(), p.get("material")))
    allpos = np.vstack([a["POSITION"] for a, _, _ in parts])
    scale = 1.7 / np.ptp(allpos[:, 1])
    center = (allpos.max(0) + allpos.min(0)) / 2
    offset = np.array([0, 0.85, 0]) - center * scale
    j = {k: g.j[k] for k in ["materials", "textures", "samplers", "extensionsUsed"] if k in g.j}
    j.update(
        asset={
            "version": "2.0",
            "generator": "KTV AiGirl import",
            "copyright": "AiGirl / " + path.name + " — supplied for invited room use",
            "extras": {"character": name},
        },
        accessors=[],
        bufferViews=[],
        images=[],
        nodes=[{"mesh": 0, "name": name, "skin": 0}] + RIG.j["nodes"][1:],
        scene=0,
        scenes=[{"nodes": [0, 1]}],
        meshes=[{"name": name, "primitives": []}],
        animations=[],
    )
    binary = bytearray()

    def view(data):
        binary.extend(bytes(-len(binary) % 4))
        j["bufferViews"].append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data)})
        binary.extend(data)
        return len(j["bufferViews"]) - 1

    def acc(v, kind="f", bounds=False):
        v = np.asarray(v).reshape(len(v), -1).astype({"f": "<f4", "b": "u1", "s": "<u2", "i": "<u4"}[kind])
        assert np.all(np.isfinite(v))
        a = {
            "bufferView": view(v.tobytes()),
            "componentType": {"f": 5126, "b": 5121, "s": 5123, "i": 5125}[kind],
            "count": len(v),
            "type": {1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4", 16: "MAT4"}[v.shape[1]],
        }
        if bounds:
            a.update(min=v.min(0).tolist(), max=v.max(0).tolist())
        j["accessors"].append(a)
        return len(j["accessors"]) - 1

    images = g.j["images"]
    if static:
        # Source specular/normal maps stop at the cut. Use a single diffuse
        # response across the seam and omit the unused maps and UV sets.
        texture = j["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"]
        j["textures"] = [j["textures"][texture["index"]]]
        images = [images[j["textures"][0]["source"]]]
        j["textures"][0]["source"] = 0
        j["extensionsUsed"] = []
        j["materials"] = [
            dict(
                SURFACE,
                name="Scan",
                pbrMetallicRoughness={**SURFACE["pbrMetallicRoughness"], "baseColorTexture": {"index": 0}},
            )
        ]
    for image in images:
        img = Image.open(io.BytesIO(g.view(image["bufferView"])))
        limit = 1024 if static else (576 if index == 5 else 1024)
        img.thumbnail((limit, limit), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, "WEBP", quality=92, method=5)
        j["images"].append({"bufferView": view(buf.getvalue()), "mimeType": "image/webp"})
    j.setdefault("extensionsUsed", []).append("EXT_texture_webp")
    j["extensionsRequired"] = ["EXT_texture_webp"]
    for tex in j["textures"]:
        tex["extensions"] = {"EXT_texture_webp": {"source": tex.pop("source")}}
    # The static models each use one material. Merge the 16-bit mesh partitions
    # before simplifying so boundaries shared by multiple parts stay watertight.
    if static:
        assert len({p[2] for p in parts}) == 1
        starts = np.cumsum([0] + [len(a["POSITION"]) for a, _, _ in parts])
        attrs = {k: np.vstack([a[k] for a, _, _ in parts]) for k in parts[0][0]}
        indices = np.concatenate([idx + start for (_, idx, _), start in zip(parts, starts)])
        if len(indices) > 3 * 60000:
            data = (
                attrs["POSITION"].astype("<f4").tobytes()
                + attrs["TEXCOORD_0"].astype("<f4").tobytes()
                + indices.astype("<u4").tobytes()
            )
            reduced = subprocess.check_output(
                [
                    "node",
                    str(Path(__file__).with_name("simplify-aigirl.mjs")),
                    str(len(allpos)),
                    "57000",
                ],
                input=data,
            )
            keep, indices = np.unique(np.frombuffer(reduced, "<u4"), return_inverse=True)
            attrs = {k: v[keep] for k, v in attrs.items()}
        parts = [(attrs, indices, parts[0][2])]
    for attrs, indices, mat in parts:
        x = (attrs["POSITION"] * scale + offset) @ angle.T
        normals = attrs["NORMAL"] @ angle.T
        if static:
            pts, w, ends, indices = static_bind(index, x, indices)
        else:
            pts, w, ends = mixamo_bind(g, scale, offset, attrs)
        joint = np.argsort(-w, axis=1)[:, :4]
        w[np.arange(len(w))[:, None], np.argsort(-w, axis=1)[:, 4:]] = 0
        w /= w.sum(axis=1, keepdims=True)
        pos, normal, basis = fit(pts, ends, x, normals, w)
        if static:
            # Sample the encoded atlas, including compression and downsampling.
            with Image.open(io.BytesIO(buf.getvalue())) as atlas:
                rgb = sample_colors(atlas, attrs["TEXCOORD_0"])
            indices = tailor(
                index,
                j,
                acc,
                Glb(destination / "yewu.glb"),
                pos,
                normal,
                w,
                indices,
                x,
                normals,
                REST,
                pts[2],
                rgb,
            )
            # Interpolation can introduce a fifth, very small influence.
            w = np.maximum(w, 0)
            joint = np.argsort(-w, axis=1)[:, :4]
            total = np.take_along_axis(w, joint, axis=1).sum(1, keepdims=True)
            w /= np.maximum(total, 1e-12)
            keep, indices = np.unique(indices, return_inverse=True)
            pos, normal, joint, w = pos[keep], normal[keep], joint[keep], w[keep]
            attrs = {"TEXCOORD_0": attrs["TEXCOORD_0"][keep]}
        attr = {
            "POSITION": acc(pos, bounds=True),
            "NORMAL": acc(normal),
            "JOINTS_0": acc(joint, "b"),
            "WEIGHTS_0": acc(np.take_along_axis(w, joint, axis=1)),
        }
        for key, v in attrs.items():
            if key.startswith("TEXCOORD_"):
                attr[key] = acc(v)
        j["meshes"][0]["primitives"].append(
            dict(
                attributes=attr,
                indices=acc(indices, "s" if len(pos) < 65536 else "i"),
                **({"material": mat} if mat is not None else {}),
            )
        )
    j["skins"] = [
        {
            "joints": list(range(1, 17)),
            "inverseBindMatrices": acc(RIG.get(RIG.j["skins"][0]["inverseBindMatrices"])),
        }
    ]
    for clip in RIG.j["animations"]:
        a = {"name": clip["name"], "channels": [], "samplers": []}
        j["animations"].append(a)
        if clip["name"] == "dance" and not static:
            ts, samples = dance(g, basis, scale)
            a["name"] = "performance"
        else:
            ts = RIG.get(clip["samplers"][0]["input"])
            samples = [
                RIG.get(clip["samplers"][c["sampler"]]["output"])
                for c in clip["channels"]
                if c["target"]["path"] != "weights"
            ]
        times = acc(ts, bounds=True)
        for i, values in enumerate(samples):
            assert len(values) == len(ts)
            a["samplers"].append({"input": times, "output": acc(values)})
            a["channels"].append(
                {
                    "sampler": i,
                    "target": {
                        "node": i + 1 if i < 16 else 1,
                        "path": "rotation" if i < 16 else "translation",
                    },
                }
            )
    binary.extend(bytes(-len(binary) % 4))
    j["buffers"] = [{"byteLength": len(binary)}]
    header = json.dumps(j, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    out = (
        struct.pack("<4sIII4s", b"glTF", 2, 28 + len(header) + len(binary), len(header), b"JSON")
        + header
        + struct.pack("<I4s", len(binary), b"BIN\0")
        + binary
    )
    (destination / (name + ".glb")).write_bytes(out)
    print(name, len(out), flush=True)
    return {
        "id": name,
        "source": path.name,
        "sourceSHA256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "outputSHA256": hashlib.sha256(out).hexdigest(),
    }


if __name__ == "__main__":
    root = Path(sys.argv[1])
    dest = Path("assets/characters")
    files = [root / "Static" / f"girl00{i}.glb" for i in range(1, 6)] + [
        root / "Ainmation" / f"woman_Ani00{i}.glb" for i in (1, 2)
    ]
    # Joint positions and cut masks are calibrated to these exact scans.
    provenance = Path("art-sources/aigirl.json")
    expected = json.loads(provenance.read_text())
    for i, f in enumerate(files):
        if (
            expected[i]["id"] != NAMES[i]
            or hashlib.sha256(f.read_bytes()).hexdigest() != expected[i]["sourceSHA256"]
        ):
            raise ValueError("Source changed, recalibrate the skeleton before importing " + f.name)
    records = [None] * 7
    for i in (5, 6, 0, 1, 2, 3, 4):
        records[i] = convert(i, files[i], dest)
    provenance.write_text(json.dumps(records, indent=2) + "\n")
