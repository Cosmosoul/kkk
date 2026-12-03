// 极简 three.js 舞台封装 + 补间
// pack.js / duel.js 共用，避免每个场景重复写 renderer / resize / loop

import * as THREE from '../vendor/three.module.js';

export const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
export const easeInCubic = t => t * t * t;
export const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOutBack = t => 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2);
export const easeOutQuint = t => 1 - Math.pow(1 - t, 5);

export class Ticker {
  constructor() { this.list = []; }
  add(opt) {
    const it = { ...opt, t: -(opt.delay || 0), dur: Math.max(0.0001, opt.dur || 0.001) };
    this.list.push(it);
    return it;
  }
  update(dt) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const it = this.list[i];
      it.t += dt;
      if (it.t < 0) continue;
      const k = Math.min(1, it.t / it.dur);
      it.onUpdate?.((it.ease || easeInOutCubic)(k), k);
      if (k >= 1) {
        this.list.splice(i, 1);
        it.onDone?.();
      }
    }
  }
  clear() { this.list.length = 0; }
}

export function radialTexture(inner = '#ffffff', size = 128, outer = 'rgba(255,255,255,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.35, inner);
  g.addColorStop(1, outer);
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makeStage(container, opts = {}) {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.style.display = 'block';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(opts.fov || 32, 1, 0.1, 60);
  camera.position.set(0, 0, opts.dist || 4);

  scene.add(new THREE.AmbientLight(0xffffff, 1.05));
  const key = new THREE.DirectionalLight(0xffffff, 2.0);
  key.position.set(-2, 3, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x88bbff, 1.15);
  rim.position.set(3, -1.5, -2);
  scene.add(rim);

  const ticker = new Ticker();
  const clock = new THREE.Clock();
  let elapsed = 0, running = true, raf = 0;

  const stage = {
    renderer, scene, camera, ticker, container,
    get elapsed() { return elapsed; },
    onUpdate: null,
    onResize: null,
  };

  function resize() {
    const w = container.clientWidth || 1;
    const h = container.clientHeight || 1;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    stage.onResize?.(w, h);
  }

  function loop() {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, clock.getDelta());
    elapsed += dt;
    ticker.update(dt);
    stage.onUpdate?.(elapsed, dt);
    renderer.render(scene, camera);
  }

  const ro = window.ResizeObserver ? new ResizeObserver(resize) : null;
  ro?.observe(container);
  window.addEventListener('resize', resize);

  resize();
  loop();

  // 调试/无头验证用：把补间一次性推到底并渲染一帧
  stage.fastForward = (sec = 2) => {
    const step = 1 / 60;
    for (let t = 0; t < sec; t += step) {
      elapsed += step;
      ticker.update(step);
    }
    stage.onUpdate?.(elapsed, 1 / 60);
    renderer.render(scene, camera);
  };

  stage.dispose = () => {
    running = false;
    cancelAnimationFrame(raf);
    ro?.disconnect();
    window.removeEventListener('resize', resize);
    ticker.clear();
    renderer.dispose();
    renderer.domElement.remove();
  };

  return stage;
}
