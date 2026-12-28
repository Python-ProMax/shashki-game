// Размытие движения. Кадр рисуется в текстуру вместе с глубиной; по глубине видно, где каждая точка была мгновение назад,
// и она смазывается вдоль этого пути. Близкий асфальт летит полосами, горы стоят, машина игрока остаётся резкой.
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
        move: { value: new THREE.Vector2() }, hero: { value: new THREE.Vector4() }, heroBox: { value: new THREE.Vector3() },
        box: { value: list(() => new THREE.Vector4()) }, rel: { value: list(() => new THREE.Vector2()) }, count: { value: 0 }, still: { value: false }
      };
      const mat = new THREE.ShaderMaterial({
        uniforms: this.u, depthTest: false, depthWrite: false, toneMapped: false,
        vertexShader: 'varying vec2 at;void main(){at=uv;gl_Position=vec4(position.xy,0.,1.);}',
        // move — на сколько метров сдвинулась дорога (вдоль, вбок); rel — высота машины потока и её сдвиг
        fragmentShader: `uniform sampler2D img;uniform highp sampler2D dep;uniform mat4 unproj,view;uniform vec2 move;uniform vec4 hero;uniform vec3 heroBox;
          uniform vec4 box[${BOXES}];uniform vec2 rel[${BOXES}];uniform int count;uniform bool still;varying vec2 at;
          vec3 world(vec2 p){vec4 q=unproj*vec4(vec3(p,texture2D(dep,p).r)*2.-1.,1.);return q.xyz/q.w;}
          bool mine(vec3 w){if(heroBox.y<=0.||w.y<.03||w.y>heroBox.y)return false;vec2 d=w.xz-hero.xy;d=vec2(d.x*hero.z+d.y*hero.w,d.y*hero.z-d.x*hero.w);return abs(d.x)<heroBox.x&&abs(d.y)<heroBox.z;}
          void main(){
            vec4 c=texture2D(img,at);gl_FragColor=vec4(c.rgb,1.);if(still)return;vec3 w=world(at);
            if(mine(w))return;
            float go=move.x;
            for(int i=0;i<${BOXES};i++){if(i>=count)break;vec4 b=box[i];if(w.y>.05&&w.y<rel[i].x&&abs(w.x-b.x)<b.z&&abs(w.z-b.y)<b.w){go=rel[i].y;break;}}
            vec4 q=view*vec4(w.x+move.y,w.y,w.z-go,1.);vec2 v=at-(q.xy/q.w*.5+.5);
            float l=length(v);if(l<.0006)return;v*=min(1.,.085/l);
            float n=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
            vec3 s=c.rgb;float k=1.;
            for(int i=0;i<${taps};i++){vec2 p=at+v*((float(i)+n)/${taps}.-.5);if(p.x<0.||p.x>1.||p.y<0.||p.y>1.||mine(world(p)))continue;s+=texture2D(img,p).rgb;k+=1.;}
            gl_FragColor=vec4(s/k,1.);
          }`
      });
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false;
      this.scene = new THREE.Scene(); this.scene.add(quad); this.cam = new THREE.Camera();
    }

    dispose() { this.target.depthTexture.dispose(); this.target.dispose(); this.scene.children[0].material.dispose(); }

    // time — выдержка в секундах; hero — место, поворот и размеры машины игрока (null, если её не видно); cars — машины потока
    render(scene, camera, time, v, vx, hero, cars) {
      const { r, u, target } = this, s = r.getDrawingBufferSize(this.size);
      if (target.width !== s.x || target.height !== s.y) target.setSize(s.x, s.y);
      r.setRenderTarget(target); r.render(scene, camera); r.setRenderTarget(null);
      u.unproj.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      u.view.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      u.still.value = !time; u.move.value.set(v * time, vx * time);
      if (hero) { u.hero.value.set(hero.x, 0, Math.cos(hero.yaw), Math.sin(hero.yaw)); u.heroBox.value.set(hero.w / 2 + 0.22, hero.h + 0.15, hero.l / 2 + 0.12); } else u.heroBox.value.y = 0;
      const near = cars.filter(c => c.z < 8).sort((a, b) => b.z - a.z).slice(0, BOXES);
      u.count.value = near.length;
      near.forEach((c, i) => { u.box.value[i].set(c.x, c.z, c.w / 2 + 0.15, c.l / 2 + 0.15); u.rel.value[i].set(c.h + 0.2, (v - c.v) * time); });
      r.render(this.scene, this.cam);
    }
  }
  window.ShashkiBlur = Blur;
})();
