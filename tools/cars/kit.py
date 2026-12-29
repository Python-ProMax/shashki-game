"""Общая сборка машины по чертежу: форма кузова, стёкла, двери, колёсные арки, салон, мелочи.
Чертёж (spec) — словарь кривых в метрах; у каждой машины он свой, в cars.py."""
import numpy as np, json
from shapely.geometry import Polygon, LineString, MultiPolygon, box as sbox
from shapely.ops import unary_union
from shapely.affinity import translate, scale as sscale, rotate as srot
from forge import *


def field(S):
    """Поле кузова: нижняя часть (борта, капот, нос, корма) и рубка с крышей."""
    top, roof, plan, sec = C(S['top'], S.get('rtop', .02)), C(S['roof'], S.get('rroof', .035)), C(S['plan'], .06), C(S['sec'], .02)
    nose, tail, bowf, bowr = C(S['nose'], S.get('rnose', .015)), C(S['tail'], S.get('rtail', .012)), C(S['bowf'], .05), C(S['bowr'], .05)
    bot, cab, lean = C(S['bot'], .04), C(S['cab'], .08), C(S['lean'], .03)
    lines = [(C(l[0], .02), l[1], l[2], l[3], C(l[4], .08) if len(l) > 4 else None) for l in S.get('lines', [])]
    kc, ke, kr = S.get('kc', .12), S.get('ke', .06), S.get('kr', .09); extra = S.get('mod'); (af, ar), Ra, fl = S['wheels'], S['arch'], S.get('flare', (.02, .03)); yw = S['rad']
    cr, crr, bf, br = S.get('crown', .05), S.get('crownr', .05), S.get('glassbow', (.12, .10)), None, ; mid = S.get('mid', -.4)
    def side(y, a):
        w = plan(a) + sec(y)
        for (q, f) in ((af, fl[0]), (ar, fl[1])):
            r = np.hypot(a - q, (y - yw) * np.where(y > yw, 1., .8)); w = w + f * step((Ra + .17 - r) / .17) * step((S['belt'] + .02 - y) / .10 + .3)
        for c, h, up, dn, amp in lines:
            d = y - c(a); e = h * np.exp(-np.abs(np.sqrt(d * d + 4e-5)) / np.where(d > 0, up, dn)); w = w + (e if amp is None else e * amp(a))
        return w
    def f(x, y, a, part=None):
        x = np.abs(x); w = side(y, a); sd = x - w
        tp = y - top(a) + cr * (x / .9) ** 2.2 + (0 if 'hood' not in S else S['hood'](x, a))
        fr = a - nose(y) + bowf(x); re = tail(y) + bowr(x) - a
        lo = smax(sd, smax(fr, re, .02) * .97, kc); lo = smax(lo, tp, ke if not callable(ke) else ke(a)); lo = smax(lo, bot(a) - y, .04)
        q = np.where(a > mid, a + bf[0] * (x / .7) ** 2, a - bf[1] * (x / .7) ** 2)
        rt = (y - roof(q) + crr * (x / .6) ** 2) / np.sqrt(1 + np.clip(roof.d(q), -3, 3) ** 2)
        rs = (x - cab(a) - lean(y)) * .95; g = smax(rs, rt, kr); g = smax(g, S['belt'] - .18 - y, .01); g = smax(g, np.maximum(fr, re) + .035, .03)
        u = smin(lo, g, S.get('ku', .035))
        if extra: u = extra(u, x, y, a)
        return u
    def inner(x, y, a, by, th, door):
        """Стенки салона изнутри: выше подоконника обивка идёт вдоль стекла, ниже дверь толще."""
        x = np.abs(x); q = np.where(a > mid, a + bf[0] * (x / .7) ** 2, a - bf[1] * (x / .7) ** 2); rt = (y - roof(q) + crr * (x / .6) ** 2) / np.sqrt(1 + np.clip(roof.d(q), -3, 3) ** 2)
        k = step((by - y) / .05); w = (cab(a) + lean(y)) * (1 - k) + (side(np.minimum(y, by), a) - door) * k; return smax(smax((x - w) * .95, rt, kr) + th, y - top(a) + .06 - 9 * (a < S['shield'][0] - .02), .02)
    f.inner = inner; f.side, f.top, f.roof, f.cab, f.lean, f.nose, f.tail, f.bf, f.crr, f.mid = side, top, roof, cab, lean, nose, tail, bf, crr, mid
    return f


def shield(S, F, a0, a1, pillar, n=24):
    """Лобовое или заднее стекло на виде сверху: край отступает от борта рубки на ширину стойки, поэтому стойка есть всегда."""
    e = []
    for a in np.linspace(a0, a1, n):
        # край рубки на высоте стекла: стойка своя у каждого края
        x = .5
        for _ in range(30):
            q = a + F.bf[0] * (x / .7) ** 2 if a > F.mid else a - F.bf[1] * (x / .7) ** 2; y = F.roof(q) - F.crr * (x / .6) ** 2; x = .5 * x + .5 * (F.cab(a) + F.lean(y))
        e.append((max(x - pillar, .05), a))
    return e

