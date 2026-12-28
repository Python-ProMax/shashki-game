// Картинка: сцена, машины, погода, свет, камера. Читает состояние World и ничего в нём не меняет.
(function () {
  const { TYPES, LANE, OWN, ONCOMING, clamp } = Shashki;
  const PERIOD = 600, BEHIND = 60;            // окружение повторяется каждые 600 м
  const mix = (a, b, k) => a + (b - a) * k;

  const LOOK = {
    'clear-day': { top: 0x2a69b8, low: 0xc4dbe8, sun: 0xfff0d6, sunI: 3.6, hemi: 1.0, ground: 0x6f8f45, near: 130, far: 620, cloud: 0.55, env: 1 },
    'rain-day': { top: 0x59666f, low: 0x98a5ac, sun: 0xd5e0e6, sunI: 0, hemi: 1.9, ground: 0x4f6440, near: 20, far: 360, cloud: 1, env: 1 },
    'snow-day': { top: 0x93a5b5, low: 0xd3dde4, sun: 0xfff4e6, sunI: 1.0, hemi: 1.5, ground: 0xe9f0f5, near: 15, far: 330, cloud: 0.9, env: 1 },
    'clear-night': { top: 0x040919, low: 0x1b2948, sun: 0x9db8ff, sunI: 0.7, hemi: 1.0, ground: 0x2c3d2a, near: 70, far: 520, cloud: 0.25, env: 1.6 },
    'rain-night': { top: 0x05080f, low: 0x18212e, sun: 0x8fa6c8, sunI: 0, hemi: 1.2, ground: 0x223024, near: 20, far: 380, cloud: 1, env: 1.5 },
    'snow-night': { top: 0x101725, low: 0x2c3950, sun: 0xa9bfe8, sunI: 0.5, hemi: 0.9, ground: 0x9fb0c6, near: 15, far: 340, cloud: 0.9, env: 1.3 }
  };
  const PAINTS = [0xf2f3f1, 0xd9dcdd, 0x9ba1a6, 0x3b4046, 0x15171a, 0x7d1a1c, 0x173a6b, 0x2f6d8c, 0x8a7a5c, 0x1f4a37, 0xb9bec2, 0xeeeeea];

  // ——— Геометрия ———
  // Сглаживает нормали там, где грани сходятся плавно, и оставляет рёбра острыми.
  function crease(geo, deg) {
    const g = geo.index ? geo.toNonIndexed() : geo, pos = g.attributes.position, n = pos.count;
    const face = [], map = new Map(), lim = Math.cos(deg * Math.PI / 180);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < n; i += 3) {
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
      const m = b.sub(a).cross(c.sub(a)).clone(), area = m.length();
      face.push({ n: m.divideScalar(area || 1), area });
      for (let j = 0; j < 3; j++) {
        const k = [pos.getX(i + j), pos.getY(i + j), pos.getZ(i + j)].map(v => Math.round(v * 500)).join();
        (map.get(k) || map.set(k, []).get(k)).push(i / 3);
      }
    }
    const out = new Float32Array(n * 3), s = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const me = face[i / 3 | 0], k = [pos.getX(i), pos.getY(i), pos.getZ(i)].map(v => Math.round(v * 500)).join();
      s.set(0, 0, 0);
      for (const f of map.get(k)) if (face[f].n.dot(me.n) > lim) s.addScaledVector(face[f].n, face[f].area);
      s.normalize(); out.set([s.x, s.y, s.z], i * 3);
    }
    g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
    return g;
  }

  function merge(parts) {
    const list = parts.map(([g, color]) => {
      const q = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color === undefined ? 0xffffff : color);
      return { q, c };
    });
    const total = list.reduce((s, l) => s + l.q.attributes.position.count, 0);
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
    let o = 0;
    for (const { q, c } of list) {
      pos.set(q.attributes.position.array, o * 3); nor.set(q.attributes.normal.array, o * 3);
      for (let i = 0; i < q.attributes.position.count; i++) col.set([c.r, c.g, c.b], (o + i) * 3);
      o += q.attributes.position.count;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  }

  // Профиль сбоку (вдоль, вверх) выдавливается на ширину машины.
  function side(points, width, bevel, center = 0) {
    const sh = points instanceof THREE.Shape ? points : new THREE.Shape(points.map(p => new THREE.Vector2(p[0], p[1])));
    const g = new THREE.ExtrudeGeometry(sh, {
      depth: Math.max(0.001, width - bevel * 2), bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 10
    });
    g.translate(0, 0, -Math.max(0.001, width - bevel * 2) / 2 + center);
    g.rotateY(Math.PI / 2);
    return g;
  }
  const box = (w, h, l, x, y, z) => new THREE.BoxGeometry(w, h, l).translate(x, y, z);

  const CARS = {
    // Модель целиком из Blender (hnx.js), здесь только размеры: у задних колёс свой радиус и своя колея
    hnx: {
      hero: true, model: true, r: 0.3, wheels: [1.3, -1.23], radii: [0.3, 0.314], track: [0.755, 0.765],
      marks: [[2.135, 0.578, 1.12, 0.085], [-2.207, 0.86, -0.1, 0.075], [-2.213, 0.737, 0]]
    },
    mga: {
      hero: true, shell: true, rim: 5, rimColor: 0x747a7f, r: 0.35, base: 0.2, belt: 0.99, wheels: [1.37, -1.36], lamp: 0.72, tail: 0.86, flare: 0.045, sweep: [0.24, 0.13],
      top: [[2.1, 0.22], [2.2, 0.4], [2.2, 0.64], [2.12, 0.79], [1.9, 0.87], [1.02, 0.99], [-1.2, 1.05], [-1.98, 1.08], [-2.13, 0.99], [-2.21, 0.72], [-2.12, 0.28]],
      glass: [[1.04, 0.98], [0.18, 1.37], [-0.6, 1.385], [-1.42, 1.335], [-1.97, 1.06]], roof: [[0.22, 1.36], [-0.6, 1.375], [-1.5, 1.32], [-1.46, 1.365], [-0.55, 1.425], [0.08, 1.41]],
      marks: [[2.225, 0.6, 0, 0.15], [-2.2, 0.93, 0.3, 0.13], [-2.232, 0.76, 0.08]]
    },
    fgt: {
      hero: true, shell: true, rim: 7, rimColor: 0x5c6166, r: 0.37, base: 0.19, belt: 1.02, wheels: [1.48, -1.27], lamp: 0.76, tail: 0.9, flare: 0.05, sweep: [0.2, 0.1],
      top: [[2.28, 0.2], [2.39, 0.42], [2.4, 0.72], [2.34, 0.9], [2.12, 0.97], [0.68, 1.07], [-0.95, 1.06], [-1.8, 1.12], [-2.3, 1.12], [-2.38, 1.05], [-2.36, 0.72], [-2.26, 0.3]],
      glass: [[0.7, 1.04], [-0.1, 1.355], [-0.7, 1.365], [-1.92, 1.1]], roof: [[-0.05, 1.345], [-0.8, 1.35], [-0.75, 1.4], [-0.17, 1.39]],
      marks: [[2.43, 0.72, 0, 0.15], [-2.385, 0.9, 0.02, 0.14], [-2.36, 0.72, 0.02]]
    },
    sedan: {
      r: 0.33, base: 0.24, belt: 0.92, wheels: [1.4, -1.35], lamp: 0.68, tail: 0.82,
      top: [[2.24, 0.36], [2.3, 0.56], [2.18, 0.76], [1.02, 0.95], [-1.56, 1.0], [-2.2, 1.0], [-2.3, 0.72], [-2.24, 0.36]],
      glass: [[1.06, 0.9], [0.3, 1.4], [-0.72, 1.42], [-1.62, 0.98]], roof: [[0.36, 1.38], [-0.8, 1.405], [-0.72, 1.46], [0.26, 1.44]]
    },
    hatch: {
      r: 0.32, base: 0.24, belt: 0.95, wheels: [1.24, -1.22], lamp: 0.72, tail: 0.98,
      top: [[1.94, 0.36], [2.0, 0.58], [1.88, 0.8], [0.95, 0.98], [-1.84, 1.04], [-1.98, 0.74], [-1.92, 0.36]],
      glass: [[1.0, 0.94], [0.34, 1.46], [-1.3, 1.46], [-1.82, 1.02]], roof: [[0.4, 1.44], [-1.42, 1.44], [-1.34, 1.51], [0.3, 1.5]]
    },
    suv: {
      r: 0.39, base: 0.32, belt: 1.08, wheels: [1.45, -1.42], lamp: 0.86, tail: 1.05,
      top: [[2.3, 0.46], [2.37, 0.7], [2.28, 0.96], [1.1, 1.12], [-2.2, 1.14], [-2.36, 0.84], [-2.3, 0.46]],
      glass: [[1.16, 1.06], [0.5, 1.7], [-1.72, 1.7], [-2.18, 1.12]], roof: [[0.56, 1.68], [-1.86, 1.68], [-1.78, 1.76], [0.46, 1.75]]
    },
    van: {
      r: 0.36, base: 0.3, belt: 1.2, wheels: [1.8, -1.6], lamp: 0.86, tail: 1.05,
      top: [[2.68, 0.42], [2.74, 0.7], [2.6, 1.0], [2.0, 1.26], [1.3, 2.26], [0.95, 2.34], [-2.6, 2.34], [-2.74, 2.2], [-2.72, 0.42]],
      cab: [[1.92, 1.24], [1.34, 2.08], [0.6, 2.08], [0.6, 1.24]], screen: [[2.06, 1.3], [1.42, 2.18], [1.3, 2.14], [1.94, 1.26]]
    }
  };

  // Дробит грани, пока рёбра не станут короче max: после этого кузов можно плавно гнуть.
  function tess(geo, max) {
    const g = geo.index ? geo.toNonIndexed() : geo, q = g.attributes.position.array, stack = [], out = [];
    for (let i = 0; i < q.length; i += 9) stack.push([[q[i], q[i + 1], q[i + 2]], [q[i + 3], q[i + 4], q[i + 5]], [q[i + 6], q[i + 7], q[i + 8]]]);
    const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    while (stack.length) {
      const [a, b, c] = stack.pop(), ab = len(a, b), bc = len(b, c), ca = len(c, a), top = Math.max(ab, bc, ca);
      if (top <= max) { out.push(...a, ...b, ...c); continue; }
      const [u, v, w] = top === ab ? [a, b, c] : top === bc ? [b, c, a] : [c, a, b], m = [0, 1, 2].map(k => (u[k] + v[k]) / 2);
      stack.push([u, m, w], [m, v, w]);
    }
    const r = new THREE.BufferGeometry(); r.setAttribute('position', new THREE.BufferAttribute(new Float32Array(out), 3)); return r;
  }

  // Кузов с выпуклыми боками, арками и скруглённым в плане носом. Всё навесное гнётся той же функцией и поэтому лежит на поверхности.
  // Координаты деталей: x вбок, a вдоль (вперёд плюс), y вверх.
  function shell(type, S, T, out) {
    const half = T.l / 2, hw = T.w / 2, black = 0x0c0d0e, soft = 0x1b1d1f, chrome = 0xc4c9cc, bump = (d, w) => Math.exp(-(d * d) / (w * w));
    const form = (g, max = 0.22) => {
      const q = tess(g, max), p = q.attributes.position;
      for (let i = 0; i < p.count; i++) {
        let x = p.getX(i), y = p.getY(i), a = -p.getZ(i);
        const u = x / hw, e = clamp((Math.abs(a) - half * 0.5) / (half * 0.5), 0, 1), side = Math.abs(u) ** 3;
        const arch = S.wheels.reduce((m, w) => m + bump(a - w, 0.44), 0) * bump(y - 0.62, 0.3);
        x *= (1 - 0.09 * e * e) * (1 - 0.24 * Math.max(0, y - S.belt) / (T.h - S.belt)) * (1 + S.flare * arch * side) * (1 - 0.03 * side * bump(y - 0.45, 0.13) * bump(a, 0.8));
        a -= Math.sign(a) * S.sweep[a > 0 ? 0 : 1] * u * u * e * e;
        y -= 0.045 * u * u * clamp((y - 0.72) / 0.25, 0, 1);
        p.setXYZ(i, x, y, -a);
      }
      return crease(q, 38);
    };
    const add = (to, g, color, max) => out[to].push([form(g, max), color]);
    // Четырёхугольная накладка, видна с обеих сторон
    const quad = (to, c, color) => {
      const P = c.map(([x, a, y]) => [x, y, -a]), i = [0, 1, 2, 0, 2, 3, 2, 1, 0, 3, 2, 0], g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(i.flatMap(k => P[k])), 3)); add(to, g, color, 0.16);
    };
    const pair = (to, c, color) => { quad(to, c, color); quad(to, c.map(([x, a, y]) => [-x, a, y]), color); };
    // Полоса вдоль профиля (спереди назад), приподнятая над ним
    const strip = (to, pts, x0, x1, lift, color) => {
      for (let i = 1; i < pts.length; i++) {
        const [a0, y0] = pts[i - 1], [a1, y1] = pts[i], l = Math.hypot(a1 - a0, y1 - y0) || 1, na = (y1 - y0) / l * lift, ny = (a0 - a1) / l * lift;
        quad(to, [[x0, a0 + na, y0 + ny], [x1, a0 + na, y0 + ny], [x1, a1 + na, y1 + ny], [x0, a1 + na, y1 + ny]], color);
      }
    };
    const bar = (to, w, h, l, x, a, y, color) => add(to, box(w, h, l, x, y, -a), color);
    const bars = (to, w, h, l, x, a, y, color) => { bar(to, w, h, l, x, a, y, color); bar(to, w, h, l, -x, a, y, color); };
    // Тонкая линия по борту: стыки дверей, подштамповки
    const seam = (pts, w = 0.012, color = 0x050606, x = hw + 0.006) => {
      for (let i = 1; i < pts.length; i++) {
        const [a0, y0] = pts[i - 1], [a1, y1] = pts[i], l = Math.hypot(a1 - a0, y1 - y0), da = (y1 - y0) / l * w / 2, dy = (a0 - a1) / l * w / 2;
        pair('trim', [[x, a0 - da, y0 - dy], [x, a0 + da, y0 + dy], [x, a1 + da, y1 + dy], [x, a1 - da, y1 - dy]], color);
      }
    };
    const pipe = (x, y, r) => { for (const k of [-1, 1]) { out.trim.push([new THREE.CylinderGeometry(r, r, 0.16, 18).rotateX(Math.PI / 2).translate(k * x, y, half - 0.12), chrome]); out.trim.push([new THREE.CylinderGeometry(r * 0.8, r * 0.8, 0.17, 18).rotateX(Math.PI / 2).translate(k * x, y, half - 0.12), 0x050505]); } };

    // Корпус с вырезанными арками
    const sh = new THREE.Shape(), R = S.r + 0.055, [f, b] = S.wheels, last = S.top[S.top.length - 1];
    sh.moveTo(last[0] + 0.06, S.base);
    for (const w of [b, f]) { sh.lineTo(w - R, S.base); sh.absarc(w, S.r, R, Math.PI, 0, true); sh.lineTo(w + R, S.base); }
    sh.lineTo(S.top[0][0] - 0.06, S.base);
    for (const q of S.top) sh.lineTo(q[0], q[1]);
    add('paint', side(sh, T.w, 0.06)); add('trim', box(T.w - 0.46, 0.4, T.l - 1.1, 0, S.base + 0.26, 0), black, 9);
    add('glass', side(S.glass, T.w - 0.13, 0.05)); add('paint', side(S.roof, T.w - 0.11, 0.022));
    const gx = T.w / 2 - 0.055, [g0, g1] = S.glass;
    // Стойка: четырёхугольник на стекле, заданный точками (a, y)
    const post = (pts, color) => pair(color === undefined ? 'paint' : 'trim', pts.map(([a, y]) => [gx, a, y]), color);
    post([[g0[0] - 0.02, g0[1]], [g0[0] - 0.13, g0[1]], [g1[0] - 0.06, g1[1]], [g1[0] + 0.05, g1[1]]]);
    // Стойки переходят на лобовое и заднее стекло узкой каймой
    pair('paint', [[gx, g0[0] + 0.01, g0[1] + 0.008], [gx - 0.06, g0[0] + 0.01, g0[1] + 0.008], [gx - 0.06, g1[0] + 0.01, g1[1] + 0.008], [gx, g1[0] + 0.01, g1[1] + 0.008]]);
    // Зеркала
    bars('paint', 0.2, 0.12, 0.14, hw + 0.03, g0[0] - 0.36, S.belt + 0.1);

    if (type === 'mga') {
      const nose = [[2.2, 0.36], [2.2, 0.64], [2.13, 0.77]];
      // Решётка с вертикальными рёбрами, раструб книзу
      quad('trim', [[-0.56, 2.212, 0.42], [0.56, 2.212, 0.42], [0.53, 2.212, 0.64], [-0.53, 2.212, 0.64]], black);
      quad('trim', [[-0.53, 2.212, 0.64], [0.53, 2.212, 0.64], [0.44, 2.15, 0.755], [-0.44, 2.15, 0.755]], black);
      for (let i = 0; i < 12; i++) { const x = (i - 5.5) * 0.08; strip('trim', [[2.2, 0.44], [2.2, 0.64], [2.14, 0.745]], x - 0.009, x + 0.009, 0.026, chrome); }
      // Нижний бампер: сплиттер, боковые воздухозаборники и лезвия в них
      quad('trim', [[-0.6, 2.19, 0.25], [0.6, 2.19, 0.25], [0.6, 2.215, 0.38], [-0.6, 2.215, 0.38]], black);
      pair('trim', [[0.62, 2.19, 0.27], [0.88, 2.19, 0.27], [0.9, 2.215, 0.54], [0.66, 2.215, 0.5]], black);
      for (const y of [0.36, 0.45]) pair('trim', [[0.63, 2.235, y], [0.89, 2.235, y + 0.01], [0.89, 2.235, y + 0.03], [0.63, 2.235, y + 0.02]], 0x3a3d40);
      bar('trim', 1.72, 0.03, 0.24, 0, 2.14, 0.215, black);
      // Фары: узкие, сужаются к решётке
      pair('trim', [[0.55, 2.2, 0.62], [0.9, 2.21, 0.66], [0.92, 2.1, 0.83], [0.52, 2.13, 0.775]], black);
      pair('head', [[0.6, 2.212, 0.65], [0.89, 2.222, 0.685], [0.9, 2.18, 0.735], [0.58, 2.18, 0.715]]);
      pair('head', [[0.66, 2.165, 0.755], [0.9, 2.15, 0.782], [0.905, 2.13, 0.8], [0.62, 2.15, 0.768]]);
      // Рёбра капота
      for (const x of [0.3, -0.3]) add('paint', side([[1.98, 0.835], [1.86, 0.898], [1.2, 0.985], [1.12, 0.965]], 0.09, 0.02, x));
      // Две двери на каждый борт
      seam([[0.98, 0.98], [0.9, 0.62], [0.82, 0.3]]); seam([[-0.13, 1.02], [-0.13, 0.3]]);
      seam([[-1.3, 1.03], [-1.18, 0.82], [-0.92, 0.6], [-0.86, 0.3]]); seam([[0.82, 0.3], [-0.86, 0.3]]);
      for (const a of [0.08, -0.93]) bars('trim', 0.03, 0.03, 0.2, hw + 0.012, a, 0.86, 0x2c2f32);
      seam([[0.95, 0.42], [-0.9, 0.46]], 0.02, 0x0d0e0f);
      bars('trim', 0.06, 0.09, 1.95, hw - 0.01, 0, 0.235, black);
      // Стойки: средняя чёрная, задняя широкая в цвет кузова
      post([[-0.05, 1.0], [-0.19, 1.0], [-0.17, 1.38], [-0.07, 1.38]], black); post([[-0.98, 1.0], [-1.03, 1.0], [-1.02, 1.38], [-0.97, 1.38]], black);
      post([[-1.34, 1.0], [-1.98, 1.04], [-1.44, 1.34], [-1.12, 1.36]]);
      pair('paint', [[gx, -1.98, 1.066], [gx - 0.16, -1.98, 1.066], [gx - 0.12, -1.42, 1.345], [gx, -1.42, 1.345]]);
      // Спойлер на крыше
      add('trim', side([[-1.34, 1.372], [-1.74, 1.375], [-1.76, 1.35], [-1.44, 1.32]], 1.42, 0.008), black);
      for (const x of [1, -1]) add('trim', side([[-1.55, 1.22], [-1.72, 1.24], [-1.76, 1.38], [-1.42, 1.365]], 0.03, 0, x * 0.72), black);
      // Фонари заходят на борт, диффузор, четыре трубы
      pair('tail', [[0.42, -2.175, 0.9], [0.9, -2.165, 0.935], [0.92, -2.215, 0.78], [0.5, -2.225, 0.77]]);
      pair('tail', [[hw + 0.004, -1.9, 0.93], [hw + 0.004, -2.12, 0.935], [hw + 0.004, -2.2, 0.79], [hw + 0.004, -2.05, 0.8]]);
      quad('trim', [[-0.78, -2.2, 0.48], [0.78, -2.2, 0.48], [0.72, -2.15, 0.23], [-0.72, -2.15, 0.23]], black);
      for (const x of [-0.24, -0.08, 0.08, 0.24]) bar('trim', 0.02, 0.17, 0.12, x, -2.17, 0.27, soft);
      pair('trim', [[0.8, -2.215, 0.42], [0.9, -2.2, 0.42], [0.9, -2.21, 0.64], [0.84, -2.225, 0.64]], black);
      pipe(0.47, 0.33, 0.052); pipe(0.6, 0.33, 0.052);
      bar('trim', 0.52, 0.115, 0.02, 0, -2.215, 0.62, 0xe9ebea); bar('trim', 0.52, 0.115, 0.02, 0, 2.235, 0.325, 0xe9ebea);
    } else {
      const deck = [[2.34, 0.9], [2.12, 0.97], [0.74, 1.066]];
      // Верхняя решётка во всю морду и огромный нижний зев
      quad('trim', [[-0.6, 2.412, 0.6], [0.6, 2.412, 0.6], [0.66, 2.415, 0.7], [-0.66, 2.415, 0.7]], black);
      quad('trim', [[-0.66, 2.415, 0.7], [0.66, 2.415, 0.7], [0.6, 2.365, 0.86], [-0.6, 2.365, 0.86]], black);
      quad('trim', [[-0.56, 2.36, 0.26], [0.56, 2.36, 0.26], [0.64, 2.41, 0.52], [-0.64, 2.41, 0.52]], black);
      for (const y of [0.33, 0.4, 0.47]) quad('trim', [[-0.58, 2.42, y], [0.58, 2.42, y], [0.58, 2.42, y + 0.018], [-0.58, 2.42, y + 0.018]], 0x34373a);
      pair('trim', [[0.7, 2.36, 0.26], [0.93, 2.36, 0.28], [0.93, 2.41, 0.5], [0.76, 2.415, 0.5]], black);
      bar('trim', 1.86, 0.035, 0.34, 0, 2.3, 0.19, black); bars('trim', 0.03, 0.13, 0.4, 0.9, 2.2, 0.24, black);
      // Фары под хмурой кромкой, три метки как у Mustang
      pair('trim', [[0.68, 2.415, 0.64], [0.95, 2.415, 0.67], [0.95, 2.365, 0.86], [0.64, 2.375, 0.83]], black);
      pair('head', [[0.72, 2.425, 0.66], [0.93, 2.425, 0.685], [0.93, 2.41, 0.735], [0.71, 2.415, 0.715]]);
      for (const x of [0.73, 0.8, 0.87]) pair('head', [[x, 2.41, 0.745], [x + 0.035, 2.41, 0.75], [x + 0.055, 2.375, 0.815], [x + 0.02, 2.375, 0.81]]);
      // Полосы через весь кузов
      for (const k of [-1, 1]) {
        const x0 = k * 0.07, x1 = k * 0.33;
        strip('trim', deck, x0, x1, 0.007, black);
        strip('trim', [[-0.17, 1.39], [-0.75, 1.4]], x0, x1, 0.012, black); strip('trim', [[-1.94, 1.12], [-2.3, 1.12], [-2.38, 1.05]], x0, x1, 0.007, black);
      }
      // Вентиляционная решётка в капоте
      strip('trim', [[1.86, 0.988], [1.0, 1.048]], -0.36, 0.36, 0.014, black);
      for (let i = 0; i < 6; i++) { const a = 1.76 - i * 0.125, y = 0.995 + i * 0.0087; add('trim', side([[a, y + 0.012], [a - 0.09, y + 0.045], [a - 0.1, y + 0.02]], 0.62, 0), soft); }
      // Одна длинная дверь, воздухозаборник за ней, мощный порог
      seam([[0.66, 1.05], [0.64, 0.62], [0.56, 0.3]]); seam([[-0.72, 1.05], [-0.78, 0.72], [-0.66, 0.3]]); seam([[0.56, 0.3], [-0.66, 0.3]]);
      bars('trim', 0.03, 0.03, 0.22, hw + 0.012, -0.54, 0.9, 0x2c2f32);
      seam([[1.0, 0.86], [-0.74, 0.93]], 0.016, 0x0b0c0c); seam([[0.55, 0.4], [-0.64, 0.48]], 0.02, 0x0b0c0c);
      pair('trim', [[hw + 0.005, 1.03, 0.6], [hw + 0.005, 0.93, 0.6], [hw + 0.005, 0.97, 0.78], [hw + 0.005, 1.05, 0.78]], black);
      bars('trim', 0.07, 0.1, 1.95, hw - 0.01, 0.1, 0.225, black);
      // Покатая задняя стойка и треугольное окошко
      post([[-0.7, 1.04], [-0.82, 1.04], [-0.66, 1.37], [-0.56, 1.37]]); post([[-1.16, 1.03], [-1.92, 1.09], [-0.72, 1.375], [-0.7, 1.32]]);
      pair('paint', [[gx, -1.92, 1.112], [gx - 0.22, -1.92, 1.112], [gx - 0.14, -0.72, 1.378], [gx, -0.72, 1.378]]);
      // Крыло на стойках
      add('trim', side([[-2.06, 1.235], [-2.42, 1.29], [-2.43, 1.265], [-2.08, 1.205]], 1.62, 0.008), black);
      for (const x of [1, -1]) { add('trim', side([[-2.1, 1.08], [-2.3, 1.08], [-2.34, 1.26], [-2.12, 1.23]], 0.04, 0, x * 0.62), black); add('trim', side([[-2.06, 1.1], [-2.4, 1.1], [-2.44, 1.3], [-2.06, 1.25]], 0.03, 0, x * 0.82), black); }
      // Чёрная панель и трёхполосные фонари
      quad('trim', [[-0.9, -2.392, 1.03], [0.9, -2.392, 1.03], [0.9, -2.375, 0.79], [-0.9, -2.375, 0.79]], black);
      for (let i = 0; i < 3; i++) { const x = 0.47 + i * 0.145; pair('tail', [[x, -2.402, 1.01], [x + 0.095, -2.402, 1.01], [x + 0.075, -2.387, 0.81], [x - 0.02, -2.387, 0.81]]); }
      quad('trim', [[-0.8, -2.345, 0.52], [0.8, -2.345, 0.52], [0.76, -2.29, 0.24], [-0.76, -2.29, 0.24]], black);
      for (const x of [-0.26, -0.09, 0.09, 0.26]) bar('trim', 0.025, 0.2, 0.16, x, -2.3, 0.27, soft);
      pipe(0.5, 0.33, 0.06); pipe(0.66, 0.33, 0.06);
      bar('trim', 0.52, 0.115, 0.02, 0, -2.355, 0.6, 0xe9ebea); bar('trim', 0.52, 0.115, 0.02, 0, 2.43, 0.56, 0xe9ebea);
    }
  }

  // Деталь из Blender: материалы модели раскладываются по материалам игры
  const SKIN = { black: 0x0b0c0d, trim: 0x17191b, chrome: 0x90979d, amber: 0xd9730f, plate: 0xe9ebea, lens: 0xe6ecef, brake: 0x4a4c4f };
  function modelGeo(part) {
    const raw = (s, T) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < u.length; i++) u[i] = b.charCodeAt(i); return new T(u.buffer); };
    const out = { paint: [], glass: [], trim: [], head: [], tail: [] };
    for (const [name, d] of Object.entries(window.ShashkiHNX[part])) {
      const p = raw(d.p, Int16Array), n = raw(d.n, Int8Array), I = raw(d.i, Uint16Array), P = new Float32Array(I.length * 3), N = new Float32Array(I.length * 3);
      for (let i = 0; i < I.length; i++) for (let k = 0; k < 3; k++) { P[i * 3 + k] = p[I[i] * 3 + k] / 5000; N[i * 3 + k] = n[I[i] * 3 + k] / 100; }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
      out[out[name] ? name : 'trim'].push([g, SKIN[name]]);
    }
    for (const k in out) out[k] = merge(out[k].length ? out[k] : [[new THREE.BoxGeometry(0.001, 0.001, 0.001)]]);
    return out;
  }

  const geoCache = {};
  function carGeo(type) {
    if (geoCache[type]) return geoCache[type];
    const T = TYPES[type], paint = [], glass = [], trim = [], head = [], tail = [];
    const S = CARS[type], tire = 0x111214, rim = 0x8d9296, black = 0x17191b;
    const wheel = (x, z, r, w) => {
      trim.push([new THREE.CylinderGeometry(r, r, w, 20).rotateZ(Math.PI / 2).translate(x, r, z), tire]);
      trim.push([new THREE.CylinderGeometry(r * 0.64, r * 0.64, w + 0.03, 12).rotateZ(Math.PI / 2).translate(x, r, z), rim]);
      trim.push([new THREE.CylinderGeometry(r * 0.2, r * 0.2, w + 0.05, 8).rotateZ(Math.PI / 2).translate(x, r, z), black]);
    };
    if (S && S.model) return geoCache[type] = modelGeo('body');
    if (S && S.shell) shell(type, S, T, { paint, glass, trim, head, tail });
    else if (S) {
      const half = T.l / 2, h = T.h - S.belt;
      const bend = g => {
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const e = clamp((Math.abs(p.getZ(i)) - half * 0.55) / (half * 0.45), 0, 1);
          const up = type === 'van' ? 0.09 : 0.2;
          p.setX(i, p.getX(i) * (1 - 0.1 * e * e) * (1 - up * Math.max(0, p.getY(i) - S.belt) / h));
        }
        return crease(g, 38);
      };
      const sh = new THREE.Shape(), R = S.r + 0.06, [f, b] = S.wheels, last = S.top[S.top.length - 1];
      sh.moveTo(last[0] + 0.1, S.base);
      for (const w of [b, f]) { sh.lineTo(w - R, S.base); sh.absarc(w, S.r, R, Math.PI, 0, true); sh.lineTo(w + R, S.base); }
      sh.lineTo(S.top[0][0] - 0.1, S.base);
      for (const p of S.top) sh.lineTo(p[0], p[1]);
      paint.push([bend(side(sh, T.w, 0.07))]);
      trim.push([S.hero ? box(T.w - 0.42, 0.38, T.l - 1, 0, S.base + 0.25, 0) : box(T.w - 0.42, 0.5, T.l - 0.5, 0, S.base + 0.32, 0), black]);
      if (S.glass) {
        glass.push([bend(side(S.glass, T.w - 0.16, 0.05))]);
        paint.push([bend(side(S.roof, T.w - 0.14, 0.025))]);
        const [g0, g1, g2, g3] = S.glass, mid = (g1[0] + g2[0]) / 2 + 0.05;
        for (const x of [-1, 1]) {
          const at = x * (T.w / 2 - 0.085);
          const fix = pts => paint.push([bend(side(pts, 0.025, 0, at))]);
          fix([[g2[0] + 0.22, g2[1]], [g2[0] - 0.06, g2[1]], [g3[0] - 0.02, g3[1] - 0.04], [g3[0] + 0.42, g3[1] - 0.04]]);
          fix([[g1[0] + 0.05, g1[1]], [g1[0] - 0.05, g1[1]], [g0[0] - 0.16, g0[1]], [g0[0], g0[1]]]);
          trim.push([bend(side([[mid + 0.05, g1[1]], [mid - 0.05, g1[1]], [mid - 0.07, S.belt], [mid + 0.07, S.belt]], 0.026, 0, at)), black]);
          paint.push([bend(box(0.2, 0.13, 0.13, x * (T.w / 2 + 0.06), S.belt + 0.09, -(g0[0] - 0.42)))]);
        }
      } else {
        glass.push([bend(side(S.cab, T.w + 0.015, 0))]);
        glass.push([bend(side(S.screen, T.w - 0.22, 0))]);
        glass.push([box(T.w - 0.5, 0.6, 0.03, 0, 1.78, half)]);
      }
      for (const z of S.wheels) for (const x of [-1, 1])
        if (!S.hero) wheel(x * (T.w / 2 - 0.13), -z, S.r, 0.23);
      const wide = S.hero ? 0.46 : 0.4;
      for (const x of [-1, 1]) {
        head.push([box(wide, 0.11, 0.16, x * (T.w / 2 - 0.36), S.lamp, -half + 0.12)]);
        const tall = type === 'van' ? 0.42 : type === 'suv' || type === 'hatch' ? 0.24 : 0.13;
        tail.push([box(type === 'van' ? 0.14 : wide, tall, 0.1, x * (T.w / 2 - (type === 'van' ? 0.18 : 0.34)), S.tail, half - 0.045)]);
      }
      if (S.hero) {
        const y = S.top.reduce((m, q) => Math.max(m, q[1]), 0);
        tail.push([box(1.1, 0.035, 0.06, 0, S.tail + 0.03, half - 0.03)]);
        trim.push([box(1.5, 0.035, 0.26, 0, y + 0.15, half - 0.24), black]);
        for (const x of [-1, 1]) trim.push([box(0.04, 0.17, 0.16, x * 0.55, y + 0.055, half - 0.26), black]);
        for (const x of [-0.6, 0.6])
          trim.push([new THREE.CylinderGeometry(0.055, 0.055, 0.12, 12).rotateX(Math.PI / 2).translate(x, 0.31, half - 0.02), 0xb8bcc0]);
        trim.push([box(1.3, 0.2, 0.06, 0, 0.34, half - 0.04), black]);
      }
      trim.push([box(T.w * 0.56, 0.15, 0.05, 0, S.lamp - 0.18, -half + 0.03), black]);
      trim.push([box(0.52, 0.115, 0.03, 0, S.hero ? S.tail - 0.24 : S.tail - 0.22, half + 0.005), 0xe9ebea]);
      trim.push([box(0.52, 0.115, 0.03, 0, 0.42, -half - 0.005), 0xe9ebea]);
    } else if (type === 'truck') {
      paint.push([crease(side([[6.4, 0.6], [6.5, 1.5], [6.25, 2.9], [5.7, 3.35], [4.3, 3.45], [4.3, 0.6]], 2.42, 0.09), 38)]);
      glass.push([side([[6.5, 1.75], [6.33, 2.75], [6.2, 2.72], [6.34, 1.75]], 2.1, 0)]);
      glass.push([side([[6.1, 1.75], [5.98, 2.6], [5.2, 2.6], [5.2, 1.75]], 2.44, 0)]);
      trim.push([box(2.5, 2.72, 10.2, 0, 2.34, 1.4), 0xe4e7e8]);
      trim.push([box(2.52, 0.14, 10.22, 0, 1.05, 1.4), 0x9aa1a6]);
      trim.push([box(1.0, 0.36, 11.6, 0, 0.78, 0.4), black]);
      for (const x of [-1, 1]) trim.push([box(0.05, 0.42, 4.6, x * 1.18, 0.68, 1.0), 0x565c61]);
      for (const x of [-0.45, 0.45]) trim.push([box(0.03, 2.4, 0.03, x * 0.2, 2.34, 6.52), 0x7d8489]);
      trim.push([box(2.4, 0.12, 0.08, 0, 0.62, 6.46), 0xc33a2e]);
      for (const z of [-5.3, -2.6, 3.5, 4.6, 5.6]) for (const x of [-1, 1]) wheel(x * 1.05, z, 0.5, 0.34);
      for (const x of [-1, 1]) {
        head.push([box(0.42, 0.18, 0.08, x * 0.88, 0.95, -6.45)]);
        tail.push([box(0.42, 0.16, 0.06, x * 0.95, 0.86, 6.5)]);
      }
      trim.push([box(1.7, 0.42, 0.05, 0, 1.35, -6.48), black]);
    } else {
      paint.push([crease(side([[5.7, 0.4], [5.8, 1.2], [5.62, 2.9], [5.4, 3.15], [-5.7, 3.15], [-5.8, 2.95], [-5.78, 0.4]], 2.5, 0.1), 38)]);
      glass.push([side([[5.45, 1.35], [5.3, 2.7], [-5.3, 2.7], [-5.3, 1.35]], 2.52, 0)]);
      glass.push([side([[5.82, 1.2], [5.66, 2.8], [5.5, 2.8], [5.6, 1.2]], 2.2, 0)]);
      glass.push([box(1.9, 0.9, 0.04, 0, 2.2, 5.8)]);
      for (let z = -4; z < 5; z += 1.7) for (const x of [-1, 1]) paint.push([box(0.02, 1.4, 0.1, x * 1.265, 2.02, z)]);
      for (const z of [-3.7, 3.4]) for (const x of [-1, 1]) wheel(x * 1.08, z, 0.48, 0.34);
      for (const x of [-1, 1]) {
        head.push([box(0.44, 0.18, 0.08, x * 0.9, 0.82, -5.76)]);
        tail.push([box(0.2, 0.5, 0.06, x * 1.05, 1.15, 5.79)]);
      }
    }
    const none = [new THREE.BoxGeometry(0.001, 0.001, 0.001)];
    const out = { paint, glass, trim, head, tail };
    for (const k in out) out[k] = merge(out[k].length ? out[k] : [none]);
    return geoCache[type] = out;
  }

  // ——— Текстуры ———
  function canvas(w, h, draw) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  }

  function roadTexture(road, weather, x0, x1) {
    const W = 2048, H = 1024, px = W / (x1 - x0), len = 12, X = x => (x - x0) * px;
    return canvas(W, H, c => {
      const snow = weather === 'snow', wet = weather === 'rain';
      c.fillStyle = snow ? '#aebbc6' : wet ? '#33383c' : '#5d6062'; c.fillRect(0, 0, W, H);
      const lanes = road.own.concat(road.oncoming), R = Shashki.rng(7);
      // Колеи: на сухом чуть темнее, на льду видна тёмная укатанная наледь.
      for (const l of lanes) for (const d of [-0.82, 0.82]) {
        const g = c.createLinearGradient(X(l + d - 0.55), 0, X(l + d + 0.55), 0);
        const col = snow ? '92,112,130' : '20,22,24', a = snow ? 0.85 : wet ? 0.35 : 0.2;
        g.addColorStop(0, `rgba(${col},0)`); g.addColorStop(0.5, `rgba(${col},${a})`); g.addColorStop(1, `rgba(${col},0)`);
        c.fillStyle = g; c.fillRect(X(l + d - 0.55), 0, 1.1 * px, H);
      }
      for (let i = 0; i < 52000; i++) {
        const v = R(); c.fillStyle = v > 0.5 ? `rgba(255,255,255,${snow ? 0.16 : 0.05})` : `rgba(0,0,0,${snow ? 0.04 : 0.1})`;
        const s = 1 + R() * (snow ? 4 : 2); c.fillRect(R() * W, R() * H, s, s * 1.6);
      }
      c.globalAlpha = snow ? 0.6 : wet ? 0.8 : 0.92; c.fillStyle = '#f3f4f1';
      const line = (x, w, y = 0, h = H) => c.fillRect(X(x - w / 2), y, w * px, h);
      const dash = x => line(x, 0.15, 0, H * 4 / len);
      for (let i = 1; i < OWN; i++) dash(i * LANE);
      for (let i = 1; i < ONCOMING; i++) dash(-road.median - i * LANE);
      line(road.right + 0.1, 0.2); line(road.left - 0.1, 0.2);
      if (road.barrier) { line(-0.1, 0.2); line(-road.median + 0.1, 0.2); }
      else { line(-road.median / 2 - 0.17, 0.16); line(-road.median / 2 + 0.17, 0.16); }
      c.globalAlpha = 1;
      if (snow) {
        for (const x of [x0, road.right + 0.5]) { // сугробы у обочин
          c.fillStyle = 'rgba(240,246,250,.9)'; c.fillRect(X(x), 0, (x === x0 ? road.left - 0.4 - x0 : x1 - x) * px, H);
        }
        for (let i = 0; i < 260; i++) {
          c.fillStyle = `rgba(238,244,249,${0.1 + R() * 0.25})`;
          const lane = Math.floor(R() * (OWN + 1)) * LANE;
          c.beginPath(); c.ellipse(X(lane + (R() - 0.5) * 1.1), R() * H, 10 + R() * 40, 20 + R() * 80, 0, 0, 7); c.fill();
        }
      }
    });
  }

  // Шильдик и название модели: те же контуры, что и в меню
  const badgeTexture = info => canvas(200, 160, c => {
    const g = c.createLinearGradient(0, 0, 0, 160); g.addColorStop(0, '#fbfcfd'); g.addColorStop(0.5, '#a9b1b8'); g.addColorStop(1, '#e8ecef');
    c.scale(2, 2); c.lineWidth = 6; c.lineJoin = 'round';
    const frame = new Path2D(info.frame); c.fillStyle = '#14171a'; c.fill(frame);
    c.strokeStyle = c.fillStyle = g; c.stroke(frame); c.fill(new Path2D(info.sign));
  });
  const nameTexture = text => canvas(512, 96, (c, w, h) => {
    c.fillStyle = '#e9edf0'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '800 88px "Sofia Sans Condensed", "Arial Narrow", sans-serif';
    c.fillText(text.split('').join('\u2009'), w / 2, h / 2 + 4, w - 10);
  });

  const radial = () => canvas(64, 64, (c, w) => {
    const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    g.addColorStop(0, '#fff'); g.addColorStop(0.35, '#777'); g.addColorStop(1, '#000');
    c.fillStyle = g; c.fillRect(0, 0, w, w);
  });

  function boardTexture(lines) {
    return canvas(1024, 256, (c, w, h) => {
      c.fillStyle = '#07090b'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#ffc24a'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = '700 96px "Sofia Sans Condensed", "Arial Narrow", sans-serif';
      lines.forEach((l, i) => c.fillText(l, w / 2, h * (i + 0.5) / lines.length + 6, w - 60));
      c.fillStyle = 'rgba(0,0,0,.4)';
      for (let x = 0; x < w; x += 6) c.fillRect(x, 0, 1.5, h);
      for (let y = 0; y < h; y += 6) c.fillRect(0, y, w, 1.5);
    });
  }

  // ——— Сцена ———
  class View {
    constructor(el) {
      this.renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true, powerPreference: 'high-performance' });
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.ratio = Math.min(2, window.devicePixelRatio || 1);
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(62, 1, 0.2, 2200);
      this.cam = { x: 5, mode: 0, roll: 0 }; this.calmCamera();
      this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.pmrem = new THREE.PMREMGenerator(this.renderer);
      this.glowTex = radial();
      this.meshes = new Map(); this.pool = {}; this.paints = {};
      this.makeSky(); this.makeLights(); this.makeGlow(); this.makeDecals(); this.V = new THREE.Vector3(); this.wind = { value: 0 }; this.makePuffs(); this.makeMarks(); this.makeFall(); this.makePlayer();
      this.slow = 0; this.frames = 0;
    }

    // Звёзды: случайные точки на небесной сфере, часть собрана в полосу Млечного Пути, яркие редки.
    makeStars() {
      const R = Shashki.rng(77), pos = [], col = [], size = [], pole = new THREE.Vector3(0.62, 0.55, 0.56).normalize(), v = new THREE.Vector3();
      while (size.length < 3600) {
        const z = R() * 2 - 1, a = R() * Math.PI * 2, q = Math.sqrt(1 - z * z); v.set(q * Math.cos(a), z, q * Math.sin(a));
        if (v.y < 0.015) continue;
        const band = Math.exp(-((v.dot(pole) / 0.16) ** 2)), milky = size.length > 2200;
        if (milky && R() > band) continue;
        const m = Math.pow(R(), milky ? 9 : 5), warm = R(), haze = Math.min(1, v.y / 0.22), k = (milky ? 0.24 : 0.46) + 1.1 * m;
        v.multiplyScalar(1400); pos.push(v.x, v.y, v.z);
        col.push(k * haze * (warm < 0.25 ? 0.78 : 1), k * haze * 0.93, k * haze * (warm > 0.8 ? 0.72 : 1)); size.push(1.6 + 2.5 * m);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('size', new THREE.Float32BufferAttribute(size, 1));
      this.starU = { ratio: { value: 1 }, t: { value: 0 } };
      this.stars = new THREE.Points(g, new THREE.ShaderMaterial({
        uniforms: this.starU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        vertexShader: 'attribute vec3 color;attribute float size;uniform float ratio,t;varying vec3 c;void main(){c=color*(.86+.14*sin(t*(1.5+size)+position.x));gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=size*ratio;}',
        fragmentShader: 'varying vec3 c;void main(){gl_FragColor=vec4(c*smoothstep(.5,.12,length(gl_PointCoord-.5)),1.);}'
      }));
      this.stars.frustumCulled = false; this.stars.renderOrder = -4; this.scene.add(this.stars);
    }

    makeSky() {
      this.skyU = {
        top: { value: new THREE.Color() }, low: { value: new THREE.Color() }, sunC: { value: new THREE.Color() },
        sun: { value: new THREE.Vector3() }, cloud: { value: 0 }, night: { value: 0 }, t: { value: 0 }
      };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.skyU, side: THREE.BackSide, depthWrite: false, fog: false,
        vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
        fragmentShader: `varying vec3 d;uniform vec3 top,low,sunC,sun;uniform float cloud,night,t;
          float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
          float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
          float fb(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n(p);p=p*2.03+7.;a*=.5;}return s;}
          void main(){vec3 v=normalize(d);float y=max(v.y,0.);
            vec3 c=mix(low,top,1.-exp(-y*4.2));
            float s=max(dot(v,sun),0.);
            c+=sunC*((night>.5?smoothstep(.99955,.9997,s)*1.1*step(cloud,.8):pow(s,900.)*9.)+pow(s,14.)*(night>.5?.05:.16))*(1.05-cloud);
            if(v.y>.01){vec2 p=v.xz/(v.y+.16)*1.5+t*.004;
              float f=smoothstep(.62-cloud*.34,.92-cloud*.2,fb(p));
              vec3 cc=mix(low*1.12+sunC*.12*(1.-night),top*1.3,smoothstep(.45,.95,fb(p*1.1+3.))*.55);
              c=mix(c,cc,f*.85*smoothstep(.01,.2,v.y));
            }
            gl_FragColor=vec4(c,1.);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`
      });
      this.sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 20), mat);
      this.sky.frustumCulled = false; this.sky.renderOrder = -5;
      this.scene.add(this.sky); this.makeStars();
      this.envScene = new THREE.Scene();
      this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 20), mat));
      this.envGround = new THREE.Mesh(new THREE.CircleGeometry(49, 24).rotateX(-Math.PI / 2).translate(0, -2, 0), new THREE.MeshBasicMaterial());
      this.envScene.add(this.envGround);
      // Далёкие холмы двумя слоями
      this.hills = [0, 1].map(k => {
        const R = Shashki.rng(k + 3), N = 120, p = [], rad = 1300 - k * 180, amp = 95 - k * 40, ph = [R() * 6, R() * 6, R() * 6];
        for (let i = 0; i <= N; i++) {
          const a = i / N * Math.PI * 2, H = amp * (0.55 + 0.25 * Math.sin(a * 5 + ph[0]) + 0.16 * Math.sin(a * 11 + ph[1]) + 0.08 * Math.sin(a * 23 + ph[2]));
          p.push(Math.sin(a) * rad, -30, Math.cos(a) * rad, Math.sin(a) * rad, H, Math.cos(a) * rad);
        }
        const g = new THREE.BufferGeometry(), ix = [];
        g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        for (let i = 0; i < N; i++) ix.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
        g.setIndex(ix);
        const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ fog: false, side: THREE.DoubleSide }));
        m.frustumCulled = false; m.renderOrder = -4 + k; this.scene.add(m); return m;
      });
    }

    makeLights() {
      this.hemi = new THREE.HemisphereLight(0xffffff, 0x777777, 1);
      this.sun = new THREE.DirectionalLight(0xffffff, 3);
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(2048, 2048);
      Object.assign(this.sun.shadow.camera, { left: -32, right: 32, top: 60, bottom: -30, near: 1, far: 260 });
      this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.05;
      this.beam = new THREE.SpotLight(0xfff1d8, 0, 160, 0.4, 0.85, 1.05);
      this.beam.position.set(0, 1.5, 1.5);
      this.scene.add(this.hemi, this.sun, this.sun.target, this.beam, this.beam.target);
    }

    // Светящиеся точки: фары, фонари, искры — один вызов отрисовки на всё.
    makeGlow() {
      const N = this.glowMax = 700, g = new THREE.BufferGeometry();
      for (const [k, n] of [['position', 3], ['tint', 3], ['size', 1]]) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(N * n), n).setUsage(THREE.DynamicDrawUsage));
      this.glowU = { map: { value: this.glowTex }, scale: { value: 500 }, fade: { value: 0.004 } };
      this.glow = new THREE.Points(g, new THREE.ShaderMaterial({
        uniforms: this.glowU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        vertexShader: 'attribute vec3 tint;attribute float size;uniform float scale,fade;varying vec3 c;void main(){vec4 m=modelViewMatrix*vec4(position,1.);c=tint*exp(m.z*fade);gl_Position=projectionMatrix*m;gl_PointSize=clamp(size*scale/-m.z,1.5,240.);}',
        fragmentShader: 'uniform sampler2D map;varying vec3 c;void main(){float a=texture2D(map,gl_PointCoord).r;gl_FragColor=vec4(c*(a*a*1.5+a*.25),1.);}'
      }));
      this.glow.frustumCulled = false; this.scene.add(this.glow); this.glowN = 0;
    }
    addGlow(x, y, z, r, g, b, size) {
      if (this.glowN >= this.glowMax) return;
      const A = this.glow.geometry.attributes, i = this.glowN++;
      A.position.setXYZ(i, x, y, z); A.tint.setXYZ(i, r, g, b); A.size.setX(i, size);
    }

    // Пятна света и отражения огней на мокрой дороге.
    makeDecals() {
      this.decalMax = 420;
      const m = new THREE.MeshBasicMaterial({ map: this.glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
      this.decals = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), m, this.decalMax);
      this.decals.setColorAt(0, new THREE.Color(0));
      this.decals.frustumCulled = false; this.decals.renderOrder = 2; this.scene.add(this.decals);
      this.decalN = 0; this.M = new THREE.Matrix4(); this.C = new THREE.Color();
    }
    addDecal(x, z, w, l, r, g, b) {
      if (this.decalN >= this.decalMax) return;
      const f = Math.exp(z * this.glowU.fade.value);
      this.M.makeScale(w, 1, l).setPosition(x, 0.035, z);
      this.decals.setMatrixAt(this.decalN, this.M);
      this.decals.setColorAt(this.decalN++, this.C.setRGB(r * f, g * f, b * f));
    }

    // Брызги, снежная пыль, дым и искры.
    makePuffs() {
      const N = 700, g = new THREE.BufferGeometry();
      for (const [k, n] of [['position', 3], ['tint', 4], ['size', 1]]) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(N * n), n).setUsage(THREE.DynamicDrawUsage));
      this.puffs = Array.from({ length: N }, () => ({ life: 0 })); this.puffI = 0; this.sparks = [];
      this.puffMesh = new THREE.Points(g, new THREE.ShaderMaterial({
        uniforms: { map: this.glowU.map, scale: this.glowU.scale }, transparent: true, depthWrite: false,
        vertexShader: 'attribute vec4 tint;attribute float size;uniform float scale;varying vec4 c;void main(){vec4 m=modelViewMatrix*vec4(position,1.);c=tint;gl_Position=projectionMatrix*m;gl_PointSize=clamp(size*scale/-m.z,0.,260.);}',
        fragmentShader: 'uniform sampler2D map;varying vec4 c;void main(){gl_FragColor=vec4(c.rgb,c.a*texture2D(map,gl_PointCoord).r);if(gl_FragColor.a<.004)discard;}'
      }));
      this.puffMesh.frustumCulled = false; this.puffMesh.renderOrder = 3; this.scene.add(this.puffMesh);
    }
    // Чёрные следы резины: лента четырёхугольников, самые старые стираются.
    makeMarks() {
      const N = 900;
      this.marks = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ blending: THREE.MultiplyBlending, transparent: true, depthWrite: false, fog: false, toneMapped: false }), N);
      this.marks.setColorAt(0, new THREE.Color(1, 1, 1)); this.marks.frustumCulled = false; this.marks.renderOrder = 1; this.scene.add(this.marks); this.clearMarks();
    }
    clearMarks() { this.marks.count = 0; this.markI = 0; this.lastMark = [null, null]; }
    // Продолжает след колеса i до точки (x, s); dark от 0 до 1
    mark(i, x, s, dark) {
      const p = this.lastMark[i];
      if (dark < 0.06) { this.lastMark[i] = null; return; }
      if (!p) { this.lastMark[i] = { x, s }; return; }
      const dx = x - p.x, ds = s - p.s, l = Math.hypot(dx, ds);
      if (l < 0.35) return;
      if (l < 6) {
        const n = this.markI++ % this.marks.instanceMatrix.count, k = 1 - 0.72 * dark;
        this.M.makeRotationY(-Math.atan2(dx, ds)); this.M.scale(this.V.set(0.23, 1, l * 1.01)); this.M.setPosition((x + p.x) / 2, 0.02, -(s + p.s) / 2);
        this.marks.setMatrixAt(n, this.M); this.marks.setColorAt(n, this.C.setRGB(k, k, k)); this.marks.count = Math.min(this.markI, this.marks.instanceMatrix.count);
        this.marks.instanceMatrix.needsUpdate = this.marks.instanceColor.needsUpdate = true;
      }
      this.lastMark[i] = { x, s };
    }
    puff(x, s, y, vx, vs, vy, size, life, alpha, shade) {
      Object.assign(this.puffs[this.puffI++ % this.puffs.length], { x, s, y, vx, vs, vy, size, life, full: life, alpha, shade });
    }
    spark(x, s, y, vs, n) {
      for (let i = 0; i < n; i++) this.sparks.push({ x, s, y, vx: (Math.random() - 0.5) * 7, vs: vs * (0.5 + Math.random() * 0.45), vy: 1 + Math.random() * 4, life: 0.25 + Math.random() * 0.4 });
      if (this.sparks.length > 140) this.sparks.splice(0, this.sparks.length - 140);
    }

    // Дождь и снег считаются в шейдере: коробка частиц вокруг камеры.
    makeFall() {
      const make = (N, streak) => {
        const g = new THREE.BufferGeometry(), p = [], e = [], R = Shashki.rng(5);
        for (let i = 0; i < N; i++) { const a = [R(), R(), R()]; p.push(...a); e.push(0); if (streak) { p.push(...a); e.push(1); } }
        g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('end', new THREE.Float32BufferAttribute(e, 1));
        const u = { off: { value: new THREE.Vector3() }, vel: { value: new THREE.Vector3() }, col: { value: new THREE.Color() }, box: { value: new THREE.Vector3(44, 20, 60) }, scale: this.glowU.scale, gain: { value: 1 } };
        const m = new THREE.ShaderMaterial({
          uniforms: u, transparent: true, depthWrite: false,
          vertexShader: `attribute float end;uniform vec3 off,vel,box;uniform float scale;varying float a;
            void main(){vec3 p=mod(position*box+off,box)-vec3(box.x*.5,2.,box.z-4.);p+=vel*end*.022;
            ${streak ? '' : 'p.x+=sin(position.y*40.+off.y*.6)*.4;'}
            vec4 m=viewMatrix*vec4(p+vec3(cameraPosition.x,0.,cameraPosition.z),1.);
            a=${streak ? '(1.-end)*.5+.12' : '.95'}*smoothstep(0.,3.,-m.z)*smoothstep(58.,30.,-m.z);
            gl_Position=projectionMatrix*m;gl_PointSize=clamp(.11*scale/-m.z,1.,14.);}`,
          fragmentShader: `uniform vec3 col;uniform float gain;varying float a;void main(){float k=a*gain;${streak ? 'k*=.55;' : 'k*=smoothstep(.5,.15,length(gl_PointCoord-.5));'}gl_FragColor=vec4(col,k);}`
        });
        const o = streak ? new THREE.LineSegments(g, m) : new THREE.Points(g, m);
        o.frustumCulled = false; o.renderOrder = 4; o.visible = false; this.scene.add(o); return o;
      };
      this.rain = make(5200, true); this.snow = make(5200, false); this.air = make(420, true); this.air.material.uniforms.box.value.set(22, 7, 60);
    }

    paint(color) {
      return this.paints[color] || (this.paints[color] = new THREE.MeshStandardMaterial({ color, metalness: 0.35, roughness: 0.32, vertexColors: true }));
    }
    mats() {
      return this._m || (this._m = {
        glass: new THREE.MeshStandardMaterial({ color: 0x0b1014, metalness: 0.6, roughness: 0.08 }),
        trim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1 }),
        headOn: new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.9, 2.6) }), headOff: new THREE.MeshStandardMaterial({ color: 0xdfe6ea, roughness: 0.1, metalness: 0.5 }),
        tailOn: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 0.012, 0.01) }), tailOff: new THREE.MeshStandardMaterial({ color: 0x8c0d0f, roughness: 0.25 }),
        tailStop: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.05, 0.03) })
      });
    }
    buildCar(type, color) {
      const G = carGeo(type), M = this.mats(), g = new THREE.Group();
      const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; g.add(m); return m; };
      g.userData = { body: add(G.paint, this.paint(color)), glass: add(G.glass, M.glass), trim: add(G.trim, M.trim), head: add(G.head, M.headOff), tail: add(G.tail, M.tailOff) };
      g.userData.head.castShadow = g.userData.tail.castShadow = false;
      g.userData.trim.receiveShadow = true;
      return g;
    }

    makePlayer() { this.hero = new THREE.Group(); this.scene.add(this.hero); this.heroes = {}; this.setHero('hnx'); }

    setHero(car) {
      const now = this.heroes[car] || (this.heroes[car] = this.buildHero(car));
      this.hero.clear(); this.hero.add(now.group);
      this.heroBody = now.body; this.heroWheels = now.wheels; this.heroT = TYPES[car]; this.heroR = CARS[car].r; this.heroLamps = now.lamps;
    }

    buildHero(car) {
      const group = new THREE.Group(), info = ShashkiCars[car], body = this.buildCar(car, info.color), S = CARS[car], T = TYPES[car], half = T.l / 2;
      body.userData.body.material = info.matte
        ? new THREE.MeshStandardMaterial({ color: info.color, metalness: 0.35, roughness: 0.62, vertexColors: true })
        : new THREE.MeshPhysicalMaterial({ color: info.color, metalness: 0.25, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.06, vertexColors: true });
      const plate = (map, w, h, y, z, tilt, back) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map, transparent: true, metalness: 0.1, roughness: 0.35 }));
        m.rotation.order = 'YXZ'; m.position.set(0, y, z); m.rotation.set(-tilt, back ? 0 : Math.PI, 0); body.add(m);
      };
      // Наклон таблички берётся из профиля кузова в этой точке
      const seat = (a, b, k) => ({ z: -(a[0] + (b[0] - a[0]) * k), y: a[1] + (b[1] - a[1]) * k, tilt: Math.atan2(Math.abs(a[0] - b[0]), Math.abs(b[1] - a[1])) });
      const badge = badgeTexture(info);
      if (S.marks) {
        const [f, r, n] = S.marks;
        plate(badge, f[3] * 1.25, f[3], f[1], -f[0] - 0.02, f[2], false); plate(badge, r[3] * 1.25, r[3], r[1], -r[0] + 0.016, r[2], true);
        plate(nameTexture(info.name), 0.5, 0.094, n[1], -n[0] + 0.016, n[2], true);
      } else {
        const P = S.top, nose = seat(P[1], P[2], 0.45), rear = seat(P[P.length - 2], P[P.length - 3], 0.62);
        plate(badge, 0.2, 0.16, nose.y, nose.z - 0.02, nose.tilt, false);
        plate(badge, 0.17, 0.136, rear.y, rear.z + 0.02, rear.tilt, true);
        plate(nameTexture(info.name), 0.52, 0.0975, S.tail - 0.115, half + 0.012, 0, true);
      }
      group.add(body);
      if (S.model) {
        // Подъёмные фары: днём спрятаны в капоте, ночью и в дождь подняты
        const G = modelGeo('popup'), lamps = new THREE.Group(), M = this.mats(), wheels = [];
        for (const [g, m] of [[G.paint, body.userData.body.material], [G.trim, M.trim], [G.head, M.headOn]]) lamps.add(new THREE.Mesh(g, m));
        body.add(lamps);
        S.wheels.forEach((z, k) => {
          const geo = modelGeo(k ? 'wheelR' : 'wheelF').trim, flip = geo.clone().rotateY(Math.PI);
          for (const x of [-1, 1]) {
            const w = new THREE.Mesh(x > 0 ? geo : flip, M.trim); w.castShadow = true; w.rotation.order = 'YXZ';
            w.position.set(x * S.track[k], S.radii[k], -z); w.userData.front = !k; group.add(w); wheels.push(w);
          }
        });
        return { group, body, wheels, lamps };
      }
      const parts = [[new THREE.CylinderGeometry(S.r, S.r, 0.25, 26).rotateZ(Math.PI / 2), 0x111214], [new THREE.CylinderGeometry(S.r * 0.7, S.r * 0.7, 0.2, 20).rotateZ(Math.PI / 2), 0x1b1d1f]];
      for (let i = 0; i < S.rim; i++) parts.push([new THREE.BoxGeometry(0.27, S.shell ? 0.052 : S.rim > 6 ? 0.045 : 0.07, S.r * 1.36).rotateX(i * Math.PI / S.rim), S.rimColor || 0xc9ced2]);
      const geo = merge(parts), wheels = [];
      for (const z of S.wheels) for (const x of [-1, 1]) {
        const w = new THREE.Mesh(geo, this.mats().trim); w.castShadow = true; w.rotation.order = 'YXZ';
        w.position.set(x * (T.w / 2 - 0.14), S.r, -z); w.userData.front = z > 0; group.add(w); wheels.push(w);
      }
      return { group, body, wheels };
    }

    // Собирает дорогу и обочины под выбранные режим, погоду и время суток.
    setScene(road, weather, time) {
      const key = road.barrier + weather + time;
      if (key === this.key) return;
      this.key = key; this.weather = weather; this.night = time === 'night'; this.road = road;
      const L = this.look = LOOK[weather + '-' + time], col = c => new THREE.Color(c);
      const U = this.skyU;
      U.top.value.set(L.top); U.low.value.set(L.low); U.sunC.value.set(L.sun); U.cloud.value = L.cloud; U.night.value = this.night ? 1 : 0;
      U.sun.value.set(...(this.night ? [0.42, 0.4, -0.8] : [-0.55, 0.52, -0.5])).normalize();
      this.scene.fog = new THREE.Fog(L.low, L.near, L.far);
      this.renderer.toneMappingExposure = this.night ? 1.35 : 0.95;
      this.sun.color.set(L.sun); this.sun.intensity = L.sunI;
      this.sun.castShadow = weather === 'clear' && !this.lowEnd;
      this.hemi.color.set(L.low).lerp(col(0xffffff), 0.35); this.hemi.groundColor.set(L.ground).multiplyScalar(0.6); this.hemi.intensity = L.hemi;
      this.beam.intensity = this.night ? 420 : 0; this.beam.visible = this.night;
      this.glowU.fade.value = weather === 'clear' ? 0.0022 : 0.006;
      this.hills.forEach((h, k) => { h.visible = weather === 'clear'; h.material.color.set(L.low).lerp(col(this.night ? 0x060a14 : 0x4d6f7d), 0.35 + k * 0.25); });
      this.envGround.material.color.set(weather === 'snow' ? L.ground : 0x4a4d4e).multiplyScalar(this.night ? 0.12 : 0.6);
      if (this.env) this.env.dispose();
      this.env = this.pmrem.fromScene(this.envScene, 0, 0.1, 100);
      this.scene.environment = this.env.texture;
      this.stars.visible = this.night && weather === 'clear';
      this.rain.visible = weather === 'rain'; this.snow.visible = weather === 'snow';
      const fall = weather === 'rain' ? this.rain : this.snow;
      fall.material.uniforms.col.value.set(weather === 'rain' ? (this.night ? 0x7e90a8 : 0xc7d3da) : (this.night ? 0xa9b8cc : 0xffffff));
      this.buildRoad(road, weather);
    }

    buildRoad(road, weather) {
      if (this.land) { this.scene.remove(this.land); this.land.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } }); }
      const land = this.land = new THREE.Group(), snow = weather === 'snow', wet = weather === 'rain', LEN = PERIOD * 2, L = this.look;
      const std = o => new THREE.MeshStandardMaterial(Object.assign({ roughness: 0.9, envMapIntensity: L.env }, o));
      const put = (g, m, shadow) => { const o = new THREE.Mesh(g, m); o.receiveShadow = true; o.castShadow = !!shadow; o.frustumCulled = false; land.add(o); return o; };
      const strip = (w, x, y) => new THREE.PlaneGeometry(w, LEN).rotateX(-Math.PI / 2).translate(x, y, -LEN / 2);

      const x0 = road.railLeft - 0.6, x1 = road.railRight + 0.6;
      const rt = roadTexture(road, weather, x0, x1); rt.wrapT = THREE.RepeatWrapping; rt.repeat.set(1, LEN / 12);
      put(strip(x1 - x0, (x0 + x1) / 2, 0), std({ map: rt, roughness: wet ? 0.2 : snow ? 0.38 : 0.88, metalness: wet ? 0.12 : 0 }));

      const gt = canvas(256, 256, (c, w) => {
        const R = Shashki.rng(11); c.fillStyle = '#d8d8d8'; c.fillRect(0, 0, w, w);
        for (let i = 0; i < 5200; i++) { const v = snow ? 215 + R() * 40 : 120 + R() * 135; c.fillStyle = `rgba(${v},${v},${v},.3)`; c.fillRect(R() * w, R() * w, 1 + R() * 5, 1 + R() * 9); }
      });
      gt.wrapS = gt.wrapT = THREE.RepeatWrapping; gt.repeat.set(60, LEN / 10);
      put(new THREE.PlaneGeometry(900, LEN).rotateX(-Math.PI / 2).translate(0, -0.12, -LEN / 2), std({ map: gt, color: L.ground, roughness: 1 }));
      const verge = snow ? 0xdfe8ee : 0x8b8573;
      for (const [x, w] of [[x1 + 1.2, 2.6], [x0 - 1.2, 2.6]]) put(strip(w, x, -0.05), std({ color: verge, roughness: 1 }));

      // Металлический отбойник по краям
      const beam = [[0, 0.46], [0.07, 0.5], [0.07, 0.56], [0.02, 0.61], [0.07, 0.66], [0.07, 0.72], [0, 0.77]];
      const rail = (x, dir) => {
        const p = [], ix = [];
        beam.forEach(([d, y]) => p.push(x - d * dir, y, 0, x - d * dir, y, -LEN));
        for (let i = 0; i < beam.length - 1; i++) { const a = i * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix);
        const q = g.toNonIndexed(); q.computeVertexNormals();
        put(q, std({ color: 0xb9c0c4, metalness: 0.65, roughness: 0.42, side: THREE.DoubleSide }), true);
      };
      rail(road.railRight + 0.06, 1); rail(road.railLeft - 0.06, -1);

      const inst = (g, m, list, shadow) => {
        const o = new THREE.InstancedMesh(g, m, list.length), d = new THREE.Object3D();
        list.forEach((e, i) => {
          d.position.set(e.x, e.y || 0, e.z); d.rotation.set(0, e.r || 0, 0); d.scale.set(e.k || 1, (e.k || 1) * (e.t || 1), e.k || 1); d.updateMatrix(); o.setMatrixAt(i, d.matrix);
          if (e.c !== undefined) o.setColorAt(i, new THREE.Color(e.c));
        });
        o.frustumCulled = false; o.castShadow = !!shadow; land.add(o); return o;
      };
      const every = (step, f) => { const a = []; for (let z = 0; z < LEN; z += step) a.push(...[].concat(f(-z, Math.round(z % PERIOD)))); return a; };
      inst(new THREE.BoxGeometry(0.1, 0.8, 0.14).translate(0, 0.36, 0), std({ color: 0x8d9498, metalness: 0.5, roughness: 0.5 }), every(4, z => [{ x: road.railRight + 0.14, z }, { x: road.railLeft - 0.14, z }]));

      if (road.barrier) {
        const s = new THREE.Shape([[-0.3, 0], [-0.3, 0.1], [-0.15, 0.32], [-0.09, 0.95], [0.09, 0.95], [0.15, 0.32], [0.3, 0.1], [0.3, 0]].map(p => new THREE.Vector2(...p)));
        const g = new THREE.ExtrudeGeometry(s, { depth: 3.94, bevelEnabled: false }).translate(-road.median / 2, 0, -3.94);
        inst(g, std({ color: snow ? 0xd4dbdf : 0xb4b3ac, roughness: 0.85 }), every(4, z => ({ x: 0, z })), true);
        if (snow) inst(new THREE.BoxGeometry(0.24, 0.1, 3.94).translate(-road.median / 2, 0.98, -1.97), std({ color: 0xffffff }), every(4, z => ({ x: 0, z })));
        inst(new THREE.BoxGeometry(0.03, 0.1, 0.12), new THREE.MeshBasicMaterial({ color: this.night ? 0xffa52e : 0xd87a1c }), every(12, z => ({ x: -road.median / 2 + 0.13, y: 0.72, z })));
      }

      // Фонари
      const pole = merge([[new THREE.CylinderGeometry(0.07, 0.12, 9.5, 8).translate(0, 4.75, 0)], [new THREE.BoxGeometry(2.6, 0.09, 0.09).translate(-1.25, 9.45, 0)], [new THREE.BoxGeometry(0.8, 0.1, 0.28).translate(-2.6, 9.4, 0)]]);
      this.lamps = every(50, z => [{ x: x1 + 0.7, z, r: 0 }, { x: x0 - 0.7, z: z - 25, r: Math.PI }]);
      inst(pole, std({ color: 0x7f878c, metalness: 0.6, roughness: 0.45 }), this.lamps, true);

      // Деревья, кусты и трава из Blender (nature.js), одинаковые в каждом отрезке, поэтому стык не виден
      const R = Shashki.rng(21), pines = [], birches = [], bushes = [], grass = [], twin = (list, e) => list.push(e, Object.assign({}, e, { z: e.z - PERIOD }));
      const tone = (v, warm = 0) => new THREE.Color(v * (1 + warm), v, v * (1 - warm));
      for (let i = 0; i < 270; i++) {
        const right = R() < 0.55, off = 6.5 + Math.pow(R(), 1.6) * 95, kind = R(), near = off < 11;
        const list = kind < 0.45 && !near ? pines : kind < 0.72 && !near ? birches : bushes;
        twin(list, { x: right ? x1 + off : x0 - off, z: -R() * PERIOD, r: R() * 6.3, k: list === bushes ? 0.7 + R() * 1.1 : 0.62 + R() * 0.62, t: 0.9 + R() * 0.25, c: tone(0.85 + R() * 0.4, (R() - 0.4) * 0.22) });
      }
      // Трава гуще у дороги и растёт пятнами
      for (let i = 0; i < (this.lowEnd ? 2600 : 6200); i++) {
        const right = R() < 0.55, off = 2.3 + Math.pow(R(), 1.7) * 34, z = -R() * PERIOD, patch = Math.sin(z * 0.11 + off * 0.35) + Math.sin(z * 0.043 + (right ? 2 : 5));
        if (patch < -0.7 && R() < 0.8) continue;
        const k = (snow ? 0.45 : 0.62) + R() * 0.55 + Math.min(0.4, off * 0.02);
        twin(grass, { x: right ? x1 + off : x0 - off, z, y: -0.08, r: R() * 6.3, k, t: 0.75 + R() * 0.6, c: tone(0.8 + R() * 0.5, R() * 0.28) });
      }
      const plant = (name, list, sway, shadow) => {
        const m = std({ map: this.leafTex(), alphaTest: 0.38, side: THREE.DoubleSide, vertexColors: true, roughness: 0.95 });
        m.map = m.map.clone(); m.map.needsUpdate = true;
        m.onBeforeCompile = q => {
          q.uniforms.wind = this.wind;
          q.vertexShader = 'uniform float wind;\n' + q.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
            {vec3 o=vec3(instanceMatrix[3]);float a=wind*1.7+o.x*.35+o.z*.21;transformed.xz+=vec2(sin(a)+.4*sin(a*2.7),.6*cos(a*1.3))*${sway.toFixed(3)}*max(0.,position.y);}`);
          // Листва освещается по общей форме кроны, а не по каждой карточке; зимой её прикрывает снег
          q.fragmentShader = q.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;')
            .replace('#include <color_fragment>', `#include <color_fragment>\n${snow ? `diffuseColor.rgb*=vec3(${name === 'birch' ? '.42,.36,.36' : name === 'grass' ? '.75' : '.6,.62,.66'});diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.91,.96),${name === 'grass' ? '.55' : '.42'}*smoothstep(-.25,.7,normalize(vNormal).y+.35));` : ''}`);
        };
        m.customProgramCacheKey = () => name + snow;
        const o = inst(this.plantGeo(name), m, list, shadow); if (name === 'grass') this.grass = o;
      };
      plant('spruce', pines, 0.004, true); plant('birch', birches, 0.009, true); plant('bush', bushes, 0.02, true); plant('grass', grass, 0.09, false);

      // Электронное табло над дорогой
      const steel = std({ color: 0x737c82, metalness: 0.6, roughness: 0.45 }), wide = x1 + 0.6 - (road.barrier ? -road.median / 2 : x0 - 0.6), cx = x1 + 0.6 - wide / 2;
      const text = { clear: this.night ? ['НОЧЬ. ВКЛЮЧИ ФАРЫ'] : ['ДЕРЖИ ДИСТАНЦИЮ'], rain: ['ДОЖДЬ', 'СКОЛЬЗКАЯ ДОРОГА'], snow: ['СНЕГ', 'НА ДОРОГЕ ГОЛОЛЁД'] }[weather];
      const board = new THREE.MeshBasicMaterial({ map: boardTexture(text), toneMapped: false });
      for (const z of [-430, -430 - PERIOD]) {
        for (const x of [cx - wide / 2, cx + wide / 2]) put(box(0.32, 7.6, 0.32, x, 3.8, z), steel, true);
        put(box(wide, 0.3, 0.4, cx, 7.4, z), steel, true); put(box(wide, 0.18, 0.3, cx, 6.3, z), steel, true);
        put(box(9.4, 2.6, 0.3, 7.2, 6.9, z + 0.1), std({ color: 0x15181a }), true);
        put(new THREE.PlaneGeometry(9, 2.25).translate(7.2, 6.9, z + 0.27), board).receiveShadow = false;
      }
      this.scene.add(land);
    }

    leafTex() {
      if (!this.leaves) {
        const t = this.leaves = new THREE.Texture(), img = new Image();
        t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
        img.onload = () => { t.image = img; t.needsUpdate = true; this.key = ''; if (this.road) this.setScene(this.road, this.weather, this.night ? 'night' : 'day'); };
        img.src = window.ShashkiNature.map;
      }
      return this.leaves;
    }
    plantGeo(name) {
      const D = window.ShashkiNature[name], g = new THREE.BufferGeometry(), f = (k, a, n) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, n));
      f('position', D.p, 3); f('normal', D.n, 3); f('uv', D.t, 2); f('color', D.c.flatMap(v => [v, v, v]), 3); return g;
    }

    vehicle(c) {
      let m = this.meshes.get(c.id);
      if (!m) {
        const color = c.type === 'bus' ? [0xe9b92e, 0x2d6fae, 0xe8eaea][c.color % 3] : PAINTS[c.color % PAINTS.length];
        const list = this.pool[c.type] || (this.pool[c.type] = []);
        m = list.pop() || this.buildCar(c.type, color);
        m.userData.body.material = this.paint(color);
        m.visible = true; if (!m.parent) this.scene.add(m);
        m.userData.type = c.type; this.meshes.set(c.id, m);
      }
      return m;
    }

    clearCars() { this.clearMarks(); for (const [id, m] of this.meshes) { m.visible = false; this.pool[m.userData.type].push(m); } this.meshes.clear(); }

    resize(w, h) {
      this.w = w; this.h = h;
      this.renderer.setPixelRatio(this.ratio); this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
    }

    // alpha — доля шага симуляции между двумя состояниями, чтобы движение было гладким на любом мониторе.
    render(world, p, alpha, dt, opt = {}) {
      const M = this.mats(), night = this.night, wet = this.weather === 'rain', snow = this.weather === 'snow', lights = night || wet || snow;
      const ps = mix(p.ps, p.s, alpha), px = mix(p.px, p.x, alpha), yaw = mix(p.pyaw, p.yaw, alpha), v = p.vs, t = world.time;
      this.glowN = this.decalN = 0;
      this.land.position.z = BEHIND + ((ps % PERIOD) + PERIOD) % PERIOD;

      // Игрок
      const H = this.hero;
      this.pitch = mix(this.pitch || 0, clamp(this.cam.aim * 0.036, -0.05, 0.05), Math.min(1, dt * 4));
      this.roll = mix(this.roll || 0, clamp(p.steer * 0.045 * Math.min(1, v / 20), -0.05, 0.05), Math.min(1, dt * 7));
      H.position.set(px, 0, 0); H.rotation.y = -yaw * (p.wrecked ? 1 : 1.15);
      this.heroBody.rotation.set(this.pitch, 0, this.roll);
      this.spinA = (this.spinA || 0) - v * dt / this.heroR; this.spinB = (this.spinB || 0) - (v + p.wheel) * dt / this.heroR;
      for (const w of this.heroWheels) { w.rotation.x = w.userData.front && p.car.drive === 'rear' ? this.spinA : this.spinB; w.rotation.y = w.userData.front ? -clamp(p.steer * 0.34 - yaw * 0.6, -0.5, 0.5) : 0; }
      const stop = p.input.brake > 0.1 || p.wrecked;
      if (this.heroLamps) this.heroLamps.visible = lights;
      this.heroBody.userData.head.material = lights ? M.headOn : M.headOff;
      this.heroBody.userData.tail.material = stop ? M.tailStop : lights ? M.tailOn : M.tailOff;
      const cs = Math.cos(yaw), sn = Math.sin(yaw), local = (lx, lz) => [px + lx * cs - lz * sn, lx * sn + lz * cs];
      for (const x of [-0.62, 0.62]) {
        const [gx, gz] = local(x, this.heroT.l / 2 + 0.03);
        if (lights || stop) this.addGlow(gx, 0.78, gz, stop ? 1.3 : 0.55, 0.06, 0.04, stop ? 1.5 : 0.8);
        if (lights && (wet || snow)) this.addDecal(gx, gz + 1.6, 0.7, 5, (stop ? 0.5 : 0.2) * (wet ? 1 : 0.4) * (night ? 1 : 0.35), 0.01, 0.01);
      }
      if (night) {
        this.beam.position.set(px, 1.3, -1.4); this.beam.target.position.set(px + sn * 40, 0, -40 * cs);
        this.addDecal(px + sn * 9, -11, 5.5, 17, 0.2, 0.18, 0.14);
      }

      // Остальные машины
      const seen = new Set(), blinkOn = t % 0.8 < 0.42;
      for (const c of world.cars) {
        const z = -(mix(c.ps, c.s, alpha) - ps), x = mix(c.px, c.x, alpha);
        if (z < -this.look.far || z > 40) continue;
        seen.add(c.id);
        const m = this.vehicle(c), T = TYPES[c.type], U = m.userData, own = c.dir > 0;
        m.position.set(x, 0, z);
        m.rotation.y = (own ? 0 : Math.PI) - clamp((c.x - c.px) * 120 / Math.max(c.v, 4), -0.35, 0.35) * (own ? 1 : -1);
        const braking = c.a < -1.6;
        U.head.material = lights ? M.headOn : M.headOff;
        U.tail.material = braking ? M.tailStop : lights ? M.tailOn : M.tailOff;
        const half = T.l / 2, lx = T.w / 2 - 0.35, back = z + (own ? half : -half), front = z - (own ? half : -half);
        const ty = c.type === 'truck' ? 0.86 : c.type === 'bus' ? 1.15 : c.type === 'van' ? 1.05 : 0.88, hy = c.type === 'truck' || c.type === 'bus' ? 0.9 : 0.72;
        for (const q of [-lx, lx]) {
          if (own && (lights || braking)) {
            this.addGlow(x + q, ty, back + 0.12, braking ? 1.2 : 0.6, 0.05, 0.03, braking ? 1.5 : 1.0);
            if (wet || snow) this.addDecal(x + q, back + 2.6, 0.8, 7, (braking ? 0.55 : 0.26) * (wet ? 1 : 0.35) * (night ? 1 : 0.35), 0.012, 0.01);
          }
          if (!own && (lights || c.honk > 0)) {
            const f = c.honk > 0 && t % 0.3 < 0.15 ? 2 : 1;
            this.addGlow(x + q, hy, front + 0.15, 1.15 * f, 1.05 * f, 0.85 * f, (night ? 2.6 : 1.3) * f);
            if (wet) { const n = night ? 1 : 0.4; this.addDecal(x + q, front + 4, 0.9, 10, 0.4 * n, 0.37 * n, 0.3 * n); }
          }
        }
        if (night) this.addDecal(x, own ? front - 8 : front + 8, 4.6, 14, 0.13, 0.12, 0.095);
        if (c.blink && blinkOn || c.hurt > 0 && blinkOn && own)
          for (const q of c.hurt > 0 ? [-1, 1] : [c.blink]) { this.addGlow(x + q * (T.w / 2 - 0.12), ty, back + 0.12, 1.5, 0.62, 0.05, 1.4); this.addGlow(x + q * (T.w / 2 - 0.12), hy, front - 0.1, 1.5, 0.62, 0.05, 1.1); }
        if ((wet || snow) && z < 5 && z > -130 && Math.random() < dt * (T.l > 8 ? 34 : 13))
          this.puff(x + (Math.random() - 0.5) * T.w, c.s - c.dir * half, 0.3, (Math.random() - 0.5) * 1.5, c.v * c.dir * 0.55, 0.8, T.l > 8 ? 1.7 : 1.1, 0.8, wet ? 0.16 : 0.24, snow ? 1 : 0.75);
      }
      for (const [id, m] of this.meshes) if (!seen.has(id)) { m.visible = false; this.pool[m.userData.type].push(m); this.meshes.delete(id); }

      if (night) for (const l of this.lamps) {
        const z = l.z + this.land.position.z, s = l.r ? 1 : -1;
        if (z > 12 || z < -this.look.far) continue;
        this.addGlow(l.x + s * 2.6, 9.3, z, 1.25, 0.88, 0.45, 3.2);
        this.addDecal(l.x + s * 4.4, z, 15, 25, 0.24, 0.165, 0.08);
        if (wet) this.addDecal(l.x + s * 3, z + 6, 1.6, 16, 0.3, 0.21, 0.1);
      }

      // Брызги и дым из-под колёс игрока
      const skid = !p.wrecked && (p.slip > (wet || snow ? 3.2 : 2.6) || p.spin && snow) || p.input.brake > 0.5 && v > 12;
      if (v > 6) for (const x of [-0.75, 0.75]) {
        const rate = snow ? 26 : wet ? 26 : skid ? 24 : 0;
        if (Math.random() < dt * rate * (skid ? 1.8 : 1)) this.puff(px + x, ps - 1.8, 0.2, (Math.random() - 0.5) * 2 + p.vx * 0.3, v * 0.72, 0.9, skid ? 1.3 : 0.75, 0.7, (snow ? 0.36 : wet ? 0.2 : 0.3) * (skid ? 1.4 : 1), snow ? 1 : 0.8);
      }
      // Жжёная резина: белый дым из-под ведущих колёс и чёрные следы
      const dryRoad = !wet && !snow, spun = p.wrecked && p.why === 'spin' && v > 2, burn = spun ? 0.9 : clamp(p.wheel / 5, 0, 1), sinY = Math.sin(yaw), cosY = Math.cos(yaw);
      this.smoke = (this.smoke || 0) + (dryRoad ? burn * (p.car.power > 400 ? 130 : 70) * dt : 0);
      const wheelAt = k => { const x = k * 0.78, a = -1.34; return [px + x * cosY + a * sinY, ps + a * cosY - x * sinY]; };
      while (this.smoke > 1) {
        this.smoke--; const [x, s] = wheelAt(Math.random() < 0.5 ? -1 : 1), big = 0.8 + Math.random() * 0.7;
        this.puff(x + (Math.random() - 0.5) * 0.3, s - 0.2, 0.18, (Math.random() - 0.5) * 2.6 + p.vx * 0.2, v * 0.42 - 1.5 * burn, 0.7 + Math.random() * 0.8, big * (0.9 + burn), 1.3 + Math.random() * 1.1, 0.24 + 0.24 * burn, 0.97);
      }
      const locked = p.input.brake > 0.5 && v > 9 && !p.held ? 0.55 : 0, slide = clamp((p.slip - 5) / 6, 0, 0.8);
      const dark = dryRoad && !opt.menu ? Math.max(burn, locked, slide) : 0;
      [-1, 1].forEach((k, i) => this.mark(i, ...wheelAt(k), dark));
      this.marks.position.z = ps;
      if (p.scrape > 0.5 && v > 4) this.spark(px + p.side * 0.95, ps + (Math.random() - 0.5) * 3, 0.5, v, 2);
      if (p.wrecked && Math.random() < dt * 28) this.puff(px + (Math.random() - 0.5), ps + 1.6, 0.9, 0, v, 1.8, 1.5, 1.8, 0.45, 0.16);
      this.updatePuffs(ps, dt, night);

      this.hemi.intensity = this.look.hemi * (opt.menu && night ? 4 : 1);   // ночью в меню машину надо разглядеть
      this.follow(p, px, yaw, v, dt, opt);
      this.sky.position.copy(this.camera.position); this.hills.forEach(h => h.position.set(this.camera.position.x, 0, this.camera.position.z));
      this.skyU.t.value = t; this.stars.position.copy(this.camera.position); this.starU.t.value = t; this.starU.ratio.value = this.ratio; this.wind.value = t;
      const sd = this.skyU.sun.value;
      this.sun.target.position.set(px, 0, -18); this.sun.position.copy(this.sun.target.position).addScaledVector(sd, 120);
      const fall = wet ? this.rain : snow ? this.snow : null;
      if (fall) {
        const u = fall.material.uniforms, down = wet ? 13 : 2.6, wind = wet ? 1.5 : 1.1;
        u.vel.value.set(wind, -down, v);
        const o = u.off.value, b = u.box.value;
        o.set((o.x + wind * dt) % b.x, ((o.y - down * dt) % b.y + b.y) % b.y, (o.z + v * dt) % b.z);
      }
      // Штрихи воздуха: видны только при сильном разгоне
      const push = this.calm || opt.menu ? 0 : clamp(this.cam.g, 0, 1.3) * clamp((v - 14) / 40, 0, 1);
      this.air.visible = push > 0.03;
      if (this.air.visible) {
        const u = this.air.material.uniforms, o = u.off.value;
        u.vel.value.set(0, 0, v * 2.6); u.gain.value = push * (night ? 0.3 : 0.6); u.col.value.set(night ? 0x9fb2cc : 0xffffff);
        o.z = (o.z + v * dt) % u.box.value.z;
      }
      const G = this.glow.geometry; G.setDrawRange(0, this.glowN);
      for (const k in G.attributes) G.attributes[k].needsUpdate = true;
      this.decals.count = this.decalN; this.decals.instanceMatrix.needsUpdate = true; this.decals.instanceColor.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
      this.adapt(dt);
    }

    updatePuffs(ps, dt, night) {
      const A = this.puffMesh.geometry.attributes, dim = night ? 0.28 : 1;
      this.puffs.forEach((q, i) => {
        if (q.life <= 0) { A.size.setX(i, 0); return; }
        q.life -= dt; q.x += q.vx * dt; q.s += q.vs * dt; q.y += q.vy * dt; q.vs *= 1 - 1.6 * dt;
        const k = Math.max(0, q.life / q.full), c = q.shade * dim;
        A.position.setXYZ(i, q.x, q.y, -(q.s - ps)); A.tint.setXYZW(i, c, c, c * 1.02, q.alpha * k); A.size.setX(i, q.size * (2.2 - k * 1.2));
      });
      for (const k in A) A[k].needsUpdate = true;
      this.sparks = this.sparks.filter(q => (q.life -= dt) > 0);
      for (const q of this.sparks) {
        q.vy -= 12 * dt; q.x += q.vx * dt; q.s += q.vs * dt; q.y = Math.max(0.03, q.y + q.vy * dt);
        this.addGlow(q.x, q.y, -(q.s - ps), 1.6, 0.85, 0.25, 0.28);
      }
    }

    calmCamera() { Object.assign(this.cam, { shake: 0, kick: 0, surge: 0, g: 0, aim: 0, hold: 0, cut: 0, t: 0 }); }

    follow(p, px, yaw, v, dt, opt) {
      const C = this.cam, cam = this.camera, k = Math.min(1, v / 65), tall = this.h > this.w;
      C.x = mix(C.x, px, Math.min(1, dt * 9));
      C.shake = Math.max(0, C.shake - dt * 1.8);
      // Перегрузка: чем сильнее машина разгоняется, тем дальше отстаёт камера, шире угол и заметнее дрожь
      // Пока передача переключается или бьёт отсечка, тяги нет, но камера держит прежнее отставание, чтобы не дёргаться
      const cut = p.input.gas > 0.1 && !p.input.brake && (p.shiftT > 0 || p.limit > 0 || !p.gear);
      C.cut = cut ? C.cut + dt : 0;
      C.hold = cut && C.cut < 0.8 ? 0.3 : Math.max(0, C.hold - dt);
      if (opt.menu || p.wrecked) C.aim = 0;
      else if (!C.hold || !p.input.gas || p.input.brake) C.aim = clamp(p.acc / 8, -1.1, 1.4);
      C.g += (C.aim - C.g) * (1 - Math.exp(-dt * (C.aim < -0.1 ? 4 : 2.2)));
      C.kick = Math.max(0, C.kick - dt * 1.1); C.surge += (C.kick - C.surge) * (1 - Math.exp(-dt * 5));
      const g = this.calm ? C.g * 0.25 : C.g, pull = Math.max(0, g) + C.surge * (this.calm ? 0 : 0.35);
      const amp = this.calm ? 0 : C.shake * C.shake * 0.3, hum = this.calm || opt.menu ? 0 : k * k * 0.004 + pull * k * 0.008;
      // Удар трясёт резко, а скорость и разгон только плавно покачивают
      C.t += dt;
      const jx = (Math.random() - 0.5) * amp + Math.sin(C.t * 17) * hum, jy = (Math.random() - 0.5) * amp + Math.sin(C.t * 23 + 1) * hum;
      let fov = 56 + k * 15 + (tall ? 14 : 0) + pull * 13 + Math.min(0, g) * 7;
      this.hero.visible = true;
      if (opt.menu) {
        // Заставка: камера медленно облетает машину
        const a = this.calm ? 0.5 : 2.5 - performance.now() / 7500;
        cam.position.set(px + Math.sin(a) * 7.6, 1.6, Math.cos(a) * 8);
        // Сдвиг, чтобы машина не пряталась за панелью меню
        if (tall) cam.lookAt(px, -3.6, 0); else cam.lookAt(px, this.h < 560 ? 0.2 : 0.72, 0);
        fov = tall ? 72 : 50;
      } else if (C.mode === 2) {
        this.hero.visible = false;
        cam.position.set(px + jx, 1.12 + jy + pull * 0.03, -0.9 + g * 0.12); cam.lookAt(px + Math.sin(yaw) * 30, 1.0 + g * 1.1, -31); fov += 4;
      } else {
        const far = C.mode === 1 ? 9.6 : 6.4, up = C.mode === 1 ? 3.9 : 2.35;
        cam.position.set(mix(px, C.x, 0.9) + jx, up + jy - pull * 0.28, far - k * 0.5 + pull * 1.15 + Math.min(0, g) * 0.9); cam.lookAt(mix(px, C.x, 0.45) + p.vx * 0.05, 1.05 + pull * 0.12, -9);
      }
      C.roll = mix(C.roll, this.calm || opt.menu ? 0 : -p.vx * 0.0028, Math.min(1, dt * 5));
      cam.rotateZ(C.roll);
      cam.fov = fov; cam.updateProjectionMatrix();
      this.glowU.scale.value = this.h * this.ratio / (2 * Math.tan(fov * Math.PI / 360));
    }

    // Если кадры идут медленно, снижаем разрешение, затем отключаем тени.
    adapt(dt) {
      if (dt <= 0 || dt > 0.2) return;
      this.slow += dt; this.frames++;
      if (this.frames < 90) return;
      const avg = this.slow / this.frames; this.slow = this.frames = 0;
      if (avg < 0.024 || document.hidden) return;
      if (this.ratio > 0.8) { this.ratio = Math.max(0.75, this.ratio * 0.8); this.resize(this.w, this.h); }
      else if (!this.lowEnd) { this.lowEnd = true; this.sun.castShadow = false; this.grass.count = this.grass.count >> 1; }
    }
  }
  window.ShashkiView = View;
})();
