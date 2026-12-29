// Сервер: раздаёт саму игру и держит комнаты. Запуск: cd server && npm install && npm start
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Room, MAX } = require('./room.js');

const GAME = path.join(__dirname, '..'), TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const MAX_ROOMS = 200, clock = () => performance.now();

// Раздаём только файлы игры из корня, ничего больше
function gameFiles() {
  const files = {};
  for (const f of fs.readdirSync(GAME)) {
    const type = TYPES[path.extname(f)]; if (!type) continue;
    const body = f === 'config.js' ? Buffer.from('window.SHASHKI_SERVER = location.origin;') : fs.readFileSync(path.join(GAME, f));
    files['/' + f] = { type: type + '; charset=utf-8', body, zip: zlib.gzipSync(body, { level: 6 }), tag: '"' + crypto.createHash('sha1').update(body).digest('hex').slice(0, 16) + '"' };
  }
  files['/'] = files['/index.html'];
  return files;
}

function serve({ port = 8080, room: opt = {} } = {}) {
  const files = gameFiles(), rooms = new Map();
  const web = http.createServer((q, a) => {
    const url = q.url.split('?')[0];
    if (url === '/health') return a.end('ok');
    const f = Object.hasOwn(files, url) && files[url];
    if (!f || q.method !== 'GET' && q.method !== 'HEAD') { a.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return a.end('Нет такой страницы'); }
    const head = { 'Content-Type': f.type, 'Cache-Control': 'no-cache', ETag: f.tag, Vary: 'Accept-Encoding', 'X-Content-Type-Options': 'nosniff' };
    if ((q.headers['if-none-match'] || '').includes(f.tag.slice(1, -1))) { a.writeHead(304, head); return a.end(); }
    const zip = /\bgzip\b/.test(q.headers['accept-encoding'] || ''), body = zip ? f.zip : f.body;
    a.writeHead(200, { ...head, 'Content-Length': body.length, ...(zip && { 'Content-Encoding': 'gzip' }) }); a.end(q.method === 'HEAD' ? undefined : body);
  });

  const wss = new WebSocketServer({ server: web, path: '/ws', maxPayload: 4096 });
  // Код из цифр: его легко продиктовать, и раскладка клавиатуры не мешает
  const newCode = () => { let c; do c = String(crypto.randomInt(10000, 100000)); while (rooms.has(c)); return c; };

  wss.on('connection', ws => {
    let room = null, me = null, budget = 200, at = clock();
    ws.alive = true; ws.on('pong', () => { ws.alive = true; }); ws.on('error', () => {});
    // Медленному получателю лишние снимки не копим: следующий всё равно новее
    const send = (o, loose) => { if (ws.readyState === 1 && !(loose && ws.bufferedAmount > 32768)) ws.send(typeof o === 'string' ? o : JSON.stringify(o)); };
    const no = text => { send({ m: 'err', text }); ws.close(); };
    const mine = () => me && me.send === send;
    ws.on('message', raw => {
      const now = clock(); budget = Math.min(200, budget + (now - at) * 0.15); at = now;
      if (--budget < 0) return ws.close();
      let d; try { d = JSON.parse(raw); } catch { return; }
      if (!d || typeof d !== 'object') return;
      if (d.m === 'ping') return send({ m: 'pong', c: d.c, t: clock() });
      if (!me) {
        if (d.m === 'create') {
          if (rooms.size >= MAX_ROOMS) return no('Все комнаты заняты. Попробуйте позже.');
          const code = newCode(); room = new Room(code, d.set, opt); rooms.set(code, room);
        } else if (d.m === 'join') {
          room = rooms.get(String(d.code));
          if (!room || d.token && !room.players.some(p => p.token === d.token)) return no(d.token ? 'Комната уже закрыта.' : 'Нет комнаты с таким кодом.');
        } else return;
        me = room.join(send, d.name, d.car, d.token, now);
        if (!me) return no(`В комнате уже ${MAX} игроков.`);
        return;
      }
      if (!mine()) return;
      const lobby = room.phase === 'lobby', host = room.host === me.pid;
      if (d.m === 'st') room.state(me, d.t, d.a, d.n, now);
      else if (d.m === 'hit') room.hit(d.c);
      else if (d.m === 'bump') room.bump(me, d.b);
      else if (d.m === 'fin') room.finish(me, d);
      else if (d.m === 'car' && lobby) { if (Object.hasOwn(globalThis.Shashki.GARAGE, d.car)) { me.car = d.car; room.fit(me); } room.tell(); }
      else if (d.m === 'set' && lobby && host) { room.change(d.set); room.tell(); }
      else if (d.m === 'start' && lobby && host) room.start(now);
      else if (d.m === 'leave') { room.remove(me); me = null; ws.close(); }
    });
    ws.on('close', () => { if (mine()) room.drop(me, clock()); });
  });

  const loop = setInterval(() => {
    const now = clock();
    for (const [code, r] of rooms) {
      try { r.tick(now); } catch (e) { console.error('Комната', code, e); for (const p of r.players) if (p.send) p.send({ m: 'err', text: 'Сбой на сервере, комната закрыта.' }); rooms.delete(code); continue; }
      if (!r.players.length) rooms.delete(code);
    }
  }, 1000 / 30);
  const beat = setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping(); } } }, 15000);
  web.on('close', () => { clearInterval(loop); clearInterval(beat); });
  return new Promise(ok => web.listen(port, () => ok({ port: web.address().port, rooms, stop() { for (const ws of wss.clients) ws.terminate(); web.close(); web.closeAllConnections(); } })));
}

if (require.main === module) serve({ port: +process.env.PORT || 8080 }).then(s => console.log('Игра: http://localhost:' + s.port));
module.exports = { serve };