def dlo(S, F, low, drip=.07, cuts=(), clip=None, x=.62):
    """Боковые стёкла: снизу линия low, сверху край крыши с отступом drip, cuts — стойки (середина, толщина, наклон)."""
    a = np.linspace(low[0][0], low[-1][0], 60); q = np.where(a > F.mid, a + F.bf[0] * (x / .7) ** 2, a - F.bf[1] * (x / .7) ** 2); up = F.roof(q) - F.crr * (x / .6) ** 2 - drip * (1 - .3 * step((a - .05) / .3)) * np.sqrt(1 + np.clip(F.roof.d(q), -1, 1) ** 2)
    lo = np.interp(-a, [-p[0] for p in low], [p[1] for p in low]); k = up > lo + .004; g = Polygon(np.r_[np.c_[a[k], up[k]], np.c_[a[k], lo[k]][::-1]]).buffer(0)
    if clip: g = g.intersection(Polygon(clip))
    for c, w, sl in cuts: g = g.difference(Polygon([(c - w / 2 + sl * .5, .5), (c + w / 2 + sl * .5, .5), (c + w / 2 - sl, 2.), (c - w / 2 - sl, 2.)]))
    return [list(p.exterior.coords) for p in (g.geoms if hasattr(g, 'geoms') else [g]) if p.area > .004]

def glass_top(S, F, a0, a1, pillar, bow=.0, r=.03):
    e = shield(S, F, a0, a1, pillar); xs = np.linspace(0, 1, 9)
    lo = [(e[0][0] * t, a0 + bow * (1 - t * t)) for t in xs]; hi = [(e[-1][0] * t, a1 + .04 * np.sign(a0 - a1) * 0 + S.get('hdr', .02) * (1 - t * t)) for t in xs[::-1]]
    pts = lo + e[1:-1] + hi; full = pts + [(-x, a) for x, a in pts[::-1]]; return poly(full, r)

# ——— Мелкие узлы ———
def put_ring(b, mat, c, d, R, r, n=36, sq=1.0): u, v, w = frame(d); t = np.arange(n) / n * 2 * np.pi; b.put(mat, tube(A(c) + R * (np.cos(t)[:, None] * u + np.sin(t)[:, None] * v * sq), r, 6, True))
def projector(b, c, d, r, lit='head'):
    """Линза ближнего света: хромовая юбка, чёрный тубус и выпуклая линза."""
    b.put('chrome', lathe(c, d, [(r * 1.42, .012), (r * 1.42, .004), (r * 1.3, -.004), (r * 1.08, -.012), (r * 1.0, -.03)], 26))
    t = np.linspace(0, 1, 6); b.put(lit, lathe(c, d, [(r * np.cos(q * np.pi / 2) + 1e-4, -.012 + r * .55 * np.sin(q * np.pi / 2)) for q in t], 22))
def bowl(b, c, d, r, lit='head', depth=.05, bulb=.32):
    """Фара с отражателем: хромовая чаша, гранёное кольцо и лампа."""
    b.put('chrome', lathe(c, d, [(r * 1.07, 0), (r * 1.07, .006), (r, .006), (r * .93, -.3 * depth), (r * .72, -.7 * depth), (r * .4, -depth), (1e-4, -depth)], 30))
    t = np.linspace(0, 1, 5); b.put(lit, lathe(c, d, [(r * bulb * np.cos(q * np.pi / 2) + 1e-4, -.55 * depth + r * bulb * .5 * np.sin(q * np.pi / 2)) for q in t], 18), )
    b.put(lit, lathe(c, d, [(r * .97, -.012), (r * .97, -.004), (r * .84, -.010), (r * .84, -.02)], 30))
def strip(b, kind, line, deep, r, mat='head', sq=1.0, n=6): p, _ = b.lay(kind, line, deep, .012); b.put(mat, tube(p, r, n, squash=sq))
def offset_line(pg, d):
    q = pg.buffer(-d); q = max(q.geoms, key=lambda g: g.area) if hasattr(q, 'geoms') else q; return list(q.exterior.coords)
def loop(b, kind, pg, inset, deep, r, mat='head'):
    """Замкнутая светящаяся нить вдоль края лампы."""
    c = offset_line(pg, inset); l = LineString(c); n = max(8, int(l.length / .012)); q = A([l.interpolate(t, True).coords[0] for t in np.linspace(0, 1, n + 1)[:-1]]); p, _ = b.at(kind, q); b.put(mat, tube(p + b.into(kind, p) * deep, r, 6, True))
def spot(b, kind, u, y, deep): p, n = b.at(kind, [(u, y)]); return (p + b.into(kind, p) * deep)[0]
def pipe(b, u, y, r, sq=1.0, out=.02, mat='chrome'):
    """Труба выхлопа с толстой кромкой и чёрной глубиной."""
    p = spot(b, 'rear', u, y, 0); c = p + [0, 0, -out]; d = (0, 0, -1)
    b.put(mat, lathe(c, d, [(r * .94, -.16), (r, -.15), (r, -.004), (r * .975, .003), (r * .9, .002), (r * .87, -.006), (r * .87, -.09)], 30, sq)); b.put('gap', lathe(c, d, [(r * .87, -.06), (1e-4, -.062)], 30, sq))


