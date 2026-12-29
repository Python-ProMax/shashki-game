// Комната: список игроков, условия, общий поток машин и ход заезда.
require('../sim.js'); require('../net.js');
const { World, WEATHER, GARAGE, LEVELS, levelFits, clamp } = globalThis.Shashki;
const { packCar, STATE, WRECKED } = globalThis.ShashkiNet;

const MAX = 8, COUNTDOWN = 4000, RACE = 180000, STEP = 1 / 30, BACK = 2500, AWAY = 1200, KEEP = 20000;
const RULES = { mode: ['barrier', 'open', 'empty'], weather: Object.keys(WEATHER), time: ['day', 'night'], level: Object.keys(LEVELS) };
const num = (v, lo, hi) => Number.isFinite(v) ? clamp(v, lo, hi) : lo;
// Границы чисел из packPlayer: испорченное сообщение не должно ломать поток
const LIMITS = [[-1e3, 1e6], [-20, 30], [0, 5000], [-40, 40], [-1, 1], [-1, 1], [0, 20], [-80, 80], [-80, 80], [0, 7], [0, 100], [0, 1e8], [0, 10]];

class Room {
  constructor(code, set, { race = RACE, countdown = COUNTDOWN } = {}) {
    this.code = code; this.players = []; this.host = 0; this.nextPid = 1; this.races = 0; this.phase = 'lobby'; this.world = null; this.len = race; this.countdown = countdown; this.ticks = 0;
    this.set = { mode: 'barrier', weather: 'clear', time: 'day', level: 'medium' }; this.change(set);
  }
  change(set) { for (const k in RULES) if (set && RULES[k].includes(set[k])) this.set[k] = set[k]; for (const p of this.players) this.fit(p); }
  // Хардкор только на механике: остальные пересаживаются на HNX
  fit(p) { if (!levelFits(p.car, this.set.level)) p.car = 'hnx'; }

