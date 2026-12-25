// ============================================================
// fx.js — "Fancy graphics" (trial). Twelve rendering effects layered over the game:
//   1 procedural noise on the ground      7 planar reflections on the sea
//   2 normal-mapped bumps and cracks      8 caustics rippling in the shallows
//   3 roughness map (wet puddles)         9 Fresnel rim light on objects
//   4 ambient occlusion at wall bases    10 height fog that glows toward the sun/moon
//   5 soft sun/moon shadows              11 bloom on bright, glowing things
//   6 light glowing through leaves       12 ACES filmic tone mapping
// Switch it off in Settings (the page reloads). With it off, nothing here runs.
// ============================================================
const FX = {
  // on unless switched off, and only if the extra three.js pieces loaded (a blocked CDN just means plain graphics)
  on: !!store.get('fx', true) && !!(THREE.EffectComposer && THREE.RenderPass && THREE.UnrealBloomPass && THREE.Reflector),
  U: {   // uniforms shared by every patched material, so day/night changes need no recompiling
    fxSun: { value: new THREE.Vector3(.4, .5, .5).normalize() },   // direction the light comes from (lowered a little for the glow)
    fxSunCol: { value: new THREE.Color(0x6f86ff) },
    fxRim: { value: new THREE.Color(0x3a3470) },
  },
  time: 0,
};

