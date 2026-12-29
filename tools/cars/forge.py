"""Кузница: собирает кузов машины из математической формы и вырезает в нём настоящие детали.

Координаты: x вправо, y вверх, a вперёд, метры. Кузов строится только справа (x >= 0), слева он зеркальный.
Форма — поле f(x, y, a): меньше нуля внутри. Отсюда точные нормали и чистые отражения.
Детали рисуются многоугольниками в проекциях:
  side (a, y) сбоку, top (x, a) сверху, front и rear (u, y), где u — путь по бамперу от середины вокруг угла."""
import numpy as np, base64
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from shapely.geometry import Polygon, LineString, Point
from skimage import measure
import meshoptimizer as mo, ctypes as ct
from meshoptimizer import simplifier as _ms

A = np.asarray


class C:
    """Ломаная со скруглением r: плоские участки остаются плоскими, рёбра чёткими."""
    def __init__(s, pts, r=0.0):
        p = A(pts, float); p = p[np.argsort(p[:, 0], kind='stable')]
        s.h = 0.002; s.t0 = p[0, 0] - 1; s.t = np.arange(s.t0, p[-1, 0] + 1, s.h)
        v = np.interp(s.t, p[:, 0], p[:, 1])
        if r:   # края продолжаем по прямой
            k0 = (p[1, 1] - p[0, 1]) / max(p[1, 0] - p[0, 0], 1e-6); k1 = (p[-1, 1] - p[-2, 1]) / max(p[-1, 0] - p[-2, 0], 1e-6)
            v = np.where(s.t < p[0, 0], p[0, 1] + k0 * (s.t - p[0, 0]), np.where(s.t > p[-1, 0], p[-1, 1] + k1 * (s.t - p[-1, 0]), v))
            v = gaussian_filter1d(v, r / s.h, mode='nearest')
        s.v = v; s.g = np.gradient(v, s.h)
    def __call__(s, t): return np.interp(t, s.t, s.v)
    def d(s, t): return np.interp(t, s.t, s.g)


def smax(a, b, k):
    k = np.maximum(k, 1e-5); h = np.maximum(k - np.abs(a - b), 0) / k
    return np.maximum(a, b) + h * h * k * 0.25
def smin(a, b, k): return -smax(-a, -b, k)
def step(t): t = np.clip(t, 0, 1); return t * t * (3 - 2 * t)


# ——— Многоугольники ———
def poly(pts, r=0.0):
    p = Polygon(pts).buffer(0)
    return p.buffer(-r, 24).buffer(2 * r, 24).buffer(-r, 24) if r else p
def rect(x0, y0, x1, y1, r=0.0): return poly([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], r)
def disc(x, y, r, ry=None):
    t = np.linspace(0, 2 * np.pi, 49)[:-1]; return Polygon(np.c_[x + r * np.cos(t), y + (ry or r) * np.sin(t)])

def dist(pg, q):
    """Расстояние со знаком: внутри меньше нуля."""
    out = np.full(len(q), np.inf); inside = np.zeros(len(q), bool)
    for g in (pg.geoms if hasattr(pg, 'geoms') else [pg]):
        for ring in [g.exterior, *g.interiors]:
            c = A(ring.coords); a, b = c[:-1], c[1:]
            for s in range(0, len(q), 20000):
                p = q[s:s + 20000, None]; e = (b - a)[None]; w = p - a[None]
                t = np.clip((w * e).sum(2) / np.maximum((e * e).sum(2), 1e-14), 0, 1)
                out[s:s + 20000] = np.minimum(out[s:s + 20000], np.sqrt(((w - e * t[..., None]) ** 2).sum(2).min(1)))
                y0, y1 = a[None, :, 1], b[None, :, 1]; cr = (y0 > p[..., 1]) != (y1 > p[..., 1])
                xi = a[None, :, 0] + (p[..., 1] - y0) * e[..., 0] / np.where(cr, y1 - y0, 1)
                inside[s:s + 20000] ^= ((p[..., 0] < xi) & cr).sum(1) % 2 == 1
    return np.where(inside, -out, out)


