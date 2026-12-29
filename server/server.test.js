// Настоящий сервер и настоящие клиенты net.js, без графики: node --test
const { test, describe } = require('node:test'), assert = require('node:assert/strict');
const { serve } = require('./index.js');
const { autopilot, World } = globalThis.Shashki, { Net } = globalThis.ShashkiNet;
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 4000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('не дождались: ' + f); await wait(5); } };

// Игрок-робот: тот же цикл, что в main.js, только вместо рук автопилот
function bot(port, { lag = 0, drive = autopilot } = {}) {
  class Slow extends WebSocket {   // задержка в обе стороны
    send(s) { lag ? setTimeout(() => this.readyState === 1 && super.send(s), lag) : super.send(s); }
    set onmessage(f) { this.addEventListener('message', e => lag ? setTimeout(() => f(e), lag) : f(e)); }
  }
  const b = { rooms: 0, spawns: 0, events: [], rows: null, lost: '', world: null, me: null };
  b.net = new Net('http://localhost:' + port, {
    room() { b.rooms++; }, line() {}, gone(t) { b.lost = t; }, over(rows) { b.rows = rows; b.world = null; },
    race(w, at) { b.world = w; b.me = w.addPlayer(at.lane, b.net.me.car); w.place(b.me, at); },
    spawn(at) { b.spawns++; b.world.place(b.me, at); }
  }, Slow);
  let last = performance.now(), acc = 0;
  b.timer = setInterval(() => {
    const now = performance.now(); acc += Math.min(0.1, (now - last) / 1000); last = now;
    if (!b.world || b.frozen) return;
    while (acc >= 1 / 120) { drive(b.world, b.me, 45); b.world.step(1 / 120); acc -= 1 / 120; }
    b.world.sync(acc); b.events.push(...b.world.events.splice(0)); b.net.flush();
  }, 8);
  b.stop = () => { clearInterval(b.timer); if (!b.net.closed) b.net.quit(); };
  return b;
}
async function party(t, n, opt = {}, set = {}) {
  const s = await serve({ port: 0, room: { countdown: 300, race: 60000, ...opt.room } }), bots = Array.from({ length: n }, (_, i) => bot(s.port, opt.bot?.(i)));
  t.after(() => { bots.forEach(b => b.stop()); s.stop(); });
  await bots[0].net.enter({ m: 'create', name: 'Хозяин', car: 'hnx', set });
  const code = bots[0].net.room.code;
  for (const b of bots.slice(1)) await b.net.enter({ m: 'join', code, name: 'Гость', car: 'p91' });
  return { s, bots, code, room: s.rooms.get(code) };
}