  join(send, name, car, token, now) {
    const old = token && this.players.find(p => p.token === token);
    if (!old && this.players.length >= MAX) return null;
    let p = old;
    if (!p) {
      const used = new Set(this.players.map(q => q.slot)); let slot = 0; while (used.has(slot)) slot++;
      p = { pid: this.nextPid++, slot, token: require('crypto').randomUUID(), name: String(name || '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 14) || 'Водитель ' + (slot + 1), car: Object.hasOwn(GARAGE, car) ? car : 'hnx', wins: 0 };
      this.fit(p); this.players.push(p);
    }
    p.send = send; p.lostAt = 0;
    if (!this.host) this.host = p.pid;
    send({ m: 'joined', pid: p.pid, token: p.token });
    this.tell();
    if (this.phase === 'race' && now < this.endAt) { if (!old || !p.body) this.enlist(p); this.invite(p, this.spot(p, now)); }
    return p;
  }
  drop(p, now) { p.send = null; p.lostAt = now; this.rest(p); this.tell(); }
  remove(p) {
    this.rest(p); this.players = this.players.filter(q => q !== p);
    if (this.host === p.pid) this.host = (this.players.find(q => q.send) || this.players[0] || { pid: 0 }).pid;
    this.tell();
  }
  rest(p) { if (this.world) this.world.players = this.world.players.filter(b => b !== p.body); p.away = true; }

  // loose: снимок, который можно не доставить, если связь у игрока забита
  all(o, loose) { const s = JSON.stringify(o); for (const p of this.players) if (p.send) p.send(s, loose); }
  tell() { this.all({ m: 'room', room: { code: this.code, phase: this.phase, host: this.host, set: this.set, players: this.players.map(p => ({ pid: p.pid, slot: p.slot, name: p.name, car: p.car, wins: p.wins, away: !p.send })) } }); }

  // ——— Заезд ———
  start(now) {
    if (this.phase !== 'lobby') return;
    this.phase = 'race'; this.races++; this.startAt = now + this.countdown; this.endAt = this.startAt + this.len; this.worldT = now;
    this.world = new World({ ...this.set, seed: Math.floor(Math.random() * 1e9) });
    this.tell();
    this.players.forEach((p, i) => {
      this.enlist(p);
      const at = { s: 40 - 12 * Math.floor(i / 4), lane: [1, 2, 0, 3][i % 4], v: 0 };
      this.put(p, at, now); this.invite(p, at);
    });
    this.world.fill(this.world.players.reduce((a, b) => b.s > a.s ? b : a));
  }
  enlist(p) { p.body = this.world.newPlayer(0, p.car); p.st = null; p.fin = null; p.score = 0; p.backAt = 0; p.away = false; }
  put(p, at, now) {
    Object.assign(p.body, { s: at.s, x: this.world.road.own[at.lane], vs: at.v, vx: 0, wrecked: false });
    if (!this.world.players.includes(p.body)) this.world.players.push(p.body);
    p.away = !p.send; if (p.away) this.rest(p); p.seen = now; p.backAt = 0; p.st = null;
    at.n = p.turn = (p.turn || 0) + 1;   // номер выезда: по нему отсекаются сообщения с прежнего места
  }
  invite(p, at) { if (p.send) p.send({ m: 'race', race: this.races, set: this.set, startAt: this.startAt, endAt: this.endAt, ...at }); }

  // Где вернуть машину на дорогу: на прежнем месте, а если все далеко впереди, то позади ближайшего из них
  spot(p, now) {
    const near = this.world.players.filter(b => b !== p.body && !b.wrecked), b = p.body, ahead = near.filter(q => q.s > b.s).sort((q, r) => q.s - r.s);
    let from = b.s;
    if (ahead.length && !near.some(q => Math.abs(q.s - b.s) < 400) && ahead[0].s - b.s > 400) from = ahead[0].s - 45;
    const free = (s, lane) => this.world.cars.every(c => { const d = c.s - s; return c.lane !== lane && !(c.change && c.change.lane === lane) || c.dir < 0 || d > 22 || d < -34; }) && near.every(q => Math.abs(q.s - s) > 14 || Math.abs(q.x - this.world.road.own[lane]) > 2.6);
    let at = null;
    for (let k = 0; k < 30 && !at; k++) for (const lane of [2, 1, 3, 0]) if (free(from - k * 8, lane)) { at = { s: from - k * 8, lane, v: 22 }; break; }
    at = at || { s: from, lane: 2, v: 22 };
    if (now < this.startAt) at.v = 0;
    this.put(p, at, now);
    return at;
  }

  state(p, t, a, n, now) {
    if (this.phase !== 'race' || !p.body || !Array.isArray(a) || a.length !== STATE) return;
    a = a.map((v, i) => num(v, ...LIMITS[i])); t = num(t, now - 1000, now + 100);
    p.seen = now;
    if (p.away) { if (now < this.endAt) p.send({ m: 'spawn', ...this.spot(p, now) }); return; }   // вернулся из свёрнутой вкладки
    if (n !== p.turn || p.st && t <= p.st[0]) return;
    p.st = [t, ...a]; if (now < this.endAt + 300) p.score = a[11];
    const late = clamp((now - t) / 1000, 0, 0.5), b = p.body;
    Object.assign(b, { s: a[0] + a[2] * late, x: a[1] + a[3] * late, vs: a[2], vx: a[3], yaw: a[4] });
    if (a[9] & WRECKED) { if (!b.wrecked) p.backAt = now + BACK; b.wrecked = true; } else b.wrecked = false;
  }
  hit(list) {
    if (this.phase !== 'race' || !Array.isArray(list)) return;
    for (const h of list.slice(0, 12)) {
      const c = Array.isArray(h) && this.world.cars.find(q => q.id === h[0]); if (!c) continue;
      c.v = num(h[1], 0, 2000); c.push = num(h[2], -5, 5); c.pushV = num(h[3], -20, 20); c.hurt = num(h[4], 0, 4);
    }
  }
  bump(p, b) {
    const to = Array.isArray(b) && this.players.find(q => q.pid === b[0] && q !== p && !q.away);
    if (!to || !to.send || this.phase !== 'race' || !p.st || !to.body || Math.abs(to.body.s - p.body.s) > 40) return;
    to.send({ m: 'bump', b: [p.pid, num(b[1], -20, 20), num(b[2], -90, 90), num(b[3], 0, 60), num(b[4], -1, 1)] });
  }
  finish(p, d) {
    if (this.phase === 'race' && p.body) p.fin = { score: num(d.score, 0, 1e8), passes: num(d.passes, 0, 1e5), weaves: num(d.weaves, 0, 1e5), top: num(d.top, 0, 5000), dist: num(d.dist, 0, 1e6) };
  }

  tick(now) {
    for (const p of this.players.slice()) if (!p.send && now - p.lostAt > KEEP) this.remove(p);
    if (this.phase !== 'race') return;
    const w = this.world; this.ticks++;
    if (now - this.worldT > 1000) this.worldT = now - 1000;
    while (this.worldT + STEP * 1000 <= now) {
      this.worldT += STEP * 1000; w.time += STEP;
      for (const b of w.players) { b.s += b.vs * STEP; b.x = clamp(b.x + b.vx * STEP, w.road.xMin, w.road.xMax); }
      w.moveCars(STEP); if (now >= this.startAt) w.feed();
    }
    for (const e of w.events.splice(0)) if (e.type === 'honk') { const p = this.players.find(q => q.body && q.body.id === e.player); if (p && p.send) p.send({ m: 'honk', id: e.id, d: Math.round(e.d) }); }
    for (const p of this.players) {
      if (!p.away && now - p.seen > (now < this.startAt ? this.countdown + AWAY : AWAY)) this.rest(p);
      if (p.backAt && now >= p.backAt && !p.away && p.send && now < this.endAt) p.send({ m: 'spawn', ...this.spot(p, now) });
    }
    const here = this.players.filter(p => !p.away && p.st);
    if (here.length > 1) this.all({ m: 'st', p: here.map(p => [p.pid, ...p.st]) }, true);
    if (this.ticks % 3 === 0) {
      const far = w.wx.sight + 160;
      for (const p of this.players) if (p.send && !p.away) p.send({ m: 'cars', t: Math.round(this.worldT * 10) / 10, c: w.cars.filter(c => c.s > p.body.s - 170 && c.s < p.body.s + far).map(packCar) }, true);
    }
    if (now >= this.endAt && (now > this.endAt + 1500 || this.players.every(p => p.fin || !p.send || p.away))) this.over();
  }
  over() {
    const rows = this.players.filter(p => p.body).map(p => ({ pid: p.pid, slot: p.slot, name: p.name, car: p.car, ...(p.fin || { score: p.score, passes: 0, weaves: 0, top: 0, dist: 0 }) })).sort((a, b) => b.score - a.score);
    const best = rows.length > 1 && this.players.find(p => p.pid === rows[0].pid); if (best && rows[0].score > rows[1].score) best.wins++;
    this.phase = 'lobby'; this.world = null;
    for (const p of this.players) { p.body = p.st = p.fin = null; p.away = false; p.backAt = 0; }
    this.all({ m: 'over', rows }); this.tell();
  }
}
module.exports = { Room, MAX };