# ——— Простые тела: каждое возвращает (точки, треугольники) наружу ———
def grid_faces(n, m, wrap=False):
    i, j = np.meshgrid(np.arange(n - 1), np.arange(m if wrap else m - 1), indexing='ij'); a = i * m + j; b = i * m + (j + 1) % m
    return np.concatenate([np.c_[a.ravel(), b.ravel(), (a + m).ravel()], np.c_[b.ravel(), (b + m).ravel(), (a + m).ravel()]])
def join(*ms):
    V, F, n = [], [], 0
    for v, f in ms: V.append(v); F.append(f + n); n += len(v)
    return np.concatenate(V), np.concatenate(F)
def outward(m):
    v, f = m; t = v[f]; vol = (np.cross(t[:, 0], t[:, 1]) * t[:, 2]).sum()
    return (v, f[:, ::-1]) if vol < 0 else m
def box(c, size, r=0.01, n=3):
    """Скруглённый брусок с центром c."""
    s = A(size) / 2; r = min(r, s.min() * 0.999); k = n + 1; V, F, q = [], [], 0
    ang = np.linspace(-1, 1, 2 * k)
    for ax in range(3):
        for sg in (-1, 1):
            u, v = np.meshgrid(ang, ang, indexing='ij'); p = np.zeros((4 * k * k, 3)); u, v = u.ravel(), v.ravel()
            # на гранях по два столбца точек у краёв: угол скругляется, середина плоская
            o = [(ax + 1) % 3, (ax + 2) % 3]; d = np.zeros_like(p); d[:, ax] = sg
            def side(t): return np.where(np.abs(t) < 1 / (2 * k - 1) + 1e-9, np.sign(t), np.sign(t)), np.clip((np.abs(t) * (2 * k - 1) - 1) / (2 * k - 2), 0, 1)
            su, tu = side(u); sv, tv = side(v); d[:, o[0]] = su * np.tan(tu * np.pi / 4); d[:, o[1]] = sv * np.tan(tv * np.pi / 4)
            d /= np.linalg.norm(d, axis=1)[:, None]; core = np.zeros_like(p); core[:, ax] = sg * (s[ax] - r); core[:, o[0]] = su * (s[o[0]] - r); core[:, o[1]] = sv * (s[o[1]] - r)
            f = grid_faces(2 * k, 2 * k); V.append(core + d * r); F.append((f if sg > 0 else f[:, ::-1]) + q); q += len(p)
    return outward((np.concatenate(V) + A(c), np.concatenate(F)))
def move(m, rot=None, at=(0, 0, 0), about=(0, 0, 0)):
    v = m[0] - A(about); return (v @ (np.eye(3) if rot is None else rot).T + A(about) + A(at), m[1])
def rot(axis, deg):
    c, s = np.cos(np.radians(deg)), np.sin(np.radians(deg)); i, j = {'x': (1, 2), 'y': (2, 0), 'a': (0, 1)}[axis]; R = np.eye(3); R[i, i] = R[j, j] = c; R[i, j] = -s; R[j, i] = s; return R
def frame(d):
    d = A(d, float) / np.linalg.norm(d); u = np.cross([0, 1, 0] if abs(d[1]) < 0.9 else [1, 0, 0], d); u /= np.linalg.norm(u); return u, np.cross(d, u), d
def lathe(c, d, prof, n=28, squash=1.0):
    """Тело вращения вокруг d: prof — список (радиус, вперёд вдоль d)."""
    u, v, w = frame(d); t = np.arange(n) / n * 2 * np.pi; p = A(prof, float)
    V = (A(c) + p[:, None, :1] * (np.cos(t)[None, :, None] * u + np.sin(t)[None, :, None] * v * squash) + p[:, None, 1:] * w).reshape(-1, 3)
    return V, grid_faces(len(p), n, True)
