// Игра с друзьями: связь с сервером и мир, в котором едут несколько игроков.
// Свою машину считает само устройство, поэтому руль слушается без задержки. Поток ведёт сервер. Чужие машины и поток приходят
// с опозданием, и здесь они досчитываются до текущей секунды: все игроки видят одну и ту же дорогу.
(function (root) {
  const { World, TYPES, shape, overlap, clamp } = root.Shashki;
  const KINDS = Object.keys(TYPES), SEND = 1000 / 30;
  const COLORS = ['#ffd21f', '#4fd6ff', '#ff6bb0', '#7dea6a', '#ff9a3d', '#b99bff', '#ff5a4d', '#f2f5f7'];
  const WRECKED = 1, BRAKE = 2, FRESH = 4;
  const round = (v, k = 100) => Math.round(v * k) / k;

  // ——— Как машины записаны в сообщениях ———
  const packCar = c => [c.id, KINDS.indexOf(c.type), c.dir, c.lane, c.color, round(c.s), round(c.v), round(c.a), round(c.push), round(c.pushV), c.blink, round(c.hurt, 10), round(c.honk, 10),
    ...(c.change ? [c.change.lane, round(c.change.t), round(c.change.from)] : [])];
  const packPlayer = (p, fresh) => [round(p.s), round(p.x, 1000), round(p.vs), round(p.vx), round(p.yaw, 1000), round(p.turn, 1000), round(p.wheel, 10), round(Math.min(p.acc, 60), 10), round(p.latG, 10),
    (p.wrecked ? WRECKED : 0) | (p.input.brake > 0.1 ? BRAKE : 0) | (fresh ? FRESH : 0), Math.round(p.health), Math.round(p.score), p.combo];
  const STATE = 13;   // сколько чисел в packPlayer

  // Мир одного из игроков. clock — время сервера в миллисекундах, до которого досчитан этот мир.
  class NetWorld extends World {
    constructor(opt, now) {
      super(opt); this.now = now; this.clock = now(); this.startAt = opt.startAt; this.endAt = opt.endAt;
      this.others = new Map(); this.byId = new Map(); this.hits = new Map(); this.bumps = []; this.hold = 300; this.freshT = 0; this.jumped = 0;
    }
    fill() {} feed() {}
    get racing() { return this.clock >= this.startAt && this.clock < this.endAt; }

    // Место на дороге от сервера: на старте или после аварии. Счёт и достижения остаются.
    place(p, { s, lane, v, n: turn }) {
      const n = this.newPlayer(lane, p.type), keep = ['id', 'input', 'score', 'topCombo', 'topSpeed', 'passes', 'tight', 'weaves', 'oncomingM', 'marks'];
      for (const k of keep) delete n[k];
      if (p.charge > 0.05) n.charge = p.charge;
      this.jumped += p.placed ? s - p.s : s;
      Object.assign(p, n, { s, ps: s, vs: v, placed: true, camOn: 0 });
      // Передача сразу подходит к скорости
      while (p.gear < p.car.tops.length && this.rpmIn(p, p.gear) > p.car.redline * 0.8) p.gear++;
      p.col = (p.gear - 1) >> 1; p.row = p.gear % 2 ? 1 : -1; p.rpm = Math.max(p.car.idle, this.rpmIn(p, p.gear));
      for (const c of this.cars) c.rel = {};
      this.freshT = v ? 2 : 0; this.turn = turn;
    }

    // Машина потока едет сама, пока с сервера не пришло новое
    glide(c, dt) {
      c.v = Math.max(0, c.v + c.a * dt); c.real += c.v * c.dir * dt;
      c.hurt = Math.max(0, c.hurt - dt); c.honk = Math.max(0, c.honk - dt);
      const lanes = c.dir > 0 ? this.road.own : this.road.oncoming;
      c.base = lanes[c.lane];
      if (c.change) {
        c.change.t += dt; const k = clamp(c.change.t / 2.4, 0, 1);
        c.base = c.change.from + (c.change.to - c.change.from) * k * k * (3 - 2 * k);
        if (k >= 1) { c.lane = c.change.lane; c.change = null; c.blink = 0; }
      }
      this.sway(c, dt);
      const fade = Math.exp(-dt * 7); c.offS *= fade; c.offX *= fade; c.s = c.real + c.offS; c.x += c.offX;
    }
    moveCars(dt) {
      for (const c of this.cars) { c.px = c.x; c.ps = c.s; this.glide(c, dt); }
      for (const o of this.others.values()) { o.px = o.x; o.ps = o.s; o.pyaw = o.yaw; this.coast(o, dt); }
    }

    // Снимок потока: [время, машины]
    takeCars(t, list) {
      const seen = new Set(), late = clamp((this.clock - t) / 1000, 0, 1), n = Math.ceil(late / 0.03);
      for (const a of list) {
        const [id, kind, dir, lane, color, s, v, acc, push, pushV, blink, hurt, honk, to, ct, from] = a, was = this.byId.get(id);
        seen.add(id);
        if (was && was.held > this.clock) continue;   // только что задели её сами: сервер об этом ещё не знает
        const c = { id, type: KINDS[kind], dir, lane, color, real: s, v, a: acc, push, pushV, blink, hurt, honk, rel: was ? was.rel : {}, offS: 0, offX: 0, held: 0, change: to === undefined ? null : { lane: to, to: this.road.own[to], from, t: ct } };
        for (let i = 0; i < n; i++) this.glide(c, late / n);
        if (!n) this.glide(c, 0);
        if (was) {
          const ds = was.s - c.s, dx = was.x - c.x;
          if (Math.abs(ds) < 9) { c.offS = ds; c.offX = dx; c.s = was.s; c.x = was.x; c.ps = was.ps; c.px = was.px; } else { c.ps = c.s; c.px = c.x; }
          Object.assign(was, c);
        } else { c.ps = c.s; c.px = c.x; this.cars.push(c); this.byId.set(id, c); }
      }
      this.cars = this.cars.filter(c => seen.has(c.id) || (this.byId.delete(c.id), false));
    }

    coast(o, dt) {
      o.age += dt;
      if (o.age < 0.35) o.vs = Math.max(0, o.vs + o.acc * dt);
      if (o.age < 1) { o.realS += o.vs * dt; o.realX = clamp(o.realX + o.vx * dt, this.road.xMin + 0.9, this.road.xMax - 0.9); }
      const fade = Math.exp(-dt * 9); o.offS *= fade; o.offX *= fade; o.offYaw *= fade;
      o.s = o.realS + o.offS; o.x = o.realX + o.offX; o.yaw = o.realYaw + o.offYaw;
    }
    // Снимок чужой машины
    takePlayer(pid, car, t, a) {
      let o = this.others.get(pid);
      if (!o || o.type !== car) this.others.set(pid, o = { pid, type: car, car: root.Shashki.GARAGE[car], cool: 0, t: 0, s: NaN });
      if (t <= o.t) return;
      const [s, x, vs, vx, yaw, turn, wheel, acc, latG, flags, health, score, combo] = a, was = [o.s, o.x, o.yaw];
      Object.assign(o, { t, realS: s, realX: x, vs, vx, realYaw: yaw, turn, wheel, acc, latG, health, score, combo, wrecked: !!(flags & WRECKED), brake: !!(flags & BRAKE), fresh: !!(flags & FRESH), age: 0, offS: 0, offX: 0, offYaw: 0 });
      const late = clamp((this.clock - t) / 1000, 0, 1);
      for (let left = late; left > 0; left -= 0.03) this.coast(o, Math.min(0.03, left));
      if (!late) this.coast(o, 0);
      if (Math.abs(was[0] - o.s) < 14) { o.offS = was[0] - o.s; o.offX = was[1] - o.x; o.offYaw = was[2] - o.yaw; [o.s, o.x, o.yaw] = was; }
      else { o.ps = o.s; o.px = o.x; o.pyaw = o.yaw; }
    }

    collide(p, c) {
      const { push, pushV, v, hurt } = c;
      super.collide(p, c);
      if (c.push === push && c.pushV === pushV && c.v === v && c.hurt === hurt) return;
      c.held = this.clock + this.hold; this.hits.set(c.id, c);
    }

    // Столкновение двух игроков. Каждый толкает себя сам и сообщает другому его половину удара.
    meet(p, o, dt) {
      const dx = p.x - o.x, ds = p.s - o.s;
      if (o.fresh || this.freshT > 0 || o.age > 0.8 || Math.abs(dx) > 4.5 || Math.abs(ds) > 8) return;
      const [ox, os] = overlap(shape(p.type, p.yaw), shape(o.type, o.yaw), dx, ds);
      if (ox <= 0) return;
      const sgn = dx >= 0 ? 1 : -1, back = ds < 0;
      if (ox < os * 0.55) {
        p.x += sgn * Math.min(ox * 0.5, 7 * dt); p.scrape = 1; p.side = -sgn;
        const close = (o.vx - p.vx) * sgn;
        if (close <= 0 || o.cool > this.clock) return;
        const dv = sgn * (close * 0.65 + 0.3);
        this.shove(p, dv, 0, close, -sgn); this.bumps.push([o.pid, round(-dv), 0, round(close), sgn]);
      } else {
        p.s += (back ? -1 : 1) * Math.min(os * 0.5, 16 * dt);
        const close = back ? p.vs - o.vs : o.vs - p.vs;
        if (close <= 0 || o.cool > this.clock) return;
        const dv = (o.vs - p.vs) * 0.6;
        this.shove(p, 0, dv, close * 0.6, 0); this.bumps.push([o.pid, 0, round(-dv), round(close * 0.6), 0]);
      }
      o.cool = this.clock + 350;
    }
    shove(p, vx, vs, power, side) {
      p.vx += vx; p.vs = Math.max(0, p.vs + vs); p.yawRate += Math.sign(vx) * Math.min(Math.abs(vx), 6) * 0.1;
      if (power > 1) this.damage(p, 1 + power * power * 0.12, 'bump', { power, side });
    }
    // Соперник заметил удар и прислал нашу половину. Если мы его тоже заметили, второй раз не считаем.
    takeBump(p, [pid, vx, vs, power, side]) {
      const o = this.others.get(pid);
      if (!o || o.cool > this.clock || p.wrecked) return;
      o.cool = this.clock + 350; this.shove(p, vx, vs, power, side);
    }

    tally(p, dt) { if (this.racing) super.tally(p, dt); }
    judge(p, c) { if (this.racing) super.judge(p, c); }
    step(dt) {
      this.clock += dt * 1000;
      const [p] = this.players;
      // До старта стоим на тормозе, мотор раскручивать можно
      if (this.clock < this.startAt) p.input.brake = 1;
      this.freshT = Math.max(0, this.freshT - dt);
      super.step(dt);
      for (const o of this.others.values()) this.meet(p, o, dt);
    }
    // Раз в кадр: часы мира плавно догоняют часы сервера
    sync(ahead) {
      const off = this.now() - ahead * 1000 - this.clock;
      this.clock += Math.abs(off) > 250 ? off : off * 0.05;
    }
  }

  // ——— Связь ———
  // on: room(комната), race(заезд), spawn(место), over(итоги), gone(текст) — связь потеряна совсем, line(есть ли связь)
  class Net {
    constructor(url, on, Socket = root.WebSocket) {
      this.url = url.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws'; this.on = on; this.Socket = Socket;
      this.pid = 0; this.room = null; this.world = null; this.offset = 0; this.rtt = 100; this.samples = []; this.sentAt = 0; this.sentBrake = false;
    }
    // Время сервера
    now() { return performance.now() + this.offset; }
    get me() { return this.room && this.room.players.find(p => p.pid === this.pid); }
    get host() { return !!this.room && this.room.host === this.pid; }

    enter(hello) {
      this.hello = hello; this.closed = false;
      return new Promise((ok, fail) => { this.first = { ok, fail }; this.connect(); });
    }
    connect() {
      const ws = this.ws = new this.Socket(this.url);
      const slow = setTimeout(() => ws.close(), 70000);   // бесплатный хостинг просыпается около минуты
      ws.onopen = () => { clearTimeout(slow); this.samples = []; this.ping(); this.ping(); this.send(this.token ? { m: 'join', code: this.room.code, token: this.token } : this.hello); };
      ws.onmessage = e => { if (ws === this.ws) this.take(JSON.parse(e.data)); };
      ws.onclose = () => { clearTimeout(slow); if (ws === this.ws) this.lost(); };
    }
    lost() {
      clearInterval(this.pinger); this.ws = null;
      if (this.closed) return;
      if (this.first) { this.closed = true; this.first.fail(new Error('Сервер не отвечает. Проверьте интернет и попробуйте ещё раз.')); this.first = null; return; }
      const now = performance.now(); this.since = this.since || now; this.on.line(false);
      if (now - this.since > 20000) return this.quit('Связь с сервером потеряна.');
      setTimeout(() => { if (!this.closed && !this.ws) this.connect(); }, 1200);
    }
    quit(why) { this.closed = true; this.token = ''; this.world = null; this.room = null; if (this.ws) this.ws.close(); this.ws = null; clearInterval(this.pinger); if (why) this.on.gone(why); }
    leave() { this.send({ m: 'leave' }); this.quit(); }
    send(o) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
    ping() { this.send({ m: 'ping', c: performance.now() }); }

    take(d) {
      if (d.m === 'pong') {
        // Верим самому быстрому из последних ответов: в нём меньше всего очередей по дороге
        const rtt = performance.now() - d.c; this.samples.push([rtt, d.t + rtt / 2 - performance.now()]); if (this.samples.length > 8) this.samples.shift();
        [this.rtt, this.offset] = this.samples.reduce((a, b) => b[0] < a[0] ? b : a);
        if (this.world) this.world.hold = 200 + this.rtt;
      } else if (d.m === 'joined') {
        this.pid = d.pid; this.token = d.token; this.since = 0; clearInterval(this.pinger); this.pinger = setInterval(() => this.ping(), 1500); this.on.line(true);
      } else if (d.m === 'room') {
        this.room = d.room;
        if (this.world) for (const pid of this.world.others.keys()) if (!d.room.players.some(p => p.pid === pid && !p.away)) this.world.others.delete(pid);
        if (this.first) { this.first.ok(); this.first = null; }
        this.on.room(d.room);
      } else if (d.m === 'race') {
        if (this.world && this.world.race === d.race) { this.on.spawn(d); return; }
        this.world = new NetWorld({ ...d.set, startAt: d.startAt, endAt: d.endAt }, () => this.now()); this.world.race = d.race; this.world.hold = 200 + this.rtt; this.done = false;
        this.on.race(this.world, d);
      } else if (d.m === 'over') { this.world = null; this.on.over(d.rows); }
      else if (d.m === 'err') { const e = new Error(d.text); if (this.first) { this.quit(); this.first.fail(e); this.first = null; } else this.quit(d.text); }
      else if (this.world && this.world.players.length) {
        const w = this.world, p = w.players[0];
        if (d.m === 'st') { for (const [pid, t, ...a] of d.p) { const who = pid !== this.pid && this.room.players.find(q => q.pid === pid); if (who) { w.takePlayer(pid, who.car, t, a); w.others.get(pid).paint = who.paint; } } }
        else if (d.m === 'cars') w.takeCars(d.t, d.c);
        else if (d.m === 'bump') w.takeBump(p, d.b);
        else if (d.m === 'honk') w.emit('honk', { id: d.id, d: d.d });
        else if (d.m === 'spawn') this.on.spawn(d);
      }
    }

    // Раз в кадр: рассказать о своей машине
    flush() {
      const w = this.world, t = performance.now();
      if (!w || !w.players.length) return;
      const p = w.players[0];
      if (w.clock >= w.endAt && !this.done) {
        this.done = true;
        this.send({ m: 'fin', score: Math.round(p.score), passes: p.passes, weaves: p.weaves, top: round(p.topSpeed), dist: Math.round(p.s - w.jumped) });
      }
      if (t - this.sentAt < SEND) return;
      this.sentAt = Math.max(this.sentAt + SEND, t - SEND);
      this.send({ m: 'st', n: w.turn, t: round(w.clock, 10), a: packPlayer(p, w.freshT > 0) });
      if (w.hits.size) { this.send({ m: 'hit', c: [...w.hits.values()].map(c => [c.id, round(c.v), round(c.push), round(c.pushV), round(c.hurt, 10)]) }); w.hits.clear(); }
      for (const b of w.bumps.splice(0)) this.send({ m: 'bump', b });
    }
  }

  root.ShashkiNet = { Net, NetWorld, packCar, STATE, WRECKED, COLORS };
})(typeof window === 'undefined' ? globalThis : window);
