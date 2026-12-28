// Обработка готового кадра. Он рисуется в текстуру вместе с глубиной, и по глубине видно, где каждая точка в мире. Отсюда:
// — размытие движения: точка смазывается вдоль пути за время выдержки; близкий асфальт летит полосами, горы стоят, машина игрока резкая;
// — отражения на мокрой дороге: луч от лужи идёт по кадру, пока не встретит машину, фонарь или дерево;
// — солнце в кадре: лучи из-за облаков и деревьев и лёгкое ослепление.
(function () {
  const BOXES = 10;   // столько ближайших машин потока смазываются по собственной скорости

  class Blur {
    constructor(renderer, taps) {
      this.r = renderer; this.size = new THREE.Vector2();
      const depth = new THREE.DepthTexture(1, 1); depth.type = THREE.UnsignedIntType;
      const t = this.target = new THREE.WebGLRenderTarget(1, 1, { samples: 4, depthTexture: depth, generateMipmaps: false });
      // Цвета в текстуре точно такие же, как на экране: та же тональная кривая и sRGB без второго преобразования
      t.isXRRenderTarget = true; t.texture.colorSpace = THREE.SRGBColorSpace; t.texture.internalFormat = 'RGBA8';
      const list = make => Array.from({ length: BOXES }, make);
      this.u = {
        img: { value: t.texture }, dep: { value: depth }, unproj: { value: new THREE.Matrix4() }, view: { value: new THREE.Matrix4() },
        move: { value: new THREE.Vector2() }, hero: { value: new THREE.Vector4() }, heroBox: { value: new THREE.Vector3() }, frame: { value: new THREE.Vector4() },
        box: { value: list(() => new THREE.Vector4()) }, rel: { value: list(() => new THREE.Vector2()) }, count: { value: 0 }, still: { value: false }
      };
      Object.assign(this.u, {
        eye: { value: new THREE.Vector3() }, lens: { value: new THREE.Vector2() }, wetT: { value: null }, road: { value: new THREE.Vector4() }, night: { value: 0 }, clock: { value: 0 },
        sun: { value: new THREE.Vector3() }, glare: { value: new THREE.Color() }, wide: { value: 1 }, rays: { value: null }, dot4: { value: new THREE.Vector2() }
      });
      // Лучи солнца и отражения размыты сами по себе, поэтому считаются в картинке поменьше
      this.beams = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false }); this.u.rays.value = this.beams.texture;
      this.taps = taps; this.mats = {};
      this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); this.quad.frustumCulled = false; this.quad.material.dispose();
      this.scene = new THREE.Scene(); this.scene.add(this.quad); this.cam = new THREE.Camera();
    }

    // Программа под погоду: где нет дождя или солнца, за них не платим
    program(kind) {
      const taps = this.taps, make = (vertexShader, fragmentShader) => new THREE.ShaderMaterial({ uniforms: this.u, depthTest: false, depthWrite: false, toneMapped: false, vertexShader, fragmentShader });
      const flat_ = 'varying vec2 at;void main(){at=uv;gl_Position=vec4(position.xy,0.,1.);}', wet = kind === 'wet', sun = kind === 'sun';
      const open = 'uniform sampler2D img;uniform highp sampler2D dep;uniform vec3 sun;uniform float wide;float open(vec2 p){return p.x<0.||p.x>1.||p.y<0.||p.y>1.?0.:step(.99998,texture2D(dep,p).r)*texture2D(img,p).a;}';
      const eyes = `uniform sampler2D img;uniform highp sampler2D dep;uniform mat4 unproj,view;varying vec2 at;
          vec3 world(vec2 p){vec4 q=unproj*vec4(vec3(p,texture2D(dep,p).r)*2.-1.,1.);return q.xyz/q.w;}
          float grain(){return fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));}`;
      if (this.mats[kind]) return this.mats[kind];
      // Всё сияние солнца сразу: ореол, короткие лучи звезды, лучи между облаками и деревьями, бледные блики в объективе
      if (kind === 'rays') return this.mats.rays = make(`${open}varying vec2 at;varying float seen;
          void main(){at=uv;gl_Position=vec4(position.xy,0.,1.);seen=0.;
            for(int i=0;i<16;i++){float a=float(i)*2.4,r=.034*sqrt((float(i)+.5)/16.);seen+=open(sun.xy+vec2(cos(a)/wide,sin(a))*r)/16.;}}`,
        `${open}uniform vec3 glare;varying vec2 at;varying float seen;
        void main(){
          vec2 go=(sun.xy-at)*.94,q=(at-sun.xy)*vec2(wide,1.);float n=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))),s=0.,r=length(q),an=atan(q.y,q.x);
          for(int i=0;i<16;i++){float k=(float(i)+n)/16.;vec2 p=at+go*k,d=(p-sun.xy)*vec2(wide,1.);s+=open(p)*exp(-dot(d,d)*9.)*(.35+.65*k);}
          float star=(pow(abs(cos(an*4.+.4)),40.)+.6*pow(abs(cos(an*7.+1.3)),60.))*exp(-r*9.)*.4;
          vec3 g=glare*seen*(1.1*exp(-r*r*160.)+.3*exp(-r*4.6)+.035+star)+glare*vec3(1.,.88,.68)*s/16.*exp(-r*1.9)*1.1*sun.z;
          vec2 mid=vec2(.5)-sun.xy;
          for(int i=0;i<4;i++){float e=float(i);vec2 o=(at-sun.xy-mid*(.7+e*.48))*vec2(wide,1.);float R=.028+.034*fract(e*.63+.2);g+=seen*.05*smoothstep(R,R*.82,length(o))*(e<1.?vec3(1.,.7,.4):e<2.?vec3(.5,1.,.6):e<3.?vec3(.5,.7,1.):vec3(1.,.6,.8));}
          gl_FragColor=vec4(min(g,1.),1.);}`);
      // Отражения расплывчаты, им хватает половины точек по каждой стороне; альфа — сила отражения
      if (kind === 'echo') return this.mats.echo = make(flat_, `${eyes}
          uniform vec3 eye;uniform vec2 lens;uniform sampler2D wetT;uniform vec4 road;uniform float night,clock;
          float deep(vec2 p){return lens.x*lens.y/(lens.y-texture2D(dep,p).r*(lens.y-lens.x));}
          vec4 mirror(vec3 w){
            if(w.y>.07||w.x<road.x||w.x>road.y)return vec4(0.);
            vec3 d=w-eye;float far=length(d);if(far>150.)return vec4(0.);d/=far;
            vec2 m=vec2(w.x+(w.x<-.35?road.w:0.),road.z-w.z);
            float pool=smoothstep(.3,.68,texture2D(wetT,vec2((m.x+11.4)/28.6,m.y/60.)).r);
            vec2 wave=(texture2D(wetT,m*.31+clock*.05).rg-texture2D(wetT,m*.47-clock*.06).rg)*mix(.09,.045,pool)*exp(-far*.07);
            vec3 r=normalize(vec3(d.x+wave.x,-d.y,d.z+wave.y*.5));
            float f=(.09+.91*pow(1.-max(-d.y,0.),3.5))*mix(.7,1.,pool)*(1.-smoothstep(90.,150.,far));
            vec4 A=view*vec4(w+vec3(0.,.02,0.),1.),B=view*vec4(r,0.);
            float t=.4,was=0.,hit=-1.;
            for(int i=0;i<${taps < 6 ? 8 : 11};i++){
              vec4 q=A+B*t;if(q.w<.3)break;vec2 p=q.xy/q.w*.5+.5;if(p.x<0.||p.x>1.||p.y>1.||p.y<0.)break;
              float over=q.w-deep(p);
              if(over>0.&&over<(t-was)*1.3+.4){hit=t;break;}
              was=t;t*=${taps < 6 ? '2.1' : '1.7'};
            }
            if(hit<0.)return vec4(0.);
            for(int i=0;i<5;i++){float e=(was+hit)*.5;vec4 q=A+B*e;if(q.w>deep(q.xy/q.w*.5+.5))hit=e;else was=e;}
            vec4 q=A+B*hit;vec2 p=q.xy/q.w*.5+.5;if(q.w-deep(p)>.5+hit*.03)return vec4(0.);   // луч прошёл за тонким краем
            // Мокрый асфальт шероховат: отражение вытянуто вверх и вниз, в луже почти нет
            float run=hit/(hit+far)*mix(.075,.02,pool);vec3 s=vec3(0.);float k=0.;
            for(int i=-2;i<=2;i++){vec3 e=texture2D(img,clamp(p+vec2(0.,run*(float(i)+grain()-.5)*.5),0.,1.)).rgb;e*=1.+2.2*smoothstep(.62,1.,max(e.r,max(e.g,e.b)))*night;float g=1.-.22*abs(float(i));s+=e*g;k+=g;}
            vec2 b=smoothstep(vec2(0.),vec2(.06,.03),min(p,1.-p));
            float a=min(1.,f*1.25)*b.x*b.y*mix(.8,1.,night);return vec4(s/k*a,a);
          }
          void main(){gl_FragColor=mirror(world(at));}`);
      return this.mats[kind] = make(flat_,
        // move — на сколько метров сдвинулась дорога (вдоль, вбок); rel — высота машины потока и её сдвиг
        `${eyes}uniform vec2 move;uniform vec4 hero,frame;uniform vec3 heroBox;
          uniform vec4 box[${BOXES}];uniform vec2 rel[${BOXES}];uniform int count;uniform bool still;
          bool mine(vec3 w){if(heroBox.y<=0.||w.y<.03||w.y>heroBox.y)return false;vec2 d=w.xz-hero.xy;d=vec2(d.x*hero.z+d.y*hero.w,d.y*hero.z-d.x*hero.w);return abs(d.x)<heroBox.x&&abs(d.y)<heroBox.z;}
          vec3 smear(vec3 c,vec3 w){
            if(still||mine(w))return c;
            float go=move.x;
            for(int i=0;i<${BOXES};i++){if(i>=count)break;vec4 b=box[i];if(w.y>.05&&w.y<rel[i].x&&abs(w.x-b.x)<b.z&&abs(w.z-b.y)<b.w){go=rel[i].y;break;}}
            vec4 q=view*vec4(w.x+move.y,w.y,w.z-go,1.);vec2 v=at-(q.xy/q.w*.5+.5);
            float l=length(v);if(l<.0006)return c;v*=min(1.,.085/l);
            float n=grain(),m=clamp(ceil(l*170.),3.,${taps}.);vec3 s=c;float k=1.;   // короткому смазу хватает трёх проб
            for(int i=0;i<${taps};i++){if(float(i)>=m)break;vec2 p=at+v*((float(i)+n)/m-.5);if(p.x<0.||p.x>1.||p.y<0.||p.y>1.||(p.x>frame.x&&p.y>frame.y&&p.x<frame.z&&p.y<frame.w&&mine(world(p))))continue;s+=texture2D(img,p).rgb;k+=1.;}
            return s/k;
          }
          ${sun || wet ? 'uniform sampler2D rays;uniform vec2 dot4;' : ''}
          void main(){
            vec3 raw=texture2D(img,at).rgb,w=world(at),c=smear(raw,w);
            ${wet ? 'if(w.y<.07){vec4 m=texture2D(rays,at);c=c*(1.-m.a)+m.rgb;}' : ''}
            ${sun ? 'c=1.-(1.-c)*(1.-.25*(texture2D(rays,at+dot4*vec2(.4,1.)).rgb+texture2D(rays,at+dot4*vec2(-1.,.4)).rgb+texture2D(rays,at+dot4*vec2(1.,-.4)).rgb+texture2D(rays,at-dot4*vec2(.4,1.)).rgb));' : ''}
            gl_FragColor=vec4(c,1.);
          }`);
    }

    // Отдельный проход в картинку, которая в part раз меньше кадра
    aside(kind, s, part) {
      const { r, u, beams } = this, w = Math.ceil(s.x / part), h = Math.ceil(s.y / part); if (beams.width !== w || beams.height !== h) { beams.setSize(w, h); u.dot4.value.set(1.2 / w, 1.2 / h); }
      this.quad.material = this.program(kind); r.setRenderTarget(beams); r.render(this.scene, this.cam); r.setRenderTarget(null);
    }

    // Готовит программы заранее, чтобы кадр не замер, когда солнце впервые попадёт в него
    warm(kinds) {
      const { r } = this;
      for (const k of kinds) { this.quad.material = this.program(k); r.setRenderTarget(k === 'rays' || k === 'echo' ? this.beams : null); r.render(this.scene, this.cam); }
      r.setRenderTarget(null);
    }

    // Прямоугольник кадра, где может быть машина игрока: только в нём смаз проверяет, не задел ли он её
    bound(hero) {
      const f = this.u.frame.value.set(2, 2, -1, -1); if (!hero) return;
      const q = this.at || (this.at = new THREE.Vector4()), B = this.u.heroBox.value, c = Math.cos(hero.yaw), s = Math.sin(hero.yaw);
      for (let i = 0; i < 8; i++) {
        const x = (i & 1 ? 1 : -1) * B.x, z = (i & 2 ? 1 : -1) * B.z; q.set(hero.x + x * c - z * s, i & 4 ? B.y : 0, x * s + z * c, 1).applyMatrix4(this.u.view.value);
        if (q.w < 0.2) { f.set(-1, -1, 2, 2); return; }
        const a = q.x / q.w * 0.5 + 0.5, b = q.y / q.w * 0.5 + 0.5; f.set(Math.min(f.x, a), Math.min(f.y, b), Math.max(f.z, a), Math.max(f.w, b));
      }
    }

    dispose() { this.target.depthTexture.dispose(); this.target.dispose(); this.beams.dispose(); for (const k in this.mats) this.mats[k].dispose(); }

    // time — выдержка в секундах; hero — место, поворот и размеры машины игрока (null, если её не видно); cars — машины потока;
    // air — погода: мокрая дорога (wet) или солнце (sun — куда светит, glare — цвет)
    render(scene, camera, time, v, vx, hero, cars, air) {
      const { r, u, target } = this, s = r.getDrawingBufferSize(this.size);
      if (target.width !== s.x || target.height !== s.y) target.setSize(s.x, s.y);
      r.setRenderTarget(target); r.render(scene, camera); r.setRenderTarget(null);
      u.unproj.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      u.view.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      u.still.value = !time; u.move.value.set(v * time, vx * time);
      if (hero) { u.hero.value.set(hero.x, 0, Math.cos(hero.yaw), Math.sin(hero.yaw)); u.heroBox.value.set(hero.w / 2 + 0.22, hero.h + 0.15, hero.l / 2 + 0.12); } else u.heroBox.value.y = 0;
      this.bound(hero);
      const near = cars.filter(c => c.z < 8).sort((a, b) => b.z - a.z).slice(0, BOXES);
      u.count.value = near.length;
      near.forEach((c, i) => { u.box.value[i].set(c.x, c.z, c.w / 2 + 0.15, c.l / 2 + 0.15); u.rel.value[i].set(c.h + 0.2, (v - c.v) * time); });
      let kind = 'dry';
      if (air && air.wet) {
        kind = 'wet'; u.wetT.value = air.wet; u.road.value.set(...air.road); u.night.value = air.night; u.clock.value = air.clock; u.eye.value.copy(camera.position); u.lens.value.set(camera.near, camera.far);
        this.aside('echo', s, 2);
      } else if (air && air.sun) {
        // Место солнца в кадре; когда оно уходит за край, свет плавно гаснет
        const q = this.at || (this.at = new THREE.Vector4()); q.set(air.sun.x, air.sun.y, air.sun.z, 0).applyMatrix4(u.view.value);
        const x = q.x / q.w * 0.5 + 0.5, y = q.y / q.w * 0.5 + 0.5, out = Math.max(-x, x - 1, -y, y - 1, 0);
        if (q.w > 0 && out < 0.12) {
          kind = 'sun'; u.sun.value.set(x, y, 1 - out / 0.12); u.glare.value.copy(air.glare); u.wide.value = camera.aspect;
          this.aside('rays', s, 4);
        }
      }
      this.quad.material = this.program(kind);
      r.render(this.scene, this.cam);
    }
  }
  window.ShashkiBlur = Blur;
})();