def tube(path, r, n=8, closed=False, squash=1.0, up=(0, 1, 0)):
    p = A(path, float); r = np.broadcast_to(r, len(p))
    if not closed: k = np.r_[True, np.linalg.norm(np.diff(p, axis=0), axis=1) > 1e-6]; p, r = p[k], r[k]
    d = (np.roll(p, -1, 0) - np.roll(p, 1, 0)) if closed else np.gradient(p, axis=0); d /= np.linalg.norm(d, axis=1)[:, None] + 1e-12
    u = np.cross(up, d); l = np.linalg.norm(u, axis=1); u[l < 1e-3] = np.cross([1, 0, 0], d[l < 1e-3]); u /= np.linalg.norm(u, axis=1)[:, None]; v = np.cross(d, u); t = np.arange(n) / n * 2 * np.pi + np.pi / n
    V = (p[:, None] + r[:, None, None] * (np.cos(t)[None, :, None] * u[:, None] * squash + np.sin(t)[None, :, None] * v[:, None])).reshape(-1, 3); F = grid_faces(len(p), n, True)
    if closed:
        k = (len(p) - 1) * n; j = np.arange(n); F = np.concatenate([F, np.c_[k + j, k + (j + 1) % n, j], np.c_[k + (j + 1) % n, (j + 1) % n, j]])
    else:
        e = (len(p) - 1) * n; F = np.concatenate([F, [[0, j + 1, j] for j in range(1, n - 1)], [[e, e + j, e + j + 1] for j in range(1, n - 1)]])
    m = (V, F); return m if closed else outward(m)
def loft(rows, cap=True):
    """Обшивка по рядам точек (n рядов по m, замкнутых)."""
    R = A(rows, float); n, m = R.shape[:2]; V = R.reshape(-1, 3); F = grid_faces(n, m, True)
    if cap:
        V = np.concatenate([V, R[0].mean(0)[None], R[-1].mean(0)[None]]); j = np.arange(m); k = (n - 1) * m
        F = np.concatenate([F, np.c_[np.full(m, n * m), (j + 1) % m, j], np.c_[np.full(m, n * m + 1), k + j, k + (j + 1) % m]])
    return outward((V, F))


