// Мир вокруг дороги: модели и картинки из Blender (world.js, snow.js, sky.js, nature.js) собираются в сцену.
// Ничего не знает о правилах игры. view — объект View из view.js.
(function () {
  const { LANE, OWN, ONCOMING, rng } = Shashki, W = window.ShashkiWorld;
  const PERIOD = 600, BEHIND = 60, LEN = PERIOD * 2;    // окружение повторяется каждые 600 м
  const X0 = -11.4, ROADW = 28.6, SNOWTOP = 0.65;       // поле картинок полотна в метрах и наибольшая высота снега

  // ——— Модели ———
  const bytes = (s, T) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < u.length; i++) u[i] = b.charCodeAt(i); return new T(u.buffer); };
  // Раскладывает деталь из Blender по группам материалов игры; цвет детали уходит в вершины
  // twin — в файле только правая половина, левая получается зеркалом; fine — нормали точнее (Int16)
  function split(part, scale, skin, groupOf, twin, fine) {
    const lists = {};
    for (const [name, d] of Object.entries(part)) if (d.p) (lists[groupOf(name)] || (lists[groupOf(name)] = [])).push([d, new THREE.Color(skin[name] === undefined ? 0xffffff : skin[name])]);
    const out = {};
    for (const [group, list] of Object.entries(lists)) {
      const data = list.map(([d, c]) => ({ p: bytes(d.p, Int16Array), n: bytes(d.n, fine ? Int16Array : Int8Array), i: bytes(d.i, d.w ? Uint32Array : Uint16Array), c })), unit = fine ? 32000 : 100, steep = unit * 0.7;
      if (twin) for (const d of data.slice()) {
        const p = d.p.slice(), n = d.n.slice(), i = d.i.slice();
        for (let j = 0; j < p.length; j += 3) { p[j] = -p[j]; n[j] = -n[j]; }
        for (let j = 0; j < i.length; j += 3) { const t = i[j]; i[j] = i[j + 1]; i[j + 1] = t; }
        data.push({ p, n, i, c: d.c });
      }
      const verts = data.reduce((s, d) => s + d.p.length / 3, 0), count = data.reduce((s, d) => s + d.i.length, 0);
      const P = new Float32Array(verts * 3), N = new Float32Array(verts * 3), C = new Float32Array(verts * 3), U = new Float32Array(verts * 2), I = verts > 65535 ? new Uint32Array(count) : new Uint16Array(count);
      let v = 0, k = 0;
      for (const d of data) {
        const n = d.p.length / 3;
        for (let j = 0; j < n; j++) {
          const a = v + j, x = d.p[j * 3] / scale, y = d.p[j * 3 + 1] / scale, z = d.p[j * 3 + 2] / scale, up = Math.abs(d.n[j * 3 + 1]) > steep, side = Math.abs(d.n[j * 3]) >= Math.abs(d.n[j * 3 + 2]);
          P[a * 3] = x; P[a * 3 + 1] = y; P[a * 3 + 2] = z;
          for (let q = 0; q < 3; q++) N[a * 3 + q] = d.n[j * 3 + q] / unit;
          C[a * 3] = d.c.r; C[a * 3 + 1] = d.c.g; C[a * 3 + 2] = d.c.b;
          U[a * 2] = (up || !side ? x : z) / 2.4; U[a * 2 + 1] = (up ? z : y) / 2.4;
        }
        for (let j = 0; j < d.i.length; j++) I[k + j] = d.i[j] + v;
        v += n; k += d.i.length;
      }
      const g = out[group] = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
      g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setIndex(new THREE.BufferAttribute(I, 1));
    }
    return out;
  }

  // ——— Картинки ———
  const cache = {}, waiting = new Set();
  function tex(name, { data = false, repeat = true, mip = true, aniso = 8 } = {}, done) {
    let t = cache[name];
    if (!t) {
      t = cache[name] = new THREE.Texture(); const img = new Image();
      t.colorSpace = data ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.anisotropy = aniso;
      if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      if (!mip) { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
      t.userData.shared = true; waiting.add(name);
      img.onload = () => { t.image = img; t.needsUpdate = true; t.userData.ready = true; waiting.delete(name); (t.userData.done || []).forEach(f => f()); t.userData.done = []; };
      img.src = name === 'leaves' ? window.ShashkiNature.map : W.tex[name];
    }
    if (done) { if (t.userData.ready) done(); else (t.userData.done || (t.userData.done = [])).push(done); }
    return t;
  }

  function canvas(w, h, draw) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
  }
  const FONT = '"Sofia Sans Condensed", "Arial Narrow", sans-serif';

  // ——— Небо ———
  const SPHERE = 'vec2 look(vec3 v){return vec2(atan(v.x,-v.z)/6.2831853+.5,asin(clamp(v.y,0.,1.))/1.5707963);}';
  function makeSky(view) {
    const c = () => ({ value: new THREE.Color() });
    view.clouds = new window.ShashkiClouds(view.renderer);
    const U = view.skyU = Object.assign(view.clouds.out, {
      hillT: { value: null }, low: c(), high: c(), sunC: c(), hillC: c(), sun: { value: new THREE.Vector3() }, cover: { value: 0 }, night: { value: 0 }, hill: { value: 0 }
    });
    // gain не равен единице у неба для отражений: в нём нет самого солнца, его блик даёт источник света
    const mat = gain => new THREE.ShaderMaterial({
      uniforms: Object.assign({ gain: { value: gain } }, U), side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
      vertexShader: `varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);${gain === 1 ? 'gl_Position.z=gl_Position.w*.99999;' : ''}}`,
      fragmentShader: `varying vec3 d;uniform sampler2D hillT;uniform vec3 low,high,sunC,sun,hillC;uniform float cover,night,hill,gain;
        ${SPHERE}${window.ShashkiClouds.GLSL}
        float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
        void main(){vec3 v=normalize(d);float up=max(v.y,0.),s=max(dot(v,sun),0.);
          vec3 c=mix(high,mix(high,low,.42),exp(-up*5.));vec4 m=cloud(v);
          if(night>.5){
            if(cover<.5&&s>.98){float disc=smoothstep(.99958,.99966,s);vec3 a=normalize(cross(sun,vec3(0,1,0))),b=cross(a,sun);vec2 g=vec2(dot(v,a),dot(v,b))*230.;
              float sea=smoothstep(.35,.7,n(g*.55+3.)*.65+n(g*1.5)*.35);c+=sunC*(disc*(1.25-.55*sea)+pow(s,900.)*.35);}
            c+=sunC*(pow(s,60.)*.05+pow(s,14.)*.03)*(1.-cover);
          }else c+=sunC*(${gain === 1 ? 'smoothstep(.99985,.99993,s)*6.+pow(s,2600.)*1.4+' : ''}pow(s,220.)*.32+pow(s,28.)*.16+pow(s,6.)*.07)*(1.-cover);
          c=mix(low,c*m.a+m.rgb,smoothstep(-.004,mix(.07,.2,cover),v.y));float open=m.a;
          float e=(degrees(asin(clamp(v.y,-1.,1.)))+1.)/11.25;
          if(hill>0.&&e>0.&&e<1.){vec4 m=texture2D(hillT,vec2(look(v).x,e));c=mix(c,mix(m.rgb*hillC,low,.10+.40*exp(-max(v.y,0.)*26.)),m.a*hill);open*=1.-m.a;}
          gl_FragColor=vec4(c*gain+(h(gl_FragCoord.xy)-.5)/400.,1.);
          #include <colorspace_fragment>
          ${gain === 1 ? 'gl_FragColor.a=open;' : ''}
        }`
    });
    view.sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 32), mat(1));
    view.sky.frustumCulled = false; view.sky.renderOrder = 5;   // после всего непрозрачного: небо считается только там, где его видно
    view.scene.add(view.sky);
    view.envScene = new THREE.Scene();
    view.envMat = mat(1.25); view.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 20), view.envMat));
    view.envGround = new THREE.Mesh(new THREE.CircleGeometry(49, 24).rotateX(-Math.PI / 2).translate(0, -2, 0), new THREE.MeshBasicMaterial());
    view.envScene.add(view.envGround);
  }

  function setSky(view, L, weather, night) {
    const U = view.skyU;
    view.envMat.uniforms.gain.value = weather === 'snow' ? 0.72 : weather === 'rain' ? 1.05 : 1.25;
    U.low.value.set(L.low); U.high.value.setRGB(...L.high); U.sunC.value.set(L.sun); U.cover.value = weather === 'clear' ? 0 : 1; U.night.value = night ? 1 : 0;
    U.hill.value = weather === 'clear' ? 1 : 0; U.hillC.value.setRGB(...(night ? [0.035, 0.05, 0.085] : [0.95, 0.98, 1.02]));
    U.hillT.value = tex('hills', { mip: false, aniso: 1 }); view.starU.hillT.value = U.hillT.value;
    view.clouds.set(weather + '-' + (night ? 'night' : 'day'), U.sun.value);
    const light = () => { if (view.env) view.env.dispose(); view.env = view.pmrem.fromScene(view.envScene, 0, 0.1, 100); view.scene.environment = view.env.texture; };
    light(); if (!U.hillT.value.userData.ready) tex('hills', { mip: false, aniso: 1 }, light);
  }

  // ——— Полотно ———
  // Сетка: столбцы по x, строки по z; uv.x — место на картинке полотна в метрах
  function grid(xs, zs, shift) {
    const P = new Float32Array(xs.length * zs.length * 3), U = new Float32Array(xs.length * zs.length * 2), N = new Float32Array(P.length), I = [], w = xs.length;
    let k = 0;
    for (let j = 0; j < zs.length; j++) for (let i = 0; i < w; i++, k++) {
      P[k * 3] = xs[i]; P[k * 3 + 2] = zs[j]; N[k * 3 + 1] = 1; U[k * 2] = xs[i] + shift;
      if (i && j) I.push(k - w - 1, k - 1, k - w, k - w, k - 1, k);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setIndex(I); return g;
  }
  const steps = (a, b, d) => { const n = Math.max(1, Math.round((b - a) / d)); return Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n); };

  function roadMaterial(view, road, weather) {
    const snow = weather === 'snow', wet = weather === 'rain', data = { data: true };
    const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, envMapIntensity: view.look.env });
    if (weather === 'clear') m.defines.MATTE = '';
    const U = snow
      ? { snowT: { value: tex('snow') }, normT: { value: tex('snowN', data) }, highT: { value: tex('snowH', { data: true, mip: false, aniso: 1 }) } }
      : { roadT: { value: tex('road') }, stoneT: { value: tex('stones') }, normT: { value: tex('stonesN', data) }, wetT: { value: tex('wet', data) } };
    U.shiftZ = view.roadShift; U.clock = view.wind;
    U.edge = { value: new THREE.Vector3(...(road.barrier ? [-0.1, -road.median + 0.1, 0.1] : [-road.median / 2 - 0.17, -road.median / 2 + 0.17, 0.08])) };
    m.onBeforeCompile = q => {
      Object.assign(q.uniforms, U);
      q.vertexShader = `uniform float shiftZ;varying vec3 vRoad;${snow ? 'uniform sampler2D highT;' : ''}\n` + q.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vRoad=vec3(uv.x,-(position.z+shiftZ),position.x);
        ${snow ? `float hh=texture2D(highT,vec2((vRoad.x-(${X0.toFixed(1)}))/${ROADW.toFixed(1)},vRoad.y/40.)).r;transformed.y+=${SNOWTOP}*hh*hh;` : ''}`);
      const head = `varying vec3 vRoad;uniform sampler2D normT;uniform float clock;uniform vec3 edge;vec3 bump;float rgh;
        float hs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        vec2 drops(vec2 p,float t){vec2 i=floor(p),f=fract(p)-.5;float k=hs(i),a=fract(t+k);vec2 o=f-(vec2(hs(i+3.),hs(i+7.))-.5)*.4;float r=length(o),w=sin((r-a*.45)*60.)*smoothstep(.07,.0,abs(r-a*.45))*(1.-a);return o/(r+.01)*w;}\n`;
      const body = snow ? `
          vec2 suv=vec2((vRoad.x-(${X0.toFixed(1)}))/${ROADW.toFixed(1)},vRoad.y/40.);
          vec3 sn=texture2D(snowT,suv).rgb;float hi=texture2D(highT,suv).r;hi=${SNOWTOP}*hi*hi;
          bump=texture2D(normT,suv).rgb*2.-1.;bump=normalize(vec3(bump.r*1.25,bump.b,-bump.g*1.25));
          float ice=smoothstep(.014,.003,hi)*smoothstep(.75,.35,sn.g);
          diffuseColor.rgb=sn;rgh=mix(.86,.26,ice);
          vec2 gr=vRoad.xy*90.;float gl=step(.9965,hs(floor(gr)))*(1.-smoothstep(4.,16.,length(vViewPosition)));bump=normalize(bump+gl*(vec3(hs(floor(gr)+1.),.5,hs(floor(gr)+2.))-.5)*.9);rgh=mix(rgh,.25,gl);`
        : `
          vec2 suv=vec2((vRoad.x-(${X0.toFixed(1)}))/${ROADW.toFixed(1)},vRoad.y/60.);
          vec3 mac=texture2D(roadT,suv).rgb,st=min(texture2D(stoneT,vRoad.xy/1.5).rgb/vec3(.0171,.0159,.0143),vec3(3.));
          float wear=texture2D(wetT,vec2(suv.y*3.,suv.x*5.)).r;
          float side=min(abs(vRoad.z-edge.x),abs(vRoad.z-edge.y)),aa=fwidth(vRoad.z)+.004,line=1.-smoothstep(edge.z-aa,edge.z+aa,side);
          mac=mix(mac,vec3(.66),line*(.95-.75*smoothstep(.45,.8,wear)));
          float paint=smoothstep(.22,.42,mac.g);
          diffuseColor.rgb=mac*mix(.62,.95,paint)*mix(.38+.62*st,.8+.2*st,paint);
          vec3 b3=texture2D(normT,vRoad.xy/1.5).rgb*2.-1.;float rough=1.-.55*paint;rgh=.93-.12*paint;
          ${wet ? `float pd=smoothstep(.34,.72,texture2D(wetT,suv).r);
          diffuseColor.rgb*=mix(.46,.30,pd);rgh=mix(.3,.07,pd);rough*=.55*(1.-pd);
          float nearK=1.-smoothstep(10.,34.,length(vViewPosition));vec2 rp=(drops(vRoad.xy*5.,clock*1.6)+drops(vRoad.yx*3.7+9.,clock*1.3))*nearK*(.05+.22*pd);` : 'vec2 rp=vec2(0.);'}
          bump=normalize(vec3(b3.r*rough+rp.x,max(b3.b,.2),-b3.g*rough+rp.y));`;
      q.fragmentShader = head + (snow ? 'uniform sampler2D snowT,highT;' : 'uniform sampler2D roadT,stoneT,wetT;') + '\n' + q.fragmentShader
        .replace('#include <map_fragment>', body).replace('#include <roughnessmap_fragment>', 'float roughnessFactor=rgh;')
        .replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(bump,0.)).xyz);');
    };
    m.customProgramCacheKey = () => 'road' + weather;
    return m;
  }

  // Высота снега под колесом: по той же карте, что и рельеф
  let highs = null;
  function snowHeight(x, s, road) {
    if (!highs) {
      const t = cache.snowH; if (!t || !t.userData.ready) return 0;
      const c = document.createElement('canvas'); c.width = 256; c.height = 512; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(t.image, 0, 0, 256, 512);
      const d = g.getImageData(0, 0, 256, 512).data; highs = Float32Array.from({ length: 256 * 512 }, (_, i) => SNOWTOP * (d[i * 4] / 255) ** 2);
    }
    const tx = (x + (!road.barrier && x < -0.35 ? -1.3 : 0) - X0) / ROADW * 256, v = (1 - (s / 40 % 1 + 1) % 1) * 512;
    return tx < 0 || tx > 255 ? 0 : highs[(Math.min(511, v | 0)) * 256 + (tx | 0)];
  }

  // ——— Земля ———
  // Высота поля: d — расстояние от края полотна, z — вдоль дороги (отрицательное вперёд)
  function landY(right, d, z, snow) {
    const { xs, nz, h } = W.land, H = h[right ? 0 : 1], step = PERIOD / nz; let i = 0; while (i < xs.length - 2 && xs[i + 1] < d) i++;
    const u = Math.min(1, Math.max(0, (d - xs[i]) / (xs[i + 1] - xs[i]))), q = ((-z / step) % nz + nz) % nz, j = q | 0, f = q - j, n = (j + 1) % nz;
    return (H[i][j] * (1 - f) + H[i][n] * f) * (1 - u) + (H[i + 1][j] * (1 - f) + H[i + 1][n] * f) * u + (snow ? 0.24 * Math.exp(-d / 1.6) : 0);
  }

  const SKIN = { zinc: 0xb3bbc0, zincd: 0x7b8388, dark: 0x202427, black: 0x07090b, concrete: 0xffffff, snow: 0xe9f0f5, white: 0xe8e8e4, amber: 0xffffff, lamp: 0xffffff, glassy: 0x6b948e };
  const groupOf = m => ({ zinc: 'metal', zincd: 'metal', concrete: 'concrete', amber: 'amber', lamp: 'lamp', snow: 'snow' })[m] || 'matte';
  const props = {}, prop = name => props[name] || (props[name] = split(W.props[name], W.props[name].s, SKIN, groupOf));

  function buildRoad(view, road, weather) {
    if (view.land) {
      view.scene.remove(view.land);
      view.land.traverse(o => { if (o.isInstancedMesh) o.dispose(); if (o.geometry && !o.userData.keep) o.geometry.dispose(); if (o.material) { const t = o.material.map; if (t && !t.userData.shared) t.dispose(); o.material.dispose(); } });
    }
    view.spans = [];
    const land = view.land = new THREE.Group(), snow = weather === 'snow', wet = weather === 'rain', L = view.look, night = view.night;
    const std = o => {
      const m = new THREE.MeshStandardMaterial(Object.assign({ roughness: 0.9, envMapIntensity: L.env }, o));
      if (m.roughness > 0.7) m.defines.MATTE = '';   // шероховатому не нужен отдельный поиск отражения, см. tune
      return m;
    };
    const put = (g, m, shadow) => { const o = new THREE.Mesh(g, m); o.receiveShadow = true; o.renderOrder = m === mat || m.fog === false ? 3 : 0; o.castShadow = !!shadow; o.frustumCulled = false; land.add(o); return o; };
    const x0 = road.railLeft - 0.6, x1 = road.railRight + 0.6;

    // Полотно. Вторая компоновка дороги уже: встречная половина картинки сдвигается к своей
    const mat = roadMaterial(view, road, weather), halves = road.barrier ? [[x0, x1, 0]] : [[x0, -0.35, -1.3], [-0.35, x1, 0]];
    view.roadShift.value = 0; view.snowLand = null;
    if (snow) {
      // Рельеф: чем ближе к камере, тем чаще сетка. Она едет за камерой шагами по 4 м, поэтому форма не дрожит
      const g = view.snowLand = new THREE.Group(), low = view.lean, zones = [[-16, 10, low ? 0.25 : 0.125, low ? 0.16 : 0.085], [-64, -16, 0.5, 0.15], [-360, -64, 4, 0.36]];
      for (const [a, b, dz, dx] of zones) for (const [l, r, shift] of halves) { const o = put(grid(steps(l, r, dx), steps(a, b, dz), shift), mat); land.remove(o); g.add(o); }
      const under = put(new THREE.PlaneGeometry(x1 - x0, 380).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, -0.03, -175), std({ color: 0x8c979f })); land.remove(under); g.add(under);
      land.add(g);
    } else for (const [l, r, shift] of halves) put(grid([l, r], [-LEN, 0], shift), mat);

    // Поле с рельефом: у полотна щебень, дальше трава
    const field = std({ roughness: 1 }), ground = { grassT: { value: tex('grass') }, stoneT: { value: tex('stones') } };
    field.onBeforeCompile = q => {
      Object.assign(q.uniforms, ground);
      q.vertexShader = 'varying vec3 vF;\n' + q.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvF=vec3(position.xz,uv.x);');
      q.fragmentShader = `varying vec3 vF;uniform sampler2D grassT,stoneT;
        float hs(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        float ns(vec2 p,float per){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);float a=mod(i.y,per),b=mod(i.y+1.,per);return mix(mix(hs(vec2(i.x,a)),hs(vec2(i.x+1.,a)),f.x),mix(hs(vec2(i.x,b)),hs(vec2(i.x+1.,b)),f.x),f.y);}
        float fb(vec2 p,float k){float per=600.*k;p*=k;return ns(p,per)*.55+ns(p*2.+5.,per*2.)*.3+ns(p*4.+9.,per*4.)*.15;}\n` + q.fragmentShader.replace('#include <map_fragment>', snow ? `
          float w1=fb(vF.xy,.22),w2=fb(vF.xy,1.7);diffuseColor.rgb=mix(vec3(.66,.72,.79),vec3(.84,.88,.92),smoothstep(.25,.7,w1*.65+w2*.35));` : `
          vec3 g1=texture2D(grassT,vF.xy/4.).rgb,g2=texture2D(grassT,vF.yx/20.+.37).rgb;float big=fb(vF.xy,.045),mid=fb(vF.xy,.3);
          vec3 gr=mix(g1,g2,.38)*mix(vec3(.75,.88,.62),vec3(1.35,1.18,.88),smoothstep(.3,.7,big))*(.75+.5*mid)*1.12;
          vec3 st=min(texture2D(stoneT,vF.xy/2.).rgb/vec3(.0171,.0159,.0143),vec3(3.));
          diffuseColor.rgb=mix(vec3(.24,.215,.175)*(.45+.55*st),gr,smoothstep(.9,2.1,vF.z+(mid-.5)*1.6))${wet ? '*.62' : ''};`)
        .replace('#include <normal_fragment_maps>', snow ? `{vec2 p=vF.xy;float e=.12,a=fb(p,.8)*1.1+fb(p,3.)*.22;vec3 nb=vec3(-(fb(p+vec2(e,0),.8)*1.1+fb(p+vec2(e,0),3.)*.22-a)/e*.38,1.,-(fb(p+vec2(0,e),.8)*1.1+fb(p+vec2(0,e),3.)*.22-a)/e*.38);
          float k=1.-smoothstep(25.,110.,length(vViewPosition));normal=normalize(normal+(viewMatrix*vec4(nb.x*k,0.,nb.z*k,0.)).xyz);}` : '');
    };
    field.customProgramCacheKey = () => 'field' + weather;
    for (const right of [true, false]) {
      const xs = W.land.xs, rows = W.land.nz * 2, P = [], U = [], I = [], n = xs.length;
      for (let j = 0; j <= rows; j++) for (let i = 0; i < n; i++) {
        const z = -j * PERIOD / W.land.nz, k = j * n + i;
        P.push(right ? x1 + xs[i] : x0 - xs[i], landY(right, xs[i], z, snow), z); U.push(xs[i], 0);
        if (i && j) { const a = k - n - 1, b = k - n, c = k - 1; if (right) I.push(a, b, c, b, k, c); else I.push(a, c, b, b, c, k); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I); g.computeVertexNormals(); put(g, field).renderOrder = 4;
    }

    // ——— Вещи у дороги ———
    const M = {
      metal: std({ vertexColors: true, metalness: 0.7, roughness: 0.42 }), matte: std({ vertexColors: true, roughness: 0.75 }),
      concrete: std({ map: tex('concrete'), color: wet ? 0x8a8c8c : 0xe2e0da, roughness: wet ? 0.45 : 0.92 }), snow: std({ vertexColors: true, roughness: 0.9 }),
      amber: new THREE.MeshBasicMaterial({ color: night ? 0xffa52e : 0xc96a14 }), lamp: new THREE.MeshBasicMaterial({ color: night ? new THREE.Color(3, 2.35, 1.5) : new THREE.Color(0.55, 0.56, 0.56) })
    };
    const inst = (g, m, list, shadow) => {
      const o = new THREE.InstancedMesh(g, m, list.length), d = new THREE.Object3D();
      list.forEach((e, i) => {
        d.position.set(e.x, e.y || 0, e.z); d.rotation.set(0, e.r || 0, 0); d.scale.set((e.k || 1) * (e.sx || 1), (e.k || 1) * (e.t || 1), e.k || 1); d.updateMatrix(); o.setMatrixAt(i, d.matrix);
        if (e.c !== undefined) o.setColorAt(i, new THREE.Color(e.c));
      });
      o.frustumCulled = false; o.castShadow = !!shadow; o.receiveShadow = true; land.add(o); return o;
    };
    const place = (name, list, shadow = true) => Object.entries(prop(name)).map(([k, g]) => { const o = inst(g, M[k], list, shadow && k !== 'lamp'); o.userData.keep = true; return o; });
    const every = (step, f) => { const a = []; for (let z = 0; z < LEN; z += step) a.push(...[].concat(f(-z, Math.round(z % PERIOD)))); return a; };

    // Отбойник и бетонные блоки: подробные вблизи, вдали простой профиль. Кусками по 60 м
    view.chunks = [];
    const long = (prof, x, color, m, z) => {   // профиль [x, y], вытянутый на 60 м
      const P = [], C = new THREE.Color(color), col = [], I = [];
      prof.forEach(([a, y]) => { P.push(x + a, y, z, x + a, y, z - 60); col.push(C.r, C.g, C.b, C.r, C.g, C.b); });
      for (let i = 0; i < prof.length - 1; i++) { const a = i * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(prof.flatMap(([, y]) => [z / 2.4, y / 2.4, (z - 60) / 2.4, y / 2.4]), 2)); g.setIndex(I); g = g.toNonIndexed(); g.computeVertexNormals(); return put(g, m);
    };
    const two = k => { const m = M[k].clone(); m.side = THREE.DoubleSide; return m; }, metal2 = two('metal'), conc2 = two('concrete'), snow2 = two('snow');
    const wave = Array.from({ length: 9 }, (_, i) => [-0.02 - 0.041 * (1 - Math.cos(i / 8 * 4 * Math.PI)), 0.44 + 0.312 * i / 8]);
    for (let z = 0; z > -LEN; z -= 60) {
      const near = [], far = [], rails = [];
      for (let i = 0; i < 15; i++) rails.push({ x: road.railRight + 0.06, z: z - 2 - i * 4 }, { x: road.railLeft - 0.06, z: z - 2 - i * 4, r: Math.PI });
      near.push(...place('rail', rails)); if (snow) near.push(...place('railSnow', rails, false));
      for (const s of [1, -1]) {
        const x = s > 0 ? road.railRight + 0.06 : road.railLeft - 0.06;
        far.push(long(wave.map(([a, y]) => [a * s, y]), x, SKIN.zinc, metal2, z));
        if (snow) far.push(long([[-0.1, 0.75], [-0.05, 0.81], [0.03, 0.81], [0.05, 0.75]], x, SKIN.snow, snow2, z));
      }
      if (road.barrier) {
        const list = Array.from({ length: 20 }, (_, i) => ({ x: -road.median / 2, z: z - 1.5 - i * 3 }));
        near.push(...place('block', list)); if (snow) near.push(...place('blockSnow', list, false));
        far.push(long([[0.3, 0], [0.3, 0.08], [0.135, 0.33], [0.07, 0.81], [-0.07, 0.81], [-0.135, 0.33], [-0.3, 0.08], [-0.3, 0]], -road.median / 2, 0xffffff, conc2, z));
        if (snow) far.push(long([[0.6, 0.02], [0.3, 0.2], [0.13, 0.28]], -road.median / 2, SKIN.snow, snow2, z), long([[0.08, 0.8], [0.05, 0.9], [-0.05, 0.9], [-0.08, 0.8]], -road.median / 2, SKIN.snow, snow2, z));
      }
      view.chunks.push({ z, near, far });
    }

    // Фонари, столбики, знаки
    view.lamps = every(50, z => [{ x: x1 + 0.7, z, r: 0 }, { x: x0 - 0.7, z: z - 25, r: Math.PI }]);
    place('pole', view.lamps); if (snow) place('poleSnow', view.lamps, false);
    place('post', every(25, z => [{ x: x1 + 0.55, y: snow ? 0.12 : -0.06, z: z - 12 }, { x: x0 - 0.55, y: snow ? 0.12 : -0.06, z: z - 12, r: Math.PI }]));
    const at = (d, z) => ({ x: x1 + d, y: landY(true, d, z, snow), z });
    const face = (w, h, map, dx, y, list) => { const o = inst(new THREE.PlaneGeometry(w, h).translate(dx, y, 0.03), std({ map, transparent: true, roughness: 0.45, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: night ? 0.35 : 0 }), list); o.castShadow = false; return o; };
    const both = z => [z, z - PERIOD];
    const rounds = both(-70).map(z => at(1.7, z)); place('signRound', rounds);
    face(0.7, 0.7, canvas(256, 256, (c, w) => {
      c.beginPath(); c.arc(w / 2, w / 2, w / 2 - 2, 0, 7); c.fillStyle = '#c8161d'; c.fill(); c.beginPath(); c.arc(w / 2, w / 2, w / 2 - 34, 0, 7); c.fillStyle = '#f5f5f2'; c.fill();
      c.fillStyle = '#0d0f10'; c.font = '800 124px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('110', w / 2, w / 2 + 8);
    }), 0, 2.75, rounds);
    const bigs = both(-330).map(z => at(3.4, z)); place('signBig', bigs);
    face(3.62, 1.92, canvas(724, 384, (c, w, h) => {
      c.fillStyle = '#f4f6f7'; c.beginPath(); c.roundRect(0, 0, w, h, 26); c.fill(); c.fillStyle = '#0b4a9c'; c.beginPath(); c.roundRect(10, 10, w - 20, h - 20, 20); c.fill();
      c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.font = '700 88px ' + FONT;
      [['Центр', 12], ['Аэропорт', 34], ['Горы', 120]].forEach(([a, b], i) => { c.textAlign = 'left'; c.fillText(a, 48, 78 + i * 118); c.textAlign = 'right'; c.fillText(b, w - 48, 78 + i * 118); });
    }), 0, 3.35, bigs);
    for (let k = 0; k < 6; k++) {
      const list = both(-40 - k * 100).map(z => at(1.2, z)); place('signKm', list);
      face(0.68, 0.63, canvas(136, 126, (c, w, h) => { c.fillStyle = '#0b4a9c'; c.fillRect(0, 0, w, h); c.strokeStyle = '#fff'; c.lineWidth = 5; c.strokeRect(5, 5, w - 10, h - 10); c.fillStyle = '#fff'; c.font = '700 84px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(21 + k, w / 2, h / 2 + 5); }), 0, 1.975, list);
    }

    // Линия электропередачи справа и провода между опорами
    const towers = every(200, z => { const p = at(62, z - 100); p.y -= 0.4; return p; }); place('pylon', towers, false);
    const wires = [];
    towers.forEach((a, i) => {
      const b = towers[i + 1] || Object.assign({}, a, { z: a.z - 200 });
      for (const [y, l] of [[24, 6.2], [27, 7.6], [30, 5.4]]) for (const s of [-1, 1]) for (let k = 0; k < 14; k++) for (const t of [k / 14, (k + 1) / 14]) wires.push(a.x + s * l, a.y + (b.y - a.y) * t + y - 1.9 - 7 * 4 * t * (1 - t), a.z + (b.z - a.z) * t);
    });
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
    const lines = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: night ? 0x0a0f18 : 0x3c444a, transparent: true, opacity: 0.6 })); lines.frustumCulled = false; land.add(lines);

    // Мост над трассой
    const bridge = z => Array.from({ length: 24 }, (_, i) => ({ x: 3 + (i - 11.5) * 18, z })), piers = [x0 - 4, x0 - 24, x0 - 44, x0 - 66, x1 + 4, x1 + 24, x1 + 44, x1 + 66].concat(road.barrier ? [-road.median / 2] : []);
    place('deck', [-215, -215 - PERIOD].flatMap(bridge)); place('pier', both(-215).flatMap(z => piers.map(x => ({ x, z }))));

    // Электронное табло на ферме
    const left = road.barrier ? -road.median / 2 : x0 - 0.9, right = x1 + 0.9, wide = right - left, n = Math.round(wide / 1.5), cells = Array.from({ length: n }, (_, i) => left + (i + 0.5) * wide / n);
    place('leg', both(-430).flatMap(z => [{ x: left, z }, { x: right, z }])); place('truss', both(-430).flatMap(z => cells.map(x => ({ x, z, sx: wide / n / 1.5 })))); place('board', both(-430).map(z => ({ x: 7.2, z })));
    const text = { clear: night ? ['НОЧЬ. ВКЛЮЧИ ФАРЫ'] : ['ДЕРЖИ ДИСТАНЦИЮ'], rain: ['ДОЖДЬ', 'СКОЛЬЗКАЯ ДОРОГА'], snow: ['СНЕГ', 'НА ДОРОГЕ ГОЛОЛЁД'] }[weather];
    inst(new THREE.PlaneGeometry(8.96, 2.2).translate(7.2, 7, 0.31), new THREE.MeshBasicMaterial({ map: boardTexture(text), toneMapped: false }), both(-430).map(z => ({ x: 0, z })));

    plants(view, { road, weather, x0, x1, inst, std, snow });
    view.scene.add(land);
  }

  function boardTexture(lines) {
    return canvas(1024, 256, (c, w, h) => {
      c.fillStyle = '#07090b'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffc24a'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '700 96px ' + FONT;
      lines.forEach((l, i) => c.fillText(l, w / 2, h * (i + 0.5) / lines.length + 6, w - 60));
      c.fillStyle = 'rgba(0,0,0,.4)';
      for (let x = 0; x < w; x += 6) c.fillRect(x, 0, 1.5, h);
      for (let y = 0; y < h; y += 6) c.fillRect(0, y, w, 1.5);
    });
  }

  // ——— Растения ———
  function plantGeo(name) {
    const D = window.ShashkiNature[name], g = new THREE.BufferGeometry(), f = (k, a, n) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, n));
    f('position', D.p, 3); f('normal', D.n, 3); f('uv', D.t, 2); f('color', D.c.flatMap(v => [v, v, v]), 3); return g;
  }
  // Крона для дали: каждая третья карточка, но крупнее
  function sparse(geo) {
    const g = new THREE.BufferGeometry(), n = geo.attributes.position.count / 6, keep = [];
    const wood = k => { const p = geo.attributes.position; let lo = 9, hi = -9; for (let i = 0; i < 6; i++) { lo = Math.min(lo, p.getY(k * 6 + i)); hi = Math.max(hi, p.getY(k * 6 + i)); } return lo < 0.05 && hi > 1.2; };
    for (let k = 0; k < n; k++) if (wood(k)) keep.push([k, 1]); else if (k % 3 === 0) keep.push([k, 1.7]);
    for (const [name, a] of Object.entries(geo.attributes)) {
      const s = a.itemSize, out = new Float32Array(keep.length * 6 * s);
      keep.forEach(([k, big], q) => {
        for (let c = 0; c < s; c++) {
          let mid = 0; for (let i = 0; i < 6; i++) mid += a.getComponent(k * 6 + i, c) / 6;
          for (let i = 0; i < 6; i++) { const v = a.getComponent(k * 6 + i, c); out[(q * 6 + i) * s + c] = name === 'position' ? mid + (v - mid) * big : v; }
        }
      });
      g.setAttribute(name, new THREE.BufferAttribute(out, s));
    }
    return g;
  }

  // Деревья, кусты и трава одинаковые в каждом отрезке, поэтому стык не виден
  function plants(view, { x0, x1, inst, std, snow }) {
    const R = rng(21), pines = [], birches = [], bushes = [], grass = [], twin = (list, e) => list.push(e, Object.assign({}, e, { z: e.z - PERIOD }));
    const tone = (v, warm = 0) => new THREE.Color(v * (1 + warm), v, v * (1 - warm));
    const spot = (right, off, z) => ({ x: right ? x1 + off : x0 - off, y: landY(right, off, z, snow) - 0.04, z });
    for (let i = 0; i < 300; i++) {
      const right = R() < 0.55, off = 7 + Math.pow(R(), 1.5) * 150, kind = R(), near = off < 11, z = -R() * PERIOD;
      const list = kind < 0.45 && !near ? pines : kind < 0.72 && !near ? birches : bushes, e = Object.assign(spot(right, off, z), { r: R() * 6.3, k: list === bushes ? 0.7 + R() * 1.1 : 0.62 + R() * 0.62, t: 0.9 + R() * 0.25, c: tone(0.85 + R() * 0.4, (R() - 0.4) * 0.22) });
      if (Math.abs(z + 215) < 10 || list !== bushes && right && Math.abs(off - 62) < 11) continue;   // под мостом и под проводами пусто
      twin(list, e);
    }
    // Трава гуще у дороги и растёт пятнами
    for (let i = 0; i < (view.lean ? 2600 : 6200); i++) {
      const right = R() < 0.55, off = 2.0 + Math.pow(R(), 1.7) * 34, z = -R() * PERIOD, patch = Math.sin(z * 0.11 + off * 0.35) + Math.sin(z * 0.043 + (right ? 2 : 5));
      if (patch < -0.7 && R() < 0.8) continue;
      const k = (snow ? 0.45 : 0.62) + R() * 0.55 + Math.min(0.4, off * 0.02);
      twin(grass, Object.assign(spot(right, off, z), { r: R() * 6.3, k, t: 0.75 + R() * 0.6, c: tone(0.8 + R() * 0.5, R() * 0.28) }));
    }
    const plant = (name, list, sway, shadow) => {
      const m = std({ map: tex('leaves', { repeat: false, aniso: 4 }), alphaTest: 0.38, side: THREE.DoubleSide, vertexColors: true, roughness: 0.95 });
      m.onBeforeCompile = q => {
        q.uniforms.wind = view.wind;
        q.vertexShader = 'uniform float wind;\n' + q.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          {vec3 o=vec3(instanceMatrix[3]);float a=wind*1.7+o.x*.35+o.z*.21;transformed.xz+=vec2(sin(a)+.4*sin(a*2.7),.6*cos(a*1.3))*${sway.toFixed(3)}*max(0.,position.y);}`);
        // Листва освещается по общей форме кроны, а не по каждой карточке; зимой её прикрывает снег
        q.fragmentShader = q.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;')
          .replace('#include <color_fragment>', `#include <color_fragment>\n${snow ? `diffuseColor.rgb*=vec3(${name === 'birch' ? '.42,.36,.36' : name === 'grass' ? '.75' : '.6,.62,.66'});diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.86,.91,.96),${name === 'grass' ? '.55' : '.42'}*smoothstep(-.25,.7,normalize(vNormal).y+.35));` : ''}`);
      };
      m.customProgramCacheKey = () => name + snow;
      // Показываем только то, что рядом с камерой, а вдали крона из крупных карточек: их втрое меньше
      const span = (geo, from, to, cast) => {
        const o = inst(geo, m, list, cast); o.renderOrder = 1; o.count = 0;
        view.spans.push({ o, z: list.map(e => e.z), all: o.instanceMatrix.array.slice(), tint: o.instanceColor.array.slice(), from, to, at: null });
      };
      list.sort((a, b) => b.z - a.z);
      const geo = plantGeo(name);
      if (name === 'grass') span(geo, 8, view.lean ? -75 : -150, false);
      else { span(geo, 34, -100, shadow); span(sparse(geo), -100, -1e4, false); }
    };
    plant('spruce', pines, 0.004, true); plant('birch', birches, 0.009, true); plant('bush', bushes, 0.02, true); plant('grass', grass, 0.09, false);
  }

  // Каждый кадр: что из мира показать подробно и куда поставить сетку снега
  function update(view) {
    const z = view.land.position.z, far = view.look.far;
    for (const c of view.chunks) {
      const front = c.z + z, back = front - 60, near = front > -110 && back < 14, seen = back < 14 && front > -far;
      if (c.near[0].visible !== near) for (const o of c.near) o.visible = near;
      const f = seen && !near; if (c.far[0].visible !== f) for (const o of c.far) o.visible = f;
    }
    // Растения отсортированы по дороге: в видеокарту уходит только нужный отрезок, обновляется раз в 6 м
    for (const s of view.spans) {
      if (s.at !== null && Math.abs(z - s.at) < 6) continue;
      s.at = z; const a = s.z, top = s.from + 6, end = Math.max(s.to, -far) - 6; let i = 0; while (i < a.length && a[i] + z > top) i++;
      let j = i; while (j < a.length && a[j] + z > end) j++;
      s.o.instanceMatrix.array.set(s.all.subarray(i * 16, j * 16)); s.o.instanceColor.array.set(s.tint.subarray(i * 3, j * 3));
      s.o.count = j - i; s.o.visible = j > i;
      for (const [b, n] of [[s.o.instanceMatrix, 16], [s.o.instanceColor, 3]]) { b.clearUpdateRanges?.(); b.addUpdateRange?.(0, (j - i) * n); b.needsUpdate = true; }
    }
    if (view.snowLand) { const s = Math.round(-z / 4) * 4; view.snowLand.position.z = s; view.roadShift.value = s; }
  }

  // Правки стандартных шейдеров: тот же вид, но дешевле.
  // Тень: если четыре крайние пробы совпали, это не край тени, и остальные двенадцать не нужны.
  function tune() {
    const C = THREE.ShaderChunk, swap = (k, a, b) => { if (!C[k].includes(a)) console.error('шейдер three.js изменился:', k); C[k] = C[k].replace(a, b); };
    swap('shadowmap_pars_fragment', /uv -= f \* texelSize;\s*shadow = \(/.exec(C.shadowmap_pars_fragment)?.[0] || '?', `uv -= f * texelSize;
      float far4 = texture2DCompare(shadowMap, uv - texelSize, shadowCoord.z) + texture2DCompare(shadowMap, uv + vec2(2.0 * dx, -dy), shadowCoord.z)
        + texture2DCompare(shadowMap, uv + vec2(-dx, 2.0 * dy), shadowCoord.z) + texture2DCompare(shadowMap, uv + 2.0 * texelSize, shadowCoord.z);
      if (far4 < 0.5 || far4 > 3.5) shadow = far4 * 0.25; else shadow = (`);
    // Матовое отражает небо почти так же, как рассеивает: берём уже найденное
    swap('lights_fragment_maps', 'radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );', `
      #ifdef MATTE
        radiance += iblIrradiance * RECIPROCAL_PI;
      #else
        radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
      #endif`);
  }
  tune();

  window.ShashkiScenery = { PERIOD, BEHIND, split, tex, canvas, makeSky, setSky, buildRoad, update, snowHeight, SPHERE, busy: () => waiting.size };
})();