def handle(b, a, y, L=.2, kind='flap', mat='paint'):
    """Дверная ручка: ниша под пальцы и объёмная скоба над ней."""
    h = .036 if kind != 'pop' else .03; pg = poly(rect(a - L / 2, y - h / 2, a + L / 2, y + h / 2), h * .42)
    if kind in ('pull', 'flap'):
        cup = disc(a - L * .02, y - .002, L * .30, .03) if kind == 'pull' else poly(rect(a - L * .42, y - .024, a + L * .30, y + .012), .012); b.pocket('side', cup, .022, 'black', 'paint', .02)
        t = np.linspace(0, 1, 15); q = np.c_[a + L / 2 - L * t, np.full(15, y)]; p, n = b.at('side', q); o = .037 * np.minimum(1, np.sin(np.pi * np.clip(t, .001, .999)) ** .35 * 1.0) - .006; c = p + n * o[:, None]; R = []
        for i, ti in enumerate(t):
            k = .62 + .38 * min(1, np.sin(np.pi * ti) ** .4 + .1); hh, tt = (.0185 if kind == 'pull' else .0155) * k, .0095 * k; g = np.arange(14) / 14 * 2 * np.pi; cg, sg = np.cos(g), np.sin(g); up = np.cross([0, 0, 1], n[i]); up /= np.linalg.norm(up)
            R.append(c[i] + (np.sign(cg) * np.abs(cg) ** .7 * tt)[:, None] * n[i] + (np.sign(sg) * np.abs(sg) ** .7 * hh)[:, None] * up)
        b.put(mat, loft(R))
        if kind == 'pull' and mat == 'paint': p, n = b.at('side', [(a - L * .62, y)]); b.put('chrome', lathe(p[0], n[0], [(.011, -.004), (.011, .001), (1e-4, .001)], 14))
    elif kind == 'plate':   # старая ручка: чёрная коробка с клавишей
        b.pocket('side', poly(rect(a - L / 2, y - .022, a + L / 2, y + .022), .01), .026, 'black', 'black', .003); b.band('side', poly(rect(a - L / 2, y - .022, a + L / 2, y + .022), .01), 0, .007, .004, 'trim')
        p, n = b.at('side', [(a + .012, y + .007)]); b.put(mat, move(box((0, 0, 0), (.02, .022, L * .74), .006), rot('a', np.degrees(np.arctan2(n[0, 1], n[0, 0]))), p[0] - n[0] * .002))
        p, n = b.at('side', [(a - L * .40, y)]); b.put('chrome', lathe(p[0], n[0], [(.01, -.022), (.01, -.002), (1e-4, -.002)], 14))
    else:                   # заподлицо: щель вокруг и чуть утопленная пластина
        b.groove('side', pg, .005, .01); p, n = b.at('side', [(a, y)]); b.put('gap', box(p[0] + [.0005, 0, 0], (.002, .004, L * .4), .0009))

def mirror(b, S, m):
    """Зеркало: корпус каплей, ножка, стекло и повторитель."""
    a, y, x0 = m['a'], m['y'], m['x']; W, H, D = m.get('w', .19), m.get('h', .125), m.get('d', .11); R = []; pw = m.get('pw', 2.6)
    N = 13; t = np.linspace(-1, 1, 22)
    g = np.arange(30) / 30 * 2 * np.pi; cg, sg = np.cos(g), np.sin(g); prof = [(1.0, 0.), (1.0, .02), (.985, .2), (.93, .45), (.82, .68), (.62, .86), (.36, .96), (.1, 1.)]
    def ringp(k, d, dz=0): px = np.sign(cg) * np.abs(cg) ** (2 / pw) * W / 2 * k; py = np.sign(sg) * np.abs(sg) ** (2 / pw) * H / 2 * k * (1 - .12 * (px / W * 2)); return np.c_[x0 + W / 2 + px, y + py + .008 * (px / W), np.full(30, a + D * d) - (px / W + .5) * m.get('sweep', .035)]
    body = [ringp(k, d) for k, d in prof]; lo, hi = [np.array(r) for r in body], None
    v, f = loft(body, False); c = v[f].mean(1); cut = c[:, 1] < y - H * m.get('split', .5) + 0 if m.get('two', True) else np.zeros(len(f), bool)
    v2, f2 = outward(loft(body, True)); f = f2; c = v2[f].mean(1); cut = (c[:, 1] < y - H * .22) if m.get('two', True) else np.zeros(len(f), bool)
    back = f.max(1) >= 30 * len(prof); b.put(m.get('mat', 'paint'), (v2, f[~cut & ~back])); b.put('black', (v2, f[cut | back]))
    b.put('black', loft([ringp(1.0, .0), ringp(.93, -.004), ringp(.90, .006)], False)); q = ringp(.90, -.003); q0 = q.mean(0); b.put('mirror', (np.r_[q, q0[None]], np.c_[np.full(30, 30), (np.arange(30) + 1) % 30, np.arange(30)]))
    p, n = b.at('side', [(a + D * .3, m.get('foot', y - H * .55))]); p = p[0] - n[0] * .02; e = A([x0 + W * .3, y - H * .30, a + D * .35]); path = np.linspace(0, 1, 7)[:, None] * (e - p) + p; path[:, 1] += np.sin(np.linspace(0, np.pi, 7)) * -.008; b.put(m.get('leg', 'black'), tube(path, .017, 10, squash=1.0) if not m.get('flat') else tube(path, .012, 10, squash=2.4))
    if m.get('blink', True): s = ringp(1.004, .45); i = [j for j in range(30) if cg[j] > .1 and abs(sg[j]) < .5] ; i.sort(key=lambda j: sg[j]); 
    if m.get('blink', True): zz = [ringp(1.003, d)[0] for d in np.linspace(.62, .15, 6)]; b.put('amber', tube(A(zz) + [-.001, 0, 0], .0045, 6))