class Body:
    """Рабочая заготовка. S — готовые детали: материал -> список (точки, треугольники, гладкая ли поверхность кузова)."""
    def __init__(s, field, box_, h=0.0125, yref=0.55):
        s.f = field; s.parts = {}; s.solo = {}; s.steer = {}; s.popup = {}; s.side = 'parts'
        (y0, y1), (a0, a1), x1 = box_
        x = np.arange(0, x1, h); y = np.arange(y0, y1, h); a = np.arange(a0, a1, h)
        F = field(*np.meshgrid(x.astype('f4'), y.astype('f4'), a.astype('f4'), indexing='ij'))
        v, f, _, _ = measure.marching_cubes(F, 0, spacing=(h, h, h), allow_degenerate=False)
        v = v.astype(float) + [0, y0, a0]; s.mid = v[:, 0] < 1e-6
        s.V = s.snap(v); s.V[s.mid, 0] = 0; s.F = f.astype(int)
        n = np.cross(s.V[s.F[:, 1]] - s.V[s.F[:, 0]], s.V[s.F[:, 2]] - s.V[s.F[:, 0]]); c = s.V[s.F].mean(1)
        if (n * s.grad(c)).sum() < 0: s.F = s.F[:, ::-1]
        # путь по бамперу на высоте yref
        g = field(*np.meshgrid(x, [yref], a, indexing='ij'))[:, 0]; k = max(measure.find_contours(np.pad(g, ((1, 0), (0, 0)), mode='edge'), 0), key=len)
        p = np.c_[(k[:, 0] - 1) * h, k[:, 1] * h + a0]; p = p[p[:, 0] >= 0]; p = p[np.argsort(-p[:, 1])] if False else (p if p[0, 1] > p[-1, 1] else p[::-1])
        L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]; q = np.arange(0, L[-1], 0.002)
        s.ring = np.c_[np.interp(q, L, p[:, 0]), np.interp(q, L, p[:, 1])]; s.rlen = q; s.rtot = L[-1]; s.tree = cKDTree(s.ring)
        t = np.gradient(gaussian_filter1d(s.ring, 12, axis=0, mode='nearest'), axis=0); t /= np.linalg.norm(t, axis=1)[:, None]; s.rn = np.c_[-t[:, 1], t[:, 0]]
        if s.rn[0, 1] < 0: s.rn = -s.rn
    def grad(s, p, e=4e-4):
        g = np.stack([s.f(*(p + e * np.eye(3)[i]).T) - s.f(*(p - e * np.eye(3)[i]).T) for i in range(3)], 1); return g / (np.linalg.norm(g, axis=1)[:, None] + 1e-12)
    def snap(s, p, n=3):
        for _ in range(n): p = p - s.grad(p) * np.clip(s.f(*p.T), -0.02, 0.02)[:, None]
        return p

    # ——— Проекции ———
    def aim(s, c, d):
        """Проекция 'aim': взгляд на кузов вдоль -d из точки c. Для ламп на покатом крыле."""
        u, v, w = frame(d); s.ac, s.au, s.av, s.ad = A(c, float), u, v, w
    def uv(s, kind, p):
        if kind == 'aim': return np.c_[(p - s.ac) @ s.au, (p - s.ac) @ s.av]
        if kind == 'side': return p[:, [2, 1]]
        if kind == 'top': return p[:, [0, 2]]
        _, i = s.tree.query(p[:, [0, 2]]); t = np.gradient(s.ring, axis=0)[i]; t /= np.linalg.norm(t, axis=1)[:, None] + 1e-12
        u = s.rlen[i] + ((p[:, [0, 2]] - s.ring[i]) * t).sum(1); return np.c_[u if kind == 'front' else s.rtot - u, p[:, 1]]
    def into(s, kind, p):
        if kind == 'aim': return np.tile(-s.ad, (len(p), 1))
        if kind == 'side': return np.tile([-1., 0, 0], (len(p), 1))
        if kind == 'top': return np.tile([0, -1., 0], (len(p), 1))
        _, i = s.tree.query(p[:, [0, 2]]); return np.c_[-s.rn[i, 0], np.zeros(len(p)), -s.rn[i, 1]]
    def seen(s, kind, c, n):
        if kind == 'aim': return (n @ s.ad > .3) & (np.linalg.norm(c - s.ac, axis=1) < .3)
        if kind == 'side': return n[:, 0] > 0.3
        if kind == 'top': return n[:, 1] > 0.3
        return (c[:, 2] > 0.6 if kind == 'front' else c[:, 2] < -0.6) & (n[:, 1] < 0.965) & (n[:, 1] > -0.97)
    def at(s, kind, uv, deep=0.0):
        """Точка кузова под точкой чертежа и нормаль; deep — утопить на столько."""
        q = np.atleast_2d(A(uv, float))
        if kind == 'aim': o = s.ac + q[:, :1] * s.au + q[:, 1:] * s.av + s.ad * .15; d = np.tile(-s.ad, (len(q), 1))
        elif kind == 'side': o = np.c_[np.full(len(q), 1.3), q[:, 1], q[:, 0]]; d = np.tile([-1., 0, 0], (len(q), 1))
        elif kind == 'top': o = np.c_[q[:, 0], np.full(len(q), 2.1), q[:, 1]]; d = np.tile([0, -1., 0], (len(q), 1))
        else:
            i = np.clip(((q[:, 0] if kind == 'front' else s.rtot - q[:, 0]) / 0.002).round().astype(int), 0, len(s.ring) - 1)
            i = np.where(q[:, 0] < 0, 0 if kind == 'front' else len(s.ring) - 1, i)
            o = np.c_[s.ring[i, 0], q[:, 1], s.ring[i, 1]]; d = np.c_[-s.rn[i, 0], np.zeros(len(q)), -s.rn[i, 1]]; o = o - d * 0.6
        t = np.zeros(len(q)); hit = np.zeros(len(q), bool)
        for _ in range(260):
            v = s.f(*(np.abs(o + d * t[:, None]) * [1, 1, 1] if False else (o + d * t[:, None]) * [1, 1, 1]).T); hit |= v < 1e-4; t = np.where(hit, t, t + np.clip(v * 0.7, 1e-4, 0.05))
        p = s.snap(o + d * t[:, None], 2); return p + d * deep, s.grad(p)

    # ——— Резка сетки по линии уровня ———
    @staticmethod
    def split(V, F, dv, lev):
        """Режет треугольники там, где dv проходит через lev. Возвращает V, F, dv."""
        q = dv - lev; q = np.where(np.abs(q) < 2e-5, 0, q); g = np.sign(q)[F]; hit = (g.max(1) > 0) & (g.min(1) < 0)
        if not hit.any(): return V, F, dv
        T = F[hit]; E = np.sort(np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]), 1); cr = np.sign(q)[E].prod(1) < 0
        U, inv = np.unique(E[cr], axis=0, return_inverse=True); t = q[U[:, 0]] / (q[U[:, 0]] - q[U[:, 1]])
        W = V[U[:, 0]] + (V[U[:, 1]] - V[U[:, 0]]) * t[:, None]; idx = np.full(len(E), -1); idx[cr] = inv.ravel() + len(V); idx = idx.reshape(3, -1).T
        out = []
        for i in range(3):
            j, k = (i + 1) % 3, (i + 2) % 3
            m = (idx[:, i] >= 0) & (idx[:, k] >= 0)   # вершина i отрезана от двух других
            a, b, c, x, y = T[m, i], T[m, j], T[m, k], idx[m, i], idx[m, k]; out += [np.c_[a, x, y], np.c_[x, b, c], np.c_[x, c, y]]
            m = (idx[:, i] >= 0) & (idx[:, j] < 0) & (idx[:, k] < 0)   # линия идёт через вершину k
            a, b, c, x = T[m, i], T[m, j], T[m, k], idx[m, i]; out += [np.c_[a, x, c], np.c_[x, b, c]]
        return np.concatenate([V, W]), np.concatenate([F[~hit], *out]), np.r_[dv, np.full(len(W), lev)]

    def region(s, kind, pg, levels, where=None, take=True):
        """Вырезает из кузова область d < max(levels). Возвращает (V, F, d) этой области."""
        pad = max(levels) + 0.03; x0, y0, x1, y1 = pg.bounds; uv = s.uv(kind, s.V); cn = None
        near = (uv[:, 0] > x0 - pad) & (uv[:, 0] < x1 + pad) & (uv[:, 1] > y0 - pad) & (uv[:, 1] < y1 + pad)
        fm = near[s.F].any(1); c = s.V[s.F].mean(1); n = np.cross(s.V[s.F[:, 1]] - s.V[s.F[:, 0]], s.V[s.F[:, 2]] - s.V[s.F[:, 0]]); n /= np.linalg.norm(n, axis=1)[:, None] + 1e-15
        fm &= s.seen(kind, c, n)
        if where: fm &= where(c, n)
        keep, F = s.F[~fm], s.F[fm]; use = np.unique(F); d = np.full(len(s.V), 9.0); d[use] = dist(pg, uv[use]); V = s.V; n0 = len(V)
        for l in sorted(levels): V, F, d = s.split(V, F, d, l)
        if len(V) > n0:
            W = s.snap(V[n0:], 2); W[V[n0:, 0] < 1e-6, 0] = 0; V[n0:] = W
        s.V = V; cd = d[F].mean(1); inn = cd < max(levels)
        if take: s.F = np.concatenate([keep, F[~inn]])
        else: s.F = np.concatenate([keep, F])
        s.last = (V, F[inn], d, kind); return V, F[inn], d

    # ——— Сборка ———
    def put(s, mat, *ms, base=False):
        for m in ms: getattr(s, s.side).setdefault(mat, []).append((m[0], m[1], base))
    def pocket(s, kind, pg, depth, mat='black', wall_mat=None, wall=0.006, cover=None, where=None, edge=0.0, edge_mat='black', along=None):
        """Ниша глубиной depth. cover — материал стекла поверх неё, edge — ширина канта вокруг."""
        lv = [-wall, 0] + ([-wall / 2] if depth > 0.03 else []) + ([edge] if edge else []); V, F, d = s.region(kind, pg, lv, where); cd = d[F].mean(1)
        if edge: s.put(edge_mat, (V + (s.grad(V) * -0.0015 * ((d < edge - 1e-6) & (d > 1e-6))[:, None] if False else 0), F[cd > 0]), base=True)
        F, cd = F[cd < 0], cd[cd < 0]
        if not len(F): return None
        dr = s.into(kind, V) if along is None else np.tile(A(along, float) / np.linalg.norm(along), (len(V), 1)); t = np.clip(-d / wall, 0, 1); W = V + dr * (depth * t ** 0.8)[:, None]
        s.put(mat, (W, F[cd < -wall])); s.put(wall_mat or mat, (W, F[cd >= -wall]))
        if cover: s.put(cover, (V + dr * 0.001, F), base=True)
        return V, F, d
    def band(s, kind, pg, w0, w1, h, mat, where=None, n=4):
        """Кант вокруг контура от w0 до w1 (наружу плюс), выпуклый на h."""
        lv = list(np.linspace(w0, w1, n + 1)); V, F, d = s.region(kind, pg, lv, where); cd = d[F].mean(1); inn = F[cd < w0]; s.F = np.concatenate([s.F, inn]); F = F[cd >= w0]
        t = np.clip((d - w0) / (w1 - w0) * 2 - 1, -1, 1); s.put(mat, (V + s.grad(V) * (h * np.sqrt(np.maximum(0, 1 - t * t)))[:, None], F))
    def groove(s, kind, pg, w=0.0045, depth=0.012, where=None, mat='gap'):
        """Щель по контуру: зазор двери или капота."""
        V, F, d = s.region(kind, pg, [-w / 2, 0, w / 2], where); cd = d[F].mean(1); s.F = np.concatenate([s.F, F[cd < -w / 2]]); F = F[cd > -w / 2]
        if len(F): s.put(mat, (V + s.grad(V) * (-depth * np.clip(1 - np.abs(d) / (w / 2), 0, 1))[:, None], F))
    def slot(s, kind, line, w=0.0045, **k): s.groove_line(kind, line, w, **k)
    def groove_line(s, kind, pts, w=0.0045, depth=0.012, where=None, mat='gap'):
        pg = LineString(pts).buffer(w / 2, 4); V, F, d = s.region(kind, pg, [-w * 0.3, 0], where); s.put(mat, (V + s.grad(V) * (-depth * np.clip(-d / (w * 0.3), 0, 1))[:, None], F))
    def paint_on(s, kind, pg, mat, h=0.0, where=None, wall=0.004):
        """Накладка: область другого материала, приподнятая на h."""
        V, F, d = s.region(kind, pg, [-wall, 0], where); s.put(mat, (V + s.grad(V) * (h * np.clip(-d / wall, 0, 1))[:, None], F), base=h == 0)
    def window(s, kind, pg, rubber=0.012, sink=0.005, lip=0.02, where=None, frame='black', tint='glass'):
        """Стекло в проёме: уплотнитель, утопленное стекло и отбортовка внутрь."""
        V, F, d = s.region(kind, pg, [-rubber, -rubber * 0.5, 0], where); cd = d[F].mean(1); N = s.grad(V); s.V0 = V
        s.put(frame, (V - N * (sink * np.clip(-d / rubber, 0, 1) ** 2)[:, None], F[cd > -rubber])); G = F[cd < -rubber]; s.put(tint, (V - N * sink, G), base=True)
        s.put('black', (V - N * .013, F[cd > -rubber][:, ::-1])); s.skirt(V - N * sink, G, -N, lip, 'black')
    def edges(s, F):
        E = np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]); k = np.sort(E, 1); _, i, c = np.unique(k, axis=0, return_index=True, return_counts=True); return E[i[c == 1]]
    def skirt(s, V, F, dr, depth, mat, flip=False):
        """Кромка по краю области, уходящая внутрь: даёт кузову толщину."""
        E = s.edges(F); E = E[~((V[E[:, 0], 0] < 1e-5) & (V[E[:, 1], 0] < 1e-5))]; dr = np.broadcast_to(dr, V.shape); u, inv = np.unique(E, return_inverse=True); inv = inv.reshape(-1, 2); n = len(u)
        W = np.concatenate([V[u], V[u] + dr[u] * depth]); a, b = inv[:, 0], inv[:, 1]; f = np.concatenate([np.c_[a, b, a + n], np.c_[b, b + n, a + n]]); s.put(mat, (W, f if flip else f[:, ::-1])); s.put(mat, (W, f[:, ::-1] if flip else f))
    def lay(s, kind, line, deep=0.0, step_=0.012):
        """Линия чертежа, лежащая на кузове."""
        l = LineString(line); n = max(2, int(l.length / step_) + 1); q = A([l.interpolate(t, True).coords[0] for t in np.linspace(0, 1, n)]); p, nn = s.at(kind, q); return p + s.into(kind, p) * deep, nn
    def bars(s, kind, pg, pitch, r, deep, mat='chrome', angle=90, squash=0.5, start=None, shape='tube', n=6):
        """Прутья решётки, обрезанные по контуру."""
        x0, y0, x1, y1 = pg.bounds; c = A([(x0 + x1) / 2, (y0 + y1) / 2]); R = np.hypot(x1 - x0, y1 - y0); d = A([np.cos(np.radians(angle)), np.sin(np.radians(angle))]); e = A([-d[1], d[0]])
        if start is not None: c = A(start, float)
        for k in range(-int(R / pitch) - 1, int(R / pitch) + 2):
            o = c + e * pitch * k; hit = pg.intersection(LineString([o - d * R, o + d * R]))
            for g in (hit.geoms if hasattr(hit, 'geoms') else [hit]):
                if g.is_empty or g.geom_type != 'LineString' or g.length < 0.006: continue
                p, nn = s.lay(kind, g.coords, deep, 0.03); np.ptp(p, axis=0).max() > .004 and s.put(mat, tube(p, r, n, squash=squash if abs(d[1]) > 0.5 else 1 / squash * 0.6))

    # ——— Выгрузка ———
    def flush(s, mat='paint'): s.put(mat, (s.V, s.F), base=True); s.F = s.F[:0]


