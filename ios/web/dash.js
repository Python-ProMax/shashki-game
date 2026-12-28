// Приборы: стрелочные тахометр и спидометр и рычаг механики. Рисуются в SVG, стрелки двигает update(), рычаг можно вести пальцем.
(function () {
  const NS = 'http://www.w3.org/2000/svg', { clamp } = Shashki;
  const el = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text !== undefined) e.textContent = text; return e; };
  const at = (deg, r) => [120 + Math.sin(deg * Math.PI / 180) * r, 120 - Math.cos(deg * Math.PI / 180) * r];
  const arc = (a, b, r) => { const [x0, y0] = at(a, r), [x1, y1] = at(b, r); return `M${x0} ${y0}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${x1} ${y1}`; };
  const FROM = -132, SWEEP = 264;

  const RAIL = 85, REACH = 35, FLOAT = 7;             // рычаг: нейтраль, ход до передачи, насколько ручка выше прорези

  class Dash {
    // onLever(col, row) двигает рычаг в игре и возвращает false, если передача не воткнулась
    constructor(dial, speedo, gate, onLever) {
      this.dial = dial; this.speedo = speedo; this.gate = gate; this.onLever = onLever; this.seen = {};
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

    // Круглый прибор: шкала от нуля до max, major — шаг с цифрой, step — самая мелкая риска
    scale(svg, { max, major, mid, step, unit, hot = Infinity, name = v => v, size = '' }) {
      const ang = v => FROM + SWEEP * v / max;
      svg.replaceChildren(el('circle', { cx: 120, cy: 120, r: 118, class: 'bezel' }), el('circle', { cx: 120, cy: 120, r: 111, class: 'face' }));
      if (hot < max) svg.append(el('path', { d: arc(ang(hot), ang(max), 101), class: 'red' }));
      const top = svg.lastChild;
      for (let v = 0; v <= max; v += step) {
        const big = v % major === 0, a = ang(v), [x0, y0] = at(a, 106), [x1, y1] = at(a, big ? 90 : v % mid === 0 ? 96 : 100), h = v >= hot ? ' hot' : '';
        svg.append(el('path', { d: `M${x0} ${y0}L${x1} ${y1}`, class: (big ? 'tick big' : 'tick') + h }));
        if (big) { const [x, y] = at(a, 74); svg.append(el('text', { x, y: y + 7, class: 'num ' + size + h }, name(v))); }
      }
      svg.append(el('text', { x: 120, y: 76, class: 'unit' }, unit));
      const needle = el('g', { class: 'needle' }); needle.append(el('path', { d: 'M117.5 142L118.8 26H121.2L122.5 142Z' }), el('circle', { cx: 120, cy: 120, r: 11, class: 'hub' }));
      return { ang, max, needle, top, turn: v => needle.setAttribute('transform', `rotate(${ang(clamp(v, 0, max)).toFixed(2)} 120 120)`) };
    }

    // Шкалы свои у каждой машины: разметка, красная зона, порог V-CAM, предел скорости.
    set(p) {
      const info = ShashkiCars[p.type], car = p.car, red = car.redline - 200;
      this.seen = {}; this.drag = null; this.box = car.box;
      const T = this.tacho = this.scale(this.dial, { max: info.dial * 1000, major: 1000, mid: 500, step: 250, unit: '×1000 об/мин', hot: red, name: v => v / 1000 });
      if (car.vtec) T.top.after(el('path', { d: arc(T.ang(car.vtec.rpm), T.ang(red), 101), class: 'cam' }));
      this.lamp = el('text', { x: 120, y: 95, class: 'lamp' }, car.vtec ? 'V-CAM' : '');
      this.gear = el('text', { x: 120, y: 196, class: 'gear' }, '1');
      this.dial.append(this.lamp, this.gear, el('text', { x: 120, y: 216, class: 'unit' }, 'передача'), T.needle);

      const max = Math.ceil(parseFloat(info.top) * 1.08 / 20) * 20, wide = max > 240;
      const V = this.meter = this.scale(this.speedo, { max, major: wide ? 40 : 20, mid: wide ? 20 : 10, step: wide ? 10 : 5, unit: 'км/ч', size: 'small' });
      this.speed = el('text', { x: 120, y: 196, class: 'kmh' }, '0');
      this.speedo.append(this.speed, V.needle);

      const manual = car.box === 'manual', g = this.gate;
      this.lever = manual && p.stick === 'gate';
      g.style.display = manual ? '' : 'none'; g.classList.toggle('live', this.lever); g.classList.remove('grab');
      if (manual) this.plate(car.tops.length, p);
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
      this.tacho.turn(p.rpm); this.meter.turn(p.vs * kmh);
      put('v', String(Math.round(p.vs * kmh)), v => { this.speed.textContent = v; });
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
