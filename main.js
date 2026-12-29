// Меню, управление, игровой цикл и табло.
(function () {
  const { World, WEATHER, GARAGE, levelFits, KMH, IDLE, autopilot, clamp } = Shashki;
  const $ = id => document.getElementById(id), root = document.documentElement;
  const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('shashki.' + k)) || d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('shashki.' + k, JSON.stringify(v)); } catch { /* хранилище недоступно */ } } };
  const num = n => Math.round(n).toLocaleString('ru-RU');

  // Две машины сменили имена: переносим выбор и рекорды
  if (!store.get('names', 0)) {
    const fresh = v => JSON.parse(JSON.stringify(v).replace(/\bbars\b/g, 'mga').replace(/\bgrom\b/g, 'fgt'));
    store.set('pick', fresh(store.get('pick', {}))); store.set('best', fresh(store.get('best', {}))); store.set('names', 1);
  }
  const pick = Object.assign({ mode: 'barrier', weather: 'clear', time: 'day', level: 'medium', car: 'hnx', gfx: 'mid' }, store.get('pick', {}));
  let best = store.get('best', {});
  const key = () => [pick.mode, pick.weather, pick.time, pick.level, pick.car].join('-');
  const NOTES = {
    clear: 'Сухой асфальт. Машина держит дорогу и сразу слушается руля.',
    rain: 'Мокро. Машину сносит в поворотах, тормозной путь в полтора раза длиннее.',
    snow: 'Гололёд. Корму водит, тормозной путь больше чем вдвое длиннее. Рулите заранее.'
  };

  // Пустая трасса: в счёт идёт не сумма очков, а лучшая скорость
  const kmh = v => num(v) + ' км/ч', points = (v, mode = now.mode) => mode === 'empty' ? kmh(v) : num(v), secs = t => t.toFixed(t < 1 ? 2 : 1).replace('.', ',') + ' с';
  const MODE_NOTES = { barrier: '', open: '', empty: 'На трассе никого, в зачёт идёт максимальная скорость. Чтобы закончить, остановитесь.' };
  const ENDS = { spin: 'Машину развернуло', idle: 'Стоял 10 секунд', empty: 'Батарея села' };
  const LEVEL_NOTES = {
    easy: 'Коробка переключается сама. Машин на дороге меньше, удары слабее.',
    medium: 'Коробка переключается сама. Обычный поток, очки ×1,5.',
    hard: { manual: 'Передачи стрелками: ↑ выше, ↓ ниже. Поток плотный, очки ×2.', robot: 'Передачи стрелками: ↑ выше, ↓ ниже. Поток плотный, очки ×2.', auto: 'Автомат переключается сам. Поток плотный, очки ×2.', electric: 'Передач нет, только газ. Поток плотный, очки ×2.' },
    hardcore: 'Одно касание машины, и заезд окончен. Рычаг водите сами по прорезям, как в настоящей механике. Очки ×3.'
  };

  let view;
  const sound = new ShashkiSound();
  try { if (!window.THREE) throw new Error('three'); view = new ShashkiView($('scene')); }
  catch (e) {
    console.error(e);
    $('fail').hidden = false; $('menu').hidden = true;
    $('fail').textContent = window.THREE ? 'Браузер не смог включить 3D-графику (WebGL). Включите аппаратное ускорение в настройках браузера и обновите страницу.' : 'Не загрузилась библиотека графики. Проверьте интернет и обновите страницу.';
    return;
  }

  // Игра с друзьями: net — связь с комнатой, race — идёт общий заезд, now — условия, в которых сейчас едем
  let net = null, race = false, now = pick;
  const idle = () => state === 'menu' || state === 'lobby';
  let world, me, state = 'menu', last = 0, acc = 0, overT = 0, still = false, seed = Date.now() % 1e9;
  const STEP = 1 / 120, dash = new ShashkiDash($('dial'), $('gate'), (col, row) => state === 'play' && world.lever(me, col, row));

  function build(playing) {
    now = net && net.room ? { ...pick, ...net.room.set, car: net.me.car } : pick;
    const at = race && playing;   // место на старте общего заезда
    world = at ? net.world : new World({ mode: now.mode, weather: now.weather, level: playing ? now.level : 'medium', seed: seed++ });
    view.clearCars();
    view.setGfx(pick.gfx); view.setScene(world.road, now.weather, now.time);
    me = world.addPlayer(1, now.car);
    if (at) world.place(me, race);
    if (playing && world.empty) me.vs = 0;   // замер разгона — с места
    if (!playing) { me.vs = 25; me.stick = 'auto'; me.gear = Math.min(3, me.car.tops.length); me.free = true; }
    view.setHero(now.car, at ? net.me.paint : undefined); sound.setCar(now.car); dash.set(me);
    root.dataset.stick = me.stick; root.dataset.once = world.level.once ? '1' : '';
    view.cam.x = me.x; view.calmCamera(); acc = 0;
    if (playing) $('pops').textContent = '';
  }

  function setState(s) {
    state = s; root.dataset.state = s;
    $('menu').hidden = s !== 'menu'; $('hud').hidden = idle(); $('lobby').hidden = s !== 'lobby'; $('net').hidden = $('quit').hidden = true; $('board').hidden = !race; $('pause').hidden = s !== 'pause'; $('over').hidden = s !== 'over';
    if (s !== 'play') $('hint').hidden = true;
    if (s === 'pause') sound.hush();
    release(); size();
  }

  // Рекорд пустой трассы сохраняется, даже если заезд бросили на паузе
  function keep() {
    const score = Math.round(me.score), old = best[key()] || 0;
    if (score > old) { best[key()] = score; store.set('best', best); }
    return { score, old, record: score > old };
  }
  const left = () => { if (world && world.empty && !world.endAt && (state === 'play' || state === 'pause')) keep(); };
  function start() { left(); sound.start(); build(true); setState('play'); $('scene').focus({ preventScroll: true }); hint(); }
  function menu() { left(); build(false); setState('menu'); refresh(); $('go').focus({ preventScroll: true }); }
  function pause() { if (race) { if (state === 'play') { $('quit').hidden = !$('quit').hidden; release(); if (!$('quit').hidden) $('quitNo').focus(); } return; } if (state === 'play') { setState('pause'); $('resume').focus(); } else if (state === 'pause') { sound.start(); setState('play'); $('scene').focus({ preventScroll: true }); last = 0; } }

  function finish() {
    $('overRows').classList.remove('net'); $('again').textContent = 'Ещё раз'; $('toMenu2').hidden = false;
    const { score, old, record } = keep(), calm = world.empty && me.why === 'idle';
    $('overTitle').textContent = calm ? (record ? 'Новый рекорд скорости' : 'Заезд окончен') : ENDS[me.why] || (record ? 'Новый рекорд' : world.level.once ? 'Касание' : 'Машина разбита');
    $('overScore').textContent = points(score);
    $('overBest').textContent = record ? (old ? `Новый рекорд! Прошлый: ${points(old)}` : 'Первый результат в этих условиях') : `Рекорд в этих условиях: ${points(old)}`;
    const rows = [['Машина', ShashkiCars[pick.car].name], ['Дистанция', (me.s / 1000).toFixed(1).replace('.', ',') + ' км'], ['Максимальная скорость', num(me.topSpeed * KMH) + ' км/ч'], ['Обогнал машин', num(me.passes)], ['Впритирку', num(me.tight)], ['Шашек', num(me.weaves)], ['Лучшая серия', '×' + me.topCombo]];
    if (world.empty) {
      const top = Math.max(0, ...Object.keys(me.marks)), list = [1, 2, 3, 5, 8].filter(k => k <= top); if (top && !list.includes(top)) list.push(top);
      rows.splice(3, 9, ...list.map(k => [`До ${k * 100} км/ч`, secs(me.marks[k])]));
    }
    if (pick.mode === 'open') rows.push(['По встречке', num(me.oncomingM) + ' м']);
    list($('overRows'), rows);
    setState('over'); $('again').focus({ preventScroll: true });
  }

  const list = (dl, rows) => dl.replaceChildren(...rows.flatMap(([a, b]) => { const t = document.createElement('dt'), d = document.createElement('dd'); t.textContent = a; d.textContent = b; return [t, d]; }));

  // ——— Меню ———
  function refresh() {
    for (const i of document.querySelectorAll('#menu input')) { i.checked = pick[i.name] === i.value; if (i.name === 'level') i.disabled = !levelFits(pick.car, i.value); }
    const car = ShashkiCars[pick.car], box = GARAGE[pick.car].box, level = LEVEL_NOTES[pick.level];
    $('levelNote').textContent = (level[box] || level) + (box === 'manual' ? '' : ' Хардкор доступен только на механике.');
    const badge = c => $('badge').querySelector('.' + c);
    for (const [c, d] of [['frame', car.frame], ['line', car.line], ['mark', car.sign], ['shade', car.shade]]) badge(c).setAttribute('d', d || '');
    badge('mark').style.cssText = car.line ? 'stroke:#fff;stroke-width:1.3' : car.ink ? `fill:${car.ink}` : '';
    badge('frame').style.cssText = car.field ? `fill:${car.field};stroke-width:${car.rim}` : '';
    $('carName').textContent = car.name; $('about').textContent = car.about; $('extra').textContent = car.extra;
    $('handling').style.width = car.score * 10 + '%'; $('handlingWord').textContent = car.handling;
    list($('spec'), [['Мощность', car.power], ['Момент', car.torque], ['Мотор', car.engine], ['Коробка', car.box], ['Привод', car.drive], ['До 100 км/ч', car.sprint], ['По паспорту', car.top]]);
    $('modeNote').textContent = MODE_NOTES[pick.mode]; $('modeNote').hidden = !MODE_NOTES[pick.mode];
    $('note').textContent = NOTES[pick.weather];
    $('grip').style.width = WEATHER[pick.weather].grip * 100 + '%';
    const b = best[key()];
    $('best').textContent = b ? `Рекорд в этих условиях: ${points(b, pick.mode)}` : 'В этих условиях рекорда ещё нет';
  }
  $('menu').addEventListener('change', e => { pick[e.target.name] = e.target.value; if (!levelFits(pick.car, pick.level)) pick.level = 'hard'; store.set('pick', pick); build(false); refresh(); });
  $('menu').addEventListener('submit', e => { e.preventDefault(); start(); });
  $('again').onclick = () => net ? lobby() : start(); $('toMenu').onclick = $('toMenu2').onclick = menu; $('resume').onclick = $('pauseBtn').onclick = pause; $('restart').onclick = start;
  const muteUI = m => { $('mute').setAttribute('aria-pressed', m); $('mute').firstElementChild.textContent = m ? 'Звук выкл.' : 'Звук вкл.'; };
  $('creditsBtn').addEventListener('click', () => $('credits').showModal());
  function mute() { sound.mute(!sound.muted); store.set('mute', sound.muted); muteUI(sound.muted); }
  $('mute').onclick = mute;
  sound.muted = store.get('mute', false); muteUI(sound.muted);

  // ——— Управление: по расположению клавиш, поэтому русская раскладка не мешает ———
  const held = new Set(), touch = { left: 0, right: 0, gas: 0, brake: 0 }, fingers = new Map();
  const keys = { left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], gas: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown', 'Space'] };
  const used = new Set(Object.values(keys).flat()), stickKeys = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
  // Когда коробку переключает игрок, стрелки двигают рычаг, а машина управляется только WASD.
  const byHand = () => me.stick !== 'auto';
  function release() { held.clear(); fingers.clear(); press(); }
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches?.('input:not([type=radio]), select')) return;
    if (state === 'play' && byHand() && stickKeys[e.code]) { if (!e.repeat) world.shift(me, stickKeys[e.code]); e.preventDefault(); return; }
    if (state === 'play' && used.has(e.code)) { held.add(e.code); e.preventDefault(); return; }
    if (e.repeat) return;
    if (e.code === 'KeyP' || e.code === 'Escape') { if (state === 'play' || state === 'pause') pause(); }
    else if (e.code === 'KeyM') mute();
    else if (e.code === 'KeyC') camera();
    else if (e.code === 'KeyR' && !idle() && !net) start();
  });
  addEventListener('keyup', e => held.delete(e.code));
  addEventListener('blur', () => { release(); if (state === 'play' && !race) pause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play' && !race) pause(); });
  function camera() { view.cam.mode = (view.cam.mode + 1) % 4; }   // рядом, дальше, из салона, с капота
  $('camBtn').onclick = camera;
  if (matchMedia('(pointer: coarse)').matches) root.dataset.touch = '1';
  addEventListener('touchstart', () => { if (!root.dataset.touch) { root.dataset.touch = '1'; size(); } }, { passive: true });

  // На весь экран. iPhone не даёт этого сайтам, там вместо него подсказка про значок на экране «Домой»
  const fullEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const haptic = window.webkit?.messageHandlers?.haptic; // есть только внутри приложения для iPhone
  const alone = haptic || navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (alone) root.dataset.full = '1';
  const tip = () => { if (state === 'play' && !race) pause(); $('pause').hidden = true; $('fsTip').hidden = false; };
  async function full() {
    const go = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!go) return tip();
    try { await go.call(root, { navigationUI: 'hide' }); } catch { return tip(); }
    try { await screen.orientation.lock('landscape'); } catch { /* поворот останется за игроком */ }
  }
  for (const b of document.querySelectorAll('.full')) b.addEventListener('click', full);
  $('fsOk').onclick = () => { $('fsTip').hidden = true; if (state === 'pause') $('pause').hidden = false; };
  for (const e of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(e, () => { if (fullEl() || alone) root.dataset.full = '1'; else delete root.dataset.full; });
  // Руль и педали: палец можно не отрывать, а сдвинуть на соседнюю кнопку. На стыке педалей нажаты обе
  function press() {
    for (const k in touch) touch[k] = 0;
    for (const held of fingers.values()) for (const k of held) touch[k] = 1;
    for (const b of document.querySelectorAll('[data-hold]')) b.classList.toggle('down', !!touch[b.dataset.hold]);
  }
  for (const zone of document.querySelectorAll('[data-zone]')) {
    const [a, b] = zone.dataset.zone.split(' '), seam = b === 'gas' ? 0.07 : 0;
    const feel = e => { const r = zone.getBoundingClientRect(), q = (e.clientX - r.left) / r.width - 0.5; fingers.set(e.pointerId, Math.abs(q) < seam ? [a, b] : [q < 0 ? a : b]); press(); };
    zone.addEventListener('pointerdown', e => { e.preventDefault(); zone.setPointerCapture(e.pointerId); feel(e); });
    zone.addEventListener('pointermove', e => { if (fingers.has(e.pointerId)) feel(e); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(ev, e => { if (fingers.delete(e.pointerId)) press(); });
    zone.addEventListener('contextmenu', e => e.preventDefault());
  }
  for (const b of document.querySelectorAll('[data-shift]')) { b.addEventListener('pointerdown', e => { e.preventDefault(); if (state === 'play') world.shift(me, b.dataset.shift); }); b.addEventListener('contextmenu', e => e.preventDefault()); }
  function readInput() {
    const on = n => keys[n].some(k => held.has(k)) ? 1 : 0, I = me.input;
    I.steer = clamp(on('right') + touch.right - on('left') - touch.left, -1, 1);
    I.brake = Math.max(on('brake'), touch.brake);
    I.gas = Math.max(on('gas'), touch.gas);
  }

  // ——— Табло ———
  let popN = 0;
  function pop(text, points, cls) {
    const d = document.createElement('div'); d.className = 'pop ' + cls; d.textContent = text;
    if (points) { const b = document.createElement('b'); b.textContent = '+' + num(points); d.append(b); }
    $('pops').prepend(d); while ($('pops').children.length > 3) $('pops').lastChild.remove();
    setTimeout(() => d.remove(), 1500); popN++;
  }
  function hint() {
    const el = $('hint'); el.hidden = false; el.dataset.empty = world.empty ? '1' : '';
    $('stickHint').textContent = me.stick === 'gate' ? (root.dataset.touch ? 'Возьми ручку рычага пальцем и веди по прорезям. Вбок только через нейтраль.' : 'Рычаг ведёшь мышью или стрелками. Из 1 во 2: ↓. Из 2 в 3: → ↑. Из 3 во 2: ← ↓.') : me.stick === 'line' ? (root.dataset.touch ? 'Передачи кнопками над педалями.' : 'Передачи стрелками: ↑ выше, ↓ ниже.') : '';
    clearTimeout(hint.t); hint.t = setTimeout(() => { el.hidden = true; }, me.stick === 'gate' ? 11000 : 6500);
  }
  function drain() {
    for (const e of world.events) {
      if (idle()) continue;
      if (e.type === 'pass') { pop({ tight: 'Впритирку', weave: 'Шашка!', oncoming: 'Встречный!' }[e.kind], e.points, e.kind); sound.pass(e.side); if (e.close && e.kind !== 'oncoming' && Math.random() < 0.4) sound.honk(e.side * -0.5, 0.55, 0.25); }
      else if (e.type === 'hit') { buzz(clamp(0.35 + (e.power || 4) * 0.05, 0, 1)); sound.crash(e.power || 4); view.cam.shake = Math.min(1.4, view.cam.shake + 0.35 + (e.power || 0) * 0.035); view.spark(me.x + (e.side || 0) * 0.95, me.s + (e.side ? 0 : 2), 0.6, me.vs, Math.min(40, 8 + e.amount)); }
      else if (e.type === 'wreck') { buzz(1); if (e.why === 'hit') view.cam.shake = 1.5; overT = e.why === 'idle' || e.why === 'empty' ? 1.2 : 0; if (race) fell = ENDS[e.why] || (world.level.once ? 'Касание' : 'Авария'); }
      else if (e.type === 'mark') { if (!race && (e.v <= 1000 || e.v % 1000 === 0)) pop(`${num(e.v)} км/ч за ${secs(e.t)}`, 0, 'tight'); }
      else if (e.type === 'charge') pop(e.left ? `Заряд ${e.left * 100}%` : 'Батарея села', 0, 'oncoming');
      else if (e.type === 'launch') view.cam.kick = e.k;
      else if (e.type === 'honk') { const c = world.cars.find(q => q.id === e.id); sound.honk(c ? clamp((c.x - me.x) / 6, -0.8, 0.8) : 0, clamp(1.15 - e.d / 170, 0.3, 1), 0, true); }
      else if (e.type === 'shift') { sound.shift(e.up); buzz(0.4); }
      else if (e.type === 'neutral') sound.shift(false);
      else if (e.type === 'grind') sound.grind();
      else if (e.type === 'vtec') { view.cam.kick = 1; sound.cam(); }
    }
    world.events.length = 0;
  }
  const buzz = power => haptic?.postMessage(power);
  const shown = {};
  const put = (id, v) => { if (shown[id] !== v) { shown[id] = v; $(id).textContent = v; } };
  function hud() {
    dash.update(me, KMH); put('score', points(me.score)); put('dist', ((me.s - (world.jumped || 0)) / 1000).toFixed(1).replace('.', ',') + ' км');
    put('combo', me.combo > 1 ? '×' + me.combo : '');
    $('comboBar').style.transform = `scaleX(${me.combo ? clamp(me.comboT / 4.5, 0, 1) : 0})`;
    $('health').style.transform = `scaleX(${me.health / 100})`; $('health').dataset.low = me.health < 35 ? '1' : '';
    const left = Math.ceil(IDLE - me.still), wait = me.still > 1.5 && me.charge && !me.wrecked && state === 'play';
    $('still').hidden = !wait; if (wait) { if (left < 8) $('hint').hidden = true; put('stillWord', world.empty ? 'Стоим. Заезд закончится' : 'Не стой! Трасса живая'); put('stillN', String(left)); $('still').dataset.hot = left < 4 ? '1' : ''; }
    $('wrong').hidden = !(me.wrongWay && state === 'play' && !me.wrecked);
  }

  // ——— Цикл ———
  function advance(dt) {
    acc += Math.min(dt, 0.1);
    while (acc >= STEP) {
      if (idle()) { autopilot(world, me, 33); me.health = 100; } else readInput();
      world.step(STEP); acc -= STEP;
    }
    if (race) world.sync(acc);
    drain();
    if (race) net.flush();
    else if (state === 'play' && me.wrecked && (overT += dt) > 2.4) finish();
  }
  function frame(time) {
    requestAnimationFrame(frame);
    if (api.manual) return;
    // Не чаще 60 кадров в заезде и 30 в меню: на экранах 120 Гц лишние кадры только греют. На паузе картинка стоит
    if (time - last < (idle() ? 28 : 10.5) || state === 'pause' && still) return;
    still = state === 'pause';
    const dt = last ? Math.min(0.1, (time - last) / 1000) : 0; last = time;
    tick(dt);
  }
  function tick(dt) {
    if (state === 'pause') { view.render(world, me, acc / STEP, 0); return; }
    advance(dt);
    view.render(world, me, acc / STEP, dt, { menu: idle() });
    if (!idle()) hud();
    if (race) together();
    sound.update(me, now.weather, state === 'play', view.cam.gust);
  }
  // Масштаб интерфейса под экран: на телефоне меню нарисовано для листа 1080×510, а заезд для 1320×610, --z сжимает лист до экрана.
  // На компьютере крупнее обычного только на очень больших мониторах
  function size() {
    const w = innerWidth, h = innerHeight, fit = (a, b, lo, hi) => clamp(Math.min(w / a, h / b), lo, hi);
    const form = !root.dataset.touch ? 'desk' : w > h ? 'land' : 'port', drive = state === 'play' || state === 'pause';
    root.dataset.form = form;
    root.style.setProperty('--z', (form === 'desk' ? Math.max(1, h / 1100) * fit(1100, 700, 0.6, 1) : drive ? fit(1320, 610, 0.5, 1.3) : fit(1080, 510, 0.5, 1.4)).toFixed(3));
    // Телефон держат стоя: игра только горизонтальная, ждём поворота
    if (form === 'port' && state === 'play' && !race) pause();
    view.resize(w, h); still = false;
  }
  addEventListener('resize', size);

  // ——— Игра с друзьями ———
  const server = window.SHASHKI_SERVER, { Net, COLORS } = ShashkiNet, asked = new URLSearchParams(location.search).get('room');
  const tags = new Map(); let fell = '', boardT = 0, online = true, copied = 0;
  const el = (tag, text, color) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (color) e.style.setProperty('--c', color); return e; };
  $('netBtn').hidden = !server;
  for (const id in ShashkiCars) { const o = el('option', ShashkiCars[id].name); o.value = id; $('roomCar').append(o); }
  $('netName').value = store.get('name', '');

  function netSheet(note = '') { $('menu').hidden = true; $('net').hidden = false; $('netNote').textContent = note; busy(false); }
  function busy(on) { for (const id of ['netNew', 'netJoin', 'netBack']) $(id).disabled = on; }
  async function enter(hello) {
    const name = $('netName').value.trim(); store.set('name', name); busy(true); sound.start();
    $('netNote').textContent = 'Соединяюсь…';
    const slow = setTimeout(() => { $('netNote').textContent = 'Сервер просыпается, это может занять около минуты…'; }, 4000), mine = net = new Net(server, handlers);
    try { await net.enter({ name, car: pick.car, ...hello }); }
    catch (e) { if (net === mine) net = null; netSheet(e.message); }
    finally { clearTimeout(slow); busy(false); }
  }
  const handlers = {
    // Итоги заезда не закрываем: в комнату игрок вернётся сам
    room() { if (race) paintRivals(); else if (state !== 'over') lobby(); },
    race(w, at) { race = at; fell = ''; $('ranks').textContent = ''; boardT = 0; paintRivals(); build(true); setState('play'); $('scene').focus({ preventScroll: true }); hint(); },
    spawn(at) { fell = ''; world.place(me, at); dash.set(me); view.clearMarks(); view.calmCamera(); view.cam.x = me.x; },
    over: results,
    line(ok) { online = ok; },
    gone(text) { net = null; endRace(); menu(); netSheet(text); }
  };
  function endRace() { race = false; for (const t of tags.values()) t.remove(); tags.clear(); $('count').hidden = true; }
  function leave() { const n = net; net = null; if (n) n.leave(); endRace(); menu(); }

  // Две одинаковые машины не путаются: тот, кто вошёл позже, едет в своём цвете
  function paintRivals() {
    const all = net.room.players;
    for (const p of all) p.paint = all.some(q => q.car === p.car && q.slot < p.slot) ? parseInt(COLORS[p.slot].slice(1), 16) : undefined;
  }

  let sceneKey = '';
  function lobby() {
    const R = net.room, my = net.me, host = net.host, key = JSON.stringify([R.set, my.car]);
    if (state !== 'lobby' || key !== sceneKey) { build(false); sceneKey = key; }
    if (state !== 'lobby') { setState('lobby'); (host ? $('roomGo') : $('roomLeave')).focus({ preventScroll: true }); }
    $('roomCode').textContent = R.code;
    $('rosterTitle').textContent = `Игроки: ${R.players.length} из 8`;
    $('roster').replaceChildren(...R.players.map(p => {
      const li = el('li', undefined, COLORS[p.slot]); if (p.away) li.dataset.away = 1;
      li.append(el('i'), el('b', p.name + (p.pid === net.pid ? ' (вы)' : '') + (p.wins ? ` · побед: ${p.wins}` : '')), el('span', p.away ? 'нет связи' : ShashkiCars[p.car].name)); return li;
    }));
    for (const o of $('roomCar').options) o.disabled = !levelFits(o.value, R.set.level);
    $('roomCar').value = my.car;
    for (const [id, k] of [['roomLevel', 'level'], ['roomMode', 'mode'], ['roomWeather', 'weather'], ['roomTime', 'time']]) { $(id).value = R.set[k]; $(id).disabled = !host; }
    const busyRace = R.phase === 'race', boss = R.players.find(p => p.pid === R.host);
    $('roomNote').textContent = 'Заезд 3 минуты, побеждает ' + (R.set.mode === 'empty' ? 'самая высокая скорость. ' : 'лучший счёт. ') + 'Разбились: через пару секунд вернётесь на дорогу.' + (R.set.level === 'hardcore' ? ' Хардкор только на механике.' : '');
    $('roomGo').disabled = !host || busyRace; $('roomGo').textContent = busyRace ? 'Заезд идёт' : host ? 'Начать заезд' : `Начинает ${boss ? boss.name : 'хозяин'}`;
  }

  function results(rows) {
    endRace();
    const i = rows.findIndex(r => r.pid === net.pid), mine = rows[i] || { score: 0 }, tie = rows.length > 1 && rows[0].score === rows[1].score;
    $('overTitle').textContent = rows.length < 2 ? 'Время вышло' : i === 0 && !tie ? 'Победа!' : `Место ${i + 1} из ${rows.length}`;
    $('overScore').textContent = points(mine.score); $('overBest').textContent = now.mode === 'empty' ? 'Лучшая скорость за заезд' : 'Очки за заезд';
    $('overRows').classList.add('net');
    $('overRows').replaceChildren(...rows.flatMap((r, k) => {
      const t = el('dt', `${k + 1}. ${r.name}`), d = el('dd', points(r.score));
      t.append(el('small', `${ShashkiCars[r.car].name}, ${(r.dist / 1000).toFixed(1).replace('.', ',')} км, до ${num(r.top * KMH)} км/ч, шашек: ${r.weaves}`)); return [t, d];
    }));
    $('again').textContent = 'В комнату'; $('toMenu2').hidden = true;
    setState('over'); $('again').focus({ preventScroll: true });
  }

  // Каждый кадр общего заезда: отсчёт, подписи над машинами, таблица
  function together() {
    const before = (world.startAt - world.clock) / 1000, left = (world.endAt - world.clock) / 1000, c = $('count');
    const say = !online ? 'Связь прервалась, возвращаю…' : fell ? `${fell}! Возвращаем на дорогу` : left <= 0 ? 'Время вышло' : before > 0 ? String(Math.min(3, Math.ceil(before))) : before > -1 ? 'Поехали!' : '';
    c.hidden = !say; put('count', say); c.dataset.small = say.length > 8 ? '1' : '';
    const names = new Map(net.room.players.map(p => [p.pid, p]));
    for (const [pid, t] of tags) if (!world.others.has(pid)) { t.remove(); tags.delete(pid); }
    for (const [pid, o] of world.others) {
      const p = names.get(pid); if (!p) continue;
      let t = tags.get(pid); if (!t) { tags.set(pid, t = el('span', p.name, COLORS[p.slot])); $('tags').append(t); }
      const at = view.above(o); t.hidden = !at;
      if (at) t.style.transform = `translate(${at[0].toFixed(1)}px,${at[1].toFixed(1)}px) translate(-50%,-100%)`;
    }
    const tick = performance.now(); if (tick - boardT < 250) return; boardT = tick;
    const s = Math.max(0, Math.min(Math.ceil(left), Math.round((world.endAt - world.startAt) / 1000)));
    put('clock', Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')); $('clock').dataset.hot = s <= 15 ? '1' : '';
    const rows = net.room.players.filter(p => p.pid === net.pid || world.others.has(p.pid)).map(p => { const o = p.pid === net.pid ? null : world.others.get(p.pid); return { p, score: o ? o.score : Math.round(me.score), gap: o ? o.s - me.s : 0, me: !o }; }).sort((a, b) => b.score - a.score);
    $('ranks').replaceChildren(...rows.map(r => {
      const li = el('li', undefined, COLORS[r.p.slot]), m = Math.round(r.gap); if (r.me) li.dataset.me = 1;
      li.append(el('i'), el('span', r.p.name), el('b', points(r.score)), el('em', r.me ? 'вы' : Math.abs(m) >= 1000 ? (m > 0 ? '+' : '−') + (Math.abs(m) / 1000).toFixed(1).replace('.', ',') + ' км' : (m > 0 ? '+' : m < 0 ? '−' : '') + Math.abs(m) + ' м')); return li;
    }));
  }

  $('netBtn').onclick = () => { netSheet(); $('netName').focus(); };
  $('netBack').onclick = () => { $('net').hidden = true; $('menu').hidden = false; $('netBtn').focus({ preventScroll: true }); };
  $('netNew').onclick = () => enter({ m: 'create', set: { mode: pick.mode, weather: pick.weather, time: pick.time, level: pick.level } });
  $('net').addEventListener('submit', e => {
    e.preventDefault(); const code = $('netCode').value.replace(/\D/g, '');
    if (code.length !== 5) { $('netNote').textContent = 'Код комнаты состоит из пяти цифр.'; $('netCode').focus(); return; }
    if (!$('netJoin').disabled) enter({ m: 'join', code });
  });
  $('roomCar').onchange = e => { pick.car = e.target.value; if (!levelFits(pick.car, pick.level)) pick.level = 'hard'; store.set('pick', pick); net.send({ m: 'car', car: pick.car }); };
  for (const id of ['roomLevel', 'roomMode', 'roomWeather', 'roomTime']) $(id).onchange = () => net.send({ m: 'set', set: { level: $('roomLevel').value, mode: $('roomMode').value, weather: $('roomWeather').value, time: $('roomTime').value } });
  $('roomGo').onclick = () => net.send({ m: 'start' });
  $('roomLeave').onclick = $('quitYes').onclick = leave;
  $('quitNo').onclick = () => { $('quit').hidden = true; $('scene').focus({ preventScroll: true }); };
  $('roomLink').onclick = async () => {
    const link = `${server.replace(/\/+$/, '')}/?room=${net.room.code}`; let word = 'Ссылка скопирована';
    try { await navigator.clipboard.writeText(link); } catch { word = link; }
    $('roomLink').textContent = word; clearTimeout(copied); copied = setTimeout(() => { $('roomLink').textContent = 'Скопировать ссылку'; }, 4000);
  };

  size();
  // Доступ для проверок из консоли
  const api = window.game = { manual: false, tick, start, menu, pick, view, get world() { return world; }, get me() { return me; }, get state() { return state; }, held, build, refresh, get net() { return net; } };
  menu();
  if (server && /^\d{5}$/.test(asked || '')) { $('netCode').value = asked; netSheet('Вас позвали в комнату ' + asked + '. Впишите имя и нажмите «Войти».'); }
  requestAnimationFrame(frame);
  // Табло рисуется шрифтом с сервера: перерисовать, когда он загрузится
  if (document.fonts) document.fonts.load('700 96px "Sofia Sans Condensed"', 'ДОЖДЬ').then(() => { view.key = ''; view.setScene(world.road, now.weather, now.time); }).catch(() => {});
})();