def weld(V, F):
    use = np.unique(F); r = np.full(len(V), -1); r[use] = np.arange(len(use)); V, F = V[use], r[F]
    k = np.round(V * 20000).astype(np.int64); _, i, inv = np.unique(k, axis=0, return_index=True, return_inverse=True); F = inv.ravel()[F]; F = F[(F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 2] != F[:, 0])]; return V[i], F

def slim(V, F, err, lock=False, N=None):
    """Меньше треугольников там, где поверхность почти плоская; края деталей сдвигаются не больше чем на err."""
    if len(F) < 60: return V, F
    idx = F.astype(np.uint32).ravel(); vv = V.astype(np.float32); out = np.zeros_like(idx); e = np.zeros(1, np.float32)
    if N is not None:   # на кузове бережём и нормали: иначе блики идут пятнами
        ex = float(np.ptp(vv, axis=0).max()); fp = ct.POINTER(ct.c_float); up = ct.POINTER(ct.c_uint); at = np.ascontiguousarray(N, np.float32); w = np.full(3, err / ex / .035, np.float32); q = _ms.lib.meshopt_simplifyWithAttributes; q.restype = ct.c_size_t
        vv = np.ascontiguousarray(vv); z = ct.c_size_t; n = q(out.ctypes.data_as(up), idx.ctypes.data_as(up), z(len(idx)), vv.ctypes.data_as(fp), z(len(vv)), z(12), at.ctypes.data_as(fp), z(12), w.ctypes.data_as(fp), z(3), None, z(0), ct.c_float(err / ex), ct.c_uint(0), None); return V, out[:n].reshape(-1, 3).astype(int)
    n = mo.simplify(out, idx, vv, target_index_count=0, target_error=float(err / (np.ptp(vv, axis=0).max())), options=1 if lock else 0)
    F = out[:n].reshape(-1, 3).astype(int); return (V, F)

