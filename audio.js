// Весь звук синтезируется в браузере, файлов нет.
(function () {
  const { clamp } = Shashki;
  class Sound {
    constructor() { this.muted = false; }
    start() {
      if (this.ctx) { this.ctx.resume().catch(() => {}); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const c = this.ctx = new AC();
      this.out = c.createGain(); this.out.gain.value = this.muted ? 0 : 0.7;
      const comp = c.createDynamicsCompressor(); this.out.connect(comp).connect(c.destination);
      const len = c.sampleRate * 2, buf = this.buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      // Мотор: два тона с фильтром, который открывается под газом
      this.engF = c.createBiquadFilter(); this.engF.type = 'lowpass'; this.engF.Q.value = 2;
      this.engG = c.createGain(); this.engG.gain.value = 0; this.engF.connect(this.engG).connect(this.out);
      this.osc = [['sawtooth', 1, 0.5], ['square', 0.5, 0.4], ['sawtooth', 1.502, 0.16]].map(([type, k, g]) => {
        const o = c.createOscillator(), a = c.createGain(); o.type = type; a.gain.value = g; o.connect(a).connect(this.engF); o.start(); return { o, k };
      });
      this.wind = this.noise('bandpass', 500, 0.6); this.skid = this.noise('bandpass', 1500, 5); this.fall = this.noise('highpass', 2600, 0.4); this.grind = this.noise('bandpass', 2600, 2);
    }
    noise(type, f, q) {
      const c = this.ctx, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain();
      s.buffer = this.buf; s.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; g.gain.value = 0;
      s.connect(b).connect(g).connect(this.out); s.start(0, Math.random()); return { b, g };
    }
    update(p, weather, active) {
      if (!this.ctx) return;
      const t = this.ctx.currentTime, set = (a, v, k = 0.06) => a.setTargetAtTime(v, t, k), v = p.vs, on = active ? 1 : 0;
      const gears = [0, 13, 23, 34, 46, 59, 90]; let g = 1; while (g < 6 && v > gears[g]) g++;
      const rpm = 0.38 + 0.62 * clamp((v - gears[g - 1] * 0.62) / (gears[g] - gears[g - 1] * 0.62), 0, 1);
      for (const { o, k } of this.osc) set(o.frequency, (42 + 118 * rpm) * k);
      set(this.engF.frequency, 260 + rpm * 900 + p.input.gas * 900);
      set(this.engG.gain, on * (p.wrecked ? 0 : 0.09 + 0.1 * p.input.gas));
      set(this.wind.g.gain, on * Math.pow(v / 70, 2) * 0.35); set(this.wind.b.frequency, 300 + v * 11);
      const slip = clamp((p.slip - 2.2) / 5, 0, 1) + (p.input.brake > 0.5 && v > 10 ? 0.4 : 0);
      set(this.skid.g.gain, on * slip * (weather === 'clear' ? 0.4 : 0.14)); set(this.skid.b.frequency, weather === 'snow' ? 500 : weather === 'rain' ? 900 : 1500);
      set(this.fall.g.gain, on * (weather === 'rain' ? 0.075 : 0));
      set(this.grind.g.gain, on * (p.scrape > 0.4 && v > 3 ? 0.35 : 0), 0.03);
    }
    burst(freq, dur, vol, to = freq * 0.3, type = 'lowpass') {
      if (!this.ctx) return;
      const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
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