(function () {
  // ---------- procedural textures (tileable, made once) ----------
  const SZ = 256;
  function tileNoise(periods, falloff) {
    const out = new Float32Array(SZ * SZ); let amp = 1, tot = 0;
    for (const per of periods) {
      const g = new Float32Array(per * per); for (let i = 0; i < g.length; i++) g[i] = Math.random();
      for (let y = 0; y < SZ; y++) {
        const fy = y / SZ * per, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
        const y0 = iy % per, y1 = (iy + 1) % per;
        for (let x = 0; x < SZ; x++) {
          const fx = x / SZ * per, ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
          const x0 = ix % per, x1 = (ix + 1) % per;
          const a = g[y0 * per + x0] + (g[y0 * per + x1] - g[y0 * per + x0]) * sx;
          const b = g[y1 * per + x0] + (g[y1 * per + x1] - g[y1 * per + x0]) * sx;
          out[y * SZ + x] += (a + (b - a) * sy) * amp;
        }
      }
      tot += amp; amp *= falloff;
    }
    for (let i = 0; i < out.length; i++) out[i] /= tot;
    return out;
  }
  function cracks(h, count, depth) {   // wandering thin grooves, wrapped so the tile stays seamless
    for (let c = 0; c < count; c++) {
      let x = Math.random() * SZ, y = Math.random() * SZ, a = Math.random() * Math.PI * 2;
      const len = 40 + Math.random() * 90;
      for (let s = 0; s < len; s++) {
        a += (Math.random() - .5) * .7; x += Math.cos(a); y += Math.sin(a);
        const xi = ((Math.round(x) % SZ) + SZ) % SZ, yi = ((Math.round(y) % SZ) + SZ) % SZ;
        h[yi * SZ + xi] -= depth; h[yi * SZ + (xi + 1) % SZ] -= depth * .4;
      }
    }
  }
  function tex(fill) {
    const c = document.createElement('canvas'); c.width = c.height = SZ;
    const x = c.getContext('2d'), img = x.createImageData(SZ, SZ);
    for (let i = 0; i < SZ * SZ; i++) { const [r, g, b] = fill(i); img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255; }
    x.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
  }
  function normalTex(h, k) {   // heights -> normal map (Sobel)
    const at = (x, y) => h[(((y % SZ) + SZ) % SZ) * SZ + (((x % SZ) + SZ) % SZ)];
    return tex(i => {
      const x = i % SZ, y = (i / SZ) | 0;
      const dx = (at(x + 1, y) - at(x - 1, y)) * k, dy = (at(x, y + 1) - at(x, y - 1)) * k;
      const l = Math.hypot(dx, dy, 1);
      return [(-dx / l * .5 + .5) * 255, (-dy / l * .5 + .5) * 255, (1 / l * .5 + .5) * 255];
    });
  }
  let SET = null;
  function textures() {
    if (SET) return SET;
    const big = tileNoise([4, 8, 16], .6), fine = tileNoise([32, 64, 128], .7);
    const h = new Float32Array(SZ * SZ); for (let i = 0; i < h.length; i++) h[i] = big[i] * .5 + fine[i] * .5;
    cracks(h, 9, .35);
    const pud = tileNoise([4, 8], .5);
    // sand: fine grain plus wind ripples
    const grain = tileNoise([64, 128], .8), sh = new Float32Array(SZ * SZ);
    for (let i = 0; i < sh.length; i++) { const x = i % SZ, y = (i / SZ) | 0; sh[i] = Math.sin((x / SZ * 12 + big[i] * 2.2) * Math.PI * 2) * .25 + grain[i] * .6; }
    SET = {
      street: {   // asphalt, pavements, plazas
        map: tex(i => { const v = 228 + (big[i] - .5) * 44 + (fine[i] - .5) * 34 - (h[i] < big[i] * .5 + fine[i] * .5 - .1 ? 40 : 0); return [v, v, v]; }),
        normal: normalTex(h, 2.6),
        rough: tex(i => { const wet = Math.min(1, Math.max(0, (pud[i] - .66) / .06)); const r = (.86 + (fine[i] - .5) * .16) * (1 - wet) + .18 * wet; return [r * 255, r * 255, r * 255]; }),
      },
      sand: {
        map: tex(i => { const v = 215 + (grain[i] - .5) * 90 + (big[i] - .5) * 40; return [v, v * .97, v * .9]; }),
        normal: normalTex(sh, 4),
        rough: tex(() => [235, 235, 235]),
      },
    };
    return SET;
  }

  // ---------- one hook patches every built-in shader: fog (10), rim (9), leaf glow (6), wall-base AO (4) ----------
  function patch(shader, mat) {
    Object.assign(shader.uniforms, FX.U);
    let v = shader.vertexShader, f = shader.fragmentShader;
    // 10. height fog that thickens near the ground and glows toward the sun/moon
    if (v.includes('#include <fog_vertex>') && f.includes('#include <fog_fragment>')) {
      v = v.replace('#include <fog_pars_vertex>', '#include <fog_pars_vertex>\n#ifdef USE_FOG\nvarying vec3 vFxFogW;\n#endif')
           .replace('#include <fog_vertex>', '#include <fog_vertex>\n#ifdef USE_FOG\nvFxFogW = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;\n#endif');
      f = f.replace('#include <fog_pars_fragment>', '#include <fog_pars_fragment>\n#ifdef USE_FOG\nvarying vec3 vFxFogW;\n#endif')
           .replace('#include <fog_fragment>', `#ifdef USE_FOG
  float fogFactor = smoothstep( fogNear, fogFar, fogDepth );
  float fxH = exp( -max( cameraPosition.y + vFxFogW.y, 0.0 ) / 6.0 );
  fogFactor = clamp( fogFactor + fxH * 0.18 * smoothstep( fogNear * 0.15, fogFar, fogDepth ), 0.0, 1.0 );
  float fxSc = pow( max( dot( normalize( vFxFogW ), fxSun ), 0.0 ), 5.0 );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor + fxSunCol * fxSc * 0.45, fogFactor );
#endif`);
    }
    // Lambert (most of the world): rim, leaf glow and base AO, worked out per vertex
    if (v.includes('#include <lights_lambert_vertex>')) {
      const rim = !mat.userData.noRim, sss = !!mat.userData.sss;
      v = v.replace('#include <common>', '#include <common>\nvarying float vFxRim;\nvarying float vFxSSS;\nvarying float vFxAO;')
           .replace('#include <lights_lambert_vertex>', `#include <lights_lambert_vertex>
  {
    vec3 fxN = normalize( transformedNormal ); vec3 fxV = normalize( -mvPosition.xyz );
    vec3 fxNW = normalize( ( vec4( fxN, 0.0 ) * viewMatrix ).xyz );
    float fxSide = 1.0 - abs( fxNW.y );
    vFxRim = pow( 1.0 - clamp( dot( fxN, fxV ), 0.0, 1.0 ), 3.0 ) * fxSide;
    vec3 fxSunV = normalize( ( viewMatrix * vec4( fxSun, 0.0 ) ).xyz );
    vFxSSS = pow( clamp( dot( -fxV, fxSunV ), 0.0, 1.0 ), 4.0 );
    float fxY = cameraPosition.y + ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).y;
    vFxAO = mix( 1.0, mix( 0.45, 1.0, smoothstep( 0.0, 2.8, fxY ) ), fxSide );
  }`);
      f = f.replace('#include <common>', '#include <common>\nvarying float vFxRim;\nvarying float vFxSSS;\nvarying float vFxAO;')
           .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' +
             (rim ? '  totalEmissiveRadiance += fxRim * vFxRim;\n' : '') +
             (sss ? '  totalEmissiveRadiance += diffuseColor.rgb * fxSunCol * ( vFxSSS * 1.1 + 0.15 );\n' : ''))
           .replace('gl_FragColor = vec4( outgoingLight, diffuseColor.a );', 'gl_FragColor = vec4( outgoingLight * vFxAO, diffuseColor.a );');
    }
    // Standard (ground, roads, chrome paint): rim per pixel
    if (f.includes('#include <lights_fragment_end>') && f.includes('varying vec3 vViewPosition;') && !mat.userData.noRim) {
      f = f.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
  { vec3 fxNW = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
    totalEmissiveRadiance += fxRim * pow( 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 ), 3.0 ) * ( 1.0 - abs( fxNW.y ) ); }`);
    }
    // the shared uniforms, declared once at the top of any shader we changed
    const U = 'uniform vec3 fxSun;\nuniform vec3 fxSunCol;\nuniform vec3 fxRim;\n';
    if (v !== shader.vertexShader) v = U + v;
    if (f !== shader.fragmentShader) f = U + f;
    shader.vertexShader = v; shader.fragmentShader = f;
  }

  // ---------- scene pieces ----------
  let renderer, scene, camera, sun, composer, bloom, sky, mirror, shallows, tagT = 0;
  const groundMats = new Map();

  function makeSky() {
    const m = new THREE.ShaderMaterial({
      uniforms: { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, fxSun: FX.U.fxSun, fxSunCol: FX.U.fxSunCol, sunDisc: { value: new THREE.Vector3(0, 1, 0) } },
      vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 fxSun; uniform vec3 fxSunCol; uniform vec3 sunDisc; varying vec3 vD;
        void main(){ vec3 d = normalize( vD );
          vec3 c = mix( horizon, top, smoothstep( -0.02, 0.5, d.y ) );
          c += fxSunCol * ( pow( max( dot( d, fxSun ), 0.0 ), 14.0 ) * 0.16 + pow( max( dot( d, sunDisc ), 0.0 ), 1200.0 ) * 0.7 );
          c = min( c, vec3( 0.95 ) );
          gl_FragColor = vec4( c, 1.0 ); }`,
      side: THREE.BackSide, depthWrite: false, fog: false,
    });
    const s = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 16), m);
    s.renderOrder = -10; s.frustumCulled = false; s.userData.noFx = true;
    return s;
  }

  function makeMirror(width) {   // 7. a planar reflection of the city on the water, with a gentle ripple
    const geo = new THREE.PlaneGeometry(width, 300);
    const shader = {
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { color: { value: new THREE.Color() }, tDiffuse: { value: null }, textureMatrix: { value: new THREE.Matrix4() }, time: { value: 0 } }]),
      vertexShader: `uniform mat4 textureMatrix; varying vec4 vUv; varying vec2 vW;
        #include <fog_pars_vertex>
        void main(){ vUv = textureMatrix * vec4( position, 1.0 ); vW = ( modelMatrix * vec4( position, 1.0 ) ).xz;
          vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 ); gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `uniform vec3 color; uniform sampler2D tDiffuse; uniform float time; varying vec4 vUv; varying vec2 vW;
        #include <fog_pars_fragment>
        void main(){
          vec2 d = vec2( sin( vW.x * 0.35 + time * 1.6 ) + sin( vW.y * 0.23 - time * 1.1 ), cos( vW.y * 0.31 + time * 1.3 ) + cos( vW.x * 0.19 + time ) ) * 0.004;
          vec3 r = texture2DProj( tDiffuse, vec4( vUv.xy + d * vUv.w, vUv.zw ) ).rgb;
          gl_FragColor = vec4( color * 0.55 + r * 0.6, 1.0 );
          #include <fog_fragment>
        }`,
    };
    const pr = Math.min(renderer.getPixelRatio(), 1);
    const m = new THREE.Reflector(geo, { clipBias: .003, textureWidth: Math.round(innerWidth * pr * .5), textureHeight: Math.round(innerHeight * pr * .5), shader });
    m.material.fog = true;
    m.rotation.x = -Math.PI / 2; m.userData.noFx = true;
    return m;
  }

  function makeShallows(width) {   // 8. caustics: light rippling across the shallow water by the shore
    const m = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { time: { value: 0 }, k: { value: .5 }, shore: { value: 0 } }]),
      vertexShader: `varying vec2 vW;
        #include <fog_pars_vertex>
        void main(){ vW = ( modelMatrix * vec4( position, 1.0 ) ).xz; vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 ); gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `uniform float time; uniform float k; uniform float shore; varying vec2 vW;
        #include <fog_pars_fragment>
        float caustic( vec2 p, float t ) {
          vec2 i = p; float c = 1.0; float inten = 0.005;
          for ( int n = 0; n < 4; n++ ) {
            float tt = t * ( 1.0 - ( 3.5 / float( n + 1 ) ) );
            i = p + vec2( cos( tt - i.x ) + sin( tt + i.y ), sin( tt - i.y ) + cos( tt + i.x ) );
            c += 1.0 / length( vec2( p.x / ( sin( i.x + tt ) / inten ), p.y / ( cos( i.y + tt ) / inten ) ) );
          }
          c /= 4.0; c = 1.17 - pow( c, 1.4 ); return pow( abs( c ), 8.0 );
        }
        void main(){
          float c = clamp( caustic( mod( vW * 0.22, 6.2831 ) - 250.0, time * 0.5 + 23.0 ), 0.0, 1.0 );
          float fade = 1.0 - smoothstep( 0.0, 26.0, vW.y - shore );
          float f = 0.0;
          #ifdef USE_FOG
            f = smoothstep( fogNear, fogFar, fogDepth );
          #endif
          gl_FragColor = vec4( vec3( 0.55, 0.9, 1.0 ) * c * fade * k * ( 1.0 - f ), 1.0 );
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: true,
    });
    const s = new THREE.Mesh(new THREE.PlaneGeometry(width, 26).rotateX(-Math.PI / 2), m);
    s.userData.noFx = true; s.renderOrder = 2;
    return s;
  }

  // 1-3. the flat ground, roads and squares get noise, bumps/cracks and a roughness map (shiny wet patches)
  function upgradeGround() {
    const T = textures(), env = typeof chromeEnv === 'function' ? chromeEnv() : null;
    const sandHex = 0x8f7650;
    scene.traverse(o => {
      if (!o.isMesh || o.userData.noFx || o === World.sea || !o.geometry || o.geometry.type !== 'PlaneGeometry') return;
      const m = o.material;
      if (!m || !m.isMeshLambertMaterial || m.transparent || m.map || Math.abs(o.position.y) > .1) return;
      const n = o.geometry.attributes.normal; if (!n || n.getY(0) < .9) return;
      // world-space UVs so the pattern keeps one scale everywhere (1 tile = 10 m)
      const pos = o.geometry.attributes.position, uv = o.geometry.attributes.uv;
      for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + o.position.x) / 10, (pos.getZ(i) + o.position.z) / 10);
      uv.needsUpdate = true;
      let s = groundMats.get(m);
      if (!s || o === World.ground) {
        const sand = m.color.getHex() === sandHex, t = sand ? T.sand : T.street;
        s = new THREE.MeshStandardMaterial({ color: m.color.clone(), map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(.8, .8),
          roughness: 1, roughnessMap: t.rough, metalness: 0, envMap: sand ? null : env, envMapIntensity: .22 });
        s.userData.noRim = true;
        if (o !== World.ground) groundMats.set(m, s);
      }
      o.material = s;
    });
  }

  function tagShadows() {   // 5. everything solid casts and catches shadows (new cars get picked up within half a second)
    scene.traverse(o => {
      if (!o.isMesh || o.userData.fxT) return; o.userData.fxT = 1;
      if (o.userData.noFx) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      // flat-coloured markers (the green / amber / red rings, glows, lines) keep their exact colours
      if (m && m.isMeshBasicMaterial && m.toneMapped) { m.toneMapped = false; m.needsUpdate = true; }
      const solid = m && !m.transparent && !m.isMeshBasicMaterial && !m.isShaderMaterial;
      const flat = o.geometry && o.geometry.type === 'PlaneGeometry';
      o.castShadow = solid && !flat; o.receiveShadow = solid;
    });
  }

  // ---------- public ----------
  FX.init = function (r, s, c, light) {
    if (!FX.on) return;
    renderer = r; scene = s; camera = c; sun = light;
    THREE.Material.prototype.onBeforeCompile = function (shader) { patch(shader, this); };
    THREE.Material.prototype.customProgramCacheKey = function () { return 'fx' + (this.userData.noRim ? 'n' : '') + (this.userData.sss ? 's' : ''); };
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    // 12. ACES filmic tone mapping
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.3;
    // 5. soft shadows from the sun (or moon), following the car
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    sun.castShadow = true;
    const sz = matchMedia('(pointer: coarse)').matches ? 1024 : 2048;
    sun.shadow.mapSize.set(sz, sz);
    Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 220 });
    sun.shadow.bias = -.0006; sun.shadow.normalBias = .05;
    scene.add(sun.target);
    // 11. bloom on bright things (windows, lamps, neon, boost flames), through a multisampled buffer where possible
    const w = innerWidth, h = innerHeight, pr = renderer.getPixelRatio();
    let rt;
    if (renderer.capabilities.isWebGL2 && THREE.WebGLMultisampleRenderTarget) { rt = new THREE.WebGLMultisampleRenderTarget(w * pr, h * pr, { format: THREE.RGBAFormat }); rt.samples = 4; }
    composer = new THREE.EffectComposer(renderer, rt);
    // with our own buffer the composer assumes 1x pixels, which blurs the picture on sharp screens: match the screen
    composer.setPixelRatio(pr); composer.setSize(w, h);
    composer.addPass(new THREE.RenderPass(scene, camera));
    bloom = new THREE.UnrealBloomPass(new THREE.Vector2(w, h), .55, .4, .8);
    composer.addPass(bloom);
    sky = makeSky(); scene.add(sky);
    // leaves let light through (6)
    for (const hex of [0x1f5f3a, 0x2a7a49]) lam(hex).userData.sss = true;
  };

  FX.resize = function (w, h) { if (composer) composer.setSize(w, h); };
  FX.dbg = () => composer && (composer.renderTarget1.width + 'x' + composer.renderTarget1.height);

  FX.onWorld = function (map) {
    if (!FX.on) return;
    for (const m of World.wallMats || []) m.userData.noRim = true;   // big walls look odd with a rim; windows bloom instead
    upgradeGround();
    if (mirror) { scene.remove(mirror); mirror.getRenderTarget().dispose(); mirror = null; }
    if (shallows) { scene.remove(shallows); shallows = null; }
    if (World.sea) {
      const p = World.sea.geometry.parameters, z0 = World.sea.position.z - p.height / 2;
      World.sea.visible = false;
      mirror = makeMirror(p.width); mirror.position.copy(World.sea.position); scene.add(mirror);
      shallows = makeShallows(p.width); shallows.position.set(World.sea.position.x, .05, z0 + 13); scene.add(shallows);
      shallows.material.uniforms.shore.value = z0;
    }
    tagT = 0;
  };

  FX.onPalette = function (p, day) {
    if (!FX.on) return;
    const d = sun.position.clone().normalize();
    FX.dir = d;
    FX.U.fxSun.value.set(d.x, Math.min(d.y, .35), d.z).normalize();
    FX.U.fxSunCol.value.setHex(day ? 0xffd9a0 : 0x5d73e0);
    FX.U.fxRim.value.setHex(day ? 0x262e3a : 0x231e4c);
    if (sky) {
      sky.material.uniforms.top.value.setHex(p.sky);
      sky.material.uniforms.horizon.value.setHex(p.fog);
      sky.material.uniforms.sunDisc.value.copy(d);
    }
    if (shallows) shallows.material.uniforms.k.value = day ? .9 : .45;
    if (bloom) { bloom.strength = day ? .3 : .55; bloom.threshold = day ? .92 : .8; }
    renderer.toneMappingExposure = day ? 1.0 : 1.08;
  };

  FX.update = function (dt, P) {
    if (!FX.on) return;
    FX.time += dt;
    if ((tagT -= dt) <= 0) { tagShadows(); tagT = .5; }
    // keep the shadow box on the car, snapped to whole shadow-map texels so edges don't shimmer
    const step = 90 / sun.shadow.mapSize.x;
    const cx = Math.round((P.x + (P.fx || 0) * 12) / step) * step, cz = Math.round((P.z + (P.fz || 0) * 12) / step) * step;
    const d = FX.dir || sun.position.clone().normalize();
    sun.target.position.set(cx, 0, cz); sun.position.set(cx + d.x * 100, d.y * 100, cz + d.z * 100);
    sky.position.copy(camera.position);
    if (mirror) { mirror.material.uniforms.time.value = FX.time; mirror.material.uniforms.color.value.copy(World.sea.material.color); }
    if (shallows) shallows.material.uniforms.time.value = FX.time;
  };

  FX.render = function () { if (composer) composer.render(); else renderer.render(scene || arguments[0], camera || arguments[1]); };

  // the Settings switch (reloads, since the renderer is set up once)
  addEventListener('DOMContentLoaded', () => {
    const row = $('fxRow'); if (!row) return;
    row.querySelector('b').textContent = FX.on ? 'On' : 'Off';
    row.addEventListener('click', () => { store.set('fx', !FX.on); location.reload(); });
  });
})();
