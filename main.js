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

  let world, me, state = 'menu', last = 0, acc = 0, overT = 0, still = false, seed = Date.now() % 1e9;
  const STEP = 1 / 120, dash = new ShashkiDash($('dial'), $('gate'), (col, row) => state === 'play' && world.lever(me, col, row));

  function build(playing) {
    world = new World({ mode: pick.mode, weather: pick.weather, level: playing ? pick.level : 'medium', seed: seed++ });
    view.clearCars();
    view.setGfx(pick.gfx); view.setScene(world.road, pick.weather, pick.time);
    me = world.addPlayer(1, pick.car);
    if (!playing) { me.vs = 25; me.stick = 'auto'; me.gear = Math.min(3, me.car.tops.length); me.free = true; }
    view.setHero(pick.car); sound.setCar(pick.car); dash.set(me);
    root.dataset.stick = me.stick; root.dataset.once = world.level.once ? '1' : '';
    view.cam.x = me.x; view.calmCamera(); acc = 0;
    if (playing) $('pops').textContent = '';
  }

  function setState(s) {
    state = s; root.dataset.state = s;
    $('menu').hidden = s !== 'menu'; $('hud').hidden = s === 'menu'; $('pause').hidden = s !== 'pause'; $('over').hidden = s !== 'over';
    if (s !== 'play') $('hint').hidden = true;
    if (s === 'pause') sound.hush();
    release(); size();
  }

  function start() { sound.start(); build(true); setState('play'); $('scene').focus({ preventScroll: true }); hint(); }
  function menu() { build(false); setState('menu'); refresh(); $('go').focus({ preventScroll: true }); }
  function pause() { if (state === 'play') { setState('pause'); $('resume').focus(); } else if (state === 'pause') { sound.start(); setState('play'); $('scene').focus({ preventScroll: true }); last = 0; } }

  function finish() {
    const score = Math.round(me.score), old = best[key()] || 0, record = score > old;
    if (record) { best[key()] = score; store.set('best', best); }
    $('overTitle').textContent = ENDS[me.why] || (record ? 'Новый рекорд' : world.level.once ? 'Касание' : 'Машина разбита');
    $('overScore').textContent = num(score);
    $('overBest').textContent = record ? (old ? `Новый рекорд! Прошлый: ${num(old)}` : 'Первый результат в этих условиях') : `Рекорд в этих условиях: ${num(old)}`;
    const rows = [['Машина', ShashkiCars[pick.car].name], ['Дистанция', (me.s / 1000).toFixed(1).replace('.', ',') + ' км'], ['Максимальная скорость', num(me.topSpeed * KMH) + ' км/ч'], ['Обогнал машин', num(me.passes)], ['Впритирку', num(me.tight)], ['Шашек', num(me.weaves)], ['Лучшая серия', '×' + me.topCombo]];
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
    list($('spec'), [['Мощность', car.power], ['Момент', car.torque], ['Мотор', car.engine], ['Коробка', car.box], ['Привод', car.drive], ['До 100 км/ч', car.sprint], ['Максимум', car.top]]);
    $('note').textContent = NOTES[pick.weather];
    $('grip').style.width = WEATHER[pick.weather].grip * 100 + '%';
    const b = best[key()];
    $('best').textContent = b ? `Рекорд в этих условиях: ${num(b)}` : 'В этих условиях рекорда ещё нет';
  }
  $('menu').addEventListener('change', e => { pick[e.target.name] = e.target.value; if (!levelFits(pick.car, pick.level)) pick.level = 'hard'; store.set('pick', pick); build(false); refresh(); });
  $('menu').addEventListener('submit', e => { e.preventDefault(); start(); });
  $('again').onclick = start; $('toMenu').onclick = $('toMenu2').onclick = menu; $('resume').onclick = $('pauseBtn').onclick = pause; $('restart').onclick = start;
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
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (state === 'play' && byHand() && stickKeys[e.code]) { if (!e.repeat) world.shift(me, stickKeys[e.code]); e.preventDefault(); return; }
    if (state === 'play' && used.has(e.code)) { held.add(e.code); e.preventDefault(); return; }
    if (e.repeat) return;
    if (e.code === 'KeyP' || e.code === 'Escape') { if (state === 'play' || state === 'pause') pause(); }
    else if (e.code === 'KeyM') mute();
    else if (e.code === 'KeyC') camera();
    else if (e.code === 'KeyR' && state !== 'menu') start();
  });
  addEventListener('keyup', e => held.delete(e.code));
  addEventListener('blur', () => { release(); if (state === 'play') pause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') pause(); });
  function camera() { view.cam.mode = (view.cam.mode + 1) % 3; }
  $('camBtn').onclick = camera;
  if (matchMedia('(pointer: coarse)').matches) root.dataset.touch = '1';
  addEventListener('touchstart', () => { if (!root.dataset.touch) { root.dataset.touch = '1'; size(); } }, { passive: true });

  // На весь экран. iPhone не даёт этого сайтам, там вместо него подсказка про значок на экране «Домой»
  const fullEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const haptic = window.webkit?.messageHandlers?.haptic; // есть только внутри приложения для iPhone
  const alone = haptic || navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (alone) root.dataset.full = '1';
  const tip = () => { if (state === 'play') pause(); $('pause').hidden = true; $('fsTip').hidden = false; };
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
    const el = $('hint'); el.hidden = false;
    $('stickHint').textContent = me.stick === 'gate' ? (root.dataset.touch ? 'Возьми ручку рычага пальцем и веди по прорезям. Вбок только через нейтраль.' : 'Рычаг ведёшь мышью или стрелками. Из 1 во 2: ↓. Из 2 в 3: → ↑. Из 3 во 2: ← ↓.') : me.stick === 'line' ? (root.dataset.touch ? 'Передачи кнопками над педалями.' : 'Передачи стрелками: ↑ выше, ↓ ниже.') : '';
    clearTimeout(hint.t); hint.t = setTimeout(() => { el.hidden = true; }, me.stick === 'gate' ? 11000 : 6500);
  }
  function drain() {
    for (const e of world.events) {
      if (state === 'menu') continue;
      if (e.type === 'pass') { pop({ tight: 'Впритирку', weave: 'Шашка!', oncoming: 'Встречный!' }[e.kind], e.points, e.kind); sound.pass(e.side); if (e.close && e.kind !== 'oncoming' && Math.random() < 0.4) sound.honk(e.side * -0.5, 0.55, 0.25); }
      else if (e.type === 'hit') { buzz(clamp(0.35 + (e.power || 4) * 0.05, 0, 1)); sound.crash(e.power || 4); view.cam.shake = Math.min(1.4, view.cam.shake + 0.35 + (e.power || 0) * 0.035); view.spark(me.x + (e.side || 0) * 0.95, me.s + (e.side ? 0 : 2), 0.6, me.vs, Math.min(40, 8 + e.amount)); }
      else if (e.type === 'wreck') { buzz(1); if (e.why === 'hit') view.cam.shake = 1.5; overT = e.why === 'idle' || e.why === 'empty' ? 1.2 : 0; }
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
    dash.update(me, KMH); put('score', num(me.score)); put('dist', (me.s / 1000).toFixed(1).replace('.', ',') + ' км');
    put('combo', me.combo > 1 ? '×' + me.combo : '');
    $('comboBar').style.transform = `scaleX(${me.combo ? clamp(me.comboT / 4.5, 0, 1) : 0})`;
    $('health').style.transform = `scaleX(${me.health / 100})`; $('health').dataset.low = me.health < 35 ? '1' : '';
    const left = Math.ceil(IDLE - me.still), wait = me.still > 1.5 && me.charge && !me.wrecked && state === 'play';
    $('still').hidden = !wait; if (wait) { if (left < 8) $('hint').hidden = true; put('stillN', String(left)); $('still').dataset.hot = left < 4 ? '1' : ''; }
    $('wrong').hidden = !(me.wrongWay && state === 'play' && !me.wrecked);
  }

  // ——— Цикл ———
  function advance(dt) {
    acc += Math.min(dt, 0.1);
    while (acc >= STEP) {
      if (state === 'menu') { autopilot(world, me, 33); me.health = 100; } else readInput();
      world.step(STEP); acc -= STEP;
    }
    drain();
    if (state === 'play' && me.wrecked && (overT += dt) > 2.4) finish();
  }
  function frame(now) {
    requestAnimationFrame(frame);
    if (api.manual) return;
    // Не чаще 60 кадров в заезде и 30 в меню: на экранах 120 Гц лишние кадры только греют. На паузе картинка стоит
    if (now - last < (state === 'menu' ? 28 : 10.5) || state === 'pause' && still) return;
    still = state === 'pause';
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0; last = now;
    tick(dt);
  }
  function tick(dt) {
    if (state === 'pause') { view.render(world, me, acc / STEP, 0); return; }
    advance(dt);
    view.render(world, me, acc / STEP, dt, { menu: state === 'menu' });
    if (state !== 'menu') hud();
    sound.update(me, pick.weather, state === 'play', view.cam.gust);
  }
  // Масштаб интерфейса под экран: на телефоне меню нарисовано для листа 1080×510, а заезд для 1320×610, --z сжимает лист до экрана.
  // На компьютере крупнее обычного только на очень больших мониторах
  function size() {
    const w = innerWidth, h = innerHeight, fit = (a, b, lo, hi) => clamp(Math.min(w / a, h / b), lo, hi);
    const form = !root.dataset.touch ? 'desk' : w > h ? 'land' : 'port', drive = state === 'play' || state === 'pause';
    root.dataset.form = form;
    root.style.setProperty('--z', (form === 'desk' ? Math.max(1, h / 1100) * fit(1100, 700, 0.6, 1) : drive ? fit(1320, 610, 0.5, 1.3) : fit(1080, 510, 0.5, 1.4)).toFixed(3));
    // Телефон держат стоя: игра только горизонтальная, ждём поворота
    if (form === 'port' && state === 'play') pause();
    view.resize(w, h); still = false;
  }
  addEventListener('resize', size); size();
  // Доступ для проверок из консоли
  const api = window.game = { manual: false, tick, start, menu, pick, view, get world() { return world; }, get me() { return me; }, get state() { return state; }, held, build, refresh };
  menu();
  requestAnimationFrame(frame);
  // Табло рисуется шрифтом с сервера: перерисовать, когда он загрузится
  if (document.fonts) document.fonts.load('700 96px "Sofia Sans Condensed"', 'ДОЖДЬ').then(() => { view.key = ''; view.setScene(world.road, pick.weather, pick.time); }).catch(() => {});
})();
