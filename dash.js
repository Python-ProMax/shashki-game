// Приборы: стрелочный тахометр со скоростью и передачей и схема рычага механики. Рисуются в SVG, стрелки двигает update().
(function () {
  const NS = 'http://www.w3.org/2000/svg', { clamp } = Shashki;
  const el = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text !== undefined) e.textContent = text; return e; };
  const at = (deg, r) => [120 + Math.sin(deg * Math.PI / 180) * r, 120 - Math.cos(deg * Math.PI / 180) * r];
  const arc = (a, b, r) => { const [x0, y0] = at(a, r), [x1, y1] = at(b, r); return `M${x0} ${y0}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${x1} ${y1}`; };
  const FROM = -132, SWEEP = 264;

  class Dash {
    constructor(dial, gate) { this.dial = dial; this.gate = gate; this.seen = {}; }

    // Шкала своя у каждой машины: разметка, красная зона, порог V-CAM.
    set(p) {
      const info = ShashkiCars[p.type], car = p.car, max = info.dial * 1000, ang = r => FROM + SWEEP * r / max, s = this.dial;
      this.ang = ang; this.max = max; this.seen = {};
      s.replaceChildren(
        el('circle', { cx: 120, cy: 120, r: 118, class: 'bezel' }), el('circle', { cx: 120, cy: 120, r: 111, class: 'face' }),
        el('path', { d: arc(ang(car.redline - 200), ang(max), 101), class: 'red' }));
      if (car.vtec) s.append(el('path', { d: arc(ang(car.vtec.rpm), ang(car.redline - 200), 101), class: 'cam' }));
      for (let r = 0; r <= max; r += 250) {
        const big = r % 1000 === 0, mid = r % 500 === 0, a = ang(r), [x0, y0] = at(a, 106), [x1, y1] = at(a, big ? 90 : mid ? 96 : 100);
        s.append(el('path', { d: `M${x0} ${y0}L${x1} ${y1}`, class: (big ? 'tick big' : 'tick') + (r >= car.redline - 200 ? ' hot' : '') }));
        if (big) { const [x, y] = at(a, 76); s.append(el('text', { x, y: y + 7, class: 'num' + (r >= car.redline - 200 ? ' hot' : '') }, r / 1000)); }
      }
      s.append(el('text', { x: 120, y: 76, class: 'unit' }, '×1000 об/мин'));
      this.lamp = el('text', { x: 120, y: 95, class: 'lamp' }, car.vtec ? 'V-CAM' : ''); s.append(this.lamp);
      this.needle = el('g', { class: 'needle' }); this.needle.append(el('path', { d: 'M117.5 142L118.8 26H121.2L122.5 142Z' }), el('circle', { cx: 120, cy: 120, r: 11, class: 'hub' }));
      s.append(this.needle);
      this.speed = el('text', { x: 120, y: 181, class: 'kmh' }, '0'); this.gear = el('text', { x: 120, y: 222, class: 'gear' }, '1');
      s.append(this.speed, el('text', { x: 120, y: 196, class: 'unit' }, 'км/ч'), this.gear);
      this.box = car.box;

      this.gate.toggleAttribute('hidden', car.box !== 'manual');
      this.gate.style.display = car.box === 'manual' ? '' : 'none';
      if (car.box === 'manual') {
        const n = Math.ceil(car.tops.length / 2), X = i => 30 + i * 45, g = this.gate;
        let d = `M${X(0)} 70H${X(n - 1)}`;
        for (let i = 0; i < n; i++) d += `M${X(i)} 36V104`;
        g.replaceChildren(el('rect', { x: 2, y: 2, width: 146, height: 136, rx: 16, class: 'plate' }), el('path', { d, class: 'slot' }));
        this.marks = car.tops.map((_, i) => { const t = el('text', { x: X(i >> 1), y: i % 2 ? 130 : 24, class: 'mark' }, i + 1); g.append(t); return t; });
        this.knob = el('circle', { r: 11, class: 'knob' }); g.append(this.knob);
        this.X = X; this.at = { x: X(p.col), y: 70 - p.row * 34 };
      }
    }

    update(p, kmh) {
      const put = (k, v, f) => { if (this.seen[k] !== v) { this.seen[k] = v; f(v); } };
      this.needle.setAttribute('transform', `rotate(${this.ang(clamp(p.rpm, 0, this.max)).toFixed(2)} 120 120)`);
      put('v', String(Math.round(p.vs * kmh)), v => { this.speed.textContent = v; });
      const label = this.box === 'auto' ? 'D' : this.box === 'robot' ? 'D' + p.gear : p.gear || 'N';
      put('g', label, v => { this.gear.textContent = v; });
      put('hot', p.stick !== 'auto' && p.rpm > p.car.redline * 0.93, v => this.dial.classList.toggle('beep', v));
      put('cam', !!p.camOn, v => this.lamp.classList.toggle('on', v));
      if (this.box === 'manual') {
        // Рычаг идёт по прорезям: сперва в нейтраль, потом вбок, потом на передачу
        const k = this.at, tx = this.X(p.col), ty = 70 - p.row * 34, go = (v, to) => v + clamp(to - v, -13, 13);
        if (Math.abs(k.x - tx) > 0.5) { if (Math.abs(k.y - 70) > 0.5) k.y = go(k.y, 70); else k.x = go(k.x, tx); } else k.y = go(k.y, ty);
        this.knob.setAttribute('cx', k.x); this.knob.setAttribute('cy', k.y);
        put('m', p.gear, v => this.marks.forEach((m, i) => m.classList.toggle('on', i + 1 === v)));
      }
    }
  }
  window.ShashkiDash = Dash;
})();
