// Картинка: сцена, машины, погода, свет, камера. Читает состояние World и ничего в нём не меняет.
(function () {
  const { TYPES, clamp, turnOf } = Shashki;
  const Scenery = window.ShashkiScenery, { PERIOD, BEHIND, canvas } = Scenery;
  const mix = (a, b, k) => a + (b - a) * k;

  // low — цвет горизонта и дымки, high — цвет неба над головой, sunI и hemi — сила солнца и рассеянного света
  const LOOK = {
    'clear-day': { low: 0xb4d3e4, high: [0.03, 0.115, 0.36], sun: 0xfff0d6, sunI: 3.6, hemi: 0.9, ground: 0x6f8f45, near: 160, far: 640, env: 1 },
    'rain-day': { low: 0x8f9ba2, high: [0.3, 0.33, 0.36], sun: 0xd5e0e6, sunI: 0, hemi: 1.7, ground: 0x4f6440, near: 20, far: 380, env: 1 },
    'snow-day': { low: 0xcfd8df, high: [0.6, 0.65, 0.7], sun: 0xfff1de, sunI: 2.3, hemi: 0.75, ground: 0xe9f0f5, near: 20, far: 340, env: 0.9 },
    'clear-night': { low: 0x18233c, high: [0.0022, 0.0042, 0.013], sun: 0x9db8ff, sunI: 0.8, hemi: 0.9, ground: 0x2c3d2a, near: 70, far: 560, env: 1.6 },
    'rain-night': { low: 0x141c28, high: [0.006, 0.009, 0.015], sun: 0x8fa6c8, sunI: 0, hemi: 1.1, ground: 0x223024, near: 20, far: 380, env: 1.5 },
    'snow-night': { low: 0x29354a, high: [0.02, 0.028, 0.045], sun: 0xa9bfe8, sunI: 0.8, hemi: 0.75, ground: 0x9fb0c6, near: 15, far: 340, env: 1.2 }
  };
  const PAINTS = [0xf2f3f1, 0xd9dcdd, 0x9ba1a6, 0x3b4046, 0x15171a, 0x7d1a1c, 0x173a6b, 0x2f6d8c, 0x8a7a5c, 0x1f4a37, 0xb9bec2, 0xeeeeea];

  // ——— Машины ———
  // Кузова игроков собраны кузницей tools/cars и лежат в body-*.js, колёса и машины потока — модели из Blender (hnx.js, models.js). Здесь места колёс и табличек в метрах: x вбок, a вперёд, y вверх
  const CARS = {
    hnx: { r: 0.3, wheels: [1.3, -1.23], radii: [0.3, 0.314], track: [0.755, 0.765], front: { y: 0.578, h: 0.085 }, back: { y: 0.86, h: 0.075 }, name: { y: 0.737, h: 0.094 } },
    mga: { r: 0.327, wheels: [1.352, -1.377], radii: [0.327, 0.327], track: [0.7835, 0.7735], front: { y: 0.575, h: 0.215 }, back: { y: 0.93, h: 0.1 }, name: { y: 0.74, h: 0.055, x: -0.5 } },
    fgt: { r: 0.347, wheels: [1.448, -1.272], radii: [0.3455, 0.3485], track: [0.809, 0.8165], front: { y: 0.695, h: 0.16 }, back: { y: 0.84, h: 0.17 }, name: { y: 0.665, h: 0.075 } },
    ldp: { r: 0.293, wheels: [1.34, -1.152], radii: [0.293, 0.293], track: [0.705, 0.69], front: { y: 0.645, h: 0.095 }, back: { y: 0.945, h: 0.075 }, name: { y: 0.68, h: 0.055, x: -0.47 } },
    bmx: { r: 0.37, wheels: [1.589, -1.383], radii: [0.37, 0.374], track: [0.8495, 0.844], front: { y: 1.062, h: 0.075 }, back: { y: 1.02, h: 0.09 }, name: { y: 0.84, h: 0.058, x: -0.53 } },
    e34: { r: 0.324, wheels: [1.515, -1.246], radii: [0.324, 0.324], track: [0.735, 0.7475], front: { y: 0.79, h: 0.05 }, back: { y: 0.93, h: 0.07 }, name: { y: 0.92, h: 0.045, x: -0.5 } },
    e36: { r: 0.3135, wheels: [1.4565, -1.2435], radii: [0.3135, 0.3135], track: [0.704, 0.7105], front: { y: 0.745, h: 0.05 }, back: { y: 0.94, h: 0.07 }, name: { y: 0.94, h: 0.045, x: -0.45 } },
    mgw: { r: 0.327, wheels: [1.535, -1.265], radii: [0.327, 0.327], track: [0.769, 0.7645], front: { y: 0.68, h: 0.1 }, back: { y: 0.9, h: 0.075 }, name: { y: 0.88, h: 0.045, x: -0.5 } },
    tlc: { r: 0.401, wheels: [1.565, -1.285], radii: [0.401, 0.401], track: [0.82, 0.8175], front: { y: 0.965, h: 0.1 }, back: { y: 1.24, h: 0.09 }, name: { y: 0.82, h: 0.055, x: -0.56 } },
    xiu: { r: 0.3595, wheels: [1.56, -1.44], radii: [0.3595, 0.358], track: [0.836, 0.8245], front: { y: 0.52, h: 0.075 }, back: { y: 0.69, h: 0.01 }, name: { y: 0.8, h: 0.045, x: -0.5 } },
    m90: { r: 0.35, wheels: [1.6035, -1.3785], radii: [0.35, 0.354], track: [0.8125, 0.797], front: { y: 0.835, h: 0.075 }, back: { y: 0.985, h: 0.085 }, name: { y: 0.77, h: 0.045, x: -0.5 } },
    p91: { r: 0.343, wheels: [1.2595, -1.1905], radii: [0.343, 0.364], track: [0.7915, 0.8], front: { y: 0.615, h: 0.075 }, back: { y: 0.8, h: 0.05 }, name: { y: 0.672, h: 0.045 } },
    f8s: { r: 0.35, wheels: [1.345, -1.375], radii: [0.35, 0.364], track: [0.836, 0.8225], front: { y: 0.535, h: 0.07 }, back: { y: 0.87, h: 0.055 }, name: { y: 0.55, h: 0.05 } },
    m60: { r: 0.343, wheels: [1.5955, -1.2935], radii: [0.343, 0.341], track: [0.79, 0.783], front: { y: 0.785, h: 0.07 }, back: { y: 0.96, h: 0.08 }, name: { y: 0.77, h: 0.045, x: -0.47 } },
    byu: { r: 0.352, wheels: [1.5, -1.4], radii: [0.352, 0.362], track: [0.835, 0.815], front: { y: 0.5, h: 0.055 }, back: { y: 0.88, h: 0.05 }, name: { y: 0.685, h: 0.045 } },
    ek9: { r: 0.306, wheels: [1.315, -1.305], radii: [0.306, 0.306], track: [0.75, 0.745], front: { y: 0.617, h: 0.062 }, back: { y: 0.875, h: 0.06 }, name: { y: 0.62, h: 0.05, x: -0.4 } }
  };
  const SKIN = { black: 0x0b0c0d, trim: 0x17191b, dark: 0x1c1f22, stripe: 0x0e1012, chrome: 0x90979d, amber: 0xd9730f, plate: 0xe9ebea, lens: 0xe6ecef, brake: 0x4a4c4f, red: 0xa8130f,
    gap: 0x020202, gloss: 0x07080a, carbon: 0x101114, silver: 0x8d9398, lampin: 0x2a2d31, tailoff: 0x6a0b0c, amberin: 0x8a4508, fog: 0xd8dee2, red_: 0xa8130f, tri: 0x2a4a9a, yellow: 0xe0b000, bronze: 0x8c6239, wood: 0x4a2410,
    liner: 0x8f8b84, carpet: 0x141517, door: 0x1b1c1f, door2: 0x26282b, dash: 0x1a1b1e, dash2: 0x232529, leather: 0x141517, seat: 0x222427, seat2: 0x2c2f33 };
  // Обивка: seat — кресла, seat2 — вставки в них и в дверях, liner — потолок
  const TRIM = {
    hnx: { seat: 0x17181a, seat2: 0x202124, door2: 0x202124, liner: 0x3a3a3c }, mga: { seat: 0x18191b, seat2: 0x7a1512, door2: 0x222326, liner: 0x3a3b3d }, fgt: { seat: 0x18191b, seat2: 0x35383c, door2: 0x35383c, liner: 0x4a4b4d },
    ldp: { seat: 0x3f444a, seat2: 0x555c64, door2: 0x4a5057, dash: 0x26282c, dash2: 0x34373c, liner: 0xa9a7a0 }, bmx: { seat: 0x8c4a26, seat2: 0x7a3f20, door2: 0x7a3f20 }, e34: { seat: 0x3c3f42, seat2: 0x4b4f53, door2: 0x44484c, liner: 0xa09c92 },
    e36: { seat: 0x1d1e20, seat2: 0x34373b, door2: 0x2a2c2f, liner: 0x9a968d }, mgw: { seat: 0x77624a, seat2: 0x6a563f, door2: 0x6a563f, dash2: 0x3a3128, liner: 0xaaa394 }, tlc: { seat: 0xa08c70, seat2: 0x937f64, door2: 0x937f64, dash2: 0x5a4c3c, liner: 0xb4ab9a },
    xiu: { seat: 0x17181a, seat2: 0xc79a10, door2: 0x222326, liner: 0x2c2d2f }, m90: { seat: 0x7d4a2a, seat2: 0x6d3f23, door2: 0x6d3f23, liner: 0x55534f }, p91: { seat: 0x6e1a18, seat2: 0x5d1513, door2: 0x5d1513, liner: 0x3c3c3d },
    f8s: { seat: 0x9a5a2c, seat2: 0x844a22, door2: 0x844a22, liner: 0x2e2e30 }, m60: { seat: 0x8a7a66, seat2: 0x7b6c59, door2: 0x7b6c59, liner: 0xa39c8f },
    byu: { seat: 0x1b1c22, seat2: 0x4a3fb0, door2: 0x2a2840, liner: 0x26272b }, ek9: { seat: 0x8c1216, seat2: 0x6d0e11, door2: 0x7d1013, liner: 0x8d8a84 }
  };
  const GROUPS = { paint: 'paint', glass: 'glass', head: 'head', tail: 'tail', chrome: 'chrome' }, geoCache = {};
  const INSIDE = 'liner carpet door door2 dash dash2 leather seat seat2 wood'.split(' ');
  const HERO = { ...GROUPS, lens: 'lens', red_glass: 'red', orange: 'orange', mirror: 'mirror', gloss: 'gloss', carbon: 'gloss', silver: 'silver', plate: 'gloss' }; for (const k of INSIDE) HERO[k] = 'cabin';
  const bodies = () => window.ShashkiBodies || (window.ShashkiBodies = {}), waits = {};
  const TWIN = { m9s: 'm90' }, twin = car => TWIN[car] || car;   // та же модель под другим именем: кузов, салон и колёса общие
  for (const k in TWIN) CARS[k] = CARS[TWIN[k]];
  CARS.m9s = { ...CARS.m90, name: { ...CARS.m90.name, x: -0.42 } };   // имя длиннее, сдвигаем от скруглённого края
  // Подробный кузов лежит в отдельном файле и грузится, когда машину выбрали
  function need(car) {
    if (TWIN[car]) return need(TWIN[car]).then(() => { bodies()[car] = bodies()[TWIN[car]]; });
    return waits[car] || (waits[car] = bodies()[car] ? Promise.resolve() : new Promise((ok, no) => {
      const s = document.createElement('script'); s.src = `body-${car}.js`; s.onload = ok; s.onerror = () => { delete waits[car]; s.remove(); no(new Error(s.src)); }; document.head.append(s);
    }));
  }
  // Кузов игрока: в файле правая половина (parts), вещи без пары (solo), руль (steer) и подъёмные фары (popup)
  function bodyGeo(car, part) {
    car = twin(car);
    const key = car + '*' + part; if (geoCache[key]) return geoCache[key];
    const D = { ...bodies()[car][part] }; if (D.red) { D.red_glass = D.red; delete D.red; }
    return geoCache[key] = Scenery.split(D, 4000, { ...SKIN, ...TRIM[car] }, m => HERO[m] || 'trim', part === 'parts' || part === 'popup', true);
  }
  // name — ключ модели, part — body, popup, wheelF или wheelR
  function modelGeo(name, part) {
    name = twin(name);
    const key = name + part, of = m => part.startsWith('wheel') ? 'trim' : GROUPS[m] || 'trim';
    const own = bodies()[name] && bodies()[name][part];   // колёса, собранные кузницей вместе с кузовом
    return geoCache[key] || (geoCache[key] = own ? Scenery.split(own, 4000, SKIN, of, false, true) : name === 'hnx' ? Scenery.split(window.ShashkiHNX[part], 5000, SKIN, of) : Scenery.split(window.ShashkiModels[name][part], 4000, SKIN, of));
  }
  // Точка кузова на оси машины на высоте y: насколько далеко вперёд (или назад) выступает поверхность
  function edgeAt(name, x, y, back) {
    let best = back ? 9 : -9;
    for (const g of [...Object.values(bodyGeo(name, 'parts')), ...Object.values(bodyGeo(name, 'solo'))]) {
      const p = g.attributes.position.array, I = g.index.array;
      for (let i = 0; i < I.length; i += 3) {
        const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3, ax = p[a] - x, ay = p[a + 1] - y, bx = p[b] - x, by = p[b + 1] - y, cx = p[c] - x, cy = p[c + 1] - y;
        const d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay); if (Math.abs(d) < 1e-9) continue;
        const u = (bx * cy - cx * by) / d, v = (cx * ay - ax * cy) / d, w = 1 - u - v; if (u < 0 || v < 0 || w < 0) continue;
        const f = -(p[a + 2] * u + p[b + 2] * v + p[c + 2] * w); best = back ? Math.min(best, f) : Math.max(best, f);
      }
    }
    return best;
  }

  // Где у модели светятся фары (или фонари): точки по ширине лампы на правой стороне, share — доля света.
  // Верхний стоп-сигнал и отражатели в бампере лежат далеко по высоте от самой лампы и не считаются, у P91 — и ходовые огни внизу
  const lampCache = {};
  function lampsOf(name, back) {
    const key = name + back; if (lampCache[key]) return lampCache[key];
    const g = (bodies()[name] ? bodyGeo(name, name === 'hnx' && !back ? 'popup' : 'parts') : modelGeo(name, 'body'))[back ? 'tail' : 'head'], p = g.attributes.position.array, I = g.index.array, all = [];
    for (let i = 0; i < I.length; i += 3) {
      const [a, b, c] = [I[i] * 3, I[i + 1] * 3, I[i + 2] * 3], x = (p[a] + p[b] + p[c]) / 3; if (x < 0) continue;
      const s = Math.abs((p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (p[b + 1] - p[a + 1])) / 2;   // площадь, видная прямо сзади или спереди
      if (s > 1e-7 && !(name === 'p91' && !back && p[a + 1] < 0.55)) all.push({ x, y: (p[a + 1] + p[b + 1] + p[c + 1]) / 3, z: (p[a + 2] + p[b + 2] + p[c + 2]) / 3, s });
    }
    const sum = l => l.reduce((q, e) => q + e.s, 0), total = sum(all); all.sort((a, b) => a.y - b.y);
    let half = 0, mid = 0; for (const e of all) if ((half += e.s) >= total / 2) { mid = e.y; break; }
    const near = all.filter(e => Math.abs(e.y - mid) < 0.2), bins = {}, full = sum(near);
    for (const e of near) (bins[Math.floor(e.x / 0.2)] || (bins[Math.floor(e.x / 0.2)] = [])).push(e);
    const spot = l => { const s = sum(l), m = k => l.reduce((q, e) => q + e[k] * e.s, 0) / s; return { x: m('x'), y: m('y'), z: m('z'), share: s / full }; };
    const list = Object.values(bins).map(spot).filter(e => e.share > 0.05), outer = near.filter(e => e.x > 0.35);
    return lampCache[key] = { list, one: spot(outer.length ? outer : near) };   // one — середина лампы целиком
  }

  // ——— Текстуры ———
  // Шильдик и название модели: те же контуры, что и в меню
  const badgeTexture = info => canvas(400, 320, c => {
    const g = c.createLinearGradient(0, 0, 0, 80); g.addColorStop(0, '#fbfcfd'); g.addColorStop(0.5, '#a9b1b8'); g.addColorStop(1, '#e8ecef');
    c.scale(4, 4); c.lineWidth = info.rim || 6; c.lineJoin = 'round';
    const frame = new Path2D(info.frame); c.fillStyle = info.field || '#14171a'; c.fill(frame); c.strokeStyle = g; c.stroke(frame);
    if (info.line) { c.lineWidth = 1.7; c.strokeStyle = '#eef2f6'; c.stroke(new Path2D(info.line)); }
    c.fillStyle = info.ink || (info.line ? '#fff' : g); c.fill(new Path2D(info.sign));
    if (info.line) { c.lineWidth = 1.3; c.strokeStyle = '#fff'; c.stroke(new Path2D(info.sign)); }
    if (info.shade) { c.fillStyle = 'rgba(74,84,94,.75)'; c.fill(new Path2D(info.shade)); }
  });
  const nameTexture = (text, light) => canvas(512, 96, (c, w, h) => {
    c.fillStyle = light ? '#22272c' : '#e9edf0'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '800 88px "Sofia Sans Condensed", "Arial Narrow", sans-serif';
    c.fillText(text.split('').join('\u2009'), w / 2, h / 2 + 4, w - 10);
  });

  const dress = (list, mat) => { for (const m of list) m.material = mat; };
  const radial = () => canvas(64, 64, (c, w) => {
    const g = c.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    g.addColorStop(0, '#fff'); g.addColorStop(0.35, '#777'); g.addColorStop(1, '#000');
    c.fillStyle = g; c.fillRect(0, 0, w, w);
  });

  // ——— Сцена ———
  class View {
    constructor(el) {
      this.renderer = new THREE.WebGLRenderer({ canvas: el, antialias: false, powerPreference: 'high-performance' });
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.gfx = 'mid'; this.cut = 1; this.ratio = 1;
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(62, 1, 0.2, 2200);
      this.cam = { x: 5, mode: 0, roll: 0 }; this.calmCamera();
      this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.pmrem = new THREE.PMREMGenerator(this.renderer);
      this.glowTex = radial();
      this.meshes = new Map(); this.spare = []; this.pool = {}; this.paints = {};
      this.wind = { value: 0 }; this.roadShift = { value: 0 }; Scenery.makeSky(this); this.makeStars(); this.makeLights(); this.makeGlow(); this.makeDecals(); this.makeUnder(); this.makeBeams(); this.V = new THREE.Vector3(); this.makePuffs(); this.makeMarks(); this.makeFall(); this.makePlayer();
      this.slow = 0; this.frames = 0;
    }

    // Качество: сколько точек рисовать, сколько проб у смаза, какой подробности тени. На телефоне точек меньше: экран мельче
    setGfx(name) {
      const phone = matchMedia('(pointer: coarse)').matches, G = { high: [phone ? 1.8e6 : 5.6e6, 12, 2048], mid: [phone ? 0.94e6 : 2.65e6, phone ? 7 : 9, 2048], low: [phone ? 0.7e6 : 1.5e6, 5, 1024] }[name] || null;
      if (!G || name === this.gfx && this.budget) return;
      this.gfx = name; [this.budget, this.taps] = G; this.cut = 1; this.slow = this.frames = 0; this.was = 0; this.settled = name === 'high';
      this.clouds.quality(...(name === 'low' ? [1024, 320, 32, 128] : phone && name === 'mid' ? [1536, 400, 40, 192] : [2048, 512, 48, 192])); this.lean = name === 'low'; this.key = ''; if (this.blur) { this.blur.dispose(); this.blur = null; }
      const S = this.sun.shadow; if (S.mapSize.x !== G[2]) { S.mapSize.set(G[2], G[2]); if (S.map) { S.map.dispose(); S.map = null; } }
      if (this.w) this.resize(this.w, this.h);
    }

    // Всё, что понадобится в заезде, готовим заранее: иначе новая машина в потоке или первый дым останавливают кадр на десятую секунды
    warm() {
      if (!this.pool.sedan) for (const type in window.ShashkiModels) {
        const D = window.ShashkiModels[type]; if (!D.axles) continue;
        const list = this.pool[type] = [];
        for (let i = 0; i < 6; i++) { const m = this.buildCar(type, PAINTS[i % PAINTS.length]); m.visible = false; m.userData.type = type; this.scene.add(m); list.push(m); }
        for (const [part] of D.axles) this.wheelSet(type, part);
      }
      const M = this.mats(), box = new THREE.BoxGeometry(0.01, 0.01, 0.01), extra = new THREE.Group(), shown = [this.air, this.rain, this.snow].map(o => [o, o.visible]);
      const tinted = box.clone(); tinted.setAttribute('color', new THREE.BufferAttribute(new Float32Array(72).fill(1), 3));
      for (const m of [M.gloss, M.silver, M.cabin]) { const o = new THREE.Mesh(tinted, m); o.receiveShadow = m === M.cabin; o.frustumCulled = false; extra.add(o); }
      for (const m of [M.clear, M.lens, M.mirror, M.glass, M.chrome, M.headOn, M.headOff, M.tailOn, M.tailOff, M.tailStop, this.paint(PAINTS[0]), M.trim]) for (const s of [false, true]) { const o = new THREE.Mesh(m === M.trim ? tinted : box, m); o.castShadow = o.receiveShadow = s; o.frustumCulled = false; extra.add(o); }
      extra.position.set(0, 1, -5); this.scene.add(extra); this.air.visible = true;
      const wheels = Object.values(this.rolling || {}); for (const s of wheels) { s.begin(); s.put(0, 0.4, -6, 0, 0, 60, false); s.end(); }
      this.camera.position.set(0, 2, 6); this.camera.lookAt(0, 1, -9); this.camera.updateMatrixWorld();
      this.draw(0.01, 30, 0, null, []); this.blur.warm(this.weather === 'rain' ? ['echo', 'wet'] : this.weather === 'clear' && !this.night ? ['rays', 'sun', 'dry'] : ['dry']);
      this.scene.remove(extra); box.dispose(); tinted.dispose(); shown.forEach(([o, v]) => { o.visible = v; }); for (const s of wheels) { s.begin(); s.end(); }
    }

    draw(time, v, vx, hero, cars) {
      this.blur = this.blur || new ShashkiBlur(this.renderer, this.taps);
      const wet = this.weather === 'rain', R = this.road, z = this.land.position.z;
      this.blur.render(this.scene, this.camera, time, v, vx, hero, cars, wet
        ? { wet: Scenery.tex('wet', { data: true }), road: [R.railLeft - 0.5, R.railRight + 0.5, z, R.barrier ? 0 : -1.3], night: this.night ? 1 : 0, clock: this.wind.value }
        : this.weather === 'clear' && !this.night ? { sun: this.skyU.sun.value, glare: this.glare || (this.glare = new THREE.Color(1, 0.93, 0.8)) } : null);
    }

    wheelSet(type, part) {
      const sets = this.rolling || (this.rolling = {}), key = type + part;
      if (!sets[key]) { sets[key] = new window.ShashkiWheels(this.renderer, modelGeo(type, part ? 'wheelR' : 'wheelF').trim, this.mats().trim, 48, 128); this.scene.add(sets[key].group); }
      return sets[key];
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
      this.starU = { ratio: { value: 1 }, t: { value: 0 }, hillT: { value: null } };
      this.stars = new THREE.Points(g, new THREE.ShaderMaterial({
        uniforms: Object.assign(this.starU, this.clouds.out), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        vertexShader: `attribute vec3 color;attribute float size;uniform float ratio,t;uniform sampler2D hillT;varying vec3 c;${Scenery.SPHERE}${ShashkiClouds.GLSL}void main(){vec3 v=normalize(position);vec2 q=look(v);float e=(degrees(asin(v.y))+1.)/11.25;
          c=color*(.86+.14*sin(t*(1.5+size)+position.x))*smoothstep(.55,1.,cloud(v).a)*(e<1.?1.-texture2D(hillT,vec2(q.x,e)).a:1.);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=size*ratio;}`,
        fragmentShader: 'varying vec3 c;void main(){gl_FragColor=vec4(c*smoothstep(.5,.12,length(gl_PointCoord-.5)),1.);}'
      }));
      this.stars.frustumCulled = false; this.stars.renderOrder = -4; this.scene.add(this.stars);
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
      this.M.makeScale(w, 1, l).setPosition(x, this.weather === 'snow' ? 0.13 : 0.035, z);
      this.decals.setMatrixAt(this.decalN, this.M);
      this.decals.setColorAt(this.decalN++, this.C.setRGB(r * f, g * f, b * f));
    }

    // Свет на дороге: веер начинается у самой лампы и расходится туда, куда она смотрит
    makeBeams() {
      const map = canvas(64, 128, (c, w, h) => { const d = c.createImageData(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const l = 1 - (y + 0.5) / h, half = 0.1 + 0.38 * Math.pow(l, 0.75), q = clamp(1 - Math.abs((x + 0.5) / w - 0.5) / half, 0, 1), k = q * q * (3 - 2 * q) * Math.min(1, l * 9) * Math.pow(1 - l, 1.4), i = (y * w + x) * 4; d.data[i] = d.data[i + 1] = d.data[i + 2] = 255 * k; d.data[i + 3] = 255; } c.putImageData(d, 0, 0); });
      this.beams = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.5), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false }), 260);
      this.beams.setColorAt(0, new THREE.Color(0)); this.beams.frustumCulled = false; this.beams.renderOrder = 2; this.scene.add(this.beams); this.beamN = 0;
    }
    // turn — поворот вокруг вертикали, при нуле веер светит вперёд по дороге
    addBeam(x, z, turn, w, l, r, g, b) {
      if (this.beamN >= 260) return;
      const f = Math.exp(Math.min(0, z) * this.glowU.fade.value);
      this.M.makeScale(w, 1, l); this.R.makeRotationY(turn).multiply(this.M).setPosition(x, this.weather === 'snow' ? 0.135 : 0.04, z);
      this.beams.setMatrixAt(this.beamN, this.R); this.beams.setColorAt(this.beamN++, this.C.setRGB(r * f, g * f, b * f));
    }
    // Лампа светит в сторону (dx, dz): сбоку ореол слабеет, с обратной стороны его нет
    lampGlow(x, y, z, dx, dz, r, g, b, size) {
      const c = this.camera.position, ex = c.x - x, ez = c.z - z, k = clamp(((ex * dx + ez * dz) / (Math.hypot(ex, ez) || 1) + 0.12) / 0.75, 0, 1);
      if (k > 0.02) this.addGlow(x + dx * 0.07, y, z + dz * 0.07, r * k, g * k, b * k, size);
    }

    // Мягкая тень вплотную под машиной: она есть и в пасмурную погоду
    makeUnder() {
      const map = canvas(64, 128, (c, w, h) => { const d = c.createImageData(w, h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const f = (v, n, e) => clamp((Math.min(v, n - 1 - v) + 0.5) / n / e, 0, 1), s = q => q * q * (3 - 2 * q), k = s(f(x, w, 0.24)) * s(f(y, h, 0.14)), i = (y * w + x) * 4, v = 255 * (1 - 0.86 * k); d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; } c.putImageData(d, 0, 0); });
      this.under = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map, blending: THREE.MultiplyBlending, transparent: true, depthWrite: false, fog: false, toneMapped: false }), 90);
      this.under.frustumCulled = false; this.under.renderOrder = 1; this.scene.add(this.under); this.underN = 0; this.R = new THREE.Matrix4();
    }
    addUnder(x, z, yaw, T) {
      if (this.underN >= 90 || z < -160) return;
      this.M.makeScale(T.w * 1.22, 1, T.l * 1.1); this.R.makeRotationY(yaw).multiply(this.M).setPosition(x, this.weather === 'snow' ? 0.075 : 0.028, z); this.under.setMatrixAt(this.underN++, this.R);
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
        const u = { off: { value: new THREE.Vector3() }, vel: { value: new THREE.Vector3() }, col: { value: new THREE.Color() }, box: { value: new THREE.Vector3(44, 20, 60) }, scale: this.glowU.scale, gain: { value: 1 }, near: { value: 0 } };
        const m = new THREE.ShaderMaterial({
          uniforms: u, transparent: true, depthWrite: false,
          vertexShader: `attribute float end;uniform vec3 off,vel,box;uniform float scale,near;varying float a;
            void main(){vec3 p=mod(position*box+off,box)-vec3(box.x*.5,2.,box.z-4.);p+=vel*end*.022;
            ${streak ? '' : 'p.x+=sin(position.y*40.+off.y*.6)*.4;'}
            vec4 m=viewMatrix*vec4(p+vec3(cameraPosition.x,0.,cameraPosition.z),1.);
            a=${streak ? '(1.-end)*.5+.12' : '.95'}*smoothstep(near,near+3.,-m.z)*smoothstep(58.,30.,-m.z);
            gl_Position=projectionMatrix*m;gl_PointSize=clamp(.11*scale/-m.z,1.,14.);}`,
          fragmentShader: `uniform vec3 col;uniform float gain;varying float a;void main(){float k=a*gain;${streak ? 'k*=.55;' : 'k*=smoothstep(.5,.15,length(gl_PointCoord-.5));'}gl_FragColor=vec4(col,k);}`
        });
        const o = streak ? new THREE.LineSegments(g, m) : new THREE.Points(g, m);
        o.frustumCulled = false; o.renderOrder = 4; o.visible = false; this.scene.add(o); return o;
      };
      this.rain = make(5200, true); this.snow = make(5200, false); this.air = make(420, true); this.air.material.uniforms.box.value.set(22, 7, 60);
    }

    paint(color) {
      return this.paints[color] || (this.paints[color] = new THREE.MeshStandardMaterial({ color, metalness: 0.35, roughness: 0.32 }));
    }
    mats() {
      return this._m || (this._m = {
        glass: new THREE.MeshStandardMaterial({ color: 0x0b1014, metalness: 0.6, roughness: 0.08 }),
        trim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1 }),
        chrome: new THREE.MeshStandardMaterial({ color: 0xc4cacf, metalness: 1, roughness: 0.2 }),
        headOn: new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.9, 2.6) }), headOff: new THREE.MeshStandardMaterial({ color: 0xdfe6ea, roughness: 0.1, metalness: 0.5 }),
        tailOn: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 0.012, 0.01) }), tailOff: new THREE.MeshStandardMaterial({ color: 0x8c0d0f, roughness: 0.25 }),
        tailStop: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.05, 0.03) }),
        // Дальше — только для машин игроков. Стекло прозрачное: сквозь него виден салон, а сквозь колпак фары — линзы
        clear: new THREE.MeshPhysicalMaterial({ color: 0x0c1412, roughness: 0.03, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false, specularIntensity: 1, envMapIntensity: 1.6 }),
        lens: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.02, transparent: true, opacity: 0.12, depthWrite: false, envMapIntensity: 2.5 }),
        red: new THREE.MeshPhysicalMaterial({ color: 0x8a0508, roughness: 0.05, transparent: true, opacity: 0.5, depthWrite: false, envMapIntensity: 1.5 }),
        orange: new THREE.MeshPhysicalMaterial({ color: 0xd06a10, roughness: 0.05, transparent: true, opacity: 0.6, depthWrite: false, envMapIntensity: 1.5 }),
        gloss: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.16, metalness: 0.1 }),
        silver: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.85 }),
        mirror: new THREE.MeshStandardMaterial({ color: 0xb8c6d0, roughness: 0.04, metalness: 1 }),
        cabin: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, envMapIntensity: 1.5, emissive: 0x15171a })
      });
    }
    // Кузов из модели; у машин потока есть вторая, упрощённая, для дали
    buildCar(type, color) {
      const M = this.mats(), g = new THREE.Group(), set = { body: [], head: [], tail: [], lod: [] };

      for (const name of window.ShashkiModels[type + '_lo'] ? [type, type + '_lo'] : [type]) {
        const G = modelGeo(name, 'body'), part = new THREE.Group(), add = (k, mat) => { const m = new THREE.Mesh(G[k], mat); m.castShadow = k !== 'head' && k !== 'tail' && !name.endsWith('_lo'); m.receiveShadow = k === 'trim'; part.add(m); return m; };
        set.body.push(add('paint', this.paint(color))); add('glass', M.glass); add('trim', M.trim); if (G.chrome) add('chrome', M.chrome); set.head.push(add('head', M.headOff)); set.tail.push(add('tail', M.tailOff));
        set.lod.push(part); g.add(part);
      }
      g.userData = set;
      return g;
    }

    // Машина игрока: кузов с нишами и зазорами, прозрачные стёкла, салон, руль и живые приборы
    buildBody(car, color) {
      const M = this.mats(), g = new THREE.Group(), set = { body: [], head: [], tail: [] }, at = bodies()[car].at;
      const mat = { paint: this.paint(color), glass: M.clear.clone(), chrome: M.chrome, head: M.headOff, tail: M.tailOff, trim: M.trim, lens: M.lens, red: M.red, orange: M.orange, gloss: M.gloss, silver: M.silver, mirror: M.mirror, cabin: M.cabin };
      const lay = (part, to) => {
        for (const [k, geo] of Object.entries(bodyGeo(car, part))) {
          const m = new THREE.Mesh(geo, mat[k]), thin = 'glass lens red orange'.includes(k); m.castShadow = !thin && k !== 'head' && k !== 'tail' && k !== 'cabin'; m.receiveShadow = k === 'trim' || k === 'cabin'; if (thin) m.renderOrder = k === 'glass' ? 3 : 2; to.add(m);
          if (k === 'paint') set.body.push(m); else if (k === 'head' || k === 'tail') set[k].push(m);
        }
      };
      lay('parts', g); lay('solo', g); set.glass = mat.glass;
      const column = new THREE.Group(); set.steer = new THREE.Group(); lay('steer', set.steer); column.position.set(at.wheel[0], at.wheel[1], -at.wheel[2]); column.rotation.x = -at.tilt * Math.PI / 180; column.add(set.steer); g.add(column);
      const panel = (x, y, a, w, h, tilt, px, py) => { const c = document.createElement('canvas'); c.width = px; c.height = py; const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4; const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map })); m.position.set(x, y, -a); m.rotation.x = -tilt; g.add(m); return { c: c.getContext('2d'), map, w: px, h: py }; };
      set.dial = panel(at.dial[0], at.dial[1], at.dial[2] - 0.004, at.dialw, at.dialh, at.digital ? 0.1745 : 0, 640, Math.round(640 * at.dialh / at.dialw));
      if (at.screen) this.drawScreen(panel(at.screen[0], at.screen[1], at.screen[2] - 0.004, at.screen[3], at.screen[4], 0.14, 384, Math.round(384 * at.screen[4] / at.screen[3])));
      set.eye = at.eye; set.digital = at.digital; g.userData = set; return g;
    }
    // Приборы перед водителем: тахометр, спидометр, передача. У старых машин стрелки и белые цифры, у новых экран
    drawDial(set, p) {
      const { c, map, w, h } = set.dial, E = !!p.car.range, red = p.car.redline || 1, top = Math.ceil((p.car.tops ? p.car.tops[p.car.tops.length - 1] : 80) * 3.6 / 40) * 40 + 20, kmh = Math.abs(p.vs) * 3.6, hot = set.digital ? '#ff5a3c' : '#ff7a1a';
      const wrap = Math.PI * 2, from = 0.75 * Math.PI, sweep = 1.5 * Math.PI, r = h * 0.45;
      c.fillStyle = set.digital ? '#05070a' : '#0b0c0d'; c.fillRect(0, 0, w, h); c.textAlign = 'center'; c.textBaseline = 'middle';
      const gauge = (x, y, r, val, marks, label, redAt) => {
        c.lineWidth = r * 0.05; c.strokeStyle = set.digital ? '#26313c' : '#33373b'; c.beginPath(); c.arc(x, y, r, from, from + sweep); c.stroke();
        if (redAt < 1) { c.strokeStyle = '#d3201a'; c.beginPath(); c.arc(x, y, r, from + sweep * redAt, from + sweep); c.stroke(); }
        if (set.digital) { c.strokeStyle = hot; c.lineWidth = r * 0.1; c.beginPath(); c.arc(x, y, r * 0.93, from, from + sweep * Math.min(1, val)); c.stroke(); }
        c.fillStyle = c.strokeStyle = '#eef1f3'; c.lineWidth = r * 0.03; c.font = `600 ${r * 0.2}px "Arial Narrow", Arial, sans-serif`;
        marks.forEach((t, i) => { const a = from + sweep * i / (marks.length - 1), q = Math.cos(a), s = Math.sin(a); c.beginPath(); c.moveTo(x + q * r, y + s * r); c.lineTo(x + q * r * 0.88, y + s * r * 0.88); c.stroke(); c.fillText(t, x + q * r * 0.7, y + s * r * 0.7); });
        c.font = `500 ${r * 0.13}px Arial, sans-serif`; c.fillStyle = '#9aa3aa'; c.fillText(label, x, y - r * 0.3);
        const a = from + sweep * Math.max(0, Math.min(1.03, val)); c.strokeStyle = hot; c.lineWidth = r * 0.055; c.lineCap = 'round'; c.beginPath(); c.moveTo(x - Math.cos(a) * r * 0.12, y - Math.sin(a) * r * 0.12); c.lineTo(x + Math.cos(a) * r * 0.86, y + Math.sin(a) * r * 0.86); c.stroke(); c.lineCap = 'butt';
        c.fillStyle = '#1b1d20'; c.beginPath(); c.arc(x, y, r * 0.13, 0, wrap); c.fill();
      };
      const n = Math.ceil(red / 1000), gear = E ? 'D' : p.gear ? String(p.gear) : 'N', y = h * 0.54;
      if (w / h > 3.2) {   // узкий экран: только цифры и полоска
        c.fillStyle = '#eef1f3'; c.font = `700 ${h * 0.62}px Arial, sans-serif`; c.fillText(Math.round(kmh), w * 0.5, h * 0.44); c.font = `600 ${h * 0.3}px Arial, sans-serif`; c.fillText(gear, w * 0.14, h * 0.44); c.fillStyle = '#26313c'; c.fillRect(w * 0.08, h * 0.84, w * 0.84, h * 0.06); c.fillStyle = hot; c.fillRect(w * 0.08, h * 0.84, w * 0.84 * Math.min(1, kmh / top), h * 0.06);
      } else {
        const step = top > 600 ? 100 : top > 400 ? 60 : top > 260 ? 40 : 20, speed = []; for (let v = 0; v <= top; v += step) speed.push(String(v)); const max = (speed.length - 1) * step;
        gauge(w * 0.24, y, r, kmh / max, speed, 'км/ч', 1);
        if (E) gauge(w * 0.76, y, r, Math.max(0, Math.min(1, p.input.gas ? 0.25 + 0.7 * kmh / top : 0.12)), ['0', '25', '50', '75', '100'], 'кВт %', 1); else gauge(w * 0.76, y, r, p.rpm / (n * 1000), Array.from({ length: n + 1 }, (_, i) => String(i)), 'об/мин ×1000', red / (n * 1000) * 0.94);
        c.fillStyle = hot; c.font = `700 ${h * 0.26}px Arial, sans-serif`; c.fillText(gear, w * 0.5, h * 0.4); c.fillStyle = '#eef1f3'; c.font = `600 ${h * 0.15}px Arial, sans-serif`; c.fillText(Math.round(kmh), w * 0.5, h * 0.66);
      }
      map.needsUpdate = true;
    }
    // Средний экран: карта с маршрутом
    drawScreen({ c, map, w, h }) {
      c.fillStyle = '#0d141b'; c.fillRect(0, 0, w, h); c.strokeStyle = '#243442'; c.lineWidth = 3;
      for (let i = -4; i < 14; i++) { c.beginPath(); c.moveTo(i * w / 8, 0); c.lineTo(i * w / 8 + w * 0.2, h); c.stroke(); c.beginPath(); c.moveTo(0, i * h / 5); c.lineTo(w, i * h / 5 - h * 0.12); c.stroke(); }
      c.strokeStyle = '#3f9cff'; c.lineWidth = 8; c.lineJoin = 'round'; c.beginPath(); c.moveTo(w * 0.52, h); c.lineTo(w * 0.52, h * 0.55); c.lineTo(w * 0.66, h * 0.32); c.lineTo(w * 0.62, 0); c.stroke();
      c.fillStyle = '#fff'; c.beginPath(); c.moveTo(w * 0.52, h * 0.52); c.lineTo(w * 0.555, h * 0.68); c.lineTo(w * 0.52, h * 0.64); c.lineTo(w * 0.485, h * 0.68); c.fill();
      c.fillStyle = 'rgba(8,12,16,.85)'; c.fillRect(0, 0, w * 0.26, h); c.fillStyle = '#e8edf1'; c.textAlign = 'center'; c.font = `600 ${Math.min(h * 0.16, w * 0.07)}px Arial, sans-serif`; c.fillText('М-11', w * 0.13, h * 0.24); c.fillStyle = '#8fa0ae'; c.font = `500 ${Math.min(h * 0.11, w * 0.05)}px Arial, sans-serif`; c.fillText('прямо', w * 0.13, h * 0.42); c.fillText('12 км', w * 0.13, h * 0.58);
      map.needsUpdate = true;
    }

    makePlayer() { this.hero = new THREE.Group(); this.scene.add(this.hero); this.heroes = {}; this.heroBody = new THREE.Group(); this.heroBody.userData = { head: [], tail: [] }; this.heroWheels = []; }

    setHero(car, color) {
      this.want = [car, color]; this.heroT = TYPES[car]; this.heroR = CARS[car].r; this.heroS = CARS[car];
      if (!bodies()[car]) {   // файл ещё в пути: машина появится, как только придёт
        this.hero.clear(); this.heroBody = new THREE.Group(); this.heroBody.userData = { head: [], tail: [] }; this.hero.add(this.heroBody); this.heroWheels = []; this.heroLamps = null;
        const again = () => { if (this.want[0] === car) need(car).then(() => { if (this.want[0] === car) this.setHero(...this.want); }, () => setTimeout(again, 1500)); };
        return again();
      }
      this.fetchRest();
      const key = car + (color || ''), now = this.heroes[key] || (this.heroes[key] = this.buildHero(car, color));
      this.hero.clear(); this.hero.add(now.group);
      this.heroBody = now.body; this.heroWheels = now.wheels; this.heroT = TYPES[car]; this.heroR = CARS[car].r; this.heroLamps = now.lamps; this.heroS = CARS[car];
    }

    // Остальные кузова тихо догружаются, чтобы в меню машины менялись сразу. При экономии трафика — только по выбору
    fetchRest() {
      if (this.resting || navigator.connection && navigator.connection.saveData) return; this.resting = true;
      const list = Object.keys(CARS), next = () => { const car = list.find(k => !bodies()[k]); if (car) { list.splice(list.indexOf(car), 1); need(car).catch(() => {}).then(() => setTimeout(next, 250)); } };
      setTimeout(next, 2500);
    }

    buildHero(car, color) {
      const group = new THREE.Group(), info = color === undefined ? ShashkiCars[car] : { ...ShashkiCars[car], color }, body = this.buildBody(car, info.color), S = CARS[car];
      const skin = info.matte
        ? new THREE.MeshStandardMaterial({ color: info.color, metalness: 0.35, roughness: 0.62 })
        : new THREE.MeshPhysicalMaterial({ color: info.color, metalness: 0.25, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.06 });
      dress(body.userData.body, skin);
      // Таблички ложатся на кузов: место и наклон берутся с самой модели
      const plate = (map, w, q, back) => {
        const x = q.x || 0, d = q.h * 0.42, e = [-d, 0, d].flatMap(k => [-w * 0.3, w * 0.3].map(j => [k, edgeAt(car, x + j, q.y + k, back)])), avg = k => e.filter(v => v[0] === k).reduce((s, v) => s + v[1], 0) / 2;
        const lo = avg(-d), hi = avg(d), tilt = Math.atan2(back ? hi - lo : lo - hi, 2 * d), s = back ? -1 : 1;
        const out = Math.max(...e.map(([k, a]) => s * a + k * Math.sin(tilt)));
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, q.h), new THREE.MeshStandardMaterial({ map, transparent: true, metalness: 0.1, roughness: 0.35 }));
        m.rotation.order = 'YXZ'; m.position.set(x, q.y, -s * (out + 0.012)); m.rotation.set(-tilt, back ? 0 : Math.PI, 0); body.add(m);
      };
      const badge = badgeTexture(info);
      plate(badge, S.front.h * 1.25, S.front, false); plate(badge, S.back.h * 1.25, S.back, true); plate(nameTexture(info.name, info.light), S.name.h * 5.33, S.name, true);
      group.add(body);
      const M = this.mats(), wheels = []; let lamps;
      if (car === 'hnx') {
        // Подъёмные фары: днём спрятаны в капоте, ночью и в дождь подняты
        const G = bodyGeo(car, 'popup'); lamps = new THREE.Group();
        for (const [g, m] of [[G.paint, skin], [G.trim, M.trim], [G.chrome, M.chrome], [G.head, M.headOn]]) if (g) lamps.add(new THREE.Mesh(g, m));
        body.add(lamps);
      }
      S.wheels.forEach((z, k) => { const set = new window.ShashkiWheels(this.renderer, modelGeo(car, k ? 'wheelR' : 'wheelF').trim, M.trim, 2); group.add(set.group); wheels.push(set); });
      return { group, body, wheels, lamps };
    }

    // Собирает дорогу и обочины под выбранные режим, погоду и время суток.
    setScene(road, weather, time) {
      const key = road.barrier + weather + time;
      if (key === this.key) return;
      this.key = key; this.weather = weather; this.night = time === 'night'; this.road = road;
      const L = this.look = LOOK[weather + '-' + time], col = c => new THREE.Color(c);
      this.moveSun(0);
      this.scene.fog = new THREE.Fog(L.low, L.near, L.far);
      this.renderer.toneMappingExposure = this.night ? 1.35 : weather === 'snow' ? 0.88 : 0.95;
      this.sun.color.set(L.sun); this.sun.intensity = L.sunI;
      this.sun.castShadow = weather === 'clear';
      this.hemi.color.set(L.low).lerp(col(0xffffff), 0.35); this.hemi.groundColor.set(L.ground).multiplyScalar(0.6); this.hemi.intensity = L.hemi;
      this.beam.intensity = this.night ? 230 : 0; this.beam.visible = this.night;
      this.glowU.fade.value = weather === 'clear' ? 0.0022 : 0.006;
      this.envGround.material.color.set(weather === 'snow' ? L.ground : 0x4a4d4e).multiplyScalar(this.night ? 0.12 : 0.6);
      Scenery.setSky(this, L, weather, this.night);
      this.stars.visible = this.night && weather === 'clear';
      this.rain.visible = weather === 'rain'; this.snow.visible = weather === 'snow';
      const fall = weather === 'rain' ? this.rain : this.snow;
      fall.material.uniforms.col.value.set(weather === 'rain' ? (this.night ? 0x7e90a8 : 0xc7d3da) : (this.night ? 0xa9b8cc : 0xffffff));
      Scenery.buildRoad(this, road, weather);
      if (this.w) { Scenery.update(this); this.warm(); }
    }

    // Солнце медленно ходит по небу перед дорогой: полный путь туда и обратно занимает 14 минут. Луна стоит на месте
    moveSun(dt) {
      this.day = (this.day || 0) + dt; const s = this.skyU.sun.value;
      if (this.night) { s.set(0.42, 0.4, -0.8).normalize(); return; }
      const k = this.day * Math.PI * 2 / 840 - 0.62, a = 1.05 * Math.sin(k), e = 0.3 + 0.07 * Math.cos(k * 2);
      s.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    }

    vehicle(c) {
      let m = this.meshes.get(c.id);
      if (!m) {
        const color = c.type === 'bus' ? [0xe9b92e, 0x2d6fae, 0xe8eaea][c.color % 3] : PAINTS[c.color % PAINTS.length];
        const list = this.pool[c.type] || (this.pool[c.type] = []);
        m = list.pop() || this.buildCar(c.type, color);
        dress(m.userData.body, this.paint(color));
        m.visible = true; if (!m.parent) this.scene.add(m);
        m.userData.type = c.type; this.meshes.set(c.id, m);
      }
      return m;
    }

    // Колёса ближних машин потока: общий набор на каждый вид колеса, путь переводится в угол по радиусу
    rollCar(c, x, z, turn, path) {
      const cs = Math.cos(turn), sn = Math.sin(turn);
      for (const [part, wx, r, wz] of window.ShashkiModels[c.type].axles) {
        const set = this.wheelSet(c.type, part);
        for (const s of [-1, 1]) set.put(x + s * wx * cs + wz * sn, r, z - s * wx * sn + wz * cs, turn, path / r, c.v / r, s < 0);
      }
    }

    clearCars() { this.clearMarks(); for (const [id, m] of this.meshes) { m.visible = false; this.pool[m.userData.type].push(m); } this.meshes.clear(); }

    resize(w, h) {
      this.w = w; this.h = h;
      this.ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(this.budget / (w * h))) * this.cut;
      this.renderer.setPixelRatio(this.ratio); this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
    }

    // Огни машины игрока или соперника: ореолы ламп и свет на дороге. B — положение кузова в мире
    shine(type, B, yaw, stop, lights, wetK, dayK) {
      const night = this.night, V = this.V, cs = Math.cos(yaw), sn = Math.sin(yaw), red = stop ? 1 : lights ? 0.42 : 0;
      if (!bodies()[type]) return { one: { x: 0.6, y: 0.65, z: -2 } };
      const tail = lampsOf(type, true), head = lampsOf(type, false);
      for (const k of [-1, 1]) {
        if (red) {
          for (const e of tail.list) { V.set(e.x * k, e.y, e.z).applyMatrix4(B); const q = Math.min(1, e.share * 2.2) * red; this.lampGlow(V.x, V.y, V.z, -sn, cs, 0.95 * q, 0.045 * q, 0.03 * q, stop ? 1.1 : 0.75); }
          V.set(tail.one.x * k, tail.one.y, tail.one.z).applyMatrix4(B);
          this.addBeam(V.x, V.z, Math.PI - yaw, 2.6, stop ? 7 : 5, red * 0.62 * wetK * dayK, 0.012 * red, 0.01 * red);
        }
        if (lights) {
          for (const e of head.list) { V.set(e.x * k, e.y, e.z).applyMatrix4(B); const q = Math.min(1, e.share * 2); this.lampGlow(V.x, V.y, V.z, sn, -cs, q, 0.94 * q, 0.8 * q, night ? 1.5 : 0.9); }
          V.set(head.one.x * k, head.one.y, head.one.z).applyMatrix4(B);
          if (night) this.addBeam(V.x, V.z, -yaw - k * 0.02, 6.5, 26, 0.2, 0.18, 0.14);
        }
      }
      return head;
    }

    // Соперники по сети: такие же подробные машины, как у игрока. Возвращает их габариты для смаза
    drawRivals(world, ps, alpha, dt, lights, wetK, dayK) {
      const M = this.mats(), here = this.rivals || (this.rivals = new Map()), boxes = [];
      for (const [pid, r] of here) if (!world.others || !world.others.has(pid) || world.others.get(pid).type !== r.type) { r.group.visible = false; here.delete(pid); this.spare.push(r); }
      if (world.others) for (const [pid, o] of world.others) {
        let r = here.get(pid);
        if (!r) {
          if (!bodies()[o.type]) { need(o.type).catch(() => {}); o.shown = false; o.at = [0, 0]; continue; }
          const i = this.spare.findIndex(q => q.type === o.type && q.paint === o.paint);
          r = i < 0 ? Object.assign(this.buildHero(o.type, o.paint), { type: o.type, paint: o.paint, spin: [0, 0], roll: 0, pitch: 0 }) : this.spare.splice(i, 1)[0];
          if (i < 0) this.scene.add(r.group);
          here.set(pid, r);
        }
        const z = -(mix(o.ps, o.s, alpha) - ps), x = mix(o.px, o.x, alpha), yaw = mix(o.pyaw, o.yaw, alpha), S = CARS[o.type], T = TYPES[o.type];
        o.at = [x, z]; o.shown = o.age < 1.5 && z > -this.look.far && z < 40;
        r.group.visible = o.shown && !(o.fresh && world.time % 0.3 < 0.12);   // только что вернулся на дорогу: мигает
        if (!r.group.visible) continue;
        r.pitch = mix(r.pitch, clamp(o.acc * 0.0045, -0.05, 0.05), Math.min(1, dt * 4)); r.roll = mix(r.roll, clamp(o.latG * 0.0042, -0.055, 0.055) * (o.car.lean || 1), Math.min(1, dt * 6));
        r.group.position.set(x, 0, z); r.group.rotation.y = -yaw; r.body.rotation.set(r.pitch, 0, r.roll);
        this.addUnder(x, z, -yaw, T); boxes.push({ x, z, v: o.vs, w: T.w, h: T.h, l: T.l });
        r.wheels.forEach((set, k) => {
          const driven = o.car.drive === 'all' || (o.car.drive === 'front') === !k, w = (o.vs + (driven ? o.wheel : 0)) / S.radii[k];
          r.spin[k] = (r.spin[k] + w * dt) % (Math.PI * 2); set.begin();
          for (const e of [-1, 1]) set.put(e * S.track[k], S.radii[k], -S.wheels[k], k ? 0 : -o.turn, r.spin[k], w, e < 0);
          set.end();
        });
        const stop = o.brake || o.wrecked; if (r.lamps) r.lamps.visible = lights;
        dress(r.body.userData.head, lights ? M.headOn : M.headOff); dress(r.body.userData.tail, stop ? M.tailStop : lights ? M.tailOn : M.tailOff);
        r.group.updateMatrixWorld(true); this.shine(o.type, r.body.matrixWorld, yaw, stop, lights, wetK, dayK);
        const back = o.s - T.l / 2, wet = this.weather === 'rain', snow = this.weather === 'snow';
        if ((wet || snow) && o.vs > 6 && z > -130 && Math.random() < dt * 26) this.puff(x + (Math.random() - 0.5) * T.w, back, 0.3, (Math.random() - 0.5) * 1.5, o.vs * 0.6, 0.8, 1.1, 0.8, wet ? 0.16 : 0.24, snow ? 1 : 0.75);
        if (!wet && !snow && o.wheel > 1 && Math.random() < dt * o.wheel * 12) this.puff(x + (Math.random() < 0.5 ? -0.75 : 0.75), back + 0.8, 0.18, (Math.random() - 0.5) * 2.6, o.vs * 0.42, 1, 1.4, 1.6, 0.35, 0.97);
        if (o.wrecked && Math.random() < dt * 28) this.puff(x + (Math.random() - 0.5), o.s + 1.6, 0.9, 0, o.vs, 1.8, 1.5, 1.8, 0.45, 0.16);
      }
      return boxes;
    }

    // Точка экрана над машиной соперника, для подписи с именем. null — не видно
    above(o) {
      if (!o.shown || o.at[1] > this.camera.position.z - 2) return null;
      const v = this.V.set(o.at[0], TYPES[o.type].h + 0.45, o.at[1]).project(this.camera);
      return Math.abs(v.x) > 1 || Math.abs(v.y) > 1 ? null : [(v.x + 1) / 2 * this.w, (1 - v.y) / 2 * this.h];
    }

    // alpha — доля шага симуляции между двумя состояниями, чтобы движение было гладким на любом мониторе.
    render(world, p, alpha, dt, opt = {}) {
      const M = this.mats(), night = this.night, wet = this.weather === 'rain', snow = this.weather === 'snow', lights = night || wet || snow;
      const ps = mix(p.ps, p.s, alpha), px = mix(p.px, p.x, alpha), yaw = mix(p.pyaw, p.yaw, alpha), v = p.vs, t = world.time;
      this.glowN = this.decalN = this.underN = this.beamN = 0;
      this.land.position.z = BEHIND + ((ps % PERIOD) + PERIOD) % PERIOD; Scenery.update(this);

      // Игрок
      const H = this.hero;
      this.pitch = mix(this.pitch || 0, clamp(this.cam.aim * 0.036, -0.05, 0.05) * Math.max(1, (p.car.lean || 1) * 0.6), Math.min(1, dt * 4));
      this.roll = mix(this.roll || 0, clamp(p.latG * 0.0042, -0.055, 0.055) * (p.car.lean || 1), Math.min(1, dt * 6));
      const inside = this.cam.mode === 2 && !opt.menu; if (opt.menu || this.cam.mode !== 3) this.addUnder(px, 0, -yaw, this.heroT);
      H.position.set(px, 0, 0); H.rotation.y = -yaw;
      if (snow) {
        // Колёса переваливаются через гребни накатанного снега
        const S = this.heroS, q = [0, 1].flatMap(k => [-1, 1].map(e => Scenery.snowHeight(px + e * S.track[k], ps + S.wheels[k], this.road))), lift = 0.55, f = Math.min(1, dt * 14);
        this.bump = this.bump || [0, 0, 0]; [(q[0] + q[1] + q[2] + q[3]) / 4, (q[0] + q[1] - q[2] - q[3]) / 5.2, (q[1] + q[3] - q[0] - q[2]) / 3.2].forEach((v, i) => { this.bump[i] += (v * lift - this.bump[i]) * f; });
        H.position.y = this.bump[0]; this.pitch += this.bump[1] * 0.3; this.roll += this.bump[2] * 0.3;
      }
      this.heroBody.rotation.set(this.pitch, 0, this.roll);
      // Ведущие колёса в пробуксовке крутятся быстрее свободных, передние повёрнуты ровно так, как в физике
      this.spin = this.spin || [0, 0];
      this.heroWheels.forEach((set, k) => {
        const S = this.heroS, driven = p.car.drive === 'all' || (p.car.drive === 'front') === !k, w = (v + (driven ? p.wheel : 0)) / S.radii[k];
        this.spin[k] = (this.spin[k] + w * dt) % (Math.PI * 2); set.begin();
        for (const x of [-1, 1]) set.put(x * S.track[k], S.radii[k], -S.wheels[k], k ? 0 : -p.turn, this.spin[k], w, x < 0);
        set.end();
      });
      const kit = this.heroBody.userData;
      if (kit.dial) {
        kit.steer.rotation.z = -clamp(p.turn * 9, -2.2, 2.2); kit.glass.opacity = inside ? 0.07 : 0.3; kit.glass.envMapIntensity = inside ? 0.5 : 1.6;
        if (inside ? t - (this.dialT || 0) > 0.045 || t < this.dialT : this.dialOf !== kit) { this.dialT = t; this.dialOf = kit; this.drawDial(kit, p); }
      }
      const stop = p.input.brake > 0.1 || p.wrecked;
      if (this.heroLamps) this.heroLamps.visible = lights;
      dress(this.heroBody.userData.head, lights ? M.headOn : M.headOff);
      dress(this.heroBody.userData.tail, stop ? M.tailStop : lights ? M.tailOn : M.tailOff);
      // Свет привязан к лампам самой модели: он наклоняется с кузовом и поворачивается вместе с машиной
      const cs = Math.cos(yaw), sn = Math.sin(yaw), wetK = wet ? 1 : snow ? 0.5 : 0.6, dayK = night ? 1 : 0.3, V = this.V;
      this.hero.updateMatrixWorld(true); const B = this.heroBody.matrixWorld;
      const head = this.shine(p.type, B, yaw, stop, lights, wetK, dayK);
      if (night) {
        // Прожектор стоит между фарами, чуть выше них: иначе дорога перед машиной почти не освещена
        V.set(0, head.one.y, head.one.z).applyMatrix4(B); this.beam.position.set(V.x, Math.max(1, V.y), V.z);
        this.beam.target.position.set(V.x + sn * 40, 0, V.z - 40 * cs);
      }

      // Остальные машины
      for (const k in this.rolling) this.rolling[k].begin();
      const seen = new Set(), boxes = this.drawRivals(world, ps, alpha, dt, lights, wetK, dayK), blinkOn = t % 0.8 < 0.42;
      for (const c of world.cars) {
        const z = -(mix(c.ps, c.s, alpha) - ps), x = mix(c.px, c.x, alpha);
        if (z < -this.look.far || z > 40) continue;
        seen.add(c.id);
        const m = this.vehicle(c), T = TYPES[c.type], U = m.userData, own = c.dir > 0;
        m.position.set(x, 0, z); boxes.push({ x, z, v: c.v * c.dir, w: T.w, h: T.h, l: T.l });
        m.rotation.y = (own ? 0 : Math.PI) - turnOf(c) * (own ? 1 : -1);
        this.addUnder(x, z, m.rotation.y, T);
        const braking = c.a < -1.6;
        const close = z > -70 || c.type === 'truck' && z > -90; U.lod[0].visible = close; U.lod[1].visible = !close;
        U.spin = ((U.spin || 0) + c.v * dt / 0.33) % (Math.PI * 200);
        if (close) this.rollCar(c, x, z, m.rotation.y, U.spin * 0.33);
        dress(U.head, lights ? M.headOn : M.headOff);
        dress(U.tail, braking ? M.tailStop : lights ? M.tailOn : M.tailOff);
        const half = T.l / 2, ry = m.rotation.y, fc = Math.cos(ry), fs = Math.sin(ry), hl = lampsOf(c.type, false).one, tl = lampsOf(c.type, true).one;
        // Точка лампы (k — сторона машины) в мире; фары смотрят в (-fs, -fc), фонари обратно
        const X = (e, k) => x + e.x * k * fc + e.z * fs, Z = (e, k) => z - e.x * k * fs + e.z * fc;
        const blink = c.hurt > 0 ? blinkOn && own ? 2 : 0 : blinkOn ? c.blink * (own ? 1 : -1) : 0;
        for (const k of [-1, 1]) {
          const tx = X(tl, k), tz = Z(tl, k), hx = X(hl, k), hz = Z(hl, k);
          if (lights || braking) {
            const q = braking ? 1.1 : 0.6; this.lampGlow(tx, tl.y, tz, fs, fc, q, q * 0.045, q * 0.03, braking ? 1.4 : 0.95);
            if (own && z > -140) this.addBeam(tx, tz, ry + Math.PI, 2.6, braking ? 7 : 5, (braking ? 0.6 : 0.26) * wetK * dayK, 0.01, 0.008);
          }
          if (lights || c.honk > 0) {
            const f = c.honk > 0 && t % 0.3 < 0.15 ? 2 : 1; this.lampGlow(hx, hl.y, hz, -fs, -fc, 1.15 * f, 1.05 * f, 0.85 * f, (night ? 2.3 : 1.2) * f);
            if (night && z > -260) this.addBeam(hx, hz, ry, 5, 17, 0.15, 0.137, 0.11);
          }
          if (blink === 2 || blink === k) { this.lampGlow(tx, tl.y, tz, fs, fc, 1.5, 0.62, 0.05, 1.3); this.lampGlow(hx, hl.y, hz, -fs, -fc, 1.5, 0.62, 0.05, 1.1); }
        }
        if ((wet || snow) && z < 5 && z > -130 && Math.random() < dt * (T.l > 8 ? 34 : 13))
          this.puff(x + (Math.random() - 0.5) * T.w, c.s - c.dir * half, 0.3, (Math.random() - 0.5) * 1.5, c.v * c.dir * 0.55, 0.8, T.l > 8 ? 1.7 : 1.1, 0.8, wet ? 0.16 : 0.24, snow ? 1 : 0.75);
      }
      for (const k in this.rolling) this.rolling[k].end();
      for (const [id, m] of this.meshes) if (!seen.has(id)) { m.visible = false; this.pool[m.userData.type].push(m); this.meshes.delete(id); }

      if (night) for (const l of this.lamps) {
        const z = l.z + this.land.position.z, s = l.r ? 1 : -1;
        if (z > 12 || z < -this.look.far) continue;
        this.addGlow(l.x + s * 2.5, 9.44, z, 1.25, 0.88, 0.45, 3.2);
        this.addDecal(l.x + s * 4.4, z, 15, 25, 0.24, 0.165, 0.08);
        if (wet) this.addDecal(l.x + s * 3, z + 6, 1.6, 16, 0.3, 0.21, 0.1);
      }

      // Брызги и дым из-под колёс игрока
      const skid = !p.wrecked && (p.under > 0.5 || p.slip > (wet || snow ? 3.2 : 2.6) || p.spin && snow) || p.input.brake > 0.5 && v > 12;
      if (v > 6) for (const x of [-0.75, 0.75]) {
        const rate = snow ? 26 : wet ? 26 : skid ? 24 : 0;
        if (Math.random() < dt * rate * (skid ? 1.8 : 1)) this.puff(px + x, ps - 1.8, 0.2, (Math.random() - 0.5) * 2 + p.vx * 0.3, v * 0.72, 0.9, skid ? 1.3 : 0.75, 0.7, (snow ? 0.36 : wet ? 0.2 : 0.3) * (skid ? 1.4 : 1), snow ? 1 : 0.8);
      }
      // Жжёная резина: белый дым из-под ведущих колёс и чёрные следы
      const dryRoad = !wet && !snow, spun = p.wrecked && p.why === 'spin' && v > 2, burn = spun ? 0.9 : clamp(p.wheel / 5, 0, 1), sinY = Math.sin(yaw), cosY = Math.cos(yaw);
      this.smoke = (this.smoke || 0) + (dryRoad ? burn * (p.car.power > 400 ? 130 : 70) * dt : 0);
      const axle = p.car.drive === 'front' ? 0 : 1, wheelAt = k => { const x = k * this.heroS.track[axle], a = this.heroS.wheels[axle]; return [px + x * cosY + a * sinY, ps + a * cosY - x * sinY]; };
      while (this.smoke > 1) {
        this.smoke--; const [x, s] = wheelAt(Math.random() < 0.5 ? -1 : 1), big = 0.8 + Math.random() * 0.7;
        this.puff(x + (Math.random() - 0.5) * 0.3, s - 0.2, 0.18, (Math.random() - 0.5) * 2.6 + p.vx * 0.2, v * 0.42 - 1.5 * burn, 0.7 + Math.random() * 0.8, big * (0.9 + burn), 1.3 + Math.random() * 1.1, 0.24 + 0.24 * burn, 0.97);
      }
      const locked = p.input.brake > 0.5 && v > 9 && !p.held ? 0.55 : 0, slide = clamp(Math.max((p.slip - 5) / 6, p.under * 0.7 - 0.2), 0, 0.8);
      const dark = dryRoad && !opt.menu ? Math.max(burn, locked, slide) : 0;
      [-1, 1].forEach((k, i) => this.mark(i, ...wheelAt(k), dark));
      this.marks.position.z = ps;
      if (p.scrape > 0.5 && v > 4) this.spark(px + p.side * 0.95, ps + (Math.random() - 0.5) * 3, 0.5, v, 2);
      if (p.wrecked && Math.random() < dt * 28) this.puff(px + (Math.random() - 0.5), ps + 1.6, 0.9, 0, v, 1.8, 1.5, 1.8, 0.45, 0.16);
      this.updatePuffs(ps, dt, night);

      this.hemi.intensity = this.look.hemi * (opt.menu && night ? 4 : 1);   // ночью в меню машину надо разглядеть
      this.follow(p, px, yaw, v, dt, opt);
      this.sky.position.copy(this.camera.position);
      this.stars.position.copy(this.camera.position); this.starU.t.value = t; this.starU.ratio.value = this.ratio; this.wind.value = t;
      this.moveSun(dt); this.clouds.step(dt);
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
      this.air.visible = push > 0.03 && !inside; for (const o of [this.rain, this.snow]) o.material.uniforms.near.value = inside ? 1.9 : 0;
      if (this.air.visible) {
        const u = this.air.material.uniforms, o = u.off.value;
        u.vel.value.set(0, 0, v * 2.6); u.gain.value = push * (night ? 0.3 : 0.6); u.col.value.set(night ? 0x9fb2cc : 0xffffff);
        o.z = (o.z + v * dt) % u.box.value.z;
      }
      const G = this.glow.geometry; G.setDrawRange(0, this.glowN);
      for (const k in G.attributes) G.attributes[k].needsUpdate = true;
      this.under.count = this.underN; this.under.instanceMatrix.needsUpdate = true;
      this.beams.count = this.beamN; this.beams.instanceMatrix.needsUpdate = true; this.beams.instanceColor.needsUpdate = true;
      this.decals.count = this.decalN; this.decals.instanceMatrix.needsUpdate = true; this.decals.instanceColor.needsUpdate = true;
      // Выдержка растёт вместе со скоростью: до 30 км/ч её нет, на 100 км/ч смаз лёгкий, на 200 сильный; разгон добавляет ещё
      const fast = clamp((v - 8) / 60, 0, 1.2), open = this.calm || opt.menu || this.noBlur ? 0 : 0.021 * Math.pow(fast, 1.25) * (1 + 0.35 * clamp(this.cam.g, 0, 1));
      this.draw(open > 0.0004 ? open : 0, v, p.vx, this.hero.visible && { x: px, yaw, w: this.heroT.w, h: this.heroT.h, l: this.heroT.l }, boxes);
      if (!opt.menu) this.adapt(dt);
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
      // Со 90 км/ч камеру мелко трясёт встречным ветром: порывы то сильнее, то слабее
      const w = C.t, blow = this.calm || opt.menu ? 0 : clamp((v - 25) / 45, 0, 1.1);
      C.gust = clamp(0.5 + 0.3 * Math.sin(w * 0.9) + 0.25 * Math.sin(w * 2.3 + 1.7) + 0.15 * Math.sin(w * 5.1 + 0.4), 0, 1);
      const buzz = blow * blow * (0.45 + 0.55 * C.gust), tremble = (a, b, c) => Math.sin(w * a) * 0.5 + Math.sin(w * b + 2) * 0.3 + Math.sin(w * c + 4) * 0.2;
      const tx = tremble(41, 67, 89) * buzz, ty = tremble(47, 73, 97) * buzz;
      let fov = 56 + k * 15 + (tall ? 14 : 0) + pull * 13 + Math.min(0, g) * 7;
      this.hero.visible = true;
      if (opt.menu) {
        // Заставка: камера медленно облетает машину
        const a = this.calm ? 0.5 : 2.5 - performance.now() / 7500;
        cam.position.set(px + Math.sin(a) * 7.6, 1.6, Math.cos(a) * 8);
        // Сдвиг, чтобы машина не пряталась за панелью меню
        if (tall) cam.lookAt(px, -3.6, 0); else cam.lookAt(px, this.h < 560 ? 0.2 : 0.72, 0);
        fov = tall ? 72 : 50;
      } else if (C.mode === 2 && this.heroBody.userData.eye) {
        // За рулём: голова едет вместе с кузовом, при перегрузке её тянет назад и вбок, взгляд чуть уходит в поворот
        const e = this.heroBody.userData.eye, lat = clamp(p.latG * 0.0035, -0.045, 0.045), eye = this.V.set(e[0] - lat + jx * 0.4, e[1] + jy * 0.4, -e[2] + clamp(g, -1, 1) * 0.035);
        this.heroBody.updateWorldMatrix(true, false); eye.applyMatrix4(this.heroBody.matrixWorld); cam.position.copy(eye);
        const a = yaw + p.turn * 0.5; cam.lookAt(eye.x + Math.sin(a) * 30, eye.y - (tall ? 4 : 2.2) + g * 0.4, eye.z - Math.cos(a) * 30); cam.rotateZ(-this.roll * 0.6); fov = 51 + k * 6 + (tall ? 20 : 0) + pull * 4;
      } else if (C.mode >= 2) {
        this.hero.visible = false;
        cam.position.set(px + jx, 1.12 + jy + pull * 0.03, -0.9 + g * 0.12); cam.lookAt(px + Math.sin(yaw) * 30, 1.0 + g * 1.1, -31); fov += 4;
      } else {
        const far = C.mode === 1 ? 9.6 : 6.4, up = C.mode === 1 ? 3.9 : 2.35;
        cam.position.set(mix(px, C.x, 0.9) + jx, up + jy - pull * 0.28, far - k * 0.5 + pull * 1.15 + Math.min(0, g) * 0.9); cam.lookAt(mix(px, C.x, 0.45) + p.vx * 0.05, (tall ? 0.2 : 1.05) + pull * 0.12, -9);
      }
      C.roll = mix(C.roll, this.calm || opt.menu ? 0 : -p.vx * 0.0028, Math.min(1, dt * 5));
      cam.rotateZ(C.roll + tx * 0.0016); cam.rotateX(ty * 0.0017); cam.rotateY(tx * 0.0012);
      cam.near = C.mode === 2 && !opt.menu ? 0.06 : 0.2; cam.fov = fov; cam.updateProjectionMatrix();
      this.glowU.scale.value = this.h * this.ratio / (2 * Math.tan(fov * Math.PI / 360));
    }

    // Если кадров меньше шестидесяти, снижаем разрешение по шагам. Не помогло, значит, дело не в видеокарте
    // (например, телефон в режиме экономии сам держит 30 кадров), и чёткость возвращается.
    adapt(dt) {
      if (this.settled || dt <= 0 || dt > 0.2 || document.hidden) return;
      this.slow += dt; this.frames++;
      if (this.frames < 100) return;
      const avg = this.slow / this.frames; this.slow = this.frames = 0;
      if (this.was && avg > this.was * 0.95) { this.cut = Math.min(1, this.cut / 0.85); this.settled = true; this.resize(this.w, this.h); return; }
      if (avg < 0.0188) { this.was = 0; return; }
      if (this.cut < 0.55) { this.settled = true; return; }
      this.was = avg; this.cut *= 0.85; this.resize(this.w, this.h);
    }
  }
  window.ShashkiView = View;
})();