def seat(b, cx, a, y, w=.5, h=.6, lean=18, mat='seat', mat2='seat2', sport=1.0, head=True):
    """Кресло: подушка, спинка с валиками, подголовник."""
    def pad(path, wid, th, side):
        R = []
        for (yy, aa, k, nx) in path:
            g = np.arange(28) / 28 * 2 * np.pi; cg, sg = np.cos(g), np.sin(g); X = np.sign(cg) * np.abs(cg) ** .55 * wid / 2 * k; T = np.sign(sg) * np.abs(sg) ** .6 * th / 2; bol = side * np.clip((np.abs(X) / (wid / 2) - .62) / .38, 0, 1) ** 1.3 * (sg > 0) * k; na = A(nx, float) / np.linalg.norm(nx); R.append(np.c_[cx + X, np.full(28, yy) + na[0] * (T + bol), np.full(28, aa) + na[1] * (T + bol)])
        return loft(R)
    s, c = np.sin(np.radians(lean)), np.cos(np.radians(lean)); st = np.linspace(0, 1, 9)
    b.put(mat, pad([(y + .02 * t - .015 * (abs(t - .5) * 2) ** 4, a - .02 + .50 * t, 1 - .10 * (abs(t - .5) * 2) ** 5, (1, -.03)) for t in st], w, .13, .05 * sport)); 
    b.put(mat2, box((cx, y + .068, a + .23), (w * .50, .012, .36), .006))
    for k in range(1, 6): b.put(mat, box((cx, y + .0745, a + .05 + .06 * k), (w * .47, .004, .004), .0019, 2))
    bk = [(y + .04 + h * t * c, a - .03 - h * t * s, (1 - .06 * t) * (1 - .16 * max(0, (t - .72) / .28) ** 2) * (1 - .08 * (1 - t) ** 4), (s, c)) for t in st]; b.put(mat, pad(bk, w * .98, .12, .07 * sport))
    for k in range(6): t = .16 + .1 * k; b.put(mat2, move(box((0, 0, 0), (w * .48, h * .092, .012), .005), rot('x', -lean), (cx, y + .04 + h * t * c + s * .064, a - .03 - h * t * s + c * .064)))
    if head:
        t = 1.12; hy, ha = y + .04 + h * t * c, a - .03 - h * t * s + .015; b.put(mat, move(box((0, 0, 0), (w * .5, .17, .095), .042, 5), rot('x', -lean * .6), (cx, hy + .02, ha)))
        for k in (-1, 1): b.put('chrome', tube([(cx + k * .06, hy - .15, ha + .02), (cx + k * .06, hy - .02, ha)], .006))

