// Приборы: стрелочный тахометр с электронным спидометром внутри и рычаг механики. У электромобиля вместо тахометра шкала заряда. Рисуются в SVG, стрелки двигает update(), рычаг можно вести пальцем.
(function () {
  const NS = 'http://www.w3.org/2000/svg', { clamp } = Shashki;
  const el = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text !== undefined) e.textContent = text; return e; };
  const at = (deg, r) => [120 + Math.sin(deg * Math.PI / 180) * r, 120 - Math.cos(deg * Math.PI / 180) * r];
  const arc = (a, b, r) => { const [x0, y0] = at(a, r), [x1, y1] = at(b, r); return `M${x0} ${y0}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${x1} ${y1}`; };
  const FROM = -132, SWEEP = 264;

  const RAIL = 85, REACH = 35, FLOAT = 7;             // рычаг: нейтраль, ход до передачи, насколько ручка выше прорези

  class Dash {
    // onLever(col, row) двигает рычаг в игре и возвращает false, если передача не воткнулась
    constructor(dial, gate, onLever) {
      this.dial = dial; this.gate = gate; this.onLever = onLever; this.seen = {};
      gate.addEventListener('pointerdown', e => {
        if (!this.lever || this.drag) return;
        e.preventDefault(); gate.setPointerCapture(e.pointerId);
        const q = this.point(e), k = this.at;
        this.drag = { id: e.pointerId, dx: k.x - q.x, dy: k.y - q.y, x: k.x, y: k.y, row: this.row, col: this.col };
        gate.classList.add('grab');
      });
      gate.addEventListener('pointermove', e => { if (this.drag && e.pointerId === this.drag.id) this.pull(this.point(e)); });
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) gate.addEventListener(ev, e => { if (this.drag && e.pointerId === this.drag.id) this.letGo(); });
      gate.addEventListener('contextmenu', e => e.preventDefault());
    }

    // Шкала своя у каждой машины: разметка, красная зона, порог V-CAM. Скорость — цифрами на экране внутри.
    set(p) {
      if (p.car.range) return this.setCharge(p);
      this.dial.setAttribute('aria-label', 'Тахометр и скорость');
      const info = ShashkiCars[p.type], car = p.car, red = car.redline - 200, max = this.max = info.dial * 1000, s = this.dial;
      const ang = this.ang = v => FROM + SWEEP * v / max;
      this.seen = {}; this.drag = null; this.box = car.box;
      s.replaceChildren(el('circle', { cx: 120, cy: 120, r: 118, class: 'bezel' }), el('circle', { cx: 120, cy: 120, r: 111, class: 'face' }), el('path', { d: arc(ang(red), ang(max), 101), class: 'red' }));
      if (car.vtec) s.append(el('path', { d: arc(ang(car.vtec.rpm), ang(red), 101), class: 'cam' }));
      for (let v = 0; v <= max; v += 250) {
        const big = v % 1000 === 0, a = ang(v), [x0, y0] = at(a, 106), [x1, y1] = at(a, big ? 90 : v % 500 === 0 ? 96 : 100), hot = v >= red ? ' hot' : '';
        s.append(el('path', { d: `M${x0} ${y0}L${x1} ${y1}`, class: (big ? 'tick big' : 'tick') + hot }));
        if (big) { const [x, y] = at(a, 75); s.append(el('text', { x, y: y + 7, class: 'num' + hot }, v / 1000)); }
      }
      this.lamp = el('text', { x: 120, y: 92, class: 'lamp' }, car.vtec ? 'V-CAM' : '');
      this.speed = el('text', { x: 158, y: 183, class: 'kmh' }, '0'); this.gear = el('text', { x: 120, y: 222, class: 'gear' }, '1');
      this.needle = el('g', { class: 'needle' }); this.needle.append(el('path', { d: 'M117.5 142L118.8 26H121.2L122.5 142Z' }), el('circle', { cx: 120, cy: 120, r: 11, class: 'hub' }));
      s.append(el('text', { x: 120, y: 74, class: 'unit' }, '×1000 об/мин'), this.lamp, el('rect', { x: 74, y: 144, width: 92, height: 54, rx: 7, class: 'lcd' }),
        el('text', { x: 158, y: 183, class: 'kmh ghost' }, '888'), this.speed, el('text', { x: 120, y: 194, class: 'unit' }, 'км/ч'), this.gear, this.needle);

      const manual = car.box === 'manual', g = this.gate;
      this.lever = manual && p.stick === 'gate';
      g.style.display = manual ? '' : 'none'; g.classList.toggle('live', this.lever); g.classList.remove('grab');
      if (manual) this.plate(car.tops.length, p);
    }

    // Электромобиль: оборотов нет. По кругу шкала заряда из сорока делений, снизу отдача моторов, в середине скорость и сколько осталось проехать
    setCharge(p) {
      const s = this.dial, bars = 40, step = SWEEP / bars;
      s.setAttribute('aria-label', 'Заряд батареи и скорость');
      this.seen = {}; this.drag = null; this.box = p.car.box; this.lever = false; this.bars = [];
      s.replaceChildren(el('circle', { cx: 120, cy: 120, r: 118, class: 'bezel' }), el('circle', { cx: 120, cy: 120, r: 111, class: 'face' }));
      for (let i = 0; i < bars; i++) { const a = FROM + step * i; this.bars.push(el('path', { d: arc(a + 0.9, a + step - 0.9, 98), class: 'cell' })); }
      this.power = el('path', { d: arc(FROM, -FROM, 82), class: 'watt', pathLength: 100, 'stroke-dasharray': '0 200' });
      this.left = el('text', { x: 120, y: 76, class: 'charge' }, '100%'); this.range = el('text', { x: 120, y: 208, class: 'range' }, '');
      this.speed = el('text', { x: 172, y: 140, class: 'kmh big' }, '0');
      s.append(...this.bars, el('path', { d: arc(FROM, -FROM, 82), class: 'watt bed' }), this.power, this.left,
        el('rect', { x: 62, y: 92, width: 116, height: 64, rx: 8, class: 'lcd' }), el('text', { x: 172, y: 140, class: 'kmh big ghost' }, '888'), this.speed,
        el('text', { x: 120, y: 178, class: 'unit' }, 'км/ч'), el('path', { d: 'M124 186L113 200H119L116 211L128 196H121Z', class: 'bolt-sign', transform: 'translate(-52 -2)' }), this.range);
      this.gate.style.display = 'none'; this.gate.classList.remove('live', 'grab'); this.dial.classList.remove('beep');
    }
    updateCharge(p, kmh, put) {
      put('v', String(Math.round(p.vs * kmh)), v => { this.speed.textContent = v; this.speed.classList.toggle('long', v.length > 3); this.speed.classList.toggle('huge', v.length > 4); });
      put('c', Math.ceil(p.charge * 100), v => {
        this.left.textContent = v + '%';
        this.dial.dataset.low = v <= 10 ? '2' : v <= 25 ? '1' : '';
        this.bars.forEach((b, i) => b.classList.toggle('on', i < Math.ceil(v / 100 * this.bars.length)));
      });
      put('r', Math.ceil(p.charge * p.car.range / 100), v => { this.range.textContent = (v / 10).toFixed(1).replace('.', ',') + ' км'; });
      put('w', Math.round(p.load * 100), v => this.power.setAttribute('stroke-dasharray', `${v} 200`));
    }

    // Кулиса: накладка с прорезями, чехол, шток и ручка
    plate(gears, p) {
      const n = this.cols = Math.ceil(gears / 2), g = this.gate, X = this.X = i => 30 + i * 45;
      this.gears = gears;
      let d = `M${X(0)} ${RAIL}H${X(n - 1)}`;
      for (let i = 0; i < gears; i++) d += `M${X(i >> 1)} ${RAIL}V${RAIL + (i % 2 ? REACH : -REACH)}`;
      const grad = (id, kind, stops, more) => { const e = el(kind, { id, ...more }); stops.forEach(([o, c]) => e.append(el('stop', { offset: o, 'stop-color': c }))); return e; };
      const defs = el('defs', {});
      defs.append(
        grad('gMetal', 'linearGradient', [[0, '#8d969d'], [0.35, '#5d666d'], [0.5, '#7b858c'], [1, '#394046']], { x1: 0, y1: 0, x2: 1, y2: 1 }),
        grad('gKnob', 'radialGradient', [[0, '#6d747b'], [0.35, '#2b3036'], [1, '#07090b']], { cx: 0.36, cy: 0.28, r: 0.8 }),
        grad('gRod', 'linearGradient', [[0, '#5c656c'], [0.45, '#f1f4f6'], [1, '#6a737a']], { x1: 0, y1: 0, x2: 1, y2: 0 }));
      g.replaceChildren(defs, el('rect', { x: 2, y: 2, width: 146, height: 166, rx: 18, class: 'plate' }),
        el('path', { d, class: 'lip' }), el('path', { d, class: 'slot' }));
      for (const [x, y] of [[13, 13], [137, 13], [13, 157], [137, 157]]) g.append(el('circle', { cx: x, cy: y, r: 3.6, class: 'bolt' }), el('path', { d: `M${x - 2} ${y - 1.4}l4 2.800`, class: 'cut' }));
      this.marks = Array.from({ length: gears }, (_, i) => { const t = el('text', { x: X(i >> 1), y: i % 2 ? 156 : 27, class: 'mark' }, i + 1); g.append(t); return t; });
      this.boot = el('ellipse', { rx: 13, ry: 9, class: 'boot' });
      this.rod = el('path', { class: 'rod' });
      this.knob = el('g', { class: 'knob' });
      this.knob.append(el('circle', { r: 16, class: 'ball' }), el('path', { d: 'M-6 -5V5M0 -5V5M6 -5V0M-6 0H6', class: 'etch' }), el('ellipse', { cx: -5, cy: -8, rx: 5, ry: 3, class: 'shine' }));
      g.append(this.boot, this.rod, this.knob);
      this.col = p.col; this.row = p.row; this.at = { x: X(p.col), y: RAIL - p.row * REACH }; this.place();
    }
    place() {
      const { x, y } = this.at, ky = y - FLOAT;
      this.boot.setAttribute('cx', x); this.boot.setAttribute('cy', y);
      this.rod.setAttribute('d', `M${x - 3.5} ${y}L${x - 2.5} ${ky}H${x + 2.5}L${x + 3.5} ${y}Z`);
      this.knob.setAttribute('transform', `translate(${x} ${ky})`);
    }

    // ——— Рычаг в руке ———
    point(e) { const m = this.gate.getScreenCTM().inverse(); return { x: e.clientX * m.a + e.clientY * m.c + m.e, y: e.clientX * m.b + e.clientY * m.d + m.f }; }
    // Ручка идёт за пальцем, но только по прорезям: вбок через нейтраль, в передачу по своей колонке
    pull(q) {
      const D = this.drag, x = q.x + D.dx, y = q.y + D.dy, n = Math.max(1, Math.ceil(Math.hypot(x - D.x, y - D.y) / 3)), x0 = D.x, y0 = D.y;
      for (let i = 1; i <= n; i++) this.slide(x0 + (x - x0) * i / n, y0 + (y - y0) * i / n);
      // Палец ушёл дальше упора: обратный ход начинается сразу
      const over = (v, lo, hi) => v < lo ? lo - v : v > hi ? hi - v : 0, fx = over(x, this.X(0) - 12, this.X(this.cols - 1) + 12), fy = over(y, RAIL - REACH - 8, RAIL + REACH + 8);
      D.dx += fx; D.dy += fy; D.x = x + fx; D.y = y + fy;
      this.place();
    }
    slide(x, y) {
      const k = this.at, D = this.drag, off = y - RAIL;
      if (k.y === RAIL) {
        const c = clamp(Math.round((x - 30) / 45), 0, this.cols - 1), way = off < 0 || c * 2 + 2 <= this.gears;
        k.x = clamp(x, this.X(0), this.X(this.cols - 1));
        if (Math.abs(off) > 9 && way && Math.abs(k.x - this.X(c)) < 16) { D.col = c; k.x = this.X(c); k.y = y; } else D.col = c;
      } else if (Math.abs(off) < 7 && Math.abs(x - k.x) > 9 || (off > 0 && D.col * 2 + 2 > this.gears)) { k.y = RAIL; D.stuck = false; }
      else k.y = y;
      if (k.y !== RAIL) {
        if (Math.abs(off) < 8) D.stuck = false;
        const far = D.stuck ? 14 : REACH; k.y = clamp(k.y, RAIL - far, RAIL + far);
      }
      const h = k.y - RAIL, side = h < 0 ? 1 : -1, row = Math.abs(h) > (D.row === side ? 12 : 18) ? side : 0;
      if (row !== D.row || row === 0 && D.col !== this.col) {
        D.row = row;
        if (!this.onLever(D.col, row) && row) { D.row = 0; D.stuck = true; k.y = RAIL - row * 14; }
      }
    }
    // Отпустили: включённая передача дощёлкивается, нейтраль пружиной уходит на середину, к третьей и четвёртой
    letGo() {
      const D = this.drag, h = this.at.y - RAIL;
      if (!D.row && !D.stuck && Math.abs(h) > 9 && this.onLever(D.col, h < 0 ? 1 : -1)) D.row = 1;   // почти довёл: передача встаёт сама
      this.drag = null; this.gate.classList.remove('grab');
      if (!D.row) this.onLever(1, 0);
    }

    update(p, kmh) {
      const put = (k, v, f) => { if (this.seen[k] !== v) { this.seen[k] = v; f(v); } };
      if (p.car.range) return this.updateCharge(p, kmh, put);
      this.needle.setAttribute('transform', `rotate(${this.ang(clamp(p.rpm, 0, this.max)).toFixed(2)} 120 120)`);
      put('v', String(Math.round(p.vs * kmh)), v => { this.speed.textContent = v; this.speed.classList.toggle('long', v.length > 3); this.speed.classList.toggle('huge', v.length > 4); });
      const label = this.box === 'auto' ? 'D' : this.box === 'robot' ? 'D' + p.gear : p.gear || 'N';
      put('g', label, v => { this.gear.textContent = v; });
      put('hot', p.stick !== 'auto' && p.rpm > p.car.redline * 0.93, v => this.dial.classList.toggle('beep', v));
      put('cam', !!p.camOn, v => this.lamp.classList.toggle('on', v));
      if (this.box === 'manual') {
        this.col = p.col; this.row = p.row;
        if (!this.drag) {
          // Рычаг идёт по прорезям: сперва в нейтраль, потом вбок, потом на передачу
          const k = this.at, tx = this.X(p.col), ty = RAIL - p.row * REACH, go = (v, to) => v + clamp(to - v, -13, 13);
          if (Math.abs(k.x - tx) > 0.5) { if (Math.abs(k.y - RAIL) > 0.5) k.y = go(k.y, RAIL); else k.x = go(k.x, tx); } else k.y = go(k.y, ty);
          this.place();
        }
        put('m', p.gear, v => this.marks.forEach((m, i) => m.classList.toggle('on', i + 1 === v)));
      }
    }
  }
  window.ShashkiDash = Dash;
})();
