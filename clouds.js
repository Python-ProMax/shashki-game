// Объёмные облака. Луч идёт сквозь слой облаков и собирает свет от солнца или луны; это дорого, поэтому купол неба
// считается по кусочку за кадр в запасную картинку. Небо плавно переходит от готовой картинки к следующей, сдвигая обе по ветру.
(function () {
  // Поворот и высота взгляда на картинке: впереди и у горизонта точек больше, чем сзади и над головой
  const MAP = `
    vec2 dome(vec3 v){float a=atan(v.x,-v.z)/3.14159265,e=asin(clamp(v.y,0.,1.))/1.5707963;return vec2(.5+.8*a/(1.+.6*abs(a)),1.8*e/(1.+.8*e));}
    vec3 undome(vec2 q){float x=(q.x-.5)/.8,a=x/(1.-.6*abs(x)),e=q.y/(1.8-.8*q.y);a*=3.14159265;e*=1.5707963;return vec3(sin(a)*cos(e),sin(e),-cos(a)*cos(e));}`;
  const WIND = [42, 14];   // м/с, вбок и на нас

  // base и top — слой в метрах, cover — сколько неба закрыто, thick — плотность, lit и sky — цвет прямого и рассеянного света, wide — размер облаков
  const KIND = {
    'clear-day': { base: 900, top: 2500, cover: 0.5, thick: 1, lit: [1.5, 1.4, 1.25], sky: [0.36, 0.46, 0.6], wide: 1 },
    'clear-night': { base: 900, top: 2200, cover: 0.44, thick: 0.9, lit: [0.13, 0.17, 0.27], sky: [0.011, 0.016, 0.032], wide: 1 },
    'rain-day': { base: 600, top: 1700, cover: 0.98, thick: 0.8, lit: [0.5, 0.52, 0.55], sky: [0.17, 0.192, 0.215], wide: 0.8 },
    'rain-night': { base: 600, top: 1700, cover: 0.98, thick: 0.8, lit: [0.014, 0.02, 0.032], sky: [0.006, 0.009, 0.015], wide: 0.8 },
    'snow-day': { base: 700, top: 1800, cover: 0.96, thick: 0.6, lit: [1, 1, 1], sky: [0.5, 0.54, 0.58], wide: 0.8 },
    'snow-night': { base: 700, top: 1800, cover: 0.96, thick: 0.6, lit: [0.04, 0.052, 0.078], sky: [0.018, 0.025, 0.04], wide: 0.8 }
  };

  // Шум 64³, бесшовный: r — крупная форма (клубы), g — мелкие завитки по краям
  function noise() {
    const N = 64, out = new Uint8Array(N * N * N * 2), R = Shashki.rng(41);
    const perlin = f => {
      const g = Float32Array.from({ length: f * f * f * 3 }, () => R() * 2 - 1), at = (x, y, z) => (((z % f) * f + y % f) * f + x % f) * 3, fade = t => t * t * t * (t * (t * 6 - 15) + 10);
      return (x, y, z) => {
        x *= f / N; y *= f / N; z *= f / N; const i = x | 0, j = y | 0, k = z | 0, a = x - i, b = y - j, c = z - k, u = fade(a), v = fade(b), w = fade(c); let s = 0;
        for (let q = 0; q < 8; q++) { const e = q & 1, h = q >> 1 & 1, l = q >> 2, n = at(i + e, j + h, k + l); s += (e ? u : 1 - u) * (h ? v : 1 - v) * (l ? w : 1 - w) * (g[n] * (a - e) + g[n + 1] * (b - h) + g[n + 2] * (c - l)); }
        return s;
      };
    };
    const cells = f => {
      const p = Float32Array.from({ length: f * f * f * 3 }, () => R());
      return (x, y, z) => {
        x *= f / N; y *= f / N; z *= f / N; const i = x | 0, j = y | 0, k = z | 0; let m = 9;
        for (let c = k - 1; c <= k + 1; c++) for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) {
          const n = (((c + f) % f * f + (b + f) % f) * f + (a + f) % f) * 3, dx = a + p[n] - x, dy = b + p[n + 1] - y, dz = c + p[n + 2] - z, d = dx * dx + dy * dy + dz * dz; if (d < m) m = d;
        }
        return Math.max(0, 1 - Math.sqrt(m));
      };
    };
    const p1 = perlin(4), p2 = perlin(8), p3 = perlin(16), w1 = cells(4), w2 = cells(8), w3 = cells(16);
    for (let z = 0, i = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, i += 2) {
      const b = w2(x, y, z), c = w3(x, y, z), p = 0.5 + 0.75 * (p1(x, y, z) + 0.5 * p2(x, y, z) + 0.25 * p3(x, y, z)), w = 0.6 * w1(x, y, z) + 0.28 * b + 0.12 * c;
      out[i] = 255 * Math.min(1, Math.max(0, p * 0.55 + w * 0.5)); out[i + 1] = 255 * (0.62 * b + 0.38 * c);
    }
    const t = new THREE.Data3DTexture(out, N, N, N); t.format = THREE.RGFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
    return t;
  }

  class Clouds {
    constructor(renderer) {
      this.r = renderer; this.t = 0; this.tile = 0; this.pace = 1 / 60;
      const v = () => ({ value: new THREE.Vector3() });
      this.u = { N: { value: noise() }, layer: { value: new THREE.Vector4() }, wide: { value: 1 }, sun: v(), lit: v(), amb: v(), blow: v(), seed: { value: 0 } };
      // То, что нужно небу: две картинки, сдвиг каждой по ветру и доля перехода
      this.out = { skyA: { value: null }, skyB: { value: null }, slide: { value: new THREE.Vector4() }, fade: { value: 0 } };
      this.scene = new THREE.Scene(); this.cam = new THREE.Camera(); this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.scene.add(this.quad);
    }

    // Размер картинки, число шагов луча и на сколько кадров растянуть одно обновление
    quality(w, h, steps, tiles) {
      if (this.w === w && this.steps === steps) return;
      this.w = w; this.h = h; this.steps = steps; this.tiles = tiles;
      (this.maps || []).forEach(m => m.dispose()); this.quad.material.dispose();
      this.maps = [0, 1, 2].map(() => { const t = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false }); t.texture.wrapS = THREE.RepeatWrapping; return t; });
      this.quad.material = new THREE.ShaderMaterial({
        uniforms: this.u, depthTest: false, depthWrite: false, toneMapped: false,
        vertexShader: 'varying vec2 at;void main(){at=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader: `precision highp sampler3D;varying vec2 at;uniform sampler3D N;uniform vec4 layer;uniform float wide,seed;uniform vec3 sun,lit,amb,blow;${MAP}
          float dens(vec3 p,bool fine){
            float h=(p.y-layer.x)/(layer.y-layer.x);if(h<0.||h>1.)return 0.;
            vec3 q=p-blow;float far=texture(N,vec3(q.xz*wide/26000.,.37)).r;
            float c=clamp(layer.z+(far-.52)*1.5,0.,1.);
            float form=texture(N,q*wide/vec3(7200.,5200.,7200.)).r;
            float shape=smoothstep(0.,.1,h)*(1.-smoothstep(.25,1.,h)*.75);
            float d=form-1.+c*shape*.94;if(d<=0.)return 0.;
            float puff=texture(N,q*wide/1500.+.3).g;d-=(1.-puff)*.17*(1.-smoothstep(.1,.45,d));
            if(fine&&d>0.)d-=(1.-texture(N,q*wide/430.).g)*.075*(1.-smoothstep(.04,.3,d));
            return clamp(d*5.,0.,1.)*layer.w;
          }
          float rnd(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
          void main(){
            vec3 v=undome(at);gl_FragColor=vec4(0.,0.,0.,1.);if(v.y<.012)return;
            float a=layer.x/v.y,b=min(layer.y/v.y,a+9000.);if(a>42000.)return;
            // Пустоту луч проходит широкими шагами, а у края облака отступает назад и идёт втрое чаще
            float wide_=(b-a)/${steps}.*1.5,fine=wide_/3.5,t=a+fine*rnd(gl_FragCoord.xy+floor(seed*64.)*5.588),T=1.,mu=dot(v,sun);int left=0;vec3 L=vec3(0.);
            // Вперёд, к солнцу, облако рассеивает сильнее: отсюда светящийся край
            float ph=.75+.3*mu*mu+.5*pow(max(mu,0.),10.)+1.6*pow(max(mu,0.),70.);
            for(int i=0;i<${steps * 2};i++){
              if(t>b)break;vec3 p=v*t;
              if(left==0){if(dens(p,false)>0.){left=5;t=max(a,t-wide_+fine);}else t+=wide_;continue;}
              float d=dens(p,true);left=d>.002?5:left-1;
              if(d>.002){
                float o=0.,s=70.;vec3 q=p;for(int j=0;j<${steps > 40 ? 5 : 4};j++){q+=sun*s;o+=dens(q,j<2)*s;s*=1.75;}
                float h=(p.y-layer.x)/(layer.y-layer.x),e=o*.0062;
                float in_=max(exp(-e),.62*exp(-e*.26))*(1.-.55*exp(-d*9.))*1.15;
                vec3 c=lit*in_*mix(1.,ph,exp(-e*.7))+amb*(.45+.75*h);
                float k=exp(-d*.0085*fine);L+=T*(1.-k)*c;T*=k;if(T<.015){T=0.;break;}
              }
              t+=fine;
            }
            L=L/(1.+max(L-.62,0.)*.8);   // у самого солнца край светится, но не выгорает в белое пятно
            float mist=exp(-a/16000.);   // дальние облака тают в дымке
            gl_FragColor=vec4(L*mist,1.-(1.-T)*mist);
          }`
      });
      this.ready = false;
    }

    set(kind, sun) {
      const K = KIND[kind], U = this.u;
      U.layer.value.set(K.base, K.top, K.cover, K.thick); U.wide.value = K.wide; U.lit.value.set(...K.lit); U.amb.value.set(...K.sky); this.mid = K.base + (K.top - K.base) * 0.3;
      this.sun = sun; this.t = 0; this.n = this.tiles * (K.cover > 0.8 ? 2 : 1); this.tile = 0; this.at = [0, 0, 0];
      this.pass(this.maps[0], 0, 0, 1); this.pass(this.maps[1], this.span = this.n / 60, 0, 1); this.at = [0, this.span, 0]; this.fresh();
    }

    // Кусок картинки target от доли a до доли b для времени at
    pass(target, at, a, b) {
      const { r, u } = this, was = r.getRenderTarget(), auto = r.autoClear;
      u.blow.value.set(WIND[0] * at, -at * 1.5, WIND[1] * at); u.sun.value.copy(this.sun); u.seed.value = at * 7.13 % 1;
      target.scissorTest = true; target.scissor.set(Math.round(this.w * a), 0, Math.round(this.w * b) - Math.round(this.w * a), this.h);
      r.autoClear = false; r.setRenderTarget(target); r.render(this.scene, this.cam); r.setRenderTarget(was); r.autoClear = auto;
    }

    fresh() {
      const o = this.out, [a, b] = this.at, s = (this.t - a) / this.mid, q = (this.t - b) / this.mid;
      o.skyA.value = this.maps[0].texture; o.skyB.value = this.maps[1].texture; o.fade.value = Math.min(1, Math.max(0, (this.t - a) / (b - a || 1)));
      o.slide.value.set(WIND[0] * s, WIND[1] * s, WIND[0] * q, WIND[1] * q);
    }

    // Каждый кадр: одна полоска запасной картинки. Она рисуется для времени чуть впереди, чтобы успеть к переходу
    step(dt) {
      this.t += dt; this.pace += (Math.min(dt, 0.05) - this.pace) * 0.05;
      if (!this.tile) this.at[2] = this.at[1] + this.span;
      if (this.tile < this.n) { this.pass(this.maps[2], this.at[2], this.tile / this.n, (this.tile + 1) / this.n); this.tile++; }
      if (this.tile >= this.n && this.t >= this.at[1]) {
        this.maps.push(this.maps.shift()); this.at.push(this.at.shift()); this.tile = 0;
        this.span = Math.max(0.5, this.n * this.pace * 1.15);
      }
      this.fresh();
    }
  }
  // Цвет облаков (rgb) и прозрачность неба за ними (a) для взгляда v
  Clouds.GLSL = `uniform sampler2D skyA,skyB;uniform vec4 slide;uniform float fade;${MAP}
    vec4 cloud(vec3 v){float y=max(v.y,.012);vec2 p=v.xz/y;return mix(texture2D(skyA,dome(normalize(vec3(p.x-slide.x,1.,p.y-slide.y)))),texture2D(skyB,dome(normalize(vec3(p.x-slide.z,1.,p.y-slide.w)))),fade);}`;
  window.ShashkiClouds = Clouds;
})();
