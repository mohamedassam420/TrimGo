// TrimGo Real Photorealistic 3D Depth-Parallax & Dynamic Studio Relighting Engine
// Uses real macro photography textures inside a custom WebGL GLSL shader (Three.js) for:
//   - True 60 fps 3D depth parallax responding to pointer hover/drag
//   - Live metallic specular rim relighting gliding across steel blades & brushed brass
//   - Smooth crossfade switching between 3 real studio scenes (Pro Clipper, Grooming Kit, Studio Chair)
//   - Ambient foreground dust bokeh particles & subtle cinematic dolly zoom
//   - Reduce-motion toggle, off-screen pause, low-end DPR cap, and crisp image fallback

const REAL_VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const REAL_FRAGMENT_SHADER = `
  precision highp float;
  varying vec2 vUv;

  uniform sampler2D uTexA;
  uniform sampler2D uTexB;
  uniform float uMix;
  uniform vec2 uPointer;       // smoothed -1..1
  uniform vec2 uResolution;    // canvas aspect info (w, h)
  uniform float uTexAspect;    // image aspect (4/3 = 1.333)
  uniform float uTime;
  uniform float uZoom;
  uniform float uParallaxAmt;
  uniform float uGrainAmt;

  vec2 coverUv(vec2 uv, float canvasAspect, float imgAspect) {
    vec2 scale = vec2(1.0);
    if (canvasAspect > imgAspect) {
      scale.y = imgAspect / canvasAspect;
    } else {
      scale.x = canvasAspect / imgAspect;
    }
    return (uv - 0.5) * scale + 0.5;
  }

  float lum(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  // Smooth dust bokeh mote layer
  float bokehLayer(vec2 uv, float t, float scale, float speed) {
    vec2 gv = fract(uv * scale + vec2(t * speed * 0.15, -t * speed)) - 0.5;
    vec2 id = floor(uv * scale + vec2(t * speed * 0.15, -t * speed));
    float rnd = hash21(id);
    if (rnd < 0.84) return 0.0;
    vec2 offs = vec2(sin(rnd * 91.7 + t * 0.5), cos(rnd * 53.3 + t * 0.4)) * 0.28;
    float d = length(gv - offs);
    float r = mix(0.03, 0.085, fract(rnd * 17.3));
    return smoothstep(r, r * 0.15, d) * (0.35 + 0.65 * sin(t * 1.4 + rnd * 20.0));
  }

  void main() {
    float canvasAspect = uResolution.x / max(uResolution.y, 1.0);
    vec2 baseUv = coverUv(vUv, canvasAspect, uTexAspect);

    // Subtle cinematic zoom so parallax never exposes edges
    vec2 zUv = (baseUv - 0.5) / uZoom + 0.5;

    // Approximate scene depth from center focus + local luminance (foreground bright metal pops closer)
    vec3 probeA = texture2D(uTexA, clamp(zUv, 0.002, 0.998)).rgb;
    vec3 probeB = texture2D(uTexB, clamp(zUv, 0.002, 0.998)).rgb;
    float centerFocus = 1.0 - smoothstep(0.05, 0.85, length(vUv - 0.5));
    float depthA = clamp(lum(probeA) * 0.68 + centerFocus * 0.42, 0.0, 1.0);
    float depthB = clamp(lum(probeB) * 0.68 + centerFocus * 0.42, 0.0, 1.0);
    float depth = mix(depthA, depthB, uMix);

    // Two-pass parallax offset for silky 3D depth feel
    vec2 shift = -uPointer * uParallaxAmt * (depth - 0.38);
    vec2 pUv = clamp(zUv + shift, 0.002, 0.998);

    // Micro chromatic edge separation during fast tilt for lens realism
    float ca = length(uPointer) * 0.0018;
    vec2 caDir = normalize(vUv - 0.5 + 0.0001) * ca;

    vec3 colA = vec3(
      texture2D(uTexA, clamp(pUv + caDir, 0.002, 0.998)).r,
      texture2D(uTexA, pUv).g,
      texture2D(uTexA, clamp(pUv - caDir, 0.002, 0.998)).b
    );
    vec3 colB = vec3(
      texture2D(uTexB, clamp(pUv + caDir, 0.002, 0.998)).r,
      texture2D(uTexB, pUv).g,
      texture2D(uTexB, clamp(pUv - caDir, 0.002, 0.998)).b
    );
    vec3 color = mix(colA, colB, uMix);

    // Interactive warm champagne-gold studio key-light reflection sweeping across metallic highlights
    vec2 lightPos = vec2(0.5, 0.5) + uPointer * 0.42 + vec2(sin(uTime * 0.55) * 0.14, cos(uTime * 0.42) * 0.08);
    float lightDist = length((vUv - lightPos) * vec2(canvasAspect, 1.0));
    float specSpot = exp(-lightDist * lightDist * 4.5);
    float metalMask = smoothstep(0.18, 0.82, lum(color));
    vec3 goldTint = vec3(1.0, 0.86, 0.56);
    color += goldTint * specSpot * (0.045 + metalMask * 0.24);

    // Subtle moving diagonal sheen across brushed steel / blades
    float sheenCoord = vUv.x * 0.85 + vUv.y * 0.45 - fract(uTime * 0.095) * 2.4 + 0.6;
    float sheen = exp(-sheenCoord * sheenCoord * 18.0);
    color += goldTint * sheen * metalMask * 0.14;

    // Gentle floating warm golden bokeh dust particles in foreground
    float dust = bokehLayer(vUv + uPointer * 0.045, uTime, 7.5, 0.045)
               + bokehLayer(vUv + uPointer * 0.085, uTime + 11.3, 4.5, 0.075) * 0.65;
    color += vec3(0.98, 0.82, 0.45) * dust * 0.22;

    // Subtle obsidian vignette & fine cinema grain
    float vig = 1.0 - smoothstep(0.42, 0.98, length((vUv - 0.5) * vec2(1.08, 1.0)));
    color *= mix(0.68, 1.05, vig);
    float grain = (hash21(vUv * 600.0 + fract(uTime)) - 0.5) * uGrainAmt;
    color += grain;

    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
  }
`;

