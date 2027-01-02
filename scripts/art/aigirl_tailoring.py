"""Offline mesh fitting for the five AiGirl scans, in their source order.

Measurements are in metres in the standing room rig. No geometry or texture
is fetched at runtime. Panel colours are linear RGB vertex attributes.
"""

import itertools

import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as Rot

SURFACE = {"doubleSided": True, "pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 0.76}}
# Diffuse swatches from the neck and limbs of each calibrated scan, in linear sRGB.
SKIN = np.array(
    [
        [0.525, 0.254, 0.151],
        [0.617, 0.344, 0.193],
        [0.729, 0.443, 0.344],
        [0.675, 0.442, 0.381],
        [0.733, 0.451, 0.287],
    ]
)
CLOTH = np.array(
    [
        [0.46, 0.53, 0.68],
        [0.959, 0.828, 0.337],
        [0.184, 0.032, 0.037],
        [0.813, 0.776, 0.756],
        [0.807, 0.806, 0.814],
    ]
)
ARM_STARTS = (7, 13)
WHITE = [0.92, 0.91, 0.90]
NAVY = [0.032, 0.038, 0.084]
RED = [0.355, 0.026, 0.034]
GOLD = [0.92, 0.51, 0.156]
BLUE = [0.28, 0.47, 0.76]
TRIM = [[0.81, 0.91, 1.0], [0.99, 0.30, 0.074], GOLD, WHITE, [0.08, 0.184, 0.238]]


def ramp(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def rings(n):
    return np.arange(n) * 2 * np.pi / n


def loft(profile, n):
    h, rx, front, back = np.array(profile).T[:, :, None]
    t = rings(n)
    return np.stack(
        [rx * np.cos(t), h + 0 * t, (front + back) * 0.5 * np.sin(t) + (front - back) * 0.5], axis=2
    )


def connect(a, b):
    # Each row is counterclockwise in XZ, from hem towards collar.
    aa, bb = np.roll(a, -1), np.roll(b, -1)
    return np.vstack([np.column_stack((a, b, aa)), np.column_stack((aa, b, bb))])


def torso_weights(p, arm=False):
    x, h, _z = p.T
    w = np.zeros((len(p), 16))
    w[:, 0] = 1 - ramp(h, 0.96, 1.102)
    w[:, 2] = ramp(h, 1.085, 1.24)
    w[:, 1] = np.maximum(0, 1 - w[:, 0] - w[:, 2])
    w[:, 3] = ramp(h, 1.395, 1.47)
    w[:, 2] -= w[:, 3]
    if not arm:
        return w
    for start in ARM_STARTS:
        side = 1 if start == 7 else -1
        a = ramp(x * side, 0.072, 0.181) * ramp(h, 1.41, 1.30)
        a = np.maximum(a, ramp(x * side, 0.115, 0.137) * ramp(h, 1.305, 1.226))
        a *= ramp(h, 1.06, 1.12)
        w[:, start] = a
        w[:, :4] *= 1 - a[:, None]
    return w


class Panels:
    def __init__(self):
        self.vertices = []
        self.triangles = []

    def add(self, p, colors, w):
        start = len(self.vertices)
        self.vertices.extend(np.column_stack((p, np.broadcast_to(colors, p.shape), w)))
        return np.arange(start, len(self.vertices))

    def sew(self, rows):
        for a, b in itertools.pairwise(rows):
            self.triangles.extend(connect(a, b))

    def write(self, j, acc, name, normals=None):
        data = np.array(self.vertices)
        p, rgb, w = data[:, :3], data[:, 3:6], data[:, 6:]
        indices = np.array(self.triangles)
        normal = normals
        if normal is None:
            tri = p[indices]
            normal = np.zeros_like(p)
            face = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
            for i in range(3):
                np.add.at(normal, indices[:, i], face)
            normal /= np.maximum(1e-9, np.linalg.norm(normal, axis=1, keepdims=True))
            normal[np.linalg.norm(normal, axis=1) < 0.9] = [0, 0, 1]
        if name == "Shoulders":
            gain = ramp(p[:, 1], 1.056, 1.10) * ramp(p[:, 1], 1.187, 1.15) * ramp(abs(p[:, 0]), 0.12, 0.136)
            elbow = p.copy()
            elbow[:, 0] -= np.sign(p[:, 0]) * 0.175
            elbow[:, 1] = 0.0025
            elbow[:, 2] += 0.009
            elbow /= np.linalg.norm(elbow, axis=1, keepdims=True)
            normal += gain[:, None] * (elbow - normal)
            normal /= np.maximum(1e-6, np.linalg.norm(normal, axis=1, keepdims=True))
        self.normal = normal
        bones = np.argsort(-w, axis=1)[:, :4]
        weights = np.take_along_axis(w, bones, axis=1)
        weights /= weights.sum(axis=1, keepdims=True)
        j["materials"].append(dict(SURFACE, name=name))
        j["meshes"][0]["primitives"].append(
            {
                "material": len(j["materials"]) - 1,
                "attributes": {
                    "POSITION": acc(p, bounds=True),
                    "NORMAL": acc(normal),
                    "COLOR_0": acc(rgb),
                    "JOINTS_0": acc(bones, "b"),
                    "WEIGHTS_0": acc(weights),
                },
                "indices": acc(indices.ravel(), "s"),
            }
        )


# Height, half-width, anterior and posterior depth, in local rig metres.
WAIST = [
    [0.946, 0.091, 0.065, 0.062],
    [0.968, 0.101, 0.077, 0.077],
    [0.989, 0.108, 0.08, 0.08],
    [1.01, 0.103, 0.077, 0.076],
    [1.023, 0.100, 0.075, 0.074],
    [1.031, 0.098, 0.074, 0.073],
    [1.037, 0.097, 0.0735, 0.072],
    [1.043, 0.0965, 0.073, 0.0715],
    [1.052, 0.096, 0.0725, 0.071],
    [1.075, 0.096, 0.072, 0.07],
    [1.10, 0.098, 0.074, 0.071],
    [1.125, 0.102, 0.078, 0.074],
    [1.152, 0.106, 0.081, 0.076],
    [1.165, 0.108, 0.082, 0.077],
    [1.167, 0.111, 0.085, 0.08],
    [1.17, 0.112, 0.089, 0.081],
    [1.174, 0.113, 0.091, 0.082],
    [1.179, 0.114, 0.092, 0.082],
    [1.185, 0.114, 0.093, 0.081],
    [1.194, 0.115, 0.096, 0.08],
    [1.20, 0.115, 0.094, 0.077],
]


def fabric(i, p):
    _x, y, z = p.T
    skin = SKIN[i]
    lower = [1.166, 1.166, 0.90, 1.126, 1.146][i]
    upper = [1.24, 1.246, 1.247, 1.253, 1.25][i]
    upper -= ramp(-z, 0, 0.04) * [0.033, 0.038, 0, 0.08, 0.025][i]
    if i in (0, 1, 4):
        upper += ramp(z, 0, 0.055) * 0.026
    if i in (2, 4):
        # The side seam runs up to the lower edge of the armhole.
        upper = (
            (1.283 if i == 4 else 1.274)
            + (0.036 if i == 4 else 0.017) * ramp(z, 0.008, 0.053)
            - 0.057 * ramp(-z, 0.01, 0.052)
        )
    if i == 4:
        lower = 1.164 - 0.017 * ramp(z, 0, 0.054)
    mask = ramp(y, lower - 0.002, lower + 0.002) * ramp(y, upper + 0.006, upper - 0.006)
    shade = 1 - 0.21 * ramp(y, lower + 0.013, lower + 0.003)
    c = CLOTH[i] * shade[:, None]
    if i == 3:
        c[(y < 1.155) | (z < -0.022)] = NAVY
        c[y < 1.041] = NAVY
        mask = np.maximum(mask, ramp(y, 1.06, 1.036))

    return skin + (c - skin) * mask[:, None]


def close_pinholes(pos, tri):
    """Close small simple boundary loops on Mila's legs, preserving UV splits."""
    v, first, weld = np.unique(pos.round(5), axis=0, return_index=True, return_inverse=True)
    t = weld[tri]
    edges = np.stack([t, np.roll(t, 1, axis=1)], axis=2).reshape(-1, 2)
    _, idx, counts = np.unique(np.sort(edges, axis=1), axis=0, return_index=True, return_counts=True)
    boundary = edges[idx[counts == 1]]
    graph = csr_matrix((np.ones(len(boundary)), boundary.T), shape=(len(v),) * 2)
    _, groups = connected_components(graph, directed=False)
    fill = []
    for group in np.unique(groups[boundary[:, 0]]):
        loop = boundary[groups[boundary[:, 0]] == group]
        if (
            not 3 <= len(loop) <= 10
            or np.max(v[loop, 1]) > 0.89
            or np.ptp(v[loop[:, 0]], axis=0).max() > 0.035
        ):
            continue
        follow = dict(loop)
        start = loop[0, 0]
        ring = [start]
        while ring[-1] in follow:
            ring.append(follow.pop(ring[-1]))
        if len(ring) == len(loop) + 1 and ring[-1] == start:
            fill.extend([first[[start, b, c]] for b, c in itertools.pairwise(ring[1:-1])])
    return np.vstack([tri, fill]) if fill else tri


def fit_waist(i, pos, normal, w):
    x, y, z = pos.T
    h, rx, f, b = np.array(WAIST).T
    # Sink the cut edge just below the new surface so no original stripes
    # or finger fragments can protrude when the spine bends.
    a = ramp(y, 1.218, 1.186) * ramp(y, 1.14, 1.17)
    if i == 0:
        a += ramp(y, 0.985, 1.033) * ramp(y, 1.10, 1.063)
        # Reduce the bow's original side offset as a whole, retaining its loops.
        bow = ramp(-x, 0.092, 0.155) * ramp(y, 0.858, 0.947) * ramp(y, 1.034, 0.989)
        x += 0.016 * bow
        y -= 0.009 * bow
    use = a > 0
    t = a[use, None]
    radius = np.interp(y[use], h, rx)
    depth = np.interp(y[use], h, (f + b) * 0.5)
    middle = np.interp(y[use], h, (f - b) * 0.5)
    phi = np.arctan2((z[use] - middle) / depth, x[use] / radius)
    c, s = np.cos(phi), np.sin(phi)
    target = np.column_stack(((radius - 0.002) * c, y[use], middle + (depth - 0.002) * s))
    # Continue the side contour past the hidden cut without a projecting shelf.
    side = ramp(abs(x), 0.071, 0.099) * ramp(y, 1.252, 1.195) * ramp(y, 1.17, 1.19)
    x *= 1 - 0.045 * side
    target[:, 2] -= (
        ramp(y[use], 1.15, 1.17)
        * ramp(target[:, 2], 0.046, 0.089)
        * (0.003 + 0.011 * np.exp(-((target[:, 0] / 0.036) ** 2)))
    )
    pos[use] += t * (target - pos[use])
    normal[use] += t * (np.column_stack((c * depth / radius, np.zeros(len(c)), s)) - normal[use])
    w[use] += t * (torso_weights(pos[use]) - w[use])


def match_normals(m, pos, normal):
    # Both surfaces need to shade alike where they meet, including in side light.
    data = np.asarray(m.vertices)
    x, y, z = pos.T
    torso = (abs(data[:, 0]) < 0.12) & (data[:, 1] > 0.95) & (data[:, 1] < 1.388)
    d, ids = cKDTree(data[torso, :3]).query(pos, k=4)
    a = ramp(d[:, 0], 0.026, 0.009) * ramp(y, 1.395, 1.351)
    a *= np.maximum.reduce([ramp(abs(x), 0.058, 0.088), ramp(y, 1.217, 1.192), ramp(-z, 0.048, 0.066)])
    a *= ramp(-z, 0.11, 0.08)
    weights = 1 / np.maximum(d, 0.001) ** 2
    weights /= weights.sum(axis=1, keepdims=True)
    nearest = (m.normal[torso][ids] * weights[:, :, None]).sum(axis=1)
    normal += a[:, None] * (nearest - normal)


def blend_edges(i, j, acc, pos, normal, w, tri, rgb):
    """Fade original UV colours into the panels in a narrow strip of triangles."""
    x, y, z = pos.T
    ax = abs(x)
    side = ramp(ax, 0.057, 0.093) * ramp(y, 1.402, 1.36) * ramp(y, 0.95, 1.032)
    side *= ramp(-z, 0.102, 0.064) * ramp(z, 0.102, 0.055)
    # Protect the front straps, hair tips and collar on the textured shell.
    side *= 1 - ramp(abs(z), 0.024, 0.065) * ramp(y, 1.247, 1.30)
    if i in (0, 1):
        back = ramp(-z, 0.05, 0.069) * ramp(-z, 0.108, 0.092) * ramp(y, 1.34, 1.23) * ramp(y, 1.16, 1.18)
        side = np.maximum(side, back * ramp(y, 1.32, 1.212))
        side *= ramp(y, 1.14, 1.17)
        side = np.maximum(side, ramp(y, 1.214, 1.193) * ramp(y, 1.14, 1.17))
    if i == 0:
        side = np.maximum(side, ramp(y, 0.985, 1.026) * ramp(y, 1.10, 1.069))
        thigh = ramp(y, 0.46, 0.56) * ramp(y, 0.865, 0.77)
        side = np.maximum(side, thigh)
    if i in (1, 2, 4):
        side = np.maximum(side, ramp(y, 0.50, 0.598) * ramp(y, 0.89, 0.8))
    # Skin shadows baked into the scan terminate at the texture cut. Extend
    # the blend along the hip contour without painting across blue ties.
    if i == 0:
        skin = ramp(rgb[:, 0] - rgb[:, 2], 0.055, 0.21)
        side = np.maximum(side, skin * ramp(y, 0.946, 1.006) * ramp(y, 1.111, 1.057))
    if i == 1:
        side = np.maximum(side, ramp(-z, 0.007, 0.044) * ramp(y, 1.363, 1.312) * ramp(y, 1.205, 1.252))
        hair = ramp(-z, 0.023, 0.07) * ramp(y, 1.35, 1.40)
        hair = np.maximum(hair, ramp(-x, 0.079, 0.099) * ramp(y, 1.41, 1.48) * ramp(z, 0.057, 0.014))
        hair = np.maximum(hair, ramp(y, 1.628, 1.68) * ramp(z, 0.042, 0.008))
        side = np.maximum(side, hair)
    if i == 4:
        side = np.maximum(
            side,
            ramp(ax, 0.068, 0.082)
            * ramp(y, 1.155, 1.184)
            * ramp(y, 1.346, 1.32)
            * ramp(z, 0.102, 0.078)
            * ramp(-z, 0.065, 0.028),
        )
        side = np.maximum(side, ramp(y, 0.97, 0.985) * ramp(y, 1.082, 1.044))
    if i in (2, 4):
        # Align the cloth at the axilla before interpolating over sparse UV islands.
        armhole = ramp(ax, 0.059, 0.084) * ramp(y, 1.145, 1.212) * ramp(y, 1.315, 1.296)
        side = np.maximum(side, armhole * ramp(z, 0.106, 0.078) * ramp(-z, 0.063, 0.024))
    use = np.any(side[tri] > 0, axis=1)
    keep, idx = np.unique(tri[use], return_inverse=True)
    colors = rgb[keep] + side[keep, None] * (fabric(i, pos[keep]) - rgb[keep])
    if i == 1:
        k = hair[keep, None]
        colors += k * (hair_tone(pos[keep]) - colors)
    patch = Panels()
    patch.add(pos[keep], colors, w[keep])
    patch.triangles = idx.reshape(-1, 3)
    patch.write(j, acc, "Seam", normal[keep])
    return tri[~use]


def bodice(i, m):
    skin = SKIN[i]
    n = 64
    rows = loft(
        [
            [0.921, 0.104, 0.062, 0.06],
            [0.955, 0.104, 0.068, 0.069],
            [1.015, 0.092, 0.051, 0.05],
            [1.051, 0.089, 0.049, 0.046],
            [1.092, 0.093, 0.051, 0.051],
            [1.11, 0.097, 0.057, 0.055],
            [1.132, 0.102, 0.062, 0.056],
            [1.149, 0.106, 0.068, 0.059],
            [1.174, 0.11, 0.075, 0.061],
            [1.205, 0.115, 0.081, 0.064],
            [1.233, 0.115, 0.079, 0.063],
            [1.254, 0.115, 0.072, 0.062],
            [1.274, 0.113, 0.071, 0.061],
            [1.288, 0.113, 0.069, 0.061],
        ],
        n,
    )
    rows[:, :, 2] *= 0.24 + 0.76 * ramp(abs(rows[:, :, 0]), 0.033, 0.112)
    rows[:, :, 2] -= 0.027 * ramp(-rows[:, :, 2], 0, 0.013)
    if i in (0, 1):
        # The old sides, belt and fused fingers are removed here. Continue
        # the same welded surface from the hips to the lower edge of the top.
        waist = loft(WAIST, n)
        rows = np.concatenate((waist, rows[9:]))
    if i != 3:
        # Fine rings keep the fabric edge crisp underneath the raised arm.
        level = np.array([1.207, 1.21, 1.215, 1.223, 1.237, 1.24, 1.244, 1.247, 1.25, 1.261, 1.268])
        if i in (2, 4):
            level = np.array([1.224, 1.239, 1.25, 1.262, 1.268, 1.272, 1.279, 1.284])
        profile = np.sort(np.r_[rows[:, 0, 1], level])
        rows = np.stack(
            [np.interp(profile, rows[:, 0, 1], column) for column in rows.reshape(len(rows), -1).T], axis=1
        ).reshape(-1, n, 3)
        if i == 1:
            # Recover a continuous back where the old top was tilted.
            back = ramp(-rows[:, :, 2], 0, 0.01)
            sine = np.minimum(0, np.sin(rings(n)))
            depth = np.interp(profile, [1.2, 1.225, 1.26, 1.28, 1.30], [0.077, 0.08, 0.081, 0.078, 0.071])
            gain = back * ramp(rows[:, :, 1], 1.196, 1.205)
            rows[:, :, 2] += gain * (depth[:, None] * sine - rows[:, :, 2])
    if i in (2, 4):
        # Round the front of the side panel out to meet the cropped strap.
        sx, sy, sz = rows.transpose(2, 0, 1)
        ease = ramp(abs(sx), 0.032, 0.063) * ramp(sy, 1.16, 1.232) * ramp(sz, 0, 0.015)
        sz += ease * (0.091 * np.sqrt(np.maximum(0, 1 - (sx / 0.117) ** 2)) - sz)
    whole = []
    for p in rows:
        color = fabric(i, p)
        if i in (0, 1):
            x, y, z = p.T
            front = ramp(z, 0, 0.062)
            dimple = np.exp(-((x / 0.009) ** 2 + ((y - 1.037) / 0.007) ** 2)) * front
            z -= 0.004 * dimple
            color *= 1 - 0.38 * dimple[:, None]
            # Shape the underbust seam to the garment and roll its lower edge.
            mid = np.exp(-((x / 0.034) ** 2))
            band = ramp(y, 1.125, 1.165) * ramp(y, 1.206, 1.177)
            y -= front * (0.001 + 0.006 * mid) * band
            z += front * band * (0.002 - 0.012 * mid)
        whole.append(m.add(p, color, torso_weights(p)))
    m.sew(whole)
    end = whole[-1]
    arms = []
    for side in [1, -1]:
        arm = loft(
            [
                [1.094, 0.026, 0.022, 0.034],
                [1.125, 0.033, 0.024, 0.043],
                [1.15, 0.034, 0.03, 0.042],
                [1.19, 0.037, 0.034, 0.043],
                [1.235, 0.041, 0.038, 0.046],
                [1.268, 0.043, 0.041, 0.047],
                [1.288, 0.043, 0.044, 0.044],
            ],
            24,
        )
        arm[:, :, 0] += side * np.array([0.176, 0.174, 0.171, 0.167, 0.163, 0.159, 0.156])[:, None]
        limb = []
        for k, p in enumerate(arm):
            w = torso_weights(p, True)
            # Below the armpit the shaft moves with the arm, including
            # the inner surface closest to the ribcage.
            rigid = ramp(p[:, 1], 1.29, 1.224)
            w *= 1 - rigid[:, None]
            w[:, 7 if side == 1 else 13] += rigid
            blend = ramp(p[:, 1], 1.16, 1.08)
            w *= 1 - blend[:, None]
            w[:, 8 if side == 1 else 14] += blend
            a = m.add(p, skin, w)
            if k == len(arm) - 1:
                a[12 if side == 1 else 0] = end[0 if side == 1 else n // 2]
            limb.append(a)
        m.sew(limb)
        arms.append(limb[-1])
    # Each shoulder joins the torso along the entire armhole. Subsequent
    # contours round off the deltoid and taper smoothly into the neck.
    rim = np.r_[arms[0][:12], end[:32], arms[1], end[32:], arms[0][12:]]
    q = np.array(m.vertices)[rim, :3]
    # Keep both visits to each shared armpit vertex in the merged loop.
    t = rings(len(rim))
    upper = [rim]
    for h, rx, front, back, k in [
        (1.303, 0.198, 0.068, 0.064, 0.2),
        (1.322, 0.195, 0.068, 0.063, 0.42),
        (1.342, 0.188, 0.063, 0.059, 0.68),
        (1.36, 0.178, 0.056, 0.054, 0.89),
        (1.373, 0.161, 0.048, 0.049, 1),
        (1.381, 0.132, 0.041, 0.041, 1),
        (1.384, 0.094, 0.036, 0.034, 1),
        (1.384, 0.065, 0.033, 0.029, 1),
        (1.379, 0.035, 0.02, 0.017, 1),
    ]:
        p = np.column_stack(
            (rx * np.cos(t), np.full(len(t), h), (front + back) * 0.5 * np.sin(t) + (front - back) * 0.5)
        )
        p[:, 0] = k * p[:, 0] + (1 - k) * q[:, 0]
        p[:, 2] = k * p[:, 2] + (1 - k) * q[:, 2]
        c = np.tile(skin, (len(t), 1))
        w = torso_weights(p, True)
        p[:, 2] *= 0.30 + 0.70 * ramp(abs(p[:, 0]), 0.055, 0.127)
        p[:, 1] -= 0.02 * ramp(abs(p[:, 0]), 0.09, 0.025) * ramp(h, 1.30, 1.38)
        if i == 1:
            back = ramp(-p[:, 2], 0, 0.012) * ramp(h, 1.375, 1.32)
            curve = np.sqrt(np.maximum(0, 1 - (p[:, 0] / 0.114) ** 2))
            p[:, 2] += back * (-0.073 * curve - p[:, 2]) * ramp(abs(p[:, 0]), 0.11, 0.07)
        if i in (2, 4):
            sx, sy, sz = p.T
            ease = (
                ramp(abs(sx), 0.034, 0.064)
                * ramp(abs(sx), 0.119, 0.10)
                * ramp(sy, 1.343, 1.307)
                * ramp(sz, 0, 0.012)
            )
            sz += ease * (0.09 * np.sqrt(np.maximum(0, 1 - (sx / 0.119) ** 2)) - sz)
        if i == 4:
            c += (fabric(i, p) - c) * ramp(abs(p[:, 0]), 0.122, 0.101)[:, None]
        upper.append(m.add(p, c, w))
    m.sew(upper)
    # Close the inner collar inside the torso, below the scanned neckline.
    top = np.array([[0, 1.35, 0]])
    apex = m.add(top, skin, torso_weights(top))
    edge = upper[-1]
    m.triangles.extend(np.column_stack((edge, np.full(len(edge), apex[0]), np.roll(edge, -1))))


def skirt(i, m):
    # Follow the inner and outer thigh independently, keeping a continuous
    # front panel across the legs as the character settles into the seat.
    n = 96
    t = rings(n)
    hem = [0.70, 0.69, 0.679, 0.69, 0.674][i]
    base = [[0.39, 0.537, 0.77], [1, 0.875, 0.713], [0.233, 0.035, 0.042], [0.020, 0.021, 0.05], WHITE][i]
    trim = TRIM[i]
    pleats = [0.002, 0.006, 0.001, 0.013, 0.008][i]
    profile = [
        [hem, 0.172, 0.129, 0.131],
        [hem + 0.008, 0.174, 0.13, 0.134],
        [hem + 0.016, 0.174, 0.13, 0.134],
        [hem + 0.025, 0.173, 0.129, 0.133],
        [hem + 0.04, 0.172, 0.13, 0.133],
        [hem + 0.052, 0.171, 0.131, 0.134],
        [hem + 0.064, 0.17, 0.131, 0.134],
        [0.778, 0.169, 0.128, 0.14],
        [0.816, 0.167, 0.125, 0.146],
        [0.855, 0.16, 0.12, 0.143],
        [0.883, 0.154, 0.113, 0.135],
        [0.914, 0.143, 0.104, 0.118],
        [0.926, 0.138, 0.101, 0.11],
        [0.934, 0.136, 0.099, 0.107],
        [0.944, 0.132, 0.096, 0.104],
        [0.955, 0.128, 0.093, 0.10],
        [0.969, 0.121, 0.09, 0.094],
        [0.973, 0.119, 0.089, 0.092],
        [0.978, 0.112, 0.085, 0.083],
    ]
    rows = loft(profile, n)
    rows[:, :, 0] *= 1 - 0.066 * ramp(rows[:, :, 1], 0.925, 0.983)
    rows[:, :, 1] += 0.010 * ramp(rows[:, :, 1], 0.934, 0.973)
    phase = 16 * t
    if i == 2:
        phase = 9 * t
    fold = np.sin(phase) + 0.32 * np.sin(2 * phase)
    rows[:, :, 0] += np.cos(t) * pleats * fold * ramp(rows[:, :, 1], 0.933, hem)
    rows[:, :, 2] += np.sin(t) * pleats * fold * ramp(rows[:, :, 1], 0.933, hem)
    # Give the front and back enough ease around each thigh.
    rows[:, :, 2] -= 0.018 * np.sin(t) * ramp(rows[:, :, 1], 0.913, 0.74)
    rows[:, :, 2] += np.sin(2 * t) ** 2 * np.sin(t) * 0.022 * ramp(rows[:, :, 1], 0.924, 0.765)
    rows[:, :, 1] += np.sin(t * 3) * 0.006 * ramp(rows[:, :, 1], 0.82, hem)
    if i == 2:
        rows[:, :, 1] += np.maximum(0, np.cos(t)) ** 6 * 0.037 * ramp(rows[:, :, 1], 0.87, hem)
    strips = []
    for k, p in enumerate(rows):
        x, h, _z = p.T
        c = np.tile(np.array(base, float), (n, 1))
        if k == 1 and i != 2:
            c[:] = trim
        if i == 1 and k in (2, 5, 11, 14, 16):
            c[:] = trim
        if i == 2 and k in (14, 15, 16):
            c[:] = [0.166, 0.019, 0.026]
        if i == 3 and k >= 13:
            c[:] = [0.023, 0.028, 0.051]
        if i == 4 and k in (14,):
            c[:] = trim
        a = ramp(h, 0.969, 0.85)
        side = ramp(x, -0.069, 0.069)
        w = np.zeros((n, 16))
        w[:, 0] = 1 - a
        w[:, 4] = a * side
        w[:, 10] = a * (1 - side)
        # The hip flexes by almost a right angle while sitting. Subdivide
        # the bend so one long diagonal cannot pull a pleat across the leg.
        if 8 <= k <= 12:
            prev = np.array(m.vertices)[strips[-1]]
            mid = (prev[:, :3] + p) * 0.5
            strips.append(m.add(mid, (prev[:, 3:6] + c) * 0.5, (prev[:, 6:] + w) * 0.5))
        strips.append(m.add(p, c, w))
    m.sew(strips)
    # Inset the lining slightly and split its normals to avoid a dark crease.
    row = strips[7]
    inner = np.array(m.vertices)[row]
    row = m.add(inner[:, :3] * [0.995, 1, 0.995], inner[:, 3:6] * 0.55, inner[:, 6:])
    mid = m.add(np.array([[0, 0.808, 0]]), np.array(base) * 0.40, inner[:, 6:].mean(0, keepdims=True))
    m.triangles.extend(np.column_stack((row, np.roll(row, -1), np.full(n, mid[0]))))


def forearms(i, m, donor):
    part = next(p for _, p in donor.parts() if p.get("material") == 1)
    attrs = {k: donor.get(v) for k, v in part["attributes"].items()}
    x = attrs["POSITION"]
    joint = attrs["JOINTS_0"]
    w = np.zeros((len(x), 16))
    np.add.at(w, (np.arange(len(x))[:, None], joint), attrs["WEIGHTS_0"])
    strength = w[:, [7, 8, 9, 13, 14, 15]].sum(1)
    faces = donor.get(part["indices"]).reshape(-1, 3)
    keep, idx = np.unique(
        faces[np.any(((strength > 0.54) & (x[:, 1] < 1.145))[faces], axis=1)], return_inverse=True
    )
    v = x[keep].copy()
    v[:, 1] += 0.034 * np.clip((0.95 - v[:, 1]) / 0.24, 0, 1)
    # Ease the donor elbow under the upper arm rather than leave a hard edge.
    blend = ramp(v[:, 1], 1.112, 1.15)
    v[:, 0] += (np.sign(v[:, 0]) * 0.173 - v[:, 0]) * 0.09 * blend
    v[:, 2] += (-0.007 - v[:, 2]) * 0.09 * blend
    # Allow room for the ties and skirt when the arms swing past the hips.
    if i in (0, 1):
        v[:, 0] += np.sign(v[:, 0]) * ramp(v[:, 1], 1.115, 0.855) * (0.009 if i == 0 else 0.016)
    a = m.add(v, SKIN[i], w[keep])
    m.triangles.extend(a[idx.reshape(-1, 3)])


def hair_tone(p):
    x, y, z = p.T
    t = np.arctan2(z + 0.035, x + 0.005)
    wave = 22 * t + 1.7 * np.sin(29 * y + t * 2) + 1.2 * np.sin(4 * t)
    light = 0.94 + 0.21 * np.sin(wave) + 0.17 * np.sin(2 * wave + 0.5) + 0.15 * np.sin(71 * t + 13 * y)
    light *= 0.49 + 0.65 * ramp(y, 1.68, 1.47)
    return np.array([0.305, 0.214, 0.119]) * light[:, None]


def fit_hair(m, pos, normal, w):
    # Tuck the broad rear cut of the tilted head into the replacement locks.
    x, y, z = pos.T
    blend = ramp(-z, 0.025, 0.067) * ramp(y, 1.35, 1.39)
    blend = np.maximum(blend, ramp(-x, 0.073, 0.092) * ramp(y, 1.42, 1.50) * ramp(z, 0.053, 0.012))
    blend = np.maximum(blend, ramp(y, 1.61, 1.67) * ramp(z, 0.061, 0.015))
    mask = blend > 0
    target = m.hair[cKDTree(m.hair[:, :3]).query(pos[mask])[1]]
    radial = target[:, :3] - [0, 1.52, -0.035]
    radial /= np.maximum(np.linalg.norm(radial, axis=1, keepdims=True), 1e-8)
    a = blend[mask, None]
    pos[mask] += a * (target[:, :3] - 0.006 * radial - pos[mask])
    normal[mask] += a * (radial - normal[mask])
    w[mask] += a * (target[:, 6:] - w[mask])


def supporting_meshes(i, j, acc, donor):
    m = Panels()
    bodice(i, m)
    # Diffuse across the sewn armhole so both sides share the same falloff.
    t = np.asarray(m.triangles)
    vertices = np.asarray(m.vertices)
    g = csr_matrix((np.ones(t.size), (t.ravel(), np.roll(t, 1, axis=1).ravel())), shape=(len(vertices),) * 2)
    g = g + g.T
    g = g.multiply(1 / np.maximum(1, g.sum(axis=1))).tocsr()
    use = (vertices[:, 1] > 1.214) & (vertices[:, 1] < 1.38) & (np.asarray(g.sum(axis=1)).ravel() > 0)
    weights = vertices[:, 6:]
    for _ in range(6):
        weights[use] += 0.55 * (g[use] @ weights - weights[use])
    m.vertices = list(vertices)
    m.shoulder_faces = len(m.triangles)
    forearms(i, m, donor)
    m.write(j, acc, "Shoulders")
    if i != 0:
        cloth = Panels()
        skirt(i, cloth)
        cloth.write(j, acc, "Skirt")
    if i == 1:
        hair = Panels()
        cap = loft(
            [
                [1.308, 0.029, -0.072, 0.093],
                [1.36, 0.07, -0.046, 0.112],
                [1.396, 0.079, -0.024, 0.115],
                [1.435, 0.089, 0.000, 0.112],
                [1.50, 0.088, 0.030, 0.106],
                [1.554, 0.095, 0.035, 0.102],
                [1.59, 0.094, 0.033, 0.10],
                [1.622, 0.089, 0.032, 0.094],
                [1.65, 0.077, 0.028, 0.081],
                [1.668, 0.057, 0.022, 0.062],
                [1.681, 0.034, 0.017, 0.044],
                [1.686, 0.001, -0.009, 0.010],
            ],
            160,
        )
        rows = []
        # Extra contours give the locks a curved path around the cut.
        sections = np.linspace(0, len(cap) - 1, (len(cap) - 1) * 3 + 1)
        for k in sections:
            a = min(int(k), len(cap) - 2)
            p = cap[a] + (k - a) * (cap[a + 1] - cap[a])
            t = rings(len(p))
            strand = 17 * t + 1.35 * np.sin(k * 0.89 + 2 * t) + 0.5 * np.sin(4 * t)
            taper = ramp(k, 11, 8)
            p[:, 1] += (0.012 * np.sin(4 * t) + 0.006 * np.sin(9 * t)) * ramp(k, 3, 0)
            p[:, 0] -= 0.005
            p[:, 0] *= 1.09
            p[:, 0] += 0.002 * taper * np.sin(strand) * np.cos(t)
            p[:, 2] += 0.002 * taper * np.sin(strand) * np.sin(t)
            c = hair_tone(p)
            rows.append(hair.add(p, c, torso_weights(p)))
        hair.sew(rows)
        m.hair = np.array(hair.vertices)
        hair.write(j, acc, "Hair")
    return m


def fit_upper_body(i, pos, normal, w, x, normals, chest):
    """Correct the side lean before clipping the arms off the textured scan."""
    u, h, z = pos.T
    raw = x - chest + [0, 1.36, 0]
    heights = [0.90, 1, 1.1, 1.22, 1.33, 1.41, 1.49]
    cx = [
        [-0.03, -0.019, -0.014, 0.003, 0.00, -0.007, -0.01],
        [0.029, -0.016, -0.027, -0.019, -0.009, 0, 0],
        [0] * 7,
        [0] * 7,
        [0.012, 0.002, -0.006, -0.006, 0, 0.005, 0.01],
    ][i]
    cz = [
        [0.002, 0, 0.012, 0, -0.019, -0.036, -0.03],
        [0, 0.012, 0.036, 0.047, 0.025, 0, 0],
        [0, 0, 0.019, 0.021, 0.009, 0, 0],
        [0.026, 0.011, 0.035, 0.04, 0.028, 0.018, 0.02],
        [0, 0.02, 0.037, 0.038, 0.018, 0.003, 0],
    ][i]
    raw[:, 0] -= np.interp(raw[:, 1], heights, cx)
    raw[:, 2] -= np.interp(raw[:, 1], heights, cz)
    if i == 0:
        rot = Rot.from_euler("y", -23 * ramp(raw[:, 1], 1.026, 1.175)[:, None], degrees=True)
        raw = rot.apply(raw)
        normals = rot.apply(normals)
    raw[:, 1] = np.interp(
        raw[:, 1], [0.88, 1.1, 1.36, 1.42, 1.46, 1.72], [0.84, 1.09, 1.348, 1.408, 1.45, 1.71]
    )
    raw[:, 2] *= 1 - 0.16 * ramp(raw[:, 1], 1.45, 1.30)
    a, y, b = raw.T
    width = np.interp(
        y,
        [0.90, 0.967, 1.01, 1.07, 1.14, 1.19, 1.255, 1.325, 1.40],
        [0.119, 0.112, 0.098, 0.095, 0.106, 0.115, 0.12, 0.123, 0.116],
    )
    edge = ramp(abs(a), width - 0.045, width + 0.015) * ramp(y, 1.417, 1.39)
    upper = (y > 0.936) & ((abs(a) < width + 0.02) | (y > 1.405))
    upper &= ~((abs(a) > width - 0.012) & (abs(b) < 0.054) & (y > 1.14) & (y < 1.30))
    if i == 0:
        upper |= (y > 1.14) & (y < 1.32) & (b > 0.082) & (abs(a) < 0.156)
        upper |= (y > 1.2) & (b < -0.092)
        outer = ramp(y, 1.16, 1.21) * ramp(y, 1.46, 1.36)
        b[:] += outer * np.maximum(0, -b - 0.057) * 0.49
    if i == 1:
        upper |= (y > 1.30) & (b < -0.093)
    # Bring the high points of the scanned shoulder down to the clavicle.
    y[:] -= 0.035 * ramp(abs(a), 0.045, 0.12) * ramp(y, 1.36, 1.411) * ramp(y, 1.46, 1.42)
    if i in (1, 4):
        rear = (y < 1.396) & (b < -0.065)
        b[rear] = -0.065 + 0.36 * (b[rear] + 0.065)
    if i == 1:
        upper &= ~((y > 1.345) & (y < 1.6) & (a < -0.077) & (b < -0.016))
        b[:] = np.where((y > 1.37) & (a < -0.04), np.maximum(b, -0.094), b)
    a[:] = a * (1 - edge) + np.sign(a) * width * 0.92 * edge
    b[:] *= 1 - (0.245 if i == 0 else 0.36) * edge
    # Press garment inside the skirt band without scaling the upper body.
    a[:] *= 1 - 0.16 * ramp(y, 0.988, 0.959)
    if i != 0:
        # A tapered waistband covers the entire lower edge of the top.
        a[:] *= 1 - 0.10 * ramp(y, 1.02, 0.985)
        b[:] *= 1 - 0.19 * ramp(y, 1.02, 0.984)
    b[:] *= 1 - 0.40 * ramp(y, 0.988, 0.954)
    if i == 2:
        b[:] += np.sign(b) * 0.009 * ramp(y, 0.95, 0.98) * ramp(y, 1.128, 1.077)
    if i == 0:
        b[:] = np.where((y < 1.115) & (y > 0.95), np.minimum(b, 0.079), b)
    b[:] += np.where(b > 0, 0.021, -0.004) * ramp(y, 1.43, 1.38) * ramp(y, 1.16, 1.30) * (1 - edge)
    if i == 0:
        # The original fingers cross the bow. Remove the fused portion
        # below its knot and transition into the inner waist surface.
        upper &= ~((a > -0.005) & (a < 0.087) & (y > 1.077) & (y < 1.176) & (b > 0.068))
        b[:] -= ramp(a, -0.01, 0.018) * ramp(y, 1.185, 1.17) * ramp(y, 1.041, 1.11) * np.maximum(0, b - 0.051)
        b[:] += (
            ramp(y, 1.186, 1.178)
            * ramp(y, 1.091, 1.123)
            * ramp(a, -0.018, 0.001)
            * np.maximum(0, 0.069 - b)
            * (b > 0.003)
        )
    if i == 2:
        b[:] = np.clip(b, -np.interp(y, [0.93, 0.96, 1.015, 1.065, 1.14], [0.058, 0.076, 0.081, 0.093, 1]), 1)
    pos[upper] = raw[upper]
    normal[upper] = normals[upper]
    w[upper] = torso_weights(raw[upper])

    if i == 1:
        upper &= ~((h > 1.543) & (u < -0.077) & (z < -0.04))
        upper &= ~((h > 1.573) & (u > 0) & (z < -0.037))
        upper &= ~(
            (h > 1.60) & (z < np.interp(h, [1.60, 1.623, 1.654, 1.677], [-0.126, -0.079, -0.027, 0.021]))
        )

    return upper


def fit_legs(i, j, acc, pos, normal, w, legs):
    u, h, z = pos.T
    lining = Panels()
    for b, side in [(4, 1), (10, -1)]:
        mask = legs & (w[:, b : b + 3].sum(axis=1) > 0.5)
        q = np.linspace(0.49, 0.60, 10)
        for axis, c, r in [(0, side * 0.073, 0.063), (2, 0, 0.070)]:
            column = pos[:, axis]
            bounds = np.array([np.percentile(column[mask & (abs(h - y) < 0.023)], [2, 98]) for y in q])
            mid = np.interp(h[mask], q, bounds.mean(1))
            width = np.interp(h[mask], q, np.diff(bounds, axis=1).ravel() * 0.5)
            v = column[mask]
            column[mask] = v + ramp(h[mask], 0.47, 0.58) * (
                c + np.clip((v - mid) * np.minimum(1.16, r / width), -r, r) - v
            )
        # Round the last section of each thigh to the same moving surface
        # as the extension. Keep the stocking band on Ruoxi's original mesh.
        blend = ramp(h[mask], 0.51, 0.597)
        phi = np.arctan2(z[mask], u[mask] - side * 0.073)
        rad = np.interp(
            h[mask], [0.505, 0.55, 0.58, 0.61, 0.65, 0.70], [0.046, 0.054, 0.060, 0.063, 0.066, 0.069]
        )
        pos[mask, 0] += blend * (side * 0.073 + rad * np.cos(phi) - u[mask])
        pos[mask, 2] += blend * (1.13 * rad * np.sin(phi) - z[mask])
        normal[mask] = (
            normal[mask] * (1 - blend[:, None])
            + np.column_stack((np.cos(phi), np.full(len(phi), -0.10), np.sin(phi))) * blend[:, None]
        )
        w[mask] *= 1 - blend[:, None]
        w[mask, b] += blend
        # Extend the original textured rings beneath the lining. Smooth
        # the cross-section independently of the source texture islands.
        start = 0.62 if i == 3 else 0.555
        end = 0.668 if i == 3 else 0.624
        new_h = h[mask] + (0 if i == 0 else 0.196) * ramp(h[mask], start, end)
        extra = ramp(new_h, 0.61, 0.76)
        pos[mask, 0] += extra * 0.004 * np.cos(phi)
        pos[mask, 2] += extra * 0.006 * np.sin(phi)
        pos[mask, 1] = new_h
        if i not in (0, 3):
            shell = loft(
                [
                    [0.51, 0.025, 0.026, 0.026],
                    [0.552, 0.046, 0.055, 0.055],
                    [0.585, 0.055, 0.062, 0.062],
                    [0.637, 0.059, 0.068, 0.068],
                    [0.73, 0.064, 0.072, 0.072],
                    [0.81, 0.064, 0.072, 0.072],
                ],
                40,
            )
            shell[:, :, 0] += side * 0.073
            rows = []
            for p in shell:
                weights = np.zeros((len(p), 16))
                weights[:, b] = 1
                rows.append(lining.add(p, SKIN[i], weights))
            lining.sew(rows)
    if lining.vertices:
        lining.write(j, acc, "Thigh lining")


def fit_mila_hips(pos, normal, w, x0, normals):
    # Keep the ties and blue set as a single continuous surface.
    hip = (x0[:, 1] < 1.091) & (x0[:, 1] > 0.54)
    y0 = x0[:, 1]
    pelvis = x0.copy()
    positive = pelvis[:, 0] > 0
    # Undo the side lean and offset between the crossed legs in the scan.
    heights = [0.51, 0.56, 0.61, 0.66, 0.71, 0.76, 0.8, 0.88, 0.95, 1.06]
    pelvis[:, 0] -= np.interp(
        y0, heights, [-0.044, -0.042, -0.031, -0.027, -0.022, -0.028, -0.041, -0.048, -0.042, -0.013]
    )
    pelvis[:, 2] -= np.interp(
        y0, heights, [0.015, 0.021, 0.026, 0.035, 0.046, 0.051, 0.013, -0.005, 0.003, 0.012]
    )
    pelvis[positive, 0] -= np.interp(y0[positive], [0.50, 0.60, 0.72, 0.8], [0.107, 0.09, 0.019, 0.0])
    pelvis[positive, 2] -= np.interp(
        y0[positive], [0.50, 0.60, 0.68, 0.72, 0.78], [0.10, 0.094, 0.035, -0.007, -0.019]
    )
    pelvis[:, 1] -= 0.026
    pelvis[:, 0] *= 0.90
    pelvis[:, 2] *= 0.82
    pelvis[:, 0] = np.clip(pelvis[:, 0], -0.168, 0.168)
    pelvis[:, 1] += 0.20 * pelvis[:, 0] * ramp(y0, 0.74, 0.9) * ramp(y0, 1.05, 0.93)
    blend = ramp(y0, 1.067, 1.023) * ramp(y0, 0.555, 0.643)
    pos[hip] += blend[hip, None] * (pelvis[hip] - pos[hip])
    normal[hip] += blend[hip, None] * (normals[hip] - normal[hip])
    w[hip] = 0
    a = ramp(pos[hip, 1], 0.99, 0.76)
    left = ramp(pos[hip, 0], -0.059, 0.059)
    w[hip] = torso_weights(pos[hip]) * (1 - a[:, None])
    w[hip, 4] = a * left
    w[hip, 10] = a * (1 - left)
    return hip


def smooth_hips(pos, tri):
    v, weld = np.unique(pos.round(5), axis=0, return_inverse=True)
    t = weld[tri]
    g = csr_matrix((np.ones(t.size), (t.ravel(), np.roll(t, 1, axis=1).ravel())), shape=(len(v),) * 2)
    g = g + g.T
    g = g.multiply(1 / np.maximum(1, g.sum(axis=1))).tocsr()
    hh = v[:, 1]
    strength = (ramp(hh, 0.48, 0.55) * ramp(hh, 0.81, 0.72) + ramp(hh, 0.925, 0.99) * ramp(hh, 1.125, 1.07))[
        :, None
    ]
    use = (strength[:, 0] > 0) & (np.asarray(g.sum(axis=1)).ravel() > 0)
    for _ in range(6):
        v[use] += 0.52 * strength[use] * (g[use] @ v - v[use])
    pos[:] = v[weld]


def tailor(i, j, acc, donor, pos, normal, w, indices, x, normals, rest, chest, rgb):
    """Attach the original face, clothes and legs to the continuous shoulder surface."""
    m = supporting_meshes(i, j, acc, donor)
    if i == 0:
        for pivot, angle, weight in [(rest[6], -25, w[:, 6]), (rest[12], -25, w[:, 12])]:
            rotation = Rot.from_euler("y", angle * weight[:, None], degrees=True)
            pos[:] = rotation.apply(pos - pivot) + pivot
            normal[:] = rotation.apply(normal)
    h = pos[:, 1]
    legs = h < 0.65 if i != 3 else h < 0.69
    legs &= x[:, 1] < 0.754
    upper = fit_upper_body(i, pos, normal, w, x, normals, chest)
    fit_legs(i, j, acc, pos, normal, w, legs)
    tri = indices.reshape(-1, 3)
    if i == 0:
        hips = fit_mila_hips(pos, normal, w, x, normals)
        tri = tri[np.all((upper | hips | legs)[tri], axis=1)]
    else:
        tri = tri[np.all(upper[tri], axis=1) | np.all(legs[tri], axis=1)]
    if i in (0, 1):
        y = pos[tri, 1]
        keep = np.all(y > 1.174, axis=1)
        if i == 1:
            keep &= np.all((pos[tri, 2] > -0.015) | (y > 1.264), axis=1)
        keep |= np.all(y < (1.055 if i == 0 else 0.915), axis=1)
        tri = tri[keep]
    # Drop isolated specks left on the cut borders.
    _, remap = np.unique(pos.round(5), axis=0, return_inverse=True)
    ids = remap[tri]
    graph = csr_matrix(
        (np.ones(ids.size), (ids.ravel(), np.roll(ids, 1, axis=1).ravel())), shape=(remap.max() + 1,) * 2
    )
    _, component = connected_components(graph, directed=False)
    tri = tri[np.bincount(component)[component[ids[:, 0]]] > 36]
    lengths = np.linalg.norm(pos[tri] - pos[np.roll(tri, 1, axis=1)], axis=2)
    tri = tri[(np.max(lengths, axis=1) < 0.085) | np.all(pos[tri, 1] < 1.0, axis=1)]
    trim_edges(m, pos, normal, w, tri, i)
    if i == 0:
        smooth_hips(pos, tri)
    if i == 0:
        tri = close_pinholes(pos, tri)
    if i == 1:
        fit_hair(m, pos, normal, w)
        x1, y1, z1 = pos.T
        back = ramp(-z1, 0.008, 0.047) * ramp(y1, 1.335, 1.288) * ramp(y1, 1.207, 1.252)
        x1 *= 1 - 0.09 * back
        z1 *= 1 - 0.26 * back
    if i in (0, 1):
        fit_waist(i, pos, normal, w)
    if i in (0, 1):
        a, b, c = pos.T
        # Tuck the original side cut under the joined armhole.
        k = (
            ramp(abs(a), 0.064, 0.095)
            * ramp(abs(c), 0.069, 0.033)
            * ramp(b, 1.32, 1.242)
            * ramp(b, 1.167, 1.198)
        )
        a *= 1 - k * 0.115
        c *= 1 - k * 0.12
    if i in (2, 4):
        # Keep the cropped upper arm inside the remeshed panel.
        sx, sy, sz = pos.T
        tuck = (
            ramp(abs(sx), 0.063, 0.095)
            * ramp(abs(sz), 0.088, 0.038)
            * ramp(sy, 1.316, 1.272)
            * ramp(sy, 1.18, 1.228)
        )
        sx *= 1 - 0.12 * tuck
        sz *= 1 - 0.13 * tuck
    match_normals(m, pos, normal)
    normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-8)
    normal[np.linalg.norm(normal, axis=1) < 0.99] = [0, 0, 1]
    return blend_edges(i, j, acc, pos, normal, w, tri, rgb).ravel()


def trim_edges(m, pos, normal, w, tri, i):
    v, first, weld = np.unique(pos.round(5), axis=0, return_index=True, return_inverse=True)
    t = weld[tri]
    e = np.stack((t, np.roll(t, 1, axis=1)), axis=2).reshape(-1, 2)
    e, c = np.unique(np.sort(e, axis=1), axis=0, return_counts=True)
    boundary = np.unique(e[c == 1])
    rim = v[boundary]
    x, h, z = rim.T
    valid = (h > 0.985) & (h < 1.429)
    valid &= (abs(x) > 0.058) & (abs(z) < 0.108)
    if i == 0:
        valid &= (z > -0.09) & (h > 1.18) & ((h < 1.32) | (abs(x) > 0.086))
    if i == 1:
        valid &= z > -0.102
    if i in (0, 1):
        valid &= h > 1.205
    boundary = boundary[valid]
    data = np.array(m.vertices)
    faces = np.array(m.triangles)
    faces = faces[: m.shoulder_faces]
    xyz = data[faces, :3]
    faces = faces[(xyz[:, :, 1].mean(1) > 1.0) & (abs(xyz[:, :, 0].mean(1)) < 0.122)]
    # Fit the trimmed scan border to the local underarm surface in bind space.
    a, b, c = data[faces, :3].transpose(1, 0, 2)
    samples = []
    for r in np.arange(0, 1.01, 0.2):
        for s in np.arange(0, 1.01 - r, 0.2):
            samples.append(r * data[faces[:, 0]] + s * data[faces[:, 1]] + (1 - r - s) * data[faces[:, 2]])
    samples = np.vstack(samples)
    tree = cKDTree(samples[:, :3])
    target = samples[tree.query(v[boundary])[1]]
    shift = target[:, :3] - v[boundary]
    # Ease changes across the adjacent four centimetres of the UV-welded shell.
    d, ii = cKDTree(v[boundary]).query(pos, k=4)
    gain = ramp(d[:, 0], 0.039, 0)
    gain *= np.minimum(1, 0.053 / np.maximum(0.001, np.linalg.norm(shift[ii[:, 0]], axis=1)))
    mix = np.exp(-((d / 0.013) ** 2))
    mix /= np.maximum(mix.sum(axis=1, keepdims=True), 1e-8)
    displacement = (shift[ii] * mix[:, :, None]).sum(axis=1)
    exact = ramp(d[:, 0], 0.012, 0.0)
    displacement += (0.9 * exact[:, None]) * (shift[ii[:, 0]] - displacement)
    pos += gain[:, None] * displacement
    # Match normals across overlapping pieces at the shoulder.
    face_normal = np.cross(b - a, c - a)
    face_normal /= np.maximum(np.linalg.norm(face_normal, axis=1, keepdims=True), 1e-8)
    lookup = cKDTree((a + b + c) / 3)
    _, ids = lookup.query(target[:, :3], k=5)
    n = face_normal[ids].mean(axis=1)
    smooth = gain * ramp(pos[:, 1], 1.19, 1.32)
    normal[:] = normal * (1 - smooth[:, None]) + n[ii[:, 0]] * smooth[:, None]
    w[:] = w * (1 - gain[:, None]) + gain[:, None] * target[ii[:, 0], 6:]
    # Smooth the joined border along the welded graph, retaining UV splits.
    graph = csr_matrix((np.ones(t.size), (t.ravel(), np.roll(t, 1, axis=1).ravel())), shape=(len(v),) * 2)
    graph = graph + graph.T
    graph = graph.multiply(1 / np.maximum(1, graph.sum(axis=1))).tocsr()
    group = gain[first] > 0.14
    keep = group & (np.asarray(graph.sum(axis=1)).ravel() > 0)
    for values in (pos, normal, w):
        value = values[first].copy()
        for _ in range(4):
            value[keep] += 0.38 * gain[first[keep], None] * (graph[keep] @ value - value[keep])
        values[keep[weld]] = value[weld[keep[weld]]]
