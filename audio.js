// Мотор — записи рядной шестёрки из engine-loops.js, остальное синтезируется в браузере.
(function () {
  const { clamp } = Shashki;
  const TOPS = [19, 30, 42, 54, 65, 76], REDLINE = 7000;   // скорость на отсечке в каждой передаче, м/с
  class Sound {
    constructor() { this.muted = false; }
    start() {
      if (this.ctx) { this.ctx.resume().catch(() => {}); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.init(new AC());
    }
    init(c) {
      this.ctx = c;
      this.out = c.createGain(); this.out.gain.value = this.muted ? 0 : 0.7;
      const comp = c.createDynamicsCompressor(); this.out.connect(comp).connect(c.destination);
      const len = c.sampleRate * 2, buf = this.buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.wind = this.noise('bandpass', 500, 0.6); this.skid = this.noise('bandpass', 1500, 5); this.fall = this.noise('highpass', 2600, 0.4); this.grind = this.noise('bandpass', 2600, 2);
      this.engine = c.createGain(); this.engine.gain.value = 0; this.engine.connect(this.out);
      this.gear = 1; this.rpm = 1000; this.load = 0; this.shiftT = 0; this.gasWas = 0; this.lastT = c.currentTime; this.loops = [];
      return this.loadEngine().catch(e => console.error('engine sound', e));
    }
    async loadEngine() {
      const c = this.ctx, src = window.ShashkiEngine, bufs = await Promise.all(src.map(l =>
        c.decodeAudioData(Uint8Array.from(atob(l.wav), ch => ch.charCodeAt(0)).buffer)));
      const at = c.currentTime + 0.05;   // общий старт держит все петли в одной фазе
      this.loops = src.map((l, i) => {
        const s = c.createBufferSource(), g = c.createGain();
        s.buffer = bufs[i]; s.loop = true; g.gain.value = 0;
        s.connect(g).connect(this.engine); s.start(at);
        // unit × обороты = скорость воспроизведения петли
        return { load: l.load, rpm: l.rpm, unit: bufs[i].duration / l.cycles / 120, rate: s.playbackRate, gain: g.gain };
      });
    }
    // Коробка, обороты и нагрузка. Из них складывается громкость каждой петли.
    drive(p, on) {
      const c = this.ctx, t = c.currentTime, dt = clamp(t - this.lastT, 0, 0.1), v = p.vs; this.lastT = t;
      const at = g => v / TOPS[g - 1] * REDLINE, gas = p.wrecked ? 0 : p.input.gas;
      this.shiftT = Math.max(0, this.shiftT - dt);
      if (!this.shiftT) {
        const down = gas > 0.5 ? 4000 : p.input.brake ? 3200 : 2300;
        if (this.gear < 6 && at(this.gear) > 6850) { this.gear++; this.shiftT = 0.2; if (on && gas) this.pops(1); }
        else if (this.gear > 1 && at(this.gear) < down && at(this.gear - 1) < 6300) { this.gear--; this.shiftT = 0.12; }
      }
      const aim = clamp(at(this.gear) + (p.spin ? 700 : 0), 950, REDLINE + 150);
      this.rpm += (aim - this.rpm) * (1 - Math.exp(-dt / 0.055));
      this.load += ((this.shiftT > 0.06 ? 0 : gas) - this.load) * (1 - Math.exp(-dt / 0.045));
      if (on && this.gasWas && !gas && this.rpm > 4200) this.pops(2 + Math.floor(Math.random() * 4));
      this.gasWas = gas;
      const k = this.rpm / REDLINE;
      for (const load of [1, 0]) {
        const set = this.loops.filter(l => l.load === load), side = load ? Math.sin(this.load * Math.PI / 2) : Math.cos(this.load * Math.PI / 2) * 0.5;
        set.forEach((l, i) => {
          const lo = set[i - 1], hi = set[i + 1], r = this.rpm;
          const w = r < l.rpm ? (lo ? (r - lo.rpm) / (l.rpm - lo.rpm) : 1) : hi ? (hi.rpm - r) / (hi.rpm - l.rpm) : 1;
          l.gain.setTargetAtTime(Math.pow(clamp(w, 0, 1), 0.7) * side, t, 0.02);
          l.rate.setTargetAtTime(l.unit * r, t, 0.02);
        });
      }
      this.engine.gain.setTargetAtTime(on * (p.wrecked ? 0 : 0.75 + 0.65 * k), t, p.wrecked ? 0.25 : 0.03);
    }
    // Отстрелы в выпуске при сбросе газа
    pops(n) {
      for (let i = 0, d = 0.05; i < n; i++, d += 0.05 + Math.random() * 0.13) this.burst(1100 + Math.random() * 900, 0.09, 0.3 + Math.random() * 0.35, 130, 'lowpass', d);
    }
    noise(type, f, q) {
      const c = this.ctx, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain();
      s.buffer = this.buf; s.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; g.gain.value = 0;
      s.connect(b).connect(g).connect(this.out); s.start(0, Math.random()); return { b, g };
    }
    update(p, weather, active) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime, set = (a, v, k = 0.06) => a.setTargetAtTime(v, t, k), v = p.vs, on = active ? 1 : 0;
      this.drive(p, on);
      set(this.wind.g.gain, on * Math.pow(v / 70, 2) * 0.22); set(this.wind.b.frequency, 300 + v * 11);
      const slip = clamp((p.slip - 2.2) / 5, 0, 1) + (p.input.brake > 0.5 && v > 10 ? 0.4 : 0);
      set(this.skid.g.gain, on * slip * (weather === 'clear' ? 0.4 : 0.14)); set(this.skid.b.frequency, weather === 'snow' ? 500 : weather === 'rain' ? 900 : 1500);
      set(this.fall.g.gain, on * (weather === 'rain' ? 0.075 : 0));
      set(this.grind.g.gain, on * (p.scrape > 0.4 && v > 3 ? 0.35 : 0), 0.03);
    }
    burst(freq, dur, vol, to = freq * 0.3, type = 'lowpass', delay = 0) {
      if (!this.ctx) return;
      const c = this.ctx, t = c.currentTime + delay, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = this.buf; f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + dur);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      s.connect(f).connect(g).connect(this.out); s.start(t, Math.random()); s.stop(t + dur);
    }
    tone(freq, dur, vol, type = 'triangle', delay = 0) {
      if (!this.ctx) return;
      const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g).connect(this.out); o.start(t); o.stop(t + dur);
    }
    pass(combo) { this.burst(900, 0.35, 0.5, 220, 'bandpass'); this.tone(392 * Math.pow(2, Math.min(combo, 10) * 2 / 12), 0.22, 0.13); }
    crash(power) { const k = clamp(power / 25, 0.15, 1); this.burst(2400 * k + 500, 0.25 + k * 0.7, 0.4 + k, 60); this.tone(58, 0.35, k * 0.8, 'sine'); }
    honk() { for (const f of [392, 494]) this.tone(f, 0.65, 0.09, 'sawtooth'); }
    mute(m) { this.muted = m; if (this.ctx) this.out.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.03); }
    hush() { if (this.ctx) this.ctx.suspend().catch(() => {}); }
  }
  window.ShashkiSound = Sound;
})();
