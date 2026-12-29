// Симуляция: дорога, физика, трафик, столкновения, очки.
// Здесь нет ни графики, ни звука, поэтому этот же файл ведёт поток машин на сервере мультиплеера.
// Координаты: s — метры вдоль дороги, x — метры поперёк (0 — левый край наших полос, вправо плюс).
(function (root) {
  const LANE = 3.6, OWN = 4, ONCOMING = 2, KMH = 3.6;

  // grip — сцепление на разгон и торможение; lat — боковое сцепление шин; peak — угол увода (рад), при котором шина держит
  // сильнее всего; side — боковая скорость (м/с), с которой водитель перестраивается при руле до упора.
  const WEATHER = {
    clear: { grip: 1.0, lat: 1.22, peak: 0.12, side: 7.2, top: 260 / KMH, flow: 1.0, sight: 420 },
    rain: { grip: 0.62, lat: 0.86, peak: 0.14, side: 6, top: 235 / KMH, flow: 0.93, sight: 330 },
    snow: { grip: 0.36, lat: 0.46, peak: 0.19, side: 4.6, top: 205 / KMH, flow: 0.8, sight: 300 }
  };

  const TYPES = {
    hnx: { w: 1.81, l: 4.425, h: 1.17 },
    mga: { w: 1.796, l: 4.419, h: 1.44 },
    fgt: { w: 1.946, l: 4.813, h: 1.379 },
    ldp: { w: 1.68, l: 4.35, h: 1.42 },
    bmx: { w: 2.015, l: 4.938, h: 1.748 },
    e34: { w: 1.751, l: 4.72, h: 1.412 },
    e36: { w: 1.698, l: 4.433, h: 1.393 },
    mgw: { w: 1.796, l: 4.75, h: 1.41 },
    tlc: { w: 1.96, l: 4.95, h: 1.95 },
    xiu: { w: 1.97, l: 5.115, h: 1.465 },
    m90: { w: 1.903, l: 4.983, h: 1.469 },
    p91: { w: 1.9, l: 4.551, h: 1.3 },
    f8s: { w: 1.96, l: 4.657, h: 1.276 },
    m60: { w: 1.846, l: 4.855, h: 1.469 },
    byu: { w: 2.029, l: 4.966, h: 1.295 },
    ek9: { w: 1.775, l: 4.185, h: 1.36 },
    m9s: { w: 1.903, l: 4.983, h: 1.469 },
    sedan: { w: 1.82, l: 4.6, h: 1.45 },
    hatch: { w: 1.78, l: 4.0, h: 1.5 },
    suv: { w: 1.94, l: 4.75, h: 1.76 },
    van: { w: 2.0, l: 5.5, h: 2.35 },
    truck: { w: 2.5, l: 13, h: 3.7 },
    bus: { w: 2.5, l: 11.6, h: 3.2 }
  };

  // Контур машины сверху для столкновений: восьмиугольник по модели, со скруглёнными углами и без зеркал.
  // [доля полуширины, отступ от носа или кормы в метрах]; борта на 3 см внутрь, чтобы касание засчитывалось только явное.
  const NOSE = [[0.6, 0], [0.9, 0.2], [1, 0.55]], TAIL = [[1, 0.55], [0.92, 0.14], [0.74, 0]], BOX = [[0.98, 0], [1, 0.1]];
  const outlines = {};
  function outline(type) {
    if (outlines[type]) return outlines[type];
    const T = TYPES[type], w = T.w / 2 - 0.03, l = T.l / 2, big = T.l > 8;
    const right = (big ? BOX : NOSE).map(([k, d]) => [w * k, l - d]).concat((big ? BOX.slice().reverse() : TAIL).map(([k, d]) => [w * k, d - l]));
    return outlines[type] = right.concat(right.map(([x, s]) => [-x, s]).reverse());
  }
  // Тот же контур, повёрнутый на угол a (вправо от направления дороги)
  function shape(type, a) {
    const c = Math.cos(a), n = Math.sin(a);
    return outline(type).map(([x, s]) => [x * c + s * n, s * c - x * n]);
  }
  // На сколько надо сдвинуть A вбок и вдоль дороги, чтобы контуры разошлись; [0, 0] — не касаются.
  function overlap(A, B, dx, ds) {
    let ox = Infinity, os = Infinity;
    for (const P of [A, B]) for (let i = 0; i < P.length; i++) {
      const q = P[(i + 1) % P.length], nx = q[1] - P[i][1], ns = P[i][0] - q[0];
      for (const f of [1, -1]) {
        let a = Infinity, b = -Infinity;
        for (const [x, s] of A) a = Math.min(a, ((x + dx) * nx + (s + ds) * ns) * f);
        for (const [x, s] of B) b = Math.max(b, (x * nx + s * ns) * f);
        const deep = b - a, kx = nx * f * (dx < 0 ? -1 : 1), ks = ns * f * (ds < 0 ? -1 : 1);
        if (deep <= 0) return [0, 0];
        if (kx > 1e-6) ox = Math.min(ox, deep / kx);
        if (ks > 1e-6) os = Math.min(os, deep / ks);
      }
    }
    return [ox, os];
  }
  // Углы, с которыми машины нарисованы: столкновения считаются по тому, что видно на экране.
  const leanOf = p => p.yaw;
  const turnOf = c => clamp((c.x - c.px) * 120 / Math.max(c.v, 4), -0.35, 0.35);

  // Машины игрока. pull — тяга при полном моменте (на метр в секунду скорости передачи), tops — скорость на отсечке
  // в каждой передаче (м/с), base — колёсная база (м), nose — доля веса на передних колёсах, curve — доля момента по оборотам, hold — множитель управляемости, bite — тяга колёс.
  // Необязательные: stops — сила тормозов, sharp — как быстро машина слушается руля, lean — крен кузова, steady — на прямой не виляет (управляемость хорошая и выше), range — запас хода электромобиля (м).
  const GARAGE = {
    hnx: {
      name: 'HNX', steady: true, base: 2.53, nose: 0.42, box: 'manual', pull: 168, redline: 8000, idle: 850, drag: 280, hold: 1, bite: 1, shift: 0.2, drive: 'rear', power: 280, slide: 0.17,
      tops: [20, 31, 43, 55, 67, 80], curve: [[0, 0.5], [1000, 0.62], [2500, 0.82], [4500, 0.94], [6500, 1], [8000, 0.93]],
      vtec: { rpm: 5000, gain: 0.3 }
    },
    mga: {
      name: 'MGA45', steady: true, base: 2.729, nose: 0.6, box: 'robot', pull: 262, redline: 7200, idle: 800, drag: 345, hold: 0.9, bite: 1.12, shift: 0.07, drive: 'all', power: 421, slide: 0.05,
      tops: [17, 27, 37, 48, 59, 70, 81, 92], curve: [[0, 0.3], [1500, 0.42], [2600, 0.86], [3200, 1], [5800, 1], [7200, 0.82]], lag: 0.45
    },
    fgt: {
      name: 'FGT500', base: 2.72, nose: 0.55, box: 'auto', pull: 285, redline: 6400, idle: 700, drag: 300, hold: 0.74, bite: 1.1, shift: 0.24, drive: 'rear', power: 510, slide: 0.32,
      tops: [18, 28, 39, 50, 61, 73, 86, 98], curve: [[0, 0.75], [1000, 0.9], [2200, 1], [4600, 1], [6400, 0.78]]
    },
    ldp: {
      name: 'LDP', base: 2.492, nose: 0.62, box: 'manual', pull: 80, redline: 6500, idle: 850, drag: 229, hold: 0.7, bite: 0.95, shift: 0.24, drive: 'front', power: 95, slide: 0.1,
      tops: [14.5, 27, 39, 53, 65], curve: [[0, 0.55], [1000, 0.68], [2500, 0.88], [4000, 1], [5600, 0.92], [6500, 0.78]]
    },
    bmx: {
      name: 'BMX5M', steady: true, base: 2.972, nose: 0.53, box: 'auto', pull: 192, redline: 7000, idle: 700, drag: 342, hold: 0.8, bite: 1.1, shift: 0.12, drive: 'all', power: 630, slide: 0.05,
      tops: [16, 25, 34, 43, 54, 66, 79, 92], curve: [[0, 0.42], [1000, 0.62], [1800, 1], [5800, 1], [7000, 0.84]], lag: 0.22
    },
    e34: {
      name: 'BM34E525', base: 2.761, nose: 0.53, box: 'manual', pull: 90, redline: 6500, idle: 750, drag: 294, hold: 0.76, bite: 0.95, shift: 0.23, drive: 'rear', power: 192, slide: 0.2,
      tops: [15, 25.5, 38.5, 52, 68], curve: [[0, 0.5], [1000, 0.66], [2500, 0.86], [4200, 1], [5900, 0.94], [6500, 0.82]]
    },
    e36: {
      name: 'BM36E325', steady: true, base: 2.7, nose: 0.51, box: 'manual', pull: 96, redline: 6500, idle: 750, drag: 296, hold: 0.88, bite: 0.97, shift: 0.21, drive: 'rear', power: 192, slide: 0.22,
      tops: [15, 25.5, 38, 51.5, 67], curve: [[0, 0.5], [1000, 0.66], [2500, 0.86], [4200, 1], [5900, 0.94], [6500, 0.82]]
    },
    mgw: {
      name: 'MG124E500', base: 2.8, nose: 0.55, box: 'auto', pull: 134, redline: 6000, idle: 650, drag: 316, hold: 0.78, bite: 1.02, shift: 0.3, drive: 'rear', power: 326, slide: 0.26,
      tops: [19, 32.5, 50.5, 73], curve: [[0, 0.62], [1000, 0.8], [2500, 0.95], [3900, 1], [5700, 0.88], [6000, 0.8]]
    },
    tlc: {
      name: 'TLC200', base: 2.85, nose: 0.53, box: 'auto', pull: 88, redline: 5600, idle: 650, drag: 262, hold: 0.5, bite: 1, shift: 0.34, drive: 'all', power: 288, slide: 0.05,
      tops: [16.3, 28.1, 41, 57.4, 80], curve: [[0, 0.6], [1000, 0.78], [2200, 0.93], [3400, 1], [5400, 0.86], [5600, 0.8]], stops: 0.62, sharp: 0.6, lean: 3.2
    },
    xiu: {
      name: 'XiU7u', steady: true, base: 3, nose: 0.49, box: 'electric', pull: 1720, redline: 27200, idle: 0, drag: 560, hold: 1, bite: 1.41, shift: 0.01, drive: 'all', power: 1550, slide: 0.03,
      tops: [97.5], curve: [[0, 1], [7500, 1], [9500, 0.76], [13000, 0.55], [20000, 0.4], [27200, 0.32]], stops: 1.1, sharp: 1.15, lean: 0.5, range: 10000
    },
    m90: {
      name: 'BM90F', steady: true, base: 2.982, nose: 0.55, box: 'auto', pull: 262, redline: 7000, idle: 700, drag: 342, hold: 0.9, bite: 1.27, shift: 0.08, drive: 'all', power: 630, slide: 0.05,
      tops: [15.5, 24.5, 34, 44, 55, 67, 80, 93], curve: [[0, 0.42], [1000, 0.62], [1800, 1], [5860, 1], [7000, 0.84]], lag: 0.2, lean: 0.8
    },
    p91: {
      name: 'P91', steady: true, base: 2.45, nose: 0.39, box: 'robot', pull: 262, redline: 7500, idle: 800, drag: 370, hold: 1, bite: 1.44, shift: 0.05, drive: 'rear', power: 720, slide: 0.08,
      tops: [17, 27, 38, 50, 62, 75, 88, 101], curve: [[0, 0.42], [1200, 0.6], [2300, 1], [6000, 1], [7500, 0.86]], lag: 0.18, stops: 1.12, sharp: 1.15, lean: 0.6
    },
    f8s: {
      name: 'F812S', steady: true, base: 2.72, nose: 0.47, box: 'robot', pull: 262, redline: 8900, idle: 850, drag: 392, hold: 0.97, bite: 1.26, shift: 0.06, drive: 'rear', power: 800, slide: 0.14,
      tops: [20.1, 29.3, 38.8, 49, 60.5, 74.7, 96], curve: [[0, 0.5], [1000, 0.62], [3500, 0.84], [5500, 0.94], [7000, 1], [8900, 0.94]], stops: 1.08, sharp: 1.08, lean: 0.6
    },
    m60: {
      name: 'BM60EM', steady: true, base: 2.889, nose: 0.52, box: 'robot', pull: 167, redline: 8250, idle: 800, drag: 344, hold: 0.88, bite: 1.05, shift: 0.12, drive: 'rear', power: 510, slide: 0.2,
      tops: [20.4, 30.7, 45, 58.5, 70.2, 81.4, 98], curve: [[0, 0.45], [1000, 0.58], [3000, 0.82], [5000, 0.95], [6100, 1], [8250, 0.92]]
    },
    byu: {
      name: 'BYU9', steady: true, base: 2.9, nose: 0.46, box: 'electric', pull: 2600, redline: 30500, idle: 0, drag: 750, hold: 1, bite: 1.44, shift: 0.01, drive: 'all', power: 2300, slide: 0.03,
      tops: [150], curve: [[0, 1], [6000, 1], [9000, 0.8], [13000, 0.62], [20000, 0.47], [30500, 0.38]], stops: 1.15, sharp: 1.15, lean: 0.4, range: 20000
    },
    ek9: {
      name: 'HCEK9', steady: true, base: 2.62, nose: 0.55, box: 'manual', pull: 1500, redline: 11000, idle: 1100, drag: 898, hold: 0.96, bite: 1.42, shift: 0.09, drive: 'all', power: 5000, slide: 0.12,
      tops: [30, 55, 88, 128, 175, 235], curve: [[0, 0.16], [2500, 0.24], [4500, 0.5], [6500, 0.95], [9500, 1], [11000, 0.93]], lag: 0.45, vtec: { rpm: 6500, gain: 0.2 }, stops: 1.15, sharp: 1.1, lean: 0.7
    },
    // blast — во сколько раз сильнее толчок до ста километров в час: ради 0,02 с на сотню
    m9s: {
      name: 'BM90F25K', steady: true, base: 2.982, nose: 0.55, box: 'auto', pull: 9400, blast: 6, redline: 7000, idle: 700, drag: 9000, hold: 0.95, bite: 140, shift: 0.02, drive: 'all', power: 25000, slide: 0.05,
      tops: [40, 60, 85, 115, 150, 190, 235, 290], curve: [[0, 1], [5860, 1], [7000, 0.92]], stops: 1.3, sharp: 1.05, lean: 0.6
    }
  };

  // slide — сколько сцепления теряет буксующее колесо.
  // Сложность: hit — множитель повреждений, gap — просвет в потоке, pay — множитель очков, stick — как переключается механика.
  // spin — задний привод может развернуть.
  const IDLE = 10, REV = 5000;   // сколько секунд можно стоять и до каких оборотов крутить мотор на месте
  const LEVELS = {
    easy: { hit: 0.6, gap: 1.3, pay: 1, stick: 'auto' },
    medium: { hit: 1, gap: 1, pay: 1.5, stick: 'auto' },
    hard: { hit: 1.3, gap: 0.88, pay: 2, stick: 'line', spin: true },
    hardcore: { hit: 1, gap: 0.88, pay: 3, stick: 'gate', once: true, spin: true }
  };
  // Хардкор — только для механики; автомат всегда переключается сам.
  const levelFits = (car, level) => level !== 'hardcore' || GARAGE[car].box === 'manual';
  const stickFor = (car, level) => (GARAGE[car].box === 'auto' || GARAGE[car].range) ? 'auto' : LEVELS[level].stick;
  function along(curve, x) {
    for (let i = 1; i < curve.length; i++) if (x < curve[i][0]) {
      const [x0, y0] = curve[i - 1], [x1, y1] = curve[i];
      return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
    return curve[curve.length - 1][1];
  }

  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // mode: 'barrier' — встречка за ограждением; 'open' — двойная сплошная, выезжать можно; 'empty' — та же дорога с ограждением, но без единой машины.
  function roadFor(mode) {
    const barrier = mode !== 'open';
    const median = barrier ? 2.0 : 0.7;
    const right = OWN * LANE;
    const left = -median - ONCOMING * LANE;
    return {
      barrier, median, right, left,
      own: Array.from({ length: OWN }, (_, i) => (i + 0.5) * LANE),
      oncoming: Array.from({ length: ONCOMING }, (_, i) => -median - (i + 0.5) * LANE),
      railRight: right + 2.2,
      railLeft: left - 1.6,
      xMin: barrier ? -median / 2 + 0.32 : left - 1.6,
      xMax: right + 2.2
    };
  }

  class World {
    constructor({ mode = 'barrier', weather = 'clear', level = 'medium', seed = 1 } = {}) {
      this.mode = mode; this.empty = mode === 'empty';
      this.weather = weather;
      this.wx = WEATHER[weather];
      this.level = LEVELS[level];
      this.levelName = level;
      this.road = roadFor(mode);
      this.rand = rng(seed);
      this.time = 0;
      this.nextId = 1;
      this.cars = [];
      this.players = [];
      this.events = [];
    }

    newPlayer(lane = 1, car = 'hnx') {
      const p = {
        id: this.nextId++, type: car, car: GARAGE[car], stick: stickFor(car, this.levelName), x: this.road.own[lane], s: 0, vs: 8, vx: 0, yaw: 0, yawRate: 0, steer: 0, turn: 0, latG: 0,
        input: { steer: 0, gas: 0, brake: 0 }, health: 100, wrecked: false, wreckT: 0, side: 0, scrape: 0, slip: 0, hitCool: 0,
        gear: 1, col: 0, row: 1, rpm: 3000, shiftT: 0, vtec: 0, boost: 0, limit: 0, acc: 0, load: 0, wheel: 0, burn: 0, launch: 0, hot: 0, under: 0, held: 0, still: 0, charge: 1, loose: 0, fish: 0, why: '',
        score: 0, combo: 0, comboT: 0, lastSide: 0, passes: 0, tight: 0, weaves: 0, topCombo: 0, topSpeed: 0, oncomingM: 0, clock: 0, mark: 0, marks: {}
      };
      p.px = p.x; p.ps = p.s; p.pyaw = 0;
      return p;
    }

    addPlayer(lane, car) {
      const p = this.newPlayer(lane, car);
      this.players.push(p);
      if (this.players.length === 1) this.fill(p);
      return p;
    }

    emit(type, data) { this.events.push(Object.assign({ type }, data)); }

    // ——— Трафик ———
    gap(lane, dir, s) {
      const base = dir > 0 ? 88 - Math.min(38, s / 220) : 92;
      return base * this.level.gap * (0.45 + this.rand() * 1.15) * (this.wx.flow < 0.9 ? 1.12 : 1);
    }

    spawn(lane, dir, s) {
      const r = this.rand();
      const slow = dir > 0 ? lane >= 2 : lane === 1;
      const type = slow && r < 0.2 ? 'truck' : slow && r < 0.27 ? 'bus' : r < 0.36 ? 'van' : r < 0.55 ? 'suv' : r < 0.74 ? 'hatch' : 'sedan';
      const base = dir > 0 ? [112, 100, 90, 80][lane] : [100, 84][lane];
      const heavy = type === 'truck' || type === 'bus';
      const v0 = (base + (this.rand() - 0.5) * 18) * (heavy ? 0.9 : 1) * this.wx.flow / KMH;
      const x = (dir > 0 ? this.road.own : this.road.oncoming)[lane];
      const c = {
        id: this.nextId++, type, dir, lane, x, s, v: v0, v0, a: 0, push: 0, pushV: 0, color: Math.floor(this.rand() * 1000),
        blink: 0, change: null, think: 2 + this.rand() * 8, hurt: 0, honk: 0, px: x, ps: s, rel: {}
      };
      this.cars.push(c);
      return c;
    }

    // Никогда не ставим четыре машины стеной: рядом должно быть не больше двух других.
    crowded(s, dir) {
      let n = 0;
      for (const c of this.cars) if (c.dir === dir && Math.abs(c.s - s) < 13) n++;
      return n >= 3;
    }

    fill(p) {
      if (this.empty) return;
      for (let lane = 0; lane < OWN; lane++) {
        for (let s = p.s + 95 + this.rand() * 60; s < p.s + this.wx.sight; s += Math.max(26, this.gap(lane, 1, 0)))
          if (!this.crowded(s, 1)) this.spawn(lane, 1, s);
      }
      for (let lane = 0; lane < ONCOMING; lane++)
        for (let s = p.s + 40; s < p.s + this.wx.sight + 60; s += Math.max(26, this.gap(lane, -1, 0))) this.spawn(lane, -1, s);
    }

    // Игроки, которые едут рядом, делят один участок потока; кто уехал далеко, получает свой.
    feed() {
      if (this.empty) return;
      const far = this.wx.sight, packs = [];
      for (const p of this.players.length > 1 ? this.players.slice().sort((a, b) => a.s - b.s) : this.players) {
        const last = packs[packs.length - 1];
        if (last && p.s - 230 < last.lead.s + far + 160) last.lead = p; else packs.push({ tail: p, lead: p });
      }
      const inside = (c, k) => c.s > k.tail.s - 130 && c.s < k.lead.s + far + 160;
      this.cars = this.cars.filter(c => packs.some(k => inside(c, k)));
      for (const k of packs) this.feedPack(k.lead, k.tail, packs.length > 1 ? this.cars.filter(c => inside(c, k)) : this.cars);
    }

    feedPack(lead, tail, cars) {
      const far = this.wx.sight;
      for (let lane = 0; lane < OWN; lane++) {
        let front = -1e9, back = 1e9;
        for (const c of cars) if (c.dir > 0 && c.lane === lane) { front = Math.max(front, c.s); back = Math.min(back, c.s); }
        const at = Math.max(lead.s + far, front + 28);
        if (front < lead.s + far - 28 && at < lead.s + far + 60) {
          const s = Math.max(lead.s + far, front + this.gap(lane, 1, lead.s));
          if (s < lead.s + far + 120 && !this.crowded(s, 1)) this.spawn(lane, 1, s);
        }
        const flow = [112, 100, 90, 80][lane] * this.wx.flow / KMH;
        if (tail.vs < flow - 4 && back > tail.s - 60 && !this.crowded(tail.s - 115, 1)) this.spawn(lane, 1, tail.s - 115);
      }
      for (let lane = 0; lane < ONCOMING; lane++) {
        let front = -1e9;
        for (const c of cars) if (c.dir < 0 && c.lane === lane) front = Math.max(front, c.s);
        const need = lead.s + far + 60;
        if (front < need - 28) {
          const s = Math.max(need, front + this.gap(lane, -1, lead.s));
          if (s < need + 100) this.spawn(lane, -1, s);
        }
      }
    }

    // Ближайший впереди в полосе (учитывая игроков). Возвращает расстояние между бамперами и скорость.
    ahead(c, x) {
      let best = 1e9, v = 0;
      const lc = TYPES[c.type].l;
      for (const o of this.cars) {
        if (o === c || o.dir !== c.dir) continue;
        if (Math.abs(o.x - x) > 2.0 && !(o.change && Math.abs(o.change.to - x) < 1)) continue;
        const d = (o.s - c.s) * c.dir;
        if (d <= 0) continue;
        const g = d - (lc + TYPES[o.type].l) / 2;
        if (g < best) { best = g; v = o.v; }
      }
      for (const p of this.players) {
        if (Math.abs(p.x - x) > 1.95) continue;
        const d = (p.s - c.s) * c.dir;
        if (d <= 0) continue;
        const g = d - (lc + TYPES[p.type].l) / 2;
        if (g < best) { best = g; v = p.vs * c.dir; }
      }
      return { gap: best, v };
    }

    laneFree(c, x) {
      const mine = TYPES[c.type].l / 2;
      for (const o of this.cars) {
        if (o === c || o.dir !== c.dir) continue;
        if (Math.abs(o.x - x) > 2 && !(o.change && Math.abs(o.change.to - x) < 1)) continue;
        if (Math.abs(o.s - c.s) < mine + TYPES[o.type].l / 2 + 9) return false;
      }
      for (const p of this.players) {
        const d = p.s - c.s;
        const closing = Math.max(0, p.vs - c.v);
        if (Math.abs(p.x - x) < 3 && d < mine + 12 && d > -(mine + 14 + closing * 2.2)) return false;
      }
      return true;
    }

    stepCar(c, dt) {
      c.px = c.x; c.ps = c.s;
      const lead = this.ahead(c, c.change && c.change.t > 0 ? c.change.to : c.x);
      const v0 = c.hurt > 0 ? c.v0 * 0.55 : c.v0;
      let a = 2 * (1 - Math.pow(c.v / Math.max(v0, 1), 4));
      if (lead.gap < 200) {
        const want = 4 + Math.max(0, c.v * 1.1 + c.v * (c.v - lead.v) / 4.6);
        const g = Math.max(lead.gap, 0.6);
        a -= 2 * (want / g) * (want / g);
      }
      c.a = clamp(a, -9 * Math.max(0.45, this.wx.grip), 2);
      c.v = Math.max(0, c.v + c.a * dt);
      c.s += c.v * c.dir * dt;
      c.hurt = Math.max(0, c.hurt - dt);
      c.honk = Math.max(0, c.honk - dt);

      // Перестроение: сначала поворотник, потом плавный манёвр.
      if (c.dir > 0) {
        const lanes = this.road.own;
        if (c.change) {
          c.change.t += dt;
          const k = clamp(c.change.t / 2.4, 0, 1);
          if (c.change.t < 0) { if (!this.laneFree(c, c.change.to)) { c.change = null; c.blink = 0; } }
          else {
            c.base = c.change.from + (c.change.to - c.change.from) * k * k * (3 - 2 * k);
            if (k >= 1) { c.lane = c.change.lane; c.change = null; c.blink = 0; c.think = 6 + this.rand() * 10; }
          }
        } else {
          c.base = lanes[c.lane];
          c.think -= dt;
          if (c.think <= 0) {
            c.think = 3 + this.rand() * 7;
            const heavy = c.type === 'truck' || c.type === 'bus';
            const stuck = lead.gap < 32 && lead.v < c.v0 - 1.5;
            if (!heavy && (stuck || this.rand() < 0.16)) {
              const dirX = c.lane === 0 ? 1 : c.lane === OWN - 1 ? -1 : this.rand() < 0.6 ? -1 : 1;
              const lane = c.lane + dirX;
              if (this.laneFree(c, lanes[lane])) {
                c.change = { from: c.base, to: lanes[lane], lane, t: -1.1 };
                c.blink = dirX;
              }
            }
          }
        }
      } else {
        c.base = this.road.oncoming[c.lane];
        for (const p of this.players) {
          const d = c.s - p.s;
          if (p.x < -this.road.median && d > 0 && d < 150 && Math.abs(p.x - c.x) < 2 && !c.honk) {
            c.honk = 2.5; c.hurt = 1.5;
            this.emit('honk', { player: p.id, id: c.id, d });
          }
        }
      }
      this.sway(c, dt);
    }

    // Смещение после удара возвращается к полосе.
    sway(c, dt) {
      c.pushV += (-c.push * 2.2 - c.pushV * 2.4) * dt;
      c.push += c.pushV * dt;
      c.x = (c.base === undefined ? c.x : c.base) + c.push;
    }

    // ——— Коробка передач ———
    // Обороты, которые были бы на передаче g при нынешней скорости.
    // Последняя передача не упирается в отсечку: у красной зоны стрелка почти замирает, а скорость растёт дальше.
    rpmIn(p, g) {
      const k = p.vs / p.car.tops[g - 1];
      return (g === p.car.tops.length && k > 0.9 ? 0.98 - 0.08 * Math.exp((0.9 - k) / 0.08) : k) * p.car.redline;
    }

    // Слишком низкая передача для этой скорости не втыкается, чтобы не перекрутить мотор.
    engage(p, g) {
      if (g < 1 || g > p.car.tops.length) return false;
      if (!(p.gear && g > p.gear) && this.rpmIn(p, g) > p.car.redline * 1.05) { this.emit('grind', { player: p.id }); return false; }
      if (g !== p.gear) this.emit('shift', { player: p.id, up: g > p.gear, from: p.gear, to: g });
      p.gear = g; p.shiftT = p.car.shift;
      p.col = (g - 1) >> 1; p.row = g % 2 ? 1 : -1;
      return true;
    }

    // Команда с клавиш-стрелок. line: вверх — выше, вниз — ниже.
    // gate: рычаг ходит по прорезям настоящей механики 1-3-5 сверху и 2-4-6 снизу; вбок — только через нейтраль.
    shift(p, dir) {
      if (p.wrecked) return;
      if (p.stick === 'line') {
        if (dir === 'up') this.engage(p, p.gear + 1); else if (dir === 'down') this.engage(p, p.gear - 1);
      } else if (p.stick === 'gate') {
        if (dir === 'left' || dir === 'right') {
          const col = p.col + (dir === 'left' ? -1 : 1);
          if (col < 0 || col >= p.car.tops.length / 2) return;
          p.col = col; p.row = 0;
          if (p.gear) this.emit('neutral', { player: p.id });
          p.gear = 0;
        } else {
          const row = dir === 'up' ? 1 : -1;
          if (row !== p.row && !this.engage(p, p.col * 2 + (row > 0 ? 1 : 2))) { p.row = 0; p.gear = 0; }
        }
      }
    }

    // Рычаг, который ведут пальцем или мышью: col — колонка, row — 1 вверху, -1 внизу, 0 — нейтраль.
    // Возвращает false, если передача не воткнулась.
    lever(p, col, row) {
      if (p.wrecked || p.stick !== 'gate') return false;
      if (row && p.gear && col === p.col && row === p.row) return true;
      if (!row && p.gear) this.emit('neutral', { player: p.id });
      p.gear = 0; p.col = col; p.row = 0;
      return !row || this.engage(p, col * 2 + (row > 0 ? 1 : 2));
    }

    // Обороты и тяга мотора на колёсах, м/с².
    drivetrain(p, gas, dt) {
      const C = p.car, red = C.redline;
      p.shiftT = Math.max(0, p.shiftT - dt);
      if (p.stick === 'auto' && !p.shiftT && !p.wrecked) {
        const now = this.rpmIn(p, p.gear), brake = p.input.brake > 0.1;
        if (p.held) p.gear = 1;
        // Кикдаун: под газом сразу включается самая низкая передача, на которой мотор ещё не у отсечки.
        // На торможении передачи опускаются по одной, на свободном ходу обороты держатся низкими.
        let low = p.gear;
        if (gas) while (low > 1 && this.rpmIn(p, low - 1) < red * (p.wheel > 1 ? 0.6 : 0.8)) low--;
        else if (low > 1 && now < red * (brake ? 0.48 : 0.28) && this.rpmIn(p, low - 1) < red * (brake ? 0.8 : 0.6)) low--;
        if (low < p.gear) this.engage(p, low);
        else if (p.gear < C.tops.length && now > red * (gas ? (p.wheel > 2 && C.drive === 'rear' ? 0.78 : 0.97) : brake ? 0.9 : 0.62)) this.engage(p, p.gear + 1);
      }
      const linked = p.gear > 0 && p.shiftT < C.shift * 0.6 && !p.held;
      let aim, quick;
      if (linked) {
        aim = Math.max(C.idle, this.rpmIn(p, p.gear), gas && !C.range ? C.idle + 1800 : 0); quick = 0.035;
        if (!C.range) aim += (red - aim) * p.launch * 0.5;                                    // сцепление ещё схватывает
        aim = Math.max(aim, Math.min(red * 0.97, this.rpmIn(p, p.gear) + p.wheel / C.tops[p.gear - 1] * red));   // колёса крутятся быстрее дороги
      }
      else if (p.held) { aim = C.range ? 0 : Math.max(C.idle, Math.min(REV, red * 0.8)); quick = p.rpm < aim ? 0.38 : 0.12; }
      else if (p.gear) { aim = Math.max(C.idle, this.rpmIn(p, p.gear)); quick = 0.06; }
      else { aim = gas ? red * 1.03 : C.idle; quick = gas ? 0.32 : 0.6; }
      p.rpm += (aim - p.rpm) * (1 - Math.exp(-dt / quick));
      // Отсечка коротко гасит зажигание
      p.limit = Math.max(0, p.limit - dt);
      if (p.rpm >= red && gas && !p.limit) p.limit = 0.07;
      if (p.rpm > red) p.rpm = Math.max(red * 0.985, p.rpm - 9000 * dt);
      const cut = p.limit > 0 || p.shiftT > 0, fire = cut ? 0 : gas;
      p.load += (fire - p.load) * (1 - Math.exp(-dt / 0.04));
      const cam = C.vtec && p.rpm > C.vtec.rpm && gas ? 1 : 0;
      if (cam && !p.camOn) this.emit('vtec', { player: p.id });
      p.camOn = cam;
      p.vtec += (cam - p.vtec) * (1 - Math.exp(-dt / 0.06));
      p.boost += ((gas ? along(C.curve, p.rpm) : 0) - p.boost) * (1 - Math.exp(-dt / (C.lag || 0.02)));
      if (!linked) return 0;
      const top = C.tops[p.gear - 1];
      const torque = (C.lag ? p.boost : along(C.curve, p.rpm)) * (1 + (C.vtec ? C.vtec.gain * p.vtec : 0));
      return fire ? C.pull * torque / top * (1 + 0.4 * p.launch) : cut ? 0 : -14 * (p.rpm / red) / top * (gas ? 0 : 1);
    }

    // ——— Физика игрока ———
    stepPlayer(p, dt) {
      const W = this.wx, I = p.input;
      p.px = p.x; p.ps = p.s; p.pyaw = p.yaw; p.was = p.vs;
      const brake = p.wrecked ? 0.55 : I.brake, both = !p.wrecked && I.gas > 0.1 && brake > 0.1;
      // Две педали на месте: сцепление выжато, мотор крутится вхолостую. На ходу тормоз важнее газа.
      p.held = both && p.vs < 2 ? p.held + dt : 0;
      if (p.held) p.hot = p.car.range ? clamp(p.held / 0.8, 0, 1) : clamp((p.rpm - 2200) / 2600, 0, 1);   // у электромобиля вместо оборотов готовится сам мотор
      else if (p.hot) { if (I.gas && !p.wrecked) { p.launch = p.hot; if (p.car.drive !== 'all') p.wheel = p.hot * (p.car.power > 400 ? 9 : 2.5); this.emit('launch', { player: p.id, k: p.hot }); } p.hot = 0; }
      p.launch = I.gas && !brake ? Math.max(0, p.launch - dt / 1.5) : 0;
      const gas = p.wrecked || both && !p.held || !p.charge ? 0 : I.gas;
      // Руль поворачивается плавно: к упору медленнее, обратно быстрее.
      const aim = p.wrecked ? 0 : I.steer, rate = (aim * p.steer <= 0 && p.steer ? 6.5 : 3.6) * dt;
      p.steer += clamp(aim - p.steer, -rate, rate);
      const v = Math.hypot(p.vs, p.vx);

      let engine = this.drivetrain(p, gas, dt); const rear = p.car.drive === 'rear';
      if (p.car.blast && engine > 0) engine = p.free ? Math.min(engine, 12) : engine * (p.vs < 28 ? p.car.blast : 1);   // за заставкой меню едет спокойно
      // Пробуксовка: лишняя тяга раскручивает колёса, а крутящееся колесо держит дорогу хуже.
      // Прогретая резина на старте с двух педалей цепляется лучше.
      const full = 10.5 * W.grip * p.car.bite * (1 + 0.24 * p.launch), traction = full * (1 - p.car.slide * (0.1 + 0.9 * W.grip) * clamp(p.wheel / 3, 0, 1)), extra = engine - traction;
      if (extra > 0 && gas) p.wheel += extra * (rear ? 3.2 : 1.2) * dt; else p.wheel -= (p.shiftT > 0 ? 5 : gas ? 2.6 - extra * 1.6 : 45) * dt;
      const room = p.gear ? p.car.tops[p.gear - 1] * 0.97 - p.vs : 0;
      p.wheel = clamp(p.wheel, 0, Math.max(0, Math.min(room, rear ? 14 : 2.5)));
      const spin = clamp(p.wheel / 7, 0, 1) * (rear ? 1 : 0.1) * (0.35 + 0.65 * W.grip);
      p.burn = spin;
      let along = Math.min(engine, traction);
      const stop = brake * (12.5 * W.grip) * (p.car.stops || 1);
      // Воздух: у паспортной скорости разгон слабеет (в дождь и снег раньше), но не кончается: предела скорости нет.
      const wall = p.car.drag / KMH * W.top / WEATHER.clear.top;
      if (v > 0.3) along -= stop + (p.charge ? 0.35 : 3.5) + p.car.pull * 1.12 * v * v / (wall * wall * wall);
      else if (!gas) p.vs *= 1 - 4 * dt;   // почти остановилась: докатывается и встаёт
      if (engine > 0 && !brake && v > Math.min(wall, p.car.tops[p.car.tops.length - 1]) * 0.7) along = Math.max(along, gas * (0.6 + p.car.power / 550) * W.grip);
      const cos = Math.cos(p.yaw), sin = Math.sin(p.yaw), hold = this.corner(p, gas, brake, along / full, dt);
      p.spin = p.wheel > 0.8 ? 1 : 0;
      p.acc += (along - p.acc) * (1 - Math.exp(-dt / 0.09));
      p.vx += (Math.min(along, 20) * sin + hold * cos) * dt;
      p.vs += (along * cos - hold * sin) * dt;
      if (p.vs < 0) p.vs = 0;
      if (p.vs < 0.2 && p.wrecked) { p.vx *= 1 - 4 * dt; p.yawRate *= 1 - 4 * dt; }
      p.x += p.vx * dt;
      p.s += p.vs * dt;
      // Батарея: разряжается с каждым метром, пустая больше не тянет. На пустой трассе не садится, чтобы не обрывать замер
      if (p.car.range && !p.free && !this.empty && p.charge) {
        const was = p.charge;
        p.charge = Math.max(0, was - p.vs * dt / p.car.range);
        for (const k of [0.2, 0.1, 0]) if (was > k && p.charge <= k) { this.emit('charge', { player: p.id, left: k }); break; }
      }

      // Отбойники
      const half = Math.max(...shape(p.type, leanOf(p)).map(q => q[0]));
      p.scrape = Math.max(0, p.scrape - dt * 6);
      for (const sgn of [-1, 1]) {
        const lim = sgn < 0 ? this.road.xMin + half : this.road.xMax - half;
        if ((p.x - lim) * sgn <= 0) continue;
        p.x = lim;
        const hit = Math.max(0, p.vx * sgn);
        if (hit > 0.6) {
          this.damage(p, hit * hit * 0.42 + hit * 0.5, 'rail', { side: sgn, power: hit });
          p.yawRate -= sgn * Math.min(hit, 8) * 0.22;
        }
        p.vx = -p.vx * 0.28;
        p.vs = Math.max(0, p.vs - 7 * dt);
        p.scrape = 1; p.side = sgn;
        if (!p.wrecked && p.vs > 5) this.damage(p, 5 * dt, 'scrape');
      }
      p.hitCool = Math.max(0, p.hitCool - dt);
    }

    // Повороты по законам шин. Колесо тянет машину вбок, только когда смотрит не туда, куда катится: чем больше этот угол
    // увода, тем сильнее, но до предела peak, дальше шина скользит. Передняя и задняя оси считаются отдельно, их разница и
    // разворачивает кузов. Возвращает боковое ускорение (м/с², вправо от машины).
    corner(p, gas, brake, load, dt) {
      const W = this.wx, car = p.car, L = car.base, rear = L * car.nose, front = L - rear, G = 9.81;
      const cos = Math.cos(p.yaw), sin = Math.sin(p.yaw), u = p.vs * cos + p.vx * sin, w = p.vx * cos - p.vs * sin, U = Math.max(u, 3);
      const mu = W.lat * (0.5 + 0.5 * car.hold) * G;
      if (p.wrecked) {
        // Неуправляемая машина скользит всеми колёсами
        p.yawRate *= 1 - 1.1 * dt; p.yaw += p.yawRate * dt; p.wreckT += dt; p.turn += -p.turn * 3 * dt; p.slip = Math.abs(w); p.latG += -p.latG * 4 * dt;
        return -mu * 0.65 * Math.tanh(w / 2);
      }
      // Круг сцепления: колесо, занятое разгоном или торможением, хуже держит вбок. Сорванное в букс держит совсем слабо.
      const busy = clamp(load, 0, 1), fwd = car.drive === 'front' ? 1 : car.drive === 'all' ? 0.45 : 0, stop = 1 - brake * (0.4 - 0.2 * W.grip);
      const kF = stop * Math.sqrt(1 - 0.55 * busy * busy * fwd) * (car.drive === 'front' ? 0.9 : 1), kR = stop * Math.sqrt(1 - 0.5 * busy * busy * (1 - fwd)) * (1 - 0.5 * p.burn * (car.steady ? Math.abs(p.steer) : 1)) * (1.12 + Math.max(0, 0.5 - car.nose));
      const grip = a => Math.sin(1.5 * Math.atan(1.73 * a / W.peak));

      // Водитель: рулём задают, под каким углом к дороге ехать, и он крутит колёса так, чтобы туда прийти.
      // Быстрее, чем держат шины, повернуть нельзя: предел — mu / скорость. Вывернуть колёса мешает и сам руль: rack.
      const course = p.steer * Math.min(0.55, W.side * (0.5 + 0.5 * (car.sharp || 1)) / Math.max(Math.abs(u), 5)) * (1 + gas * (1 - W.grip) * 0.25);
      const need = clamp((Math.abs(course) < Math.abs(p.yaw) ? 4.2 : 3.4) * (car.sharp || 1) * (course - p.yaw), -0.92 * mu / U, 0.92 * mu / U);
      const slip0 = (w + front * p.yawRate) / U, ask = clamp((need * U + 0.32 * U * (need - p.yawRate)) / (mu * 1.73 * 1.5) * W.peak * 1.35, -1, 1);
      const cap = W.peak * (car.drive === 'front' ? 0.75 + 0.95 * Math.abs(p.steer) : 1.1);
      const lock = 0.62 / (1 + Math.max(0, u) / 55), rack = (1.9 / (1 + Math.max(0, u) / 28)) * dt;
      // Передний привод: резко выкрутил на скорости под газом, и колёса повёрнуты дальше, чем шины могут зацепиться. Нос плывёт наружу.
      const rush = car.drive === 'front' ? Math.sign(p.steer) * W.peak * 1.5 * p.steer * p.steer * (0.3 + 0.7 * gas) * clamp((u - 14) / 14, 0, 1) * clamp((course - p.yaw) * Math.sign(p.steer) / 0.04, 0, 1) : 0;
      const aim = u < 4 ? Math.atan(L * need / Math.max(u, 1.2)) : slip0 + clamp(ask + rush, -cap, cap);
      p.turn += clamp(clamp(aim, -lock, lock) - p.turn, -rack, rack);

      const aF = p.turn - Math.atan2(w + front * p.yawRate, U), aR = -Math.atan2(w - rear * p.yawRate, U);
      const F = grip(aF) * mu * car.nose * kF * (1 - 0.28 * p.under), R = grip(aR) * mu * (1 - car.nose) * kR, slow = 1 - clamp((u - 1.5) / 3.5, 0, 1);
      p.yawRate += (front * F - rear * R) / (front * rear * 1.1) * dt;
      // Когда корма поехала шире предела шин, её осаживают: на лёгком и среднем уровне почти как система стабилизации.
      const loose = clamp(Math.abs(aR) / W.peak - 0.7, 0, 1.5), wild = this.level.spin && car.drive === 'rear';
      p.yawRate *= 1 - loose * (wild ? 1.6 : 7) * dt;
      // Буксующая корма сама виляет в стороны: её ловят рулём. Послушные машины так не делают, их срывает только в повороте.
      const s = p.burn, wag = car.steady ? 0 : s;
      if (wag > 0.12 && !p.fish) p.fish = this.rand() < 0.5 ? 0.6 : 0.6 + Math.PI;
      p.fish = wag > 0.05 ? p.fish + dt * (2.6 + 1.1 * wag) : 0;
      p.yawRate += Math.sin(p.fish) * wag * (1.2 + 1.6 * W.grip) * Math.min(1, Math.abs(u) / 5) * dt;
      // Почти стоя шины просто катятся по дуге, на которую смотрят колёса.
      const roll = Math.max(0, u) * Math.tan(p.turn) / L;
      p.yawRate += (roll - p.yawRate) * slow * Math.min(1, 25 * dt);
      p.yaw += p.yawRate * dt;
      if (Math.abs(p.yaw) > 0.8) { p.yaw = Math.sign(p.yaw) * 0.8; p.yawRate = 0; }

      const over = a => Math.max(0, Math.abs(a) - 0.75 * W.peak) * U * 1.2;
      p.slip = Math.max(over(aR), over(aF) * 0.8);
      const plough = car.drive === 'front' ? clamp((Math.abs(aF) / W.peak - 1.05) / 0.45, 0, 1) * clamp((u - 12) / 12, 0, 1) : 0;
      p.under += (plough - p.under) * (1 - Math.exp(-dt / 0.12));
      this.balance(p, s, u, dt);
      const pull = (F * Math.cos(p.turn) + R) * (1 - slow) + (roll * rear - w) * 12 * slow + roll * u * slow;
      p.latG += (pull - p.latG) * (1 - Math.exp(-dt / 0.12));
      p.vs -= Math.abs(F * Math.sin(p.turn)) * dt;   // повёрнутые колёса тормозят
      return pull;
    }

    // Задний привод на сложных уровнях: газ в пол при вывернутом руле или резкий рывок рулём срывают корму.
    balance(p, spin, v, dt) {
      if (!this.level.spin || p.car.drive !== 'rear' || v < 2.5) { p.loose = 0; return; }
      const into = p.steer * Math.sign(p.yaw) > 0.35 ? 1 : 0, wide = Math.abs(p.yaw);   // руль туда же, куда занесло
      let push = into * spin * clamp((wide - 0.12) / 0.2, 0, 1.4) * (v < 22 ? 1.5 : 22 / v * 1.5);
      push += into * clamp((p.slip - 5.5) / 5, 0, 1) * p.input.gas * clamp(v / 40, 0, 1);
      push += clamp((p.slip - 9.3 / this.wx.grip) / 1.2, 0, 1) * clamp((v - 12) / 25, 0, 1.2);   // рывок рулём на скорости
      p.loose = push > 0.08 ? p.loose + push * dt : Math.max(0, p.loose - 1.6 * dt);
      if (p.loose < 0.62) return;
      p.yawRate += Math.sign(p.yaw) * (3.2 + 40 / (v + 8));
      this.fail(p, 'spin');
    }

    fail(p, why) {
      p.wrecked = true; p.why = why;
      this.emit('wreck', { player: p.id, why });
    }

    damage(p, amount, kind, extra) {
      if (p.wrecked) return;
      if (this.level.once) { if (kind === 'side' || kind === 'crash') p.health = 0; }
      else p.health = Math.max(0, p.health - amount * this.level.hit);
      if (kind !== 'scrape') {
        p.combo = 0; p.comboT = 0; p.lastSide = 0;
        this.emit('hit', Object.assign({ player: p.id, kind, amount }, extra));
      }
      if (p.health <= 0) {
        this.fail(p, 'hit');
      }
    }

    collide(p, c) {
      const T = TYPES[c.type], dx = p.x - c.x, ds = p.s - c.s;
      if (Math.abs(dx) > 4.5) return;
      const [ox, os] = overlap(shape(p.type, leanOf(p)), shape(c.type, turnOf(c) + (c.dir > 0 ? 0 : Math.PI)), dx, ds);
      if (ox <= 0) return;
      const cv = c.v * c.dir, heavy = T.l > 8;
      if (ox < os * 0.55) {
        // Притёрлись бортами
        const sgn = dx >= 0 ? 1 : -1, rel = Math.max(0, -p.vx * sgn);
        p.x += sgn * ox * (heavy ? 1 : 0.8);
        c.push -= heavy ? 0 : sgn * ox * 0.2;
        c.pushV -= heavy ? 0 : sgn * rel * 0.45;
        p.vx = sgn * (rel * 0.3 + 0.6);
        p.scrape = 1; p.side = -sgn;
        if (!p.hitCool) {
          this.damage(p, 3 + rel * rel * 0.35 + Math.abs(p.vs - cv) * (c.dir < 0 ? 0.35 : 0.07), 'side', { side: -sgn, power: rel + 2 });
          p.yawRate += sgn * Math.min(rel, 6) * 0.12;
          p.hitCool = 0.35;
        }
        c.hurt = 2.5;
      } else {
        // Удар в лоб или в корму
        const front = ds < 0, rel = front ? p.vs - cv : cv - p.vs;
        p.s += (front ? -1 : 1) * os;
        if (rel > 0) {
          const share = heavy ? 0.95 : 0.6;
          const next = p.vs + (cv - p.vs) * share;
          if (c.dir > 0) c.v = Math.max(0, c.v + (p.vs - cv) * (1 - share));
          else c.v = 0;
          p.vs = Math.max(0, front ? next - rel * 0.08 : next);
          if (!p.hitCool) {
            p.yawRate += (dx >= 0 ? 1 : -1) * Math.min(rel, 40) * 0.05;
            this.damage(p, 2 + rel * rel * (front ? 0.13 : 0.05), 'crash', { power: rel, side: 0 });
            p.hitCool = 0.35;
          }
        }
        c.hurt = 4;
        c.pushV += (dx >= 0 ? -1 : 1) * Math.min(Math.abs(rel), 20) * (heavy ? 0.02 : 0.14);
      }
    }

    // Обгоны впритирку и «шашки» — поочерёдно слева и справа.
    judge(p, c) {
      const now = c.s - p.s, was = c.rel[p.id];
      c.rel[p.id] = now;
      if (was === undefined || was <= 0 || now > 0 || p.wrecked) return;
      const dv = p.vs - c.v * c.dir;
      const room = Math.abs(p.x - c.x) - (TYPES[p.type].w + TYPES[c.type].w) / 2;
      if (c.dir > 0) p.passes++;
      if (dv < 5.5 || room > 5) return;
      if (room > 1.35) { if (c.dir > 0) p.score += 20 * this.level.pay; return; }
      const side = p.x < c.x ? -1 : 1;
      const weave = c.dir > 0 && p.comboT > 0 && p.lastSide === -side;
      const kind = c.dir < 0 ? 'oncoming' : weave ? 'weave' : 'tight';
      p.combo = Math.min(10, p.combo + 1);
      p.topCombo = Math.max(p.topCombo, p.combo);
      p.comboT = 4.5;
      if (c.dir > 0) p.lastSide = side;
      p.tight++;
      if (weave) p.weaves++;
      const points = Math.round((room < 0.6 ? 150 : 100) * (kind === 'tight' ? 1 : 2) * p.combo * this.level.pay);
      p.score += points;
      this.emit('pass', { player: p.id, kind, points, combo: p.combo, side, close: room < 0.6 });
    }

    moveCars(dt) { for (const c of this.cars) this.stepCar(c, dt); }

    // Очки за скорость, встречка, простой и таймер серии
    tally(p, dt) {
      if (p.wrecked) return;
      const wrongWay = p.x < -this.road.median * 0.5 && !this.road.barrier;
      p.score += p.vs * dt * (p.vs > 28 ? 0.5 : 0.1) * (wrongWay ? 3 : 1) * this.level.pay;
      if (wrongWay) p.oncomingM += p.vs * dt;
      p.wrongWay = wrongWay;
      p.topSpeed = Math.max(p.topSpeed, p.vs);
      // Пустая трасса: очков нет, в счёт идёт лучшая скорость. Секундомер запускается, когда машина трогается с места.
      if (this.empty) {
        p.score = p.topSpeed * KMH;
        if (p.vs < 0.3) { p.clock = 0; p.mark = 0; } else p.clock += dt;
        if (p.vs * KMH >= (p.mark + 1) * 100) { 
          // Точный момент внутри шага: сотня может прийти быстрее, чем за три шага физики
          p.mark++; const t = p.clock - dt * clamp((p.vs - p.mark * 100 / KMH) / Math.max(p.vs - p.was, 1e-6), 0, 1);
          p.marks[p.mark] = Math.min(p.marks[p.mark] || Infinity, t); this.emit('mark', { player: p.id, v: p.mark * 100, t });
        }
      }
      // Стоять посреди трассы можно не дольше десяти секунд
      p.still = p.vs < 1 && !p.free && !(this.empty && p.topSpeed < 1) ? p.still + dt : 0;
      if (!p.charge && p.still >= 1) this.fail(p, 'empty');
      else if (p.still >= IDLE) this.fail(p, 'idle');
      if (p.comboT > 0 && (p.comboT -= dt) <= 0) { p.combo = 0; p.lastSide = 0; }
    }

    // На тысячах километров в час машина за один шаг пролетает больше чужого корпуса: останавливаем её у первого бампера на пути
    sweep(p) {
      for (const c of this.cars) {
        const reach = (TYPES[p.type].l + TYPES[c.type].l) / 2;
        if (Math.abs(p.x - c.x) < (TYPES[p.type].w + TYPES[c.type].w) / 2 - 0.1 && c.ps - p.ps >= reach && c.s - p.s < reach - 0.5) p.s = c.s - reach + 0.5;
      }
    }

    step(dt) {
      this.time += dt;
      for (const p of this.players) this.stepPlayer(p, dt);
      this.moveCars(dt);
      for (const p of this.players) {
        if (p.vs * dt > 2) this.sweep(p);
        for (const c of this.cars) {
          if (Math.abs(c.s - p.s) < 14) this.collide(p, c);
          this.judge(p, c);
        }
        this.tally(p, dt);
      }
      this.feed();
    }
  }

  // Простой водитель: едет за заставкой меню и гоняет автоматические проверки физики.
  function autopilot(world, p, cruise = 38) {
    const lanes = world.road.own, reach = 30 + p.vs * (world.wx.grip < 0.5 ? 2.6 : 1.8);
    let best = 0, bestScore = -1e9;
    for (let i = 0; i < lanes.length; i++) {
      let room = reach;
      for (const c of world.cars) {
        if (c.dir < 0) continue;
        const near = Math.abs(c.x - lanes[i]) < 2.3 || c.change && c.change.lane === i;
        const d = c.s - p.s;
        if (near && d > -8 && d < reach) room = Math.min(room, Math.max(0, d - 8) + Math.max(0, c.v - p.vs + 8));
      }
      const score = room - Math.abs(lanes[i] - p.x) * 3.2;
      if (score > bestScore) { bestScore = score; best = i; }
    }
    const err = lanes[best] - p.x;
    p.input.steer = clamp(err * 0.42 - p.vx * (world.wx.grip < 0.5 ? 0.34 : 0.2), -1, 1);
    const lead = world.ahead({ type: p.type, dir: 1, s: p.s }, p.x);
    const danger = lead.gap < 8 + Math.max(0, p.vs - lead.v) * (1.1 / Math.max(0.4, world.wx.grip));
    p.input.brake = danger && p.vs > lead.v ? 0.8 : 0;
    p.input.gas = !danger && p.vs < cruise ? 1 : 0;
  }

  root.Shashki = { World, leanOf, turnOf, shape, overlap, IDLE, WEATHER, TYPES, GARAGE, LEVELS, levelFits, stickFor, LANE, OWN, ONCOMING, KMH, roadFor, autopilot, clamp, rng };
})(typeof window === 'undefined' ? globalThis : window);