function createRealParallaxStage({ canvas, fallbackEl, scenes, enableControls = false, initialIndex = 0 }) {
  if (!canvas) return null;

  function showImageFallback(src) {
    canvas.style.display = 'none';
    if (!fallbackEl) return;
    fallbackEl.hidden = false;
    fallbackEl.innerHTML = `<img src="${src}" alt="TrimGo Luxury Grooming Studio" style="width:100%;height:100%;object-fit:cover;display:block;" />`;
  }

  if (typeof THREE === 'undefined') {
    showImageFallback(scenes[initialIndex].src);
    return null;
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
  } catch {
    showImageFallback(scenes[initialIndex].src);
    return null;
  }

  const isLowEnd = (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) ||
    (navigator.deviceMemory && navigator.deviceMemory <= 3);
  const wrap = canvas.parentElement;
  const getSize = () => ({ w: Math.max(wrap.clientWidth, 300), h: Math.max(wrap.clientHeight, 260) });
  const sz = getSize();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isLowEnd ? 1.25 : 2));
  renderer.setSize(sz.w, sz.h, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const loader = new THREE.TextureLoader();
  const placeholderTex = new THREE.DataTexture(new Uint8Array([13, 13, 15, 255]), 1, 1);
  placeholderTex.needsUpdate = true;

  const textures = scenes.map((s) => {
    const tex = loader.load(s.src, () => {
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      if (tex.image?.width && tex.image?.height) {
        s.aspect = tex.image.width / tex.image.height;
      }
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  });

  const uniforms = {
    uTexA: { value: textures[initialIndex] || placeholderTex },
    uTexB: { value: textures[initialIndex] || placeholderTex },
    uMix: { value: 0.0 },
    uPointer: { value: new THREE.Vector2(0, 0) },
    uResolution: { value: new THREE.Vector2(sz.w, sz.h) },
    uTexAspect: { value: scenes[initialIndex].aspect || 1.333 },
    uTime: { value: 0.0 },
    uZoom: { value: 1.07 },
    uParallaxAmt: { value: 0.048 },
    uGrainAmt: { value: isLowEnd ? 0.0 : 0.014 }
  };

  const quad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      vertexShader: REAL_VERTEX_SHADER,
      fragmentShader: REAL_FRAGMENT_SHADER,
      uniforms
    })
  );
  scene.add(quad);

  // State for smooth scene crossfades & auto tour
  let currentIdx = initialIndex;
  let targetIdx = initialIndex;
  let mixing = false;
  let mixProgress = 0;
  let autoTour = enableControls;
  let lastSwitchAt = performance.now();
  const AUTO_INTERVAL_MS = 5600;

  let motionEnabled = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const motionBtn = enableControls ? document.getElementById('toggle-3d-motion') : null;
  function syncMotionBtn() {
    if (!motionBtn) return;
    const lbl = motionBtn.querySelector('span:last-child');
    const ic = motionBtn.querySelector('.material-symbols-outlined');
    if (lbl) lbl.textContent = motionEnabled ? 'Motion: On' : 'Motion: Off';
    if (ic) ic.textContent = motionEnabled ? 'motion_photos_on' : 'motion_photos_paused';
  }
  syncMotionBtn();
  if (motionBtn) {
    motionBtn.addEventListener('click', () => {
      motionEnabled = !motionEnabled;
      syncMotionBtn();
    });
  }

  function transitionTo(idx) {
    if (idx === currentIdx && !mixing) return;
    targetIdx = idx;
    uniforms.uTexA.value = textures[currentIdx];
    uniforms.uTexB.value = textures[targetIdx];
    mixProgress = 0;
    mixing = true;
    lastSwitchAt = performance.now();
  }

  if (enableControls) {
    const presetToIndex = { clipper: 0, kit: 1, chair: 2 };
    document.querySelectorAll('[data-cam-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.camPreset;
        document.querySelectorAll('[data-cam-preset]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        if (p === 'auto') {
          autoTour = true;
          lastSwitchAt = performance.now();
        } else if (presetToIndex[p] !== undefined) {
          autoTour = false;
          transitionTo(presetToIndex[p]);
        }
      });
    });
  }

  // Pointer & Drag parallax response
  const targetPtr = new THREE.Vector2(0, 0);
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  wrap.addEventListener('pointermove', (e) => {
    const r = wrap.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / Math.max(r.width, 1) - 0.5) * 2;
    const ny = -((e.clientY - r.top) / Math.max(r.height, 1) - 0.5) * 2;
    if (dragging) {
      targetPtr.x = Math.max(-1, Math.min(1, targetPtr.x + (e.clientX - lastX) * 0.008));
      targetPtr.y = Math.max(-1, Math.min(1, targetPtr.y - (e.clientY - lastY) * 0.008));
      lastX = e.clientX;
      lastY = e.clientY;
    } else {
      targetPtr.set(nx * 0.85, ny * 0.72);
    }
  });
  wrap.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  window.addEventListener('pointerup', () => { dragging = false; });
  wrap.addEventListener('pointerleave', () => {
    if (!dragging) targetPtr.set(0, 0);
  });

  window.addEventListener('resize', () => {
    const n = getSize();
    renderer.setSize(n.w, n.h, false);
    uniforms.uResolution.value.set(n.w, n.h);
  });

  // Pause when scrolled off screen
  let isVisible = true;
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => {
      isVisible = entries[0]?.isIntersecting !== false;
    }, { threshold: 0.05 }).observe(wrap);
  }

  const clock = new THREE.Clock();
  let tAccum = 0;
  function animate() {
    requestAnimationFrame(animate);
    if (!isVisible) return;
    const dt = Math.min(clock.getDelta(), 0.05);

    if (motionEnabled) {
      tAccum += dt;
      // Auto tour gently cycles between real photography angles
      if (autoTour && !mixing && performance.now() - lastSwitchAt > AUTO_INTERVAL_MS) {
        transitionTo((currentIdx + 1) % scenes.length);
      }
      // Subtle ambient sway when pointer is idle
      const idleSwayX = Math.sin(tAccum * 0.42) * 0.16;
      const idleSwayY = Math.cos(tAccum * 0.31) * 0.09;
      uniforms.uPointer.value.x += ((targetPtr.x || idleSwayX) - uniforms.uPointer.value.x) * 0.065;
      uniforms.uPointer.value.y += ((targetPtr.y || idleSwayY) - uniforms.uPointer.value.y) * 0.065;
      uniforms.uZoom.value = 1.07 + Math.sin(tAccum * 0.32) * 0.025;
      uniforms.uTime.value = tAccum;
    } else {
      uniforms.uPointer.value.lerp(targetPtr, 0.08);
      uniforms.uZoom.value = 1.06;
    }

    if (mixing) {
      mixProgress = Math.min(1, mixProgress + dt * 1.15);
      // Cubic ease-in-out
      const eased = mixProgress < 0.5
        ? 4 * mixProgress * mixProgress * mixProgress
        : 1 - Math.pow(-2 * mixProgress + 2, 3) / 2;
      uniforms.uMix.value = eased;
      uniforms.uTexAspect.value = scenes[targetIdx].aspect || 1.333;
      if (mixProgress >= 1) {
        mixing = false;
        currentIdx = targetIdx;
        uniforms.uTexA.value = textures[currentIdx];
        uniforms.uMix.value = 0;
      }
    }

    renderer.render(scene, camera);
  }
  animate();

  return { transitionTo };
}

// Mount Real Studio Showcase on Opening Login Page (/) & Main Hero (/home)
createRealParallaxStage({
  canvas: document.getElementById('hero-3d-canvas'),
  fallbackEl: document.getElementById('css-3d-fallback'),
  enableControls: true,
  initialIndex: 0,
  scenes: [
    { id: 'clipper', src: '/assets/real-clipper.jpg', aspect: 1.333 },
    { id: 'kit',     src: '/assets/real-kit.jpg',     aspect: 1.333 },
    { id: 'chair',   src: '/assets/real-chair.jpg',   aspect: 1.333 }
  ]
});

// Mount Real Luxury Barber Chair Studio on /home Showcase Section
createRealParallaxStage({
  canvas: document.getElementById('chair-3d-canvas'),
  fallbackEl: null,
  enableControls: false,
  initialIndex: 0,
  scenes: [
    { id: 'chair', src: '/assets/real-chair.jpg', aspect: 1.333 }
  ]
});