def corners(V, F, body=None, crease=32):
    """Нормали: на кузове точные из формы, на остальном сглаженные с рёбрами. Возвращает точки, нормали, треугольники."""
    t = V[F]; fn = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]); ar = np.linalg.norm(fn, axis=1); ok = ar > 1e-12; F, fn, ar = F[ok], fn[ok], ar[ok]; un = fn / ar[:, None]; m = len(F)
    vi = F.ravel(); fi = np.repeat(np.arange(m), 3); o = np.argsort(vi, kind='stable'); vi, fi, co = vi[o], fi[o], np.arange(3 * m)[o]
    # складываем нормали соседних граней, если угол мал
    N = np.zeros((3 * m, 3)); st = np.r_[0, np.flatnonzero(np.diff(vi)) + 1, len(vi)]; cnt = np.diff(st); cs = np.cos(np.radians(crease))
    for k in np.unique(cnt):
        s0 = st[:-1][cnt == k]; I = s0[:, None] + np.arange(k); fc = fi[I]; n = un[fc]; w = fn[fc]; mask = np.einsum('gik,gjk->gij', n, n) > cs; N[co[I]] = np.einsum('gij,gjk->gik', mask, w)
    N /= np.linalg.norm(N, axis=1)[:, None] + 1e-15
    if body is not None:
        g = body.grad(V)[F.ravel()]; good = (g * np.repeat(un, 3, 0)).sum(1) > 0.8; N[good] = g[good]
    key = np.c_[F.ravel(), np.round(N * 300).astype(int)]; _, i, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return V[F.ravel()][i], N[i], inv.reshape(-1, 3)