// Тесты почти всё время ждут сеть, поэтому идут по нескольку сразу
describe('мультиплеер', { concurrency: 4 }, () => {
test('комната: код, условия, хозяин и отказы', async t => {
  const { s, bots: [a, b], code, room } = await party(t, 2, {}, { weather: 'rain', level: 'нет такого' });
  assert.match(code, /^\d{5}$/);
  assert.deepEqual(b.net.room.set, { mode: 'barrier', weather: 'rain', time: 'day', level: 'medium' });
  assert.ok(a.net.host && !b.net.host);
  b.net.send({ m: 'set', set: { weather: 'snow' } }); b.net.send({ m: 'start' }); await wait(60);
  assert.equal(room.set.weather, 'rain'); assert.equal(room.phase, 'lobby');
  // Хардкор только на механике
  a.net.send({ m: 'set', set: { level: 'hardcore' } }); await until(() => b.net.me.car === 'hnx');
  const extra = [bot(s.port), bot(s.port)]; t.after(() => extra.forEach(q => q.stop()));
  await assert.rejects(extra[0].net.enter({ m: 'join', code: '00000' }), /Нет комнаты/);
  a.net.leave(); await until(() => b.net.host);
  const more = Array.from({ length: 7 }, () => bot(s.port)); t.after(() => more.forEach(q => q.stop()));
  for (const q of more) await q.net.enter({ m: 'join', code });
  await assert.rejects(extra[1].net.enter({ m: 'join', code }), /уже 8/);
});

test('мусор в сообщениях не ломает заезд', async t => {
  const { bots: [a, b], room } = await party(t, 2);
  a.net.send({ m: 'start' }); await until(() => b.world);
  for (const d of [null, 5, [], { m: 'st' }, { m: 'st', t: 'x', n: 1, a: Array(13).fill(null) }, { m: 'st', t: 1e99, n: 1, a: Array(13).fill('NaN') }, { m: 'hit', c: [[1], null, 7] }, { m: 'bump', b: [1] }, { m: 'bump', b: null }, { m: 'fin', score: {} }, { m: '__proto__' }, { m: 'car', car: 'constructor' }]) b.net.send(d);
  b.net.ws.send('{{'); await wait(400);
  assert.equal(room.phase, 'race');
  assert.ok(room.world.cars.every(c => [c.s, c.x, c.v].every(Number.isFinite)));
  assert.ok(room.world.players.every(p => [p.s, p.x, p.vs].every(Number.isFinite)));
});

test('с задержкой 120 мс все видят один поток и друг друга', async t => {
  const { bots, room } = await party(t, 3, { bot: () => ({ lag: 60 }) });
  bots[0].net.send({ m: 'start' }); await until(() => bots.every(b => b.world)); await wait(6000);
  let worst = 0, n = 0, far = 0;
  for (let k = 0; k < 30; k++) {
    await wait(50);
    for (const b of bots) {
      // Сравниваем с сервером в один и тот же миг
      const dt = (b.world.clock - room.worldT) / 1000;
      for (const c of b.world.cars) { const q = room.world.cars.find(x => x.id === c.id); if (q) { n++; worst = Math.max(worst, Math.abs(q.s + q.v * q.dir * dt - c.s)); } }
      for (const o of bots) if (o !== b) { const seen = b.world.others.get(o.net.pid); assert.ok(seen); far = Math.max(far, Math.abs(seen.s - o.me.s - o.me.vs * (b.world.clock - o.world.clock) / 1000)); }
    }
  }
  assert.ok(n > 1000, 'машин сравнили: ' + n);
  t.diagnostic(`поток расходится не больше чем на ${worst.toFixed(2)} м, игроки на ${far.toFixed(2)} м`);
  assert.ok(worst < 1.5 && far < 1.5, `${worst} ${far}`);
});

test('толчок получают оба', async t => {
  const still = (w, p) => { p.input.gas = 0; p.input.brake = 0; };
  const { bots: [a, b], room } = await party(t, 2, { bot: () => ({ lag: 40, drive: still }) });
  a.net.send({ m: 'start' }); await until(() => b.world && b.world.racing); room.world.cars = []; room.world.feed = () => {};
  const go = (q, x, vx) => { Object.assign(q.me, { s: 200, x, vs: 20, vx, yaw: 0, health: 100 }); q.world.jumped = 0; };
  go(a, 5.4, 0); go(b, 8.6, 0); await wait(500);
  const x = a.me.x; b.me.vx = -5; b.me.x = a.me.x + 2.6; b.me.s = a.me.s;
  await until(() => a.events.some(e => e.type === 'hit' && e.kind === 'bump') && b.events.some(e => e.type === 'hit' && e.kind === 'bump'), 2500);
  await wait(300);
  assert.ok(a.me.x < x - 0.05, `того, кого толкнули, сдвинуло: ${x} → ${a.me.x}`);
  assert.equal(a.events.filter(e => e.kind === 'bump').length, 1);
});

test('авария: сервер возвращает на дорогу, счёт остаётся', async t => {
  const { bots: [a, b] } = await party(t, 2);
  a.net.send({ m: 'start' }); await until(() => a.world && a.world.racing); await wait(300);
  a.me.score = 1234; a.world.fail(a.me, 'hit');
  await until(() => b.world.others.get(a.net.pid)?.wrecked); await until(() => a.spawns === 1);
  assert.ok(!a.me.wrecked && a.me.health === 100 && a.me.score >= 1234 && a.me.vs > 15);
  await until(() => !b.world.others.get(a.net.pid).wrecked);
  await wait(3000); assert.equal(a.spawns, 1);
});

test('обрыв связи: клиент возвращается сам, со счётом', async t => {
  const { bots: [a, b], room } = await party(t, 2);
  a.net.send({ m: 'start' }); await until(() => b.world && b.world.racing); await wait(200);
  b.me.score = 777; const world = b.world, pid = b.net.pid; b.net.ws.close();
  await until(() => a.net.room.players.find(p => p.pid === pid).away); assert.ok(!a.world.others.has(pid));
  await until(() => a.world.others.has(pid));
  assert.equal(b.world, world); assert.equal(b.net.pid, pid); assert.ok(b.me.score >= 777); assert.equal(room.players.length, 2);
});

test('свёрнутая вкладка: машина уходит с дороги и возвращается', async t => {
  const { bots: [a, b], room } = await party(t, 2);
  a.net.send({ m: 'start' }); await until(() => b.world && b.world.racing);
  b.frozen = true; await until(() => room.world.players.length === 1);
  b.frozen = false; await until(() => b.spawns === 1 && room.world.players.length === 2);
});

test('вход посреди заезда, итоги и второй заезд', async t => {
  const { s, bots: [a], code } = await party(t, 1, { room: { race: 2500 } });
  a.net.send({ m: 'start' }); await until(() => a.world && a.world.racing);
  const b = bot(s.port); t.after(() => b.stop());
  await b.net.enter({ m: 'join', code, car: 'e34' }); await until(() => b.world && a.world.others.size === 1);
  a.me.score = 5000; await until(() => a.rows && b.rows);
  assert.equal(a.rows.length, 2); assert.equal(a.rows[0].pid, a.net.pid); assert.ok(a.rows[0].score >= 5000 && a.rows[0].dist > 0);
  assert.deepEqual(a.rows, b.rows);
  await until(() => a.net.room.phase === 'lobby' && a.net.me.wins === 1);
  a.net.send({ m: 'start' }); await until(() => a.world && b.world && a.world.racing);
  assert.ok(a.me.score < 100);
});

test('пустая трасса: потока нет, в счёт идёт скорость', () => {
  const r = new (require('./room.js').Room)('00001', { mode: 'empty' }), w = new globalThis.Shashki.World({ mode: 'empty' }), p = w.addPlayer(1, 'ek9');
  assert.equal(r.set.mode, 'empty'); p.input.gas = 1;
  for (let i = 0; i < 60 * 120; i++) w.step(1 / 120);
  assert.equal(w.cars.length, 0); assert.ok(p.vs * 3.6 > 1500 && Math.abs(p.score - p.topSpeed * 3.6) < 1e-6 && p.marks[8] > p.marks[5]);
});

test('далеко разъехавшиеся игроки не раздувают поток', () => {
  const w = new World({ seed: 3 }); w.addPlayer(1, 'hnx'); w.addPlayer(2, 'hnx').s = 9000;
  for (let i = 0; i < 3000; i++) { w.players.forEach((p, k) => { p.s += (k ? 60 : 30) / 30; p.vs = k ? 60 : 30; }); w.moveCars(1 / 30); w.feed(); }
  for (const p of w.players) assert.ok(w.cars.filter(c => Math.abs(c.s - p.s - 200) < 300).length > 15);
  assert.ok(w.cars.length < 200, String(w.cars.length));
});

test('раздаются только файлы игры', async t => {
  const s = await serve({ port: 0 }); t.after(() => s.stop());
  const get = u => fetch(`http://localhost:${s.port}${u}`);
  assert.match(await (await get('/')).text(), /<title>Шашки/); assert.match(await (await get('/config.js')).text(), /location\.origin/);
  for (const u of ['/server/index.js', '/../package.json', '/%2e%2e/etc/passwd', '/README.md', '/constructor', '/.git/config']) assert.equal((await get(u)).status, 404, u);
});
});