def wheel_in(b, S, I):
    """Руль: обод, спицы, ступица; крутится отдельно вокруг начала координат, ось — вдоль a."""
    b.side = 'steer'; R = I.get('rw', .185); n = 56; t = np.arange(n) / n * 2 * np.pi; flat = I.get('flat', 0); r = R * np.ones(n); yy = np.sin(t) * R
    P = np.c_[np.cos(t) * R, np.maximum(yy, -R * (1 - flat)), np.zeros(n)]; b.put(I.get('rim', 'leather'), tube(P, I.get('rr', .0155), 12, True, up=(0, 0, 1)))
    if I.get('mark'): i = np.arange(n // 4 - 1, n // 4 + 2); b.put(I['mark'], tube(P[i] , I.get('rr', .0155) + .0008, 12, up=(0, 0, 1)))
    hub = I.get('hub', 'm'); w, h = (.135, .115) if hub != 'big' else (.19, .13)
    b.put('dash', box((0, -.004, .022), (w, h, .045), .02, 5)); b.put('dash2', box((0, 0, -.002), (w * .84, h * .8, .012), .006, 3)); b.put('chrome', lathe((0, 0, -.008), (0, 0, -1), [(.021, -.002), (.021, .002), (.018, .003), (.017, .0015), (1e-4, .002)], 24))
    sp = I.get('spokes', [0, 180, 270]); sw = I.get('sw', .032)
    for g in sp:
        u = A([np.cos(np.radians(g)), np.sin(np.radians(g))]); r1 = R - .006 if not (flat and g == 270) else R * (1 - flat) - .004; q = np.linspace(.045, r1, 7); path = np.c_[u[0] * q, u[1] * q, .020 * (1 - (q / r1) ** 2)]
        b.put('dash', tube(path, sw / 2 * np.linspace(1, .72, 7), 10, squash=1., up=(0, 0, 1)) if False else move(loft([np.c_[p[0] - u[1] * np.cos(k) * sw / 2 * (1.25 - .06 * i), p[1] + u[0] * np.cos(k) * sw / 2 * (1.25 - .06 * i), p[2] + np.sin(k) * .009] for i, p in enumerate(path) for k in [np.arange(14) / 14 * 2 * np.pi]])))
        if g in (0, 180) and I.get('buttons', True): c = u * .083; b.put('silver', box((c[0], c[1], .002), (.045, .024, .012), .005))
    if I.get('paddles'):
        for k in (-1, 1): b.put('silver', move(box((0, 0, 0), (.035, .11, .006), .0028), rot('a', -10 * k), (k * .105, .012, .045)))
    b.side = 'parts'

def cabin(S, F, b, W):
    """Салон: обивка по форме кузова с проёмами под стёкла, панель, кресла, руль."""
    I = S['cabin']; belt = S['belt']; fl = I['floor']; a1, a0 = I['dash'] , I['back']; th = I.get('th', .032); by = I.get('sill', belt - .02)
    top_y = max(v for _, v in S['roof'])
    f2 = lambda x, y, a: smax(smax(F.inner(x, y, a, by, th, .075), (fl - y), .03), np.maximum(a - a1 - .30, a0 - a), .03)
    v = Body(f2, ((fl - .06, top_y + .05), (a0 - .06, a1 + .55), 1.0), .02, belt - .1); N = v.grad(v.V)
    for kind, pg in W: v.region(kind, pg.buffer(-.004), [0]) if kind != 'rear' else v.region(kind, pg.buffer(-.004), [0])
    V_, F_, d_ = v.V, v.F, v.V[:, 1].copy()
    for l in (by + .015, by - .10, by - .30): V_, F_, d_ = Body.split(V_, F_, d_, l)
    v.V, v.F = V_, F_; c = v.V[v.F].mean(1); n = v.grad(c); cl = I.get('col', {}); up = c[:, 1] > by + .015; floor = (n[:, 1] < -.7) & ~up; P, G = v.V, v.F[:, ::-1]
    sel = lambda m: (P, G[m]); band_ = (~up) & ~floor & (c[:, 1] < by - .10) & (c[:, 1] > by - .30) & (n[:, 0] > .5)
    # обивка крыши и стоек — изнанка самого кузова: стойки изнутри точно там же, где снаружи
    for V_, F_ in [(b.V, b.F)] + [(p, q) for m in ('gloss', 'stripe') for p, q, base in b.parts.get(m, []) if base]:
        q = V_[F_]; c_ = q.mean(1); nn = b.grad(c_); F_ = F_[(q[:, :, 1].min(1) > S['belt'] - .01) & (c_[:, 2] < S['shield'][0] + .06) & (c_[:, 2] > a0 - .35)]
        if len(F_): b.put('liner', (V_ - b.grad(V_) * .014, F_[:, ::-1]))
    up |= (c[:, 2] > a1 + .06) & (c[:, 1] > by - .14); b.put('carpet', sel(floor)); b.put('door2', sel(band_)); b.put('door', sel(~up & ~floor & ~band_))
    # подлокотники и ручки дверей
    xw = lambda a, y: F.side(y, a) - th - .075
    if I.get('arm', True):
        for (p0, p1) in I.get('arms', [(a1 - .22, a1 - .85)]):
            t = np.linspace(p0, p1, 9); y = by - .20; b.put('dash', tube(np.c_[[xw(q, y) - .012 for q in t], np.full(9, y), t], .034, 10, squash=1.25)); b.put('silver', tube(np.c_[[xw(q, by - .1) - .012 for q in t[1:4]], np.full(3, by - .085), t[1:4]], .009, 8)); b.put('black', lathe((xw(p0 - .1, by - .38) + .004, by - .40, p0 - .14), (-1, 0, 0), [(.085, 0), (.085, .008), (.07, .012), (.055, .004), (1e-4, .008)], 24))
    # панель приборов: профиль тянется поперёк
    # Посадка: глаза как можно выше (потолок и верх лобового стекла не мешают), всё перед водителем ниже линии взгляда на дорогу
    a_s = S['shield'][1]; tw = I.get('wheel', (.33, 24)); atop = a1 - tw[0] + .205 * np.sin(np.radians(tw[1])); ea = max(S['eye'][2] - .09, atop - .47); ex_ = S['eye'][0]
    crown = lambda a: float(F.roof(a)) - F.crr * (ex_ / .6) ** 2
    ey = max(S['eye'][1], min(S['eye'][1] + I.get('lift', .055), crown(ea) - .10, crown(a_s) - .045 - np.tan(np.radians(10)) * (a_s + .03 - ea))); sight = lambda a, deg: ey - np.tan(np.radians(deg)) * (a - ea)
    yd = min(I.get('yd', belt + .02), sight(a1, 10.5)); d = I.get('deep', .42); k = I.get('style', 'modern'); xs = np.linspace(0, 1, 15); R, R2 = [], []; ax = lambda a: xw(a, by - .04) + .05
    a2 = max(a1 + .25, S['shield'][0] + S.get('cowlbow', .07) + .03); y2 = max(yd - .03, float(F.top(S['shield'][0])) - .055)   # панель уходит под самое стекло
    for t in xs:
        x = t * ax(a1 - .1); e = .03 * t ** 6
        if k == 'old': pr = [(a2, y2), (a1 + .02, yd + .0), (a1 - .10, yd + .004), (a1 - .16, yd - .008), (a1 - .175, yd - .03), (a1 - .17, yd - .10), (a1 - .15, yd - .19), (a1 - .11, yd - .27), (a1 - .03, yd - .36), (a2, yd - .38)]
        else: pr = [(a2, y2), (a1 + .02, yd - .002), (a1 - .08, yd + .004), (a1 - .16, yd - .012), (a1 - .195, yd - .04), (a1 - .185, yd - .085), (a1 - .205, yd - .12), (a1 - .19, yd - .19), (a1 - .10, yd - .30), (a2, yd - .36)]
        R.append([(x, y, a + e) for a, y in pr])
    v_, f_ = loft(R, False); cf = outward(loft(R))[1][0]; f_ = f_ if (cf == loft(R)[1][0]).all() else f_[:, ::-1]; m_ = len(R[0]); j_ = np.arange(len(f_)) % m_; tm = (j_ == (4 if k == 'old' else 4)); lo = (j_ > 4) & (j_ < m_ - 1); fo = lambda m: (v_, f_[m]);
    b.put('dash', fo(~lo & ~tm)); b.put('dash2', fo(lo)); b.put(I.get('trim', 'silver'), fo(tm))
    fa = a1 - (.18 if k == 'old' else .197)
    # дефлекторы
    vy = yd - (.065 if k == 'old' else .062); vx = [.085, ax(a1) - .13] + ([] if I.get('twovent') else [])
    for x in vx:
        w_, h_ = I.get('vent', (.13, .055)); rv = I.get('round')
        if rv: b.put('chrome', lathe((x, vy, fa + .004), (0, 0, -1), [(.040, -.004), (.040, .010), (.034, .012), (.032, -.0)], 26)); b.put('gap', lathe((x, vy, fa + .004), (0, 0, -1), [(.033, .001), (1e-4, .001)], 26)); [b.put('black', box((x, vy + j * .016, fa - .003), (.06 if j else .064, .003, .012), .001)) for j in (-1, 0, 1)]
        else: b.put('black', box((x, vy, fa + .006), (w_, h_, .03), .008)); b.put('gap', box((x, vy, fa - .008), (w_ - .014, h_ - .014, .004), .0015)); [b.put('black', box((x, vy + j * (h_ - .02) / 4, fa - .010), (w_ - .016, .003, .010), .0012)) for j in (-1.5, -.5, .5, 1.5)]
    # центр: экран или магнитола, климат, тоннель
    ct = I.get('tunnel', .25); a3 = a1 - .19; q0 = I.get('seat', (a1 - .95, fl + .22))
    if k != 'none':
        b.put('dash2', move(box((0, yd - .225, a1 - .10), (.27, .30, .16), .03, 4))); f3 = a1 - .185
        for j in (0, 1): b.put('gap', box((0, yd - .145 - j * .075, f3 + .003), (.215, .055, .012), .004)); [b.put('silver', lathe((x, yd - .145 - j * .075, f3 - .002), (0, 0, -1), [(.013, 0), (.0125, .012), (.011, .0135), (1e-4, .0135)], 16)) for x in ((.082,) if j == 0 else (.06, .092))]; [b.put('dash', box((x, yd - .145 - j * .075, f3 - .004), (.022, .016, .006), .002)) for x in ((.02, .048) if j == 0 else (.018,))]
    if I.get('screen'):
        w_, h_, dy = I['screen']; dy = min(dy, sight(fa, 9.5) - h_ / 2 - yd); b.put('black', move(box((0, 0, 0), (w_, h_, .014), .006, 4), rot('x', 8), (0, yd + dy, fa - .012 + I.get('sa', 0))))
    t = np.linspace(a3 + .06, q0[0] - .12, 9); b.put('dash', loft([[(x, y, q) for x, y in [(-.115, fl), (-.115, fl + ct - .03), (-.09, fl + ct), (.09, fl + ct), (.115, fl + ct - .03), (.115, fl)]] for q in t]))
    b.put(I.get('trim', 'silver'), box((0, fl + ct, (t[0] + t[-1]) / 2 + .1), (.15, .008, .42), .0035)); g = I.get('stick', 'auto'); sa = a3 - .10; sy = fl + ct
    if g == 'manual': b.put('leather', lathe((0, sy, sa), (0, 1, 0), [(.052, 0), (.045, .02), (.03, .045), (.014, .07), (.012, .085)], 20)); b.put('chrome', tube([(0, sy + .06, sa), (0, sy + .13, sa - .008)], .006)); b.put('leather', move(lathe((0, 0, 0), (0, 1, 0), [(.006, -.03), (.018, -.018), (.024, 0), (.020, .017), (1e-3, .023)], 18), at=(0, sy + .15, sa - .009)))
    else: b.put('black', box((0, sy + .03, sa), (.045, .055, .075), .015, 4)); b.put('silver', box((0, sy + .058, sa - .004), (.034, .010, .055), .004))
    b.put('leather', box((0, sy + .035, t[-1] + .16), (.19, .06, .30), .022, 4)); 
    if I.get('handbrake', False): b.put('leather', tube([(.055, sy + .0, sa - .24), (.055, sy + .045, sa - .12), (.055, sy + .055, sa - .06)], .012, 10))
    # кресла
    sx = S['eye'][0]; seat(b, sx, q0[0], q0[1], I.get('sw_', .5), I.get('sh', .60), I.get('recline', 20), sport=I.get('sport', 1.))
    if I.get('rear'):
        ra, ry = I['rear']; rl = I.get('rlean', 26); xh = I.get('rw_', .62); c_, s_ = np.cos(np.radians(rl)), np.sin(np.radians(rl))
        b.put('seat', box((0, ry, ra + .22), (xh * 2, .15, .52), .05, 5)); b.put('seat', move(box((0, 0, 0), (xh * 2, I.get('rh', .60), .15), .055, 5), rot('x', -rl), (0, ry + .04 + .28 * c_, ra - .06 - .28 * s_)))
        for x in ([.36] if xh > .5 else [.3]): b.put('seat2', move(box((0, 0, 0), (.36, .44, .02), .008), rot('x', -rl), (x, ry + .05 + .29 * c_ + s_ * .078, ra - .06 - .29 * s_ + c_ * .078))); b.put('seat', move(box((0, 0, 0), (.24, .13, .085), .035, 4), rot('x', -rl), (x, ry + .04 + .66 * c_, ra - .06 - .66 * s_))); b.put('seat2', box((x, ry + .073, ra + .24), (.36, .012, .36), .005))
    if I.get('shelf'): y, p, q = I['shelf']; b.put('carpet', box((0, y, (p + q) / 2), (1.24, .02, p - q), .008))
    # щиток перед водителем и рулевая колонка, только слева
    ex = -sx; b.side = 'solo'; hw, hh = I.get('hood', (.34, .11)); ca = a1 - .135; cy = min(yd + I.get('hy', .045), sight(ca - .10, 11) - hh / 2 - .012)
    if I.get('digital'): b.put('black', move(box((0, 0, 0), (hw, hh, .016), .007, 4), rot('x', 10), (ex, cy, ca - .05))); cl_ = (ex, cy, ca - .0605)
    else:
        t = np.linspace(0, np.pi, 17); arch = lambda s, a, g=0: [(ex + np.sign(np.cos(q)) * np.abs(np.cos(q)) ** .5 * (hw / 2 + g) * s, cy - hh / 2 - .03 + (hh + .03 + g) * np.sin(q) ** .55, a) for q in t]
        o1, o2, i2, i1 = arch(1, a1 + .10, -.005), arch(1, ca - .10, .012), arch(1, ca - .10, .0), arch(1, ca - .035, -.004); f = np.concatenate([grid_faces(4, 17)]); V = A(o1 + o2 + i2 + i1); b.put('dash', (V, np.r_[f, f[:, ::-1]])); 
        b.put('black', box((ex, cy - .01, ca - .03), (hw - .004, hh + .035, .012), .004)); cl_ = (ex, cy - .002, ca - .0375)
    st = I.get('wheel', (.33, 24)); wa = a1 - st[0]; tl = st[1]; wy = min(cy - I.get('wdy', .10), sight(atop, 13) - .205 * np.cos(np.radians(tl))); wd = A([0, -np.sin(np.radians(tl)), np.cos(np.radians(tl))]); wc = A([ex, wy, wa])
    b.put('black', tube([wc + wd * .05, wc + wd * .12, wc + wd * .26], [.034, .04, .05], 14)); 
    for k_ in (-1, 1): b.put('black', tube([wc + wd * .06, wc + wd * .062 + [k_ * .10, .012 * k_, 0], wc + wd * .055 + [k_ * .175, .03, 0]], [.010, .0085, .0095], 8, squash=1.4))
    for j, x in enumerate((-.10, 0, .10) if g == 'manual' else (0, .10)): b.put('silver', move(box((0, 0, 0), (.055 if j else .06, .075, .012), .004), rot('x', -35), (ex + x, fl + .13, a1 + .18)))
    b.side = 'parts'; wheel_in(b, S, I)
    # козырьки, зеркало, плафон
    ym = lambda x, a: F.roof(a + F.bf[0] * (x / .7) ** 2) - F.crr * (x / .6) ** 2; am = S['shield'][1] + .09; hy = I.get('mirror') or (am, ym(0, am) - .065); b.put('black', box((0, hy[1], hy[0]), (.235, .062, .022), .014, 5)); b.put('mirror', box((0, hy[1], hy[0] - .0115), (.222, .05, .001), .0004)); b.put('black', tube([(0, hy[1] + .02, hy[0] + .01), (0, hy[1] + .055, hy[0] + .05)], .009))
    av = S['shield'][1] - .09; vz = (av, ym(.55, av) - .058, np.degrees(np.arctan((ym(.37, av + .07) - ym(.37, av - .07)) / -.14)))
    if vz[1] - ey > .085: b.put('liner', move(box((0, 0, 0), (.40, .014, .16), .006), rot('x', vz[2]), (sx, vz[1], vz[0])))
    if I.get('cage'): 
        for l in I['cage']: b.put(I.get('cagemat', 'silver'), tube(A(l), .021, 12))
    S['meta'] = dict(eye=[-sx, float(ey), float(ea)], wheel=[float(v) for v in wc], tilt=tl, dial=[float(v) for v in cl_], dialw=float(hw * (.94 if I.get('digital') else .9)), dialh=float(hh * .88), digital=bool(I.get('digital')), screen=[0, yd + dy, fa - .0195 + I.get('sa', 0), I['screen'][0] * .95, I['screen'][1] * .9] if I.get('screen') else None)


def build(name, S, h=.0125):
    F = field(S); L = max(v for _, v in S['nose']) + .06; Lr = min(v for _, v in S['tail']) - .06; top_y = max(v for _, v in S['roof'])
    b = Body(F, ((.08, top_y + .05), (Lr, L), S.get('wmax', 1.08)), h, S.get('yref', .55)); b.S = S; belt = S['belt']; sd = lambda c, n: n[:, 0] > .3
    # пол под колёсами не нужен
    (af, ar), Ra, r = S['wheels'], S['arch'], S['rad']; c = b.V[b.F].mean(1); n = b.grad(c)
    for q, Rq in ((af, Ra), (ar, S.get('archr', Ra))): m = (np.hypot(c[:, 2] - q, c[:, 1] - r) < Rq - .004) & (n[:, 1] < -.4) & (c[:, 0] > .5); b.F = b.F[~m]; c, n = c[~m], n[~m]
    low = n[:, 1] < -.85; b.put('black', (b.V, b.F[low & (c[:, 1] < .5)])); b.F = b.F[~(low & (c[:, 1] < .5))]
    # арки
    for q, Rq in ((af, Ra), (ar, S.get('archr', Ra))):
        pg = unary_union([disc(q, r, Rq, Rq * S.get('archk', 1.)), sbox(q - Rq, -.2, q + Rq, r - .02) if S.get('archbox') else disc(q, r - .06, Rq * .995)]); b.pocket('side', pg, .34, 'black', 'black', .014)
        if S.get('lip', .009): b.band('side', pg.difference(sbox(-9, -9, 9, .0)), .001, S.get('lipw', .022), S.get('lip', .005), S.get('lipmat', 'paint'))
    # стёкла
    W = []; w0, w1 = S['shield']; pg = glass_top(S, F, w0, w1, S.get('pillar', .062) * .82, S.get('cowlbow', .07)); W.append(('top', pg)); b.window('top', pg, .014, .004, .03)
    if S.get('rearglass'):
        r0, r1 = S['rearglass'][:2]; pg = glass_top({**S, 'hdr': -.02}, F, r0, r1, S.get('pillarr', .075), -.03) if len(S['rearglass']) == 2 else S['rearglass'][2]; k = 'top' if len(S['rearglass']) == 2 else 'rear'; W.append((k, pg)); b.window(k, pg, .014, .004, .03)
    if 'dlo_' in S: S['sidewin'] = dlo(S, F, **S['dlo_'])
    allw = unary_union([poly(p, S.get('rw', .02)) for p in S['sidewin']]); 
    for p in S['sidewin']: pg = poly(p, S.get('rw', .02)); W.append(('side', pg)); b.window('side', pg, .010, .004, .03, frame='black')
    if S.get('black_b', True): b.paint_on('side', allw.buffer(.06).buffer(-.06 + S.get('dlo', .012)), S.get('dlomat', 'gloss'), 0, sd)
    if S.get('dlochrome'): b.band('side', allw.buffer(.06).buffer(-.06 + S.get('dlo', .012)), .0, S['dlochrome'], .005, S.get('dlocm', 'chrome'), sd)
    S['detail'](b, S, F)
    # двери, капот, багажник
    for p in S['doors']: b.groove('side', poly(p, .03), S.get('gapw', .006), .014, sd)
    for q in S.get('handles', []): handle(b, *q)
    if S.get('hoodline'): b.groove('top', poly(S['hoodline'] + [(-x, a) for x, a in S['hoodline'][::-1]], .03), .006, .014)
    if S.get('bootline'): b.groove('top', poly(S['bootline'] + [(-x, a) for x, a in S['bootline'][::-1]], .03), .006, .014)
    if S.get('flap'): b.side = 'parts'; q = S['flap']; b.groove('side', poly(rect(q[0] - .075, q[1] - .075, q[0] + .075, q[1] + .075), .03 if not q[2:] else .07), .0045, .01)
    if S.get('mirror'): mirror(b, S, S['mirror'])
    # щётки, поводки
    a0 = w0 + .0
    for wp in S.get('wipers', [((.05, .02), (.60, .07)), ]):
        ts = np.linspace(0, 1, 11); P = []
        for sgn in (1,):
            q = [(wp[0][0] + (wp[1][0] - wp[0][0]) * t, w0 - .035 + S.get('cowlbow', .07) * (1 - (wp[0][0] + (wp[1][0] - wp[0][0]) * t) ** 2 / .5) - .02 * t - S.get('wipe', .0)) for t in ts]; p, nn = b.at('top', q); b.put('black', tube(p + nn * .010, .0055, 6)); b.put('black', tube(p[2:9] + nn[2:9] * .020, .005, 6)); b.put('black', tube([p[8] + nn[8] * .02, p[9] + nn[9] * .022 + [0, 0, .03], p[8] + nn[8] * .006 + [.02, -.01, .085]], .0065, 6))
    cabin(S, F, b, W); b.flush(); return b


def export(b, S, out, name):
    err = {'paint': .0007, 'glass': .0008, 'lens': .0008, 'liner': .002, 'door': .002, 'door2': .002, 'carpet': .003, 'black': .0009, 'gap': .0004, 'dash': .0007, 'seat': .0012, 'seat2': .0012, 'chrome': .0005, 'gloss': .0008}
    D, tot = {}, 0
    for k in ('parts', 'solo', 'steer', 'popup'): D[k], n = pack(getattr(b, k), b, .0006, err); tot += n * (1 if k in ('solo', 'steer') else 2)
    for k, W in S.get('wheel3', {}).items(): D[k], n = pack(W, None, .0004)   # колёса, если их нет среди моделей Blender
    D['at'] = {k: ([round(x, 4) for x in v] if isinstance(v, list) else v) for k, v in S['meta'].items()}
    s = json.dumps(D, separators=(',', ':')); open(out, 'w').write(f'(window.ShashkiBodies = window.ShashkiBodies || {{}}).{name} = {s};\n'); return tot, len(s), {k: len(base64.b64decode(v['i'])) // 6 for k, v in D['parts'].items()}
