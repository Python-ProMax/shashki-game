// Звук игры. Мотор, сигналы, шины, удары и погода — живые записи из engines.js и sounds.js.
// В браузере досчитываются только свист турбины, вой компрессора, сброс клапана и ветер.
(function () {
  const { clamp } = Shashki;
  const PAD = 0.1;                       // запас по краям каждой петли: MP3 сдвигает начало
  const HORNS = [['horn1s', 'horn1'], ['horn2', 'horn2'], ['horn3s', 'horn3'], ['horn4', 'horn4']];
  const REDLINE = { hnx: 8000, mga: 7200, fgt: 6400, ldp: 6500, bmx: 7000, e34: 6500, e36: 6500, mgw: 6000, tlc: 5600, xiu: 27200, m90: 7000, p91: 7500, f8s: 8900, m60: 8250, byu: 30500, ek9: 11000, m9s: 7000 };
  const LOUD = { hnx: 0.55, mga: 0.88, fgt: 0.8, ldp: 0.8, bmx: 0.86, e34: 0.8, e36: 0.84, mgw: 0.82, tlc: 0.74, xiu: 0.62, m90: 0.86, p91: 0.84, f8s: 0.84, m60: 0.86, byu: 0.62, ek9: 0.95, m9s: 0.95 };   // записи разной громкости, здесь они выровнены
  const SPOOL = { mga: 1, bmx: 0.6, m90: 0.6, p91: 0.75, ek9: 1.5, m9s: 1.2 };                    // свист турбин
  const POPS = { mga: [1, 0.45], bmx: [2, 0.4], m90: [2, 0.4], m60: [1, 0.35], f8s: [2, 0.45], p91: [1, 0.35], ek9: [3, 0.6], m9s: [2, 0.6] };   // хлопки при переключении вверх
  const SOFT = { ldp: 0.6, tlc: 0.7 };                                        // верх почти не раскрывается: мотор звучит глуше
  // Машины без своей записи: BYU9 звучит моторами XiU7u, HCEK9 — рядной четвёркой MGA45, а на злых кулачках записью HNX
  const voice = car => car === 'm9s' ? window.ShashkiEngines.m90 : car === 'byu' ? window.ShashkiEngines.xiu : car === 'ek9' ? window.ShashkiEngines.mga.concat(window.ShashkiEngines.hnx.filter(l => l.kind === 'cam')) : window.ShashkiEngines[car];
  const VOLT = { xiu: 1, byu: 1 };                                            // электромобили
  const bytes = b64 => Uint8Array.from(atob(b64), ch => ch.charCodeAt(0)).buffer;
  const pick = list => list[Math.floor(Math.random() * list.length)];

  class Sound {
    constructor() { this.muted = false; this.car = 'hnx'; }
    start() {
      if (this.ctx) { this.ctx.resume().catch(() => {}); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      try { navigator.audioSession.type = 'playback'; } catch { /* на iPhone: звук и при выключенном звонке */ }
      if (AC) this.init(new AC());
    }
    init(c) {
      this.ctx = c; this.fx = {}; this.tex = {}; this.engines = {}; this.gasWas = 0;
      this.out = c.createGain(); this.out.gain.value = this.muted ? 0 : 0.8;
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -10; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.16;
      this.out.connect(comp).connect(c.destination);
      // Тракт мотора: чем выше обороты и нагрузка, тем ярче верх
      this.engine = c.createGain(); this.engine.gain.value = 0;
      this.tone = c.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.frequency.value = 3000; this.tone.Q.value = 0.5;
      this.bite = c.createBiquadFilter(); this.bite.type = 'peaking'; this.bite.frequency.value = 2400; this.bite.Q.value = 0.8;
      this.tone.connect(this.bite).connect(this.engine).connect(this.out);
      const d = (this.white = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)).getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.wind = this.hiss('bandpass', 500, 0.6); this.spool = this.hiss('bandpass', 6000, 9);
      this.whine = ['sawtooth', 'sine'].map(type => {
        const o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
        o.type = type; f.type = 'bandpass'; f.Q.value = 2; g.gain.value = 0;
        o.connect(f).connect(g).connect(this.out); o.start(); return { o, f, g };
      });
      const fail = e => console.error('sound', e);
      return Promise.all([this.loadFx().catch(fail), this.loadEngine(this.car).catch(fail)]);
    }
    async loadFx() {
      await Promise.all(Object.entries(window.ShashkiFx).map(async ([name, s]) => {
        const buf = await this.ctx.decodeAudioData(bytes(s.data));
        if (s.loop) this.tex[name] = this.loop(buf, s.len, this.out); else this.fx[name] = buf;
      }));
    }
    loadEngine(car) {
      if (this.engines[car]) return this.engines[car].ready;
      const e = this.engines[car] = { loops: [], on: [], off: [], cam: [] };
      e.ready = Promise.all(voice(car).map(async l => {
        const s = this.loop(await this.ctx.decodeAudioData(bytes(l.data)), l.len, this.tone);
        e.loops.push(Object.assign(s, { kind: l.kind, rpm: l.rpm, unit: l.len / l.cycles / 120 }));   // unit × обороты = скорость воспроизведения
      })).then(() => { for (const k of ['on', 'off', 'cam']) e[k] = e.loops.filter(l => l.kind === k).sort((a, b) => a.rpm - b.rpm); });
      return e.ready;
    }
    loop(buf, len, to) {
      const c = this.ctx, s = c.createBufferSource(), g = c.createGain();
      s.buffer = buf; s.loop = true; s.loopStart = PAD; s.loopEnd = PAD + len; g.gain.value = 0;
      s.connect(g).connect(to); s.start(c.currentTime, PAD + Math.random() * len);
      return { gain: g.gain, rate: s.playbackRate, stop: () => { s.stop(); g.disconnect(); } };
    }
    hiss(type, f, q) {
      const c = this.ctx, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain();
      s.buffer = this.white; s.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; g.gain.value = 0;
      s.connect(b).connect(g).connect(this.out); s.start(); return { b, g };
    }
    // Разовый звук из записи. far от 0 до 1 глушит верх, bend — доплеровский сдвиг к концу.
    play(name, { vol = 1, rate = 1, pan = 0, delay = 0, far = 0, bend = 1 } = {}) {
      const c = this.ctx, buf = c && this.fx[name];
      if (!buf) return;
      const t = c.currentTime + delay, s = c.createBufferSource(), g = c.createGain(), f = c.createBiquadFilter(), p = c.createStereoPanner();
      s.buffer = buf; s.playbackRate.setValueAtTime(rate, t); s.playbackRate.linearRampToValueAtTime(rate * bend, t + buf.duration / rate);
      f.type = 'lowpass'; f.frequency.value = 16000 * Math.pow(0.12, clamp(far, 0, 1)); g.gain.value = vol; p.pan.value = clamp(pan, -1, 1);
      s.connect(f).connect(g).connect(p).connect(this.out); s.start(t);
    }

    setCar(car) {
      this.car = car;
      // Петли прежней машины выключаются совсем, чтобы не тратить процессор
      for (const [k, e] of Object.entries(this.engines || {})) if (k !== car) { delete this.engines[k]; e.ready.then(() => { for (const l of e.loops) l.stop(); }).catch(() => {}); }
      if (this.ctx) this.loadEngine(car).catch(e => console.error('sound', e));
    }
    // gust от 0 до 1: порыв ветра, тот же, что качает камеру
    update(p, weather, active, gust = 0) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime, on = active ? 1 : 0, v = p.vs;
      const set = (a, x, k = 0.06) => a.setTargetAtTime(x, t, k), tex = (n, x, k) => { if (this.tex[n]) set(this.tex[n].gain, on * x, k); };
      this.motor(p, on, set);
      set(this.wind.g.gain, on * Math.min(Math.pow(v / 75, 2) * 0.16, 0.5)); set(this.wind.b.frequency, 260 + v * 9);
      // Ветер задувает в микрофон камеры: слышно примерно со 100 км/ч, дальше всё сильнее и порывами
      const blow = clamp((v - 25) / 40, 0, 1.2); tex('gust', blow * blow * (0.25 + 0.75 * gust) * 0.9, 0.12); if (this.tex.gust) set(this.tex.gust.rate, 0.85 + 0.3 * blow + 0.15 * gust, 0.2);
      const road = clamp(v / 55, 0, 1.3), dry = weather === 'clear';
      tex('road', road * (dry ? 0.34 : 0.14)); tex('wet', weather === 'rain' ? road * 0.45 : 0); tex('snow', weather === 'snow' ? road * 0.5 : 0);
      tex('rain', weather === 'rain' ? 0.3 : 0);
      for (const n of ['road', 'wet', 'snow']) if (this.tex[n]) set(this.tex[n].rate, 0.75 + v / 160);
      const slide = clamp(Math.max((Math.abs(p.slip) - 2.2) / 5, p.under * 0.75 - 0.1), 0, 1), lock = p.input.brake > 0.5 && v > 10 ? 1 : 0, grip = dry ? 1 : weather === 'rain' ? 0.3 : 0;
      tex('skid', grip * slide * 0.6, 0.05);
      // Жжёная резина: визг тем выше, чем быстрее крутятся колёса
      const burn = p.wrecked ? (p.why === 'spin' && v > 2 ? 0.8 : 0) : clamp(p.wheel / 4, 0, 1);
      tex('burn', (dry ? 0.95 : weather === 'rain' ? 0.3 : 0.05) * burn, 0.06);
      if (this.tex.burn) set(this.tex.burn.rate, 0.86 + 0.22 * clamp(p.wheel / 12, 0, 1), 0.1);
      tex('skidhard', grip * lock * (0.12 + slide * 0.4), 0.05);
      if (this.tex.skid) set(this.tex.skid.rate, 0.9 + slide * 0.2);
      tex('scrape', p.scrape > 0.4 && v > 3 ? 0.75 : 0, 0.03);
    }
    motor(p, on, set) {
      const e = this.engines[this.car], rpm = Math.max(VOLT[this.car] ? 1 : 500, p.rpm), k = rpm / REDLINE[this.car];
      const load = p.limit > 0 ? 0 : clamp(p.load, 0, 1), cam = e.cam.length ? p.vtec : 0, gas = p.wrecked ? 0 : p.input.gas;
      const pull = Math.sin(load * Math.PI / 2), rest = Math.cos(load * Math.PI / 2);
      this.mix(e.on, rpm, pull * (1 - 0.45 * cam), set);
      this.mix(e.off, rpm, rest * 0.55, set);
      this.mix(e.cam, rpm, pull * cam * 0.95, set);
      const soft = SOFT[this.car] || 1, volt = !!VOLT[this.car];
      set(this.tone.frequency, 1500 + soft * 5200 * k * (0.35 + 0.65 * load) + 9000 * cam * load, 0.03);
      set(this.bite.gain, soft < 1 ? -2 : 1 + 3 * k * load + 4 * cam * load, 0.03);
      set(this.engine.gain, on * (p.wrecked ? 0 : LOUD[this.car] * (volt ? clamp(k * 6, 0, 1) * (0.55 + 0.45 * load) : 0.6 + 0.4 * k + 0.5 * cam * load)), p.wrecked ? 0.25 : 0.025);

      const boost = clamp(p.boost, 0, 1) * (SPOOL[this.car] || 0), blow = this.car === 'fgt' ? 1 : 0;
      set(this.spool.g.gain, on * boost * k * 0.35, 0.08); set(this.spool.b.frequency, 3200 + 5200 * boost * k, 0.1);
      this.whine.forEach((w, i) => {
        const f = rpm / 60 * (i ? 23 : 11.5);
        set(w.o.frequency, f, 0.02); set(w.f.frequency, f, 0.02);
        set(w.g.gain, p.wrecked ? 0 : on * blow * k * (0.25 + 0.75 * load) * (i ? 0.05 : 0.035), 0.05);
      });
      // Вой коробки на первой и второй, по нему узнают вазовскую машину
      if (this.car === 'ldp') {
        const w = this.whine[1], f = rpm / 60 * 11;
        set(w.o.frequency, f, 0.03); set(w.f.frequency, f, 0.03);
        set(w.g.gain, p.wrecked || p.gear < 1 || p.gear > 2 ? 0 : on * k * (0.4 + 0.6 * load) * 0.022, 0.08);
      }
      // Электромотор: к записи добавлены два чистых тона, они растут вместе со скоростью
      if (volt) this.whine.forEach((w, i) => {
        const f = 60 + rpm / 10 * (i ? 1 : 0.5);
        set(w.o.frequency, f, 0.03); set(w.f.frequency, f, 0.03);
        set(w.g.gain, p.wrecked ? 0 : on * clamp(k * 8, 0, 1) * (0.2 + 0.8 * load) * (i ? 0.05 : 0.03) * (1 - 0.4 * k), 0.05);
      });
      if (on && this.gasWas && !gas && !volt) this.lift(rpm, k, boost);
      this.gasWas = gas;
    }
    // Плавный переход между соседними по оборотам петлями
    mix(set, rpm, vol, at) {
      set.forEach((l, i) => {
        const lo = set[i - 1], hi = set[i + 1];
        const w = rpm < l.rpm ? (lo ? (rpm - lo.rpm) / (l.rpm - lo.rpm) : 1) : hi ? (hi.rpm - rpm) / (hi.rpm - l.rpm) : 1;
        at(l.gain, Math.sin(clamp(w, 0, 1) * Math.PI / 2) * vol, 0.018); at(l.rate, l.unit * rpm, 0.018);
      });
    }
    // Сброс газа: отстрелы в выпуске, у турбомотора ещё и клапан
    lift(rpm, k, boost) {
      if (k > 0.58) this.pops(2 + Math.floor(Math.random() * 3), 0.4);
      if (boost > 0.5) this.valve(boost * k);
    }
    pops(n, vol) {
      for (let i = 0, d = 0.05; i < n; i++, d += 0.06 + Math.random() * 0.15) this.play(pick(['pop1', 'pop2']), { vol: vol * (0.5 + Math.random() * 0.5), rate: 0.9 + Math.random() * 0.4, delay: d });
    }
    valve(k) {
      const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = this.white; f.type = 'bandpass'; f.Q.value = 1.4; f.frequency.setValueAtTime(5200, t); f.frequency.exponentialRampToValueAtTime(1700, t + 0.34);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.5 * k, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
      s.connect(f).connect(g).connect(this.out); s.start(t, Math.random()); s.stop(t + 0.4);
    }

    // Рычаг: щелчок выхода из передачи и щелчок входа
    shift(up) {
      this.play('knock', { vol: 0.35, rate: 1.5, far: 0.3 }); this.play('knock', { vol: 0.5, rate: up ? 1.15 : 1, delay: 0.09, far: 0.35 });
      if (up && POPS[this.car]) this.pops(...POPS[this.car]);
    }
    grind() { for (let i = 0; i < 7; i++) this.play('knock', { vol: 0.45, rate: 1.9 + Math.random() * 0.4, delay: i * 0.035 }); }
    cam() { this.play('knock', { vol: 0.25, rate: 0.8, far: 0.5 }); }
    pass(side = 0) { this.play(pick(['pass1', 'pass2']), { vol: 0.9, rate: 1.7 + Math.random() * 0.3, pan: side * 0.7, bend: 0.85 }); }
    honk(pan = 0, vol = 0.7, delay = 0, long = false) {
      const [short, full] = pick(HORNS), rate = 0.95 + Math.random() * 0.1;
      this.play(long ? full : short, { vol: vol * 1.2, rate: rate * 1.04, bend: 0.93, pan, delay, far: (1 - vol) * 0.7 });
      if (!long && Math.random() < 0.5) this.play(short, { vol: vol * 1.1, rate: rate * 0.98, pan: pan * 1.2, delay: delay + 0.42, far: (1 - vol) * 0.8 });
    }
    crash(power) {
      const k = clamp(power / 25, 0.15, 1), rate = 0.93 + Math.random() * 0.14;
      if (k > 0.55) { this.play(pick(['crash1', 'crash2']), { vol: 0.6 + k * 0.5, rate }); this.play('hit3', { vol: k * 0.7, rate: 0.85 }); }
      else this.play(pick(['hit1', 'hit2']), { vol: 0.35 + k * 0.8, rate });
    }
    mute(m) { this.muted = m; if (this.ctx) this.out.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.03); }
    hush() { if (this.ctx) this.ctx.suspend().catch(() => {}); }
  }
  window.ShashkiSound = Sound;
})();
