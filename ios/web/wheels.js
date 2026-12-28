// Колёса: крутятся по-настоящему, а на скорости рисунок диска смазывается, как на снимке с выдержкой в один кадр.
// Спицы, которые за кадр уходят дальше соседней, без этого кажутся рваными или едут назад.
(function () {
  const ARCS = [0.1, 0.3, 0.9, Math.PI * 2], SHUTTER = 1 / 62;   // смаз в радианах для четырёх картинок и выдержка в секундах
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  // Снимок колеса с лица: диск без шины. Возвращает яркость в линейных единицах и радиус диска.
  function shoot(renderer, geo, SIZE) {
    const p = geo.attributes.position, c = geo.attributes.color, tyre = new THREE.Color(0x17191b);
    let rim = 0, out = -9;
    for (let i = 0; i < p.count; i++) if (Math.abs(c.getX(i) - tyre.r) + Math.abs(c.getZ(i) - tyre.b) > 0.002) rim = Math.max(rim, Math.hypot(p.getY(i), p.getZ(i)));
    rim += 0.004;
    for (let i = 0; i < p.count; i++) if (Math.hypot(p.getY(i), p.getZ(i)) < rim) out = Math.max(out, p.getX(i));
    const scene = new THREE.Scene(), mat = new THREE.MeshLambertMaterial({ vertexColors: true }), cam = new THREE.OrthographicCamera(-rim, rim, rim, -rim, 0.1, 5), sun = new THREE.DirectionalLight(0xffffff, Math.PI * 0.8);
    sun.position.set(3, 0, 0); cam.position.set(3, 0, 0); cam.lookAt(0, 0, 0);
    scene.add(new THREE.Mesh(geo, mat), sun, sun.target, new THREE.AmbientLight(0xffffff, Math.PI * 0.2));
    const target = new THREE.WebGLRenderTarget(SIZE, SIZE, { samples: 4 }), data = new Uint8Array(SIZE * SIZE * 4), old = renderer.getRenderTarget(), shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false; renderer.setRenderTarget(target); renderer.clear(); renderer.render(scene, cam);
    renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, data);
    renderer.setRenderTarget(old); renderer.shadowMap.autoUpdate = shadows; target.dispose(); mat.dispose();
    return { data, rim, out, SIZE };
  }

  // Четыре степени смаза в одной картинке 2 на 2: усредняем вдоль окружности
  function smear({ data, SIZE }) {
    const RN = SIZE / 2, AN = 720, polar = new Float32Array(RN * AN * 3), h = SIZE / 2;
    for (let r = 0; r < RN; r++) for (let a = 0; a < AN; a++) {
      const t = a / AN * Math.PI * 2, x = clamp(Math.round(h + Math.cos(t) * (r + 0.5) - 0.5), 0, SIZE - 1), y = clamp(Math.round(h + Math.sin(t) * (r + 0.5) - 0.5), 0, SIZE - 1), i = (y * SIZE + x) * 4, o = (r * AN + a) * 3;
      for (let k = 0; k < 3; k++) polar[o + k] = data[i + k] / 255;
    }
    const W = SIZE * 2, img = new Uint8Array(W * W * 4), sum = new Float32Array(AN + 1), soft = new Float32Array(RN * AN * 3);
    ARCS.forEach((arc, level) => {
      const n = Math.max(1, Math.round(arc / (Math.PI * 2) * AN)), half = n >> 1;
      for (let r = 0; r < RN; r++) for (let k = 0; k < 3; k++) {
        const o = r * AN * 3 + k;
        for (let a = 0; a < AN; a++) sum[a + 1] = sum[a] + polar[o + a * 3];
        for (let a = 0; a < AN; a++) {
          const s = a - half, e = s + n;   // окно [s, e) с переходом через ноль
          soft[o + a * 3] = (s < 0 ? sum[e] + sum[AN] - sum[s + AN] : e > AN ? sum[AN] - sum[s] + sum[e - AN] : sum[e] - sum[s]) / n;
        }
      }
      const ox = (level & 1) * SIZE, oy = (level >> 1) * SIZE;
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        const dx = x + 0.5 - h, dy = y + 0.5 - h, r = Math.min(RN - 1, Math.hypot(dx, dy) | 0), t = Math.atan2(dy, dx) / (Math.PI * 2) * AN, a = ((Math.round(t) % AN) + AN) % AN, i = ((oy + y) * W + ox + x) * 4;
        for (let k = 0; k < 3; k++) img[i + k] = Math.round(255 * Math.pow(soft[(r * AN + a) * 3 + k], 1 / 2.2));
        img[i + 3] = 255;
      }
    });
    const tex = new THREE.DataTexture(img, W, W); tex.colorSpace = THREE.SRGBColorSpace; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true; tex.anisotropy = 4; tex.needsUpdate = true;
    return tex;
  }

  // Суппорт стоит на месте, пока колесо крутится: отделяем его по красному цвету
  function split(geo) {
    const p = geo.toNonIndexed(), c = p.attributes.color, parts = [[], []];
    for (let i = 0; i < c.count; i += 3) parts[c.getX(i) > 0.12 && c.getX(i) > c.getY(i) * 3 ? 1 : 0].push(i, i + 1, i + 2);
    return parts.map(list => {
      if (!list.length) return null;
      const g = new THREE.BufferGeometry();
      for (const [name, a] of Object.entries(p.attributes)) { const out = new Float32Array(list.length * a.itemSize); list.forEach((i, n) => { for (let k = 0; k < a.itemSize; k++) out[n * a.itemSize + k] = a.getComponent(i, k); }); g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize)); }
      return g;
    });
  }

  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, 'YXZ'), P = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);

  // Набор одинаковых колёс: сами колёса и смазанные диски поверх спиц
  class WheelSet {
    constructor(renderer, geo, mat, count, size = 256) {
      const [turning, fixed] = split(geo), face = shoot(renderer, turning, size);
      this.n = 0; this.group = new THREE.Group();
      this.solid = new THREE.InstancedMesh(turning, mat, count); this.solid.castShadow = true;
      const disc = new THREE.CircleGeometry(face.rim, 40).rotateY(Math.PI / 2).translate(face.out + 0.006, 0, 0);
      this.smear = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2); disc.setAttribute('smear', this.smear);
      const skin = new THREE.MeshStandardMaterial({ map: smear(face), roughness: 0.5, metalness: 0.25, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
      skin.onBeforeCompile = s => {
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 smear; flat varying vec2 vSmear;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSmear = smear;');
        s.fragmentShader = s.fragmentShader.replace('#include <map_pars_fragment>', '#include <map_pars_fragment>\nflat varying vec2 vSmear;\nvec4 wheelFace(float k) { return texture2D(map, clamp(vMapUv, 0.004, 0.996) * 0.5 + vec2(mod(k, 2.0), floor(k * 0.5)) * 0.5); }')
          .replace('#include <map_fragment>', 'float k0 = floor(vSmear.x); diffuseColor = mix(wheelFace(k0), wheelFace(min(k0 + 1.0, 3.0)), vSmear.x - k0); diffuseColor.a = vSmear.y;');
      };
      this.disc = new THREE.InstancedMesh(disc, skin, count);
      this.disc.renderOrder = 1.5;   // после тени под машиной, иначе она ляжет поверх диска
      this.solid.frustumCulled = this.disc.frustumCulled = false;
      this.group.add(this.solid, this.disc);
      if (fixed) {
        const at = fixed.attributes.position; let y = 0, z = 0;
        for (let i = 0; i < at.count; i++) { y += at.getY(i); z += at.getZ(i); }
        this.flip = -2 * Math.atan2(z, y);   // слева колесо развёрнуто, суппорт возвращаем на ту же сторону оси
        this.fixed = new THREE.InstancedMesh(fixed, mat, count); this.fixed.frustumCulled = false; this.group.add(this.fixed);
      }
    }
    begin() { this.n = 0; }
    // место, поворот кузова вместе с рулём, накрутка (рад), скорость вращения (рад/с), левое ли колесо
    put(x, y, z, turn, spin, speed, left) {
      if (this.n >= this.solid.instanceMatrix.count) return;
      E.set(left ? spin : -spin, turn + (left ? Math.PI : 0), 0); M.compose(P.set(x, y, z), Q.setFromEuler(E), ONE);
      this.solid.setMatrixAt(this.n, M); this.disc.setMatrixAt(this.n, M);
      if (this.fixed) { E.x = left ? this.flip : 0; this.fixed.setMatrixAt(this.n, M.compose(P, Q.setFromEuler(E), ONE)); }
      const arc = Math.abs(speed) * SHUTTER; let k = 0; while (k < 2 && arc > ARCS[k + 1]) k++;
      const a = clamp((arc - 0.06) / 0.16, 0, 1);
      this.smear.setXY(this.n++, k + clamp((arc - ARCS[k]) / ((k === 2 ? 1.6 : ARCS[k + 1]) - ARCS[k]), 0, 1), a * a * (3 - 2 * a));
    }
    end() { this.solid.count = this.disc.count = this.n; this.solid.instanceMatrix.needsUpdate = this.disc.instanceMatrix.needsUpdate = this.smear.needsUpdate = true; if (this.fixed) { this.fixed.count = this.n; this.fixed.instanceMatrix.needsUpdate = true; } }
  }
  window.ShashkiWheels = WheelSet;
})();