def pack(store, body, err=0.0006, errs={}):
    out = {}; total = 0
    for mat, ms in store.items():
        Ps, Ns, Fs, n = [], [], [], 0
        for V, F, base in ms:
            if not len(F): continue
            V, F = weld(V, F); V, F = slim(V, F, errs.get(mat, err), N=body.grad(V) if base and mat in ('paint', 'gloss') else None); P, N, F = corners(V, F, body if base else None); Ps.append(P); Ns.append(N); Fs.append(F + n); n += len(P)
        if not n: continue
        P, N, F = np.concatenate(Ps), np.concatenate(Ns), np.concatenate(Fs)
        idx = F.astype(np.uint32).ravel(); o = np.zeros_like(idx); mo.optimize_vertex_cache(o, idx, vertex_count=len(P)); F = o.reshape(-1, 3)
        r = np.full(len(P), -1); u, first = np.unique(F.ravel(), return_index=True); ordr = u[np.argsort(first)]; r[ordr] = np.arange(len(ordr)); P, N, F = P[ordr], N[ordr], r[F]
        # в игре z = -a, поэтому обход треугольников меняется
        P = np.c_[P[:, 0], P[:, 1], -P[:, 2]]; N = np.c_[N[:, 0], N[:, 1], -N[:, 2]]; F = F[:, ::-1]; total += len(F)
        b = lambda a: base64.b64encode(a.tobytes()).decode()
        out[mat] = {'p': b(np.round(P * 4000).astype('<i2')), 'n': b(np.round(N * 32000).astype('<i2')), 'i': b(F.astype('<u2' if len(P) < 65536 else '<u4')), **({'w': 1} if len(P) >= 65536 else {})}
    return out, total
