// 立体卡牌舞台（three.js）
// · 圆角挤出实体卡：正面镭射 ShaderMaterial + 统一卡背 + 金属侧边
// · 稀有度分级特效（对照原版 100bcards 的 tier 阶梯）：
//     N   无
//     R   单色微光 + 掠射提亮
//     SR  单色辉光 + 细射线 + 弱彩虹边
//     SSR 金色流光 + 强射线 + 光栅 + 闪烁颗粒
//     UR  全彩虹 + 旋转彩色光环 + 彩虹眩光 + 浮游星点

import * as THREE from '../vendor/three.module.js';
import { drawCardFace, drawCardBack, TEX_W, TEX_H } from './cardtex.js';

export const CARD_W = 0.7;
export const CARD_H = 1.0;
export const CARD_D = 0.022;

// 与卡面 / UI 保持同一套稀有度色
export const TIER_HEX = [0x9aa6b8, 0x5aa2ff, 0xa96cff, 0xffb53a, 0xff9fd4];
export const TIER_CSS = ['#9aa6b8', '#5aa2ff', '#a96cff', '#ffb53a', '#ff9fd4'];
export const TIER_GLOW_CSS = ['#cfd8ff', '#5aa2ff', '#a96cff', '#ffb53a', '#ff9fd4'];

/* ============================ 镭射着色器 ============================ */

const LASER_VS = /* glsl */`
varying vec2 vUv;
varying vec3 vViewObj;
uniform mat3 uInvRot;

void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec3 V = normalize(cameraPosition - wp.xyz);
  vViewObj = normalize(uInvRot * V);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const LASER_FS = /* glsl */`
precision highp float;

uniform sampler2D uMap;
uniform float uFoil;      // 0..1 基础镭射强度（按稀有度）
uniform float uTier;      // 0..4 稀有度档位
uniform float uTime;
uniform float uSweep;     // 额外扫光（开卡时 0→1）
uniform vec3  uAccent;    // 稀有度主色
uniform float uBack;      // 1 = 卡背
uniform float uDim;       // 1 = 正常，<1 = 战败压暗

varying vec2 vUv;
varying vec3 vViewObj;

vec3 ramp(float t) {
  // 原版 CSS 的 6 个色标：#ff3d7f #ff9f0a #f5c400 #18c98f #2f9bff #a855f7
  vec3 c0 = vec3(1.000, 0.239, 0.498);
  vec3 c1 = vec3(1.000, 0.624, 0.039);
  vec3 c2 = vec3(0.961, 0.769, 0.000);
  vec3 c3 = vec3(0.094, 0.788, 0.561);
  vec3 c4 = vec3(0.184, 0.608, 1.000);
  vec3 c5 = vec3(0.659, 0.333, 0.969);

  float s = fract(t) * 6.0;
  vec3 col = c0;
  col = mix(col, c1, clamp(s - 0.0, 0.0, 1.0));
  col = mix(col, c2, clamp(s - 1.0, 0.0, 1.0));
  col = mix(col, c3, clamp(s - 2.0, 0.0, 1.0));
  col = mix(col, c4, clamp(s - 3.0, 0.0, 1.0));
  col = mix(col, c5, clamp(s - 4.0, 0.0, 1.0));
  col = mix(col, c0, clamp(s - 5.0, 0.0, 1.0));
  return col;
}

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec3 base = texture2D(uMap, vUv).rgb;

  // 稀有度阶梯（硬台阶，和原版 .N/.R/.SR/.SSR/.UR 一致）
  float mR   = step(0.5, uTier);
  float mSR  = step(1.5, uTier);
  float mSSR = step(2.5, uTier);
  float mUR  = step(3.5, uTier);

  // 倾斜量：等价于原版的 --mx（指针横向位置），只是换成视角
  float tilt  = clamp(dot(vViewObj.xy, vec2(0.94, 0.34)), -1.0, 1.0);
  float tiltV = clamp(dot(vViewObj.xy, vec2(-0.34, 0.94)), -1.0, 1.0);

  // 边缘距离（0 = 卡边，1 = 卡心）
  float e = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  float edgeBand = 1.0 - smoothstep(0.0, 0.085, e);
  float inner    = smoothstep(0.0, 0.085, e);

  // 110° 方向彩虹：色带位置 = 面内坐标 + 倾斜相位
  float along = vUv.x * 0.94 + vUv.y * 0.34;
  float phase = tilt * 0.62 + uTime * 0.010;
  vec3 holo = ramp(along * 0.55 + phase);

  // UR 专用：12 扇区彩虹（对应原版 repeating-conic-gradient）
  float ang = atan(vUv.y - 0.5, vUv.x - 0.5) * 0.1591549 + 0.5;
  vec3 conic = ramp(ang + uTime * 0.020 + tilt * 0.12);
  // 用扇区量化做出"硬边色轮"，比平滑渐变更像镭射膜
  float sect = floor(ang * 12.0) / 12.0;
  vec3 conicHard = ramp(sect + uTime * 0.015);

  // 112° 白色扫光（原版 .card-inner:after）
  float sweepPos = fract(uTime * 0.055 + tilt * 0.24 + uSweep);
  float sweepD = abs((vUv.x * 0.927 + vUv.y * 0.375) - (sweepPos * 1.9 - 0.45));
  float sweep = exp(-sweepD * sweepD * 52.0);

  // 58° 光栅条纹（原版 repeating-linear-gradient，只有 SSR/UR 有）
  float grat = 0.5 + 0.5 * sin((vUv.x * 0.85 + vUv.y * 0.53) * 170.0 + tilt * 5.0);

  // 闪点：SSR 起，UR 更密
  vec2 gid = floor(vUv * vec2(104.0, 148.0));
  float h = hash(gid);
  float tw = pow(max(0.0, sin(uTime * 1.5 + h * 43.0)), 20.0);
  float density = mix(0.994, 0.982, mUR);
  float sparkle = tw * step(density, hash(gid + 13.7));

  // 镭射强度：边框接近满值，卡面只留一层薄薄的染色
  float foilAmt = uFoil * mix(0.30, 1.0, edgeBand);

  vec3 col = base;
  float lum = dot(base, vec3(0.299, 0.587, 0.114));
  float sheen = 0.30 + 0.70 * smoothstep(0.05, 0.55, lum);   // 亮处镭射更明显

  // —— 卡面染色：按档位递进 ——
  float tint = 0.030 * mR + 0.022 * mSR + 0.024 * mSSR + 0.030 * mUR;
  col += holo * foilAmt * tint * sheen;

  // —— 边框反光带 ——
  float bandPos = 0.5 + tilt * 0.55;
  float band = exp(-pow((vUv.x * 0.94 + vUv.y * 0.34 - bandPos) * 7.0, 2.0));
  float bandAmt = 0.10 * mR + 0.12 * mSR + 0.16 * mSSR + 0.20 * mUR;
  vec3 bandCol = mix(holo, vec3(1.0, 0.80, 0.42), mSSR * (1.0 - mUR) * 0.72);
  bandCol = mix(bandCol, conicHard, mUR * 0.85);
  col += bandCol * edgeBand * bandAmt * band;

  // —— 白色扫光：SR 起 ——
  float sweepAmt = 0.05 * mSR + 0.10 * mSSR + 0.14 * mUR;
  col += vec3(1.0, 0.99, 0.96) * sweep * foilAmt * sweepAmt;

  // —— 光栅：SSR 起 ——
  col += holo * foilAmt * (grat - 0.5) * (0.012 * mSSR + 0.020 * mUR);

  // —— 闪点：SSR 起 ——
  col += vec3(1.0, 0.98, 0.92) * sparkle * foilAmt * (0.30 * mSSR + 0.38 * mUR);

  // —— UR：整张卡一层彩虹眩光（原版 .card.UR .card-inner:after）——
  if (mUR > 0.5) {
    float glare = smoothstep(0.0, 0.55, inner) * 0.5 + edgeBand * 0.5;
    col += conicHard * 0.032 * glare * (0.55 + 0.45 * sheen);
    // 浮游彩虹星点：向上漂移的小亮点
    vec2 gp = vUv * vec2(46.0, 66.0);
    gp.y -= uTime * 0.35;
    vec2 cell = floor(gp);
    float hh = hash(cell);
    vec2 f = fract(gp) - 0.5;
    float dotm = smoothstep(0.34, 0.0, length(f));
    float life = pow(max(0.0, sin(uTime * 0.9 + hh * 61.0)), 6.0);
    col += ramp(hh * 3.0 + uTime * 0.1) * dotm * life * step(0.968, hh) * 0.30;
  }

  // 掠射角边缘提亮
  float fres = pow(1.0 - clamp(abs(vViewObj.z), 0.0, 1.0), 2.6);
  col += uAccent * fres * foilAmt * (0.06 * mR + 0.10 * mSR + 0.16 * mSSR + 0.22 * mUR);

  // 顶部柔光
  col *= 0.94 + 0.10 * (1.0 - abs(tiltV));

  // 卡背稍暗
  col *= mix(1.0, 0.88, uBack);

  // 战败压暗
  col *= uDim;

  gl_FragColor = vec4(col, 1.0);
}
`;

/* ============================ 几何：圆角卡 ============================ */

function roundedShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

let sharedGeo = null;
function cardGeometries() {
  if (sharedGeo) return sharedGeo;
  const r = 0.055;
  const shape = roundedShape(CARD_W, CARD_H, r);

  const body = new THREE.ExtrudeGeometry(shape, {
    depth: CARD_D,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 10,
  });
  body.center();

  const face = new THREE.ShapeGeometry(shape, 10);
  const pos = face.attributes.position;
  const uv = face.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) + CARD_W / 2) / CARD_W, (pos.getY(i) + CARD_H / 2) / CARD_H);
  }
  uv.needsUpdate = true;

  sharedGeo = { body, face };
  return sharedGeo;
}

/* ============================ 纹理缓存 ============================ */

const texCache = new Map();

function faceTexture(card, photo) {
  const key = 'f:' + card.md5;
  const hit = texCache.get(key);
  if (hit) { texCache.delete(key); texCache.set(key, hit); return hit; }

  const c = document.createElement('canvas');
  c.width = TEX_W; c.height = TEX_H;
  drawCardFace(c.getContext('2d'), card, photo);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;

  texCache.set(key, t);
  while (texCache.size > 8) {
    const k = texCache.keys().next().value;
    const old = texCache.get(k);
    texCache.delete(k);
    old.dispose?.();
  }
  return t;
}

let backTex = null;
function backTexture() {
  if (backTex) return backTex;
  const c = document.createElement('canvas');
  c.width = TEX_W; c.height = TEX_H;
  drawCardBack(c.getContext('2d'));
  backTex = new THREE.CanvasTexture(c);
  backTex.colorSpace = THREE.SRGBColorSpace;
  backTex.anisotropy = 4;
  return backTex;
}

/* ============================ 稀有度光环 ============================ */

// 放射线贴图：UR 用彩色扇区，其余用单色
function rayTexture(tier) {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d');
  x.translate(S / 2, S / 2);

  const rays = tier >= 4 ? 12 : 36;
  const step = (Math.PI * 2) / rays;
  for (let i = 0; i < rays; i++) {
    x.save();
    x.rotate(i * step);
    let col;
    if (tier >= 4) {
      // 12 扇区彩虹，对应原版 repeating-conic-gradient
      const stops = ['#ff3d7f', '#ffb300', '#22d39a', '#2f9bff', '#a855f7'];
      col = stops[i % stops.length];
    } else {
      col = TIER_GLOW_CSS[tier] || '#cfd8ff';
    }
    const g = x.createLinearGradient(0, 0, 0, S * 0.5);
    g.addColorStop(0, col);
    g.addColorStop(0.55, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g;
    x.globalAlpha = tier >= 4 ? 0.75 : 0.55;
    x.beginPath();
    x.moveTo(0, 0);
    x.lineTo(-S * 0.010, S * 0.5);
    x.lineTo(S * 0.010, S * 0.5);
    x.closePath();
    x.fill();
    x.restore();
  }

  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalCompositeOperation = 'destination-in';
  const rg = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  rg.addColorStop(0, 'rgba(0,0,0,1)');
  rg.addColorStop(0.20, 'rgba(0,0,0,0.52)');
  rg.addColorStop(0.48, 'rgba(0,0,0,0.12)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = rg;
  x.fillRect(0, 0, S, S);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glowTexture(hex) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, hex);
  g.addColorStop(0.42, hex);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  x.globalAlpha = 0.55;
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 卡后光环：R 只有微光，SR 加细射线，SSR/UR 满档
export function createAura(tier) {
  const g = new THREE.Group();
  g.position.z = -0.42;

  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(TIER_GLOW_CSS[tier] || '#cfd8ff'),
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    opacity: 0,
  }));
  glow.scale.set(2.5, 3.3, 1);
  g.add(glow);

  const rays = new THREE.Sprite(new THREE.SpriteMaterial({
    map: rayTexture(tier),
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    opacity: 0,
  }));
  rays.scale.set(2.4, 3.2, 1);
  g.add(rays);

  g.userData = { glow, rays, tier };
  setAuraTier(g, tier);
  return g;
}

export function setAuraTier(g, tier) {
  if (!g) return;
  const u = g.userData;
  if (u.tier !== tier) {
    u.glow.material.map?.dispose();
    u.rays.material.map?.dispose();
    u.glow.material.map = glowTexture(TIER_GLOW_CSS[tier] || '#cfd8ff');
    u.rays.material.map = rayTexture(tier);
    u.glow.material.needsUpdate = true;
    u.rays.material.needsUpdate = true;
    u.tier = tier;
  }
  // 原版：R .30 / SR .45 / SSR .62 / UR .62
  const glowOp = [0, 0.20, 0.30, 0.40, 0.46][tier] || 0;
  const rayOp = [0, 0, 0.11, 0.19, 0.24][tier] || 0;
  u.glow.material.opacity = glowOp;
  u.rays.material.opacity = rayOp;
  u.rays.visible = rayOp > 0;
}

export function updateAura(g, t) {
  if (!g) return;
  const u = g.userData;
  if (!u.rays.visible) return;
  // 原版 SR 40s / SSR 30s / UR 26s 一圈
  const spin = u.tier >= 4 ? 0.24 : u.tier >= 3 ? 0.21 : 0.157;
  u.rays.material.rotation = t * spin;
  const pulse = 1 + Math.sin(t * 1.75) * 0.035;
  u.glow.scale.set(2.5 * pulse, 3.3 * pulse, 1);
}

/* ============================ 卡牌对象 ============================ */

export function createCardMesh(card, photo) {
  const { body, face } = cardGeometries();
  const group = new THREE.Group();

  const accent = new THREE.Color(TIER_HEX[card.tier] || 0x9aa6b8);

  const mkLaser = (map, foil, back) => new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uFoil: { value: foil },
      uTier: { value: card.tier },
      uTime: { value: 0 },
      uSweep: { value: 0 },
      uAccent: { value: accent },
      uBack: { value: back ? 1 : 0 },
      uDim: { value: 1 },
      uInvRot: { value: new THREE.Matrix3() },
    },
    vertexShader: LASER_VS,
    fragmentShader: LASER_FS,
  });

  const frontMat = mkLaser(faceTexture(card, photo), card.foil, false);
  const backMat = mkLaser(backTexture(), 0.5, true);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x1a1f2b).lerp(accent, 0.28),
    metalness: 0.95,
    roughness: 0.28,
    emissive: accent.clone().multiplyScalar(0.06),
  });

  const bodyMesh = new THREE.Mesh(body, bodyMat);
  group.add(bodyMesh);

  body.computeBoundingBox();
  const halfZ = body.boundingBox.max.z;
  const fz = halfZ + 0.0008;

  const front = new THREE.Mesh(face, frontMat);
  front.position.z = fz;
  group.add(front);

  const back = new THREE.Mesh(face, backMat);
  back.position.z = -fz;
  back.rotation.y = Math.PI;
  group.add(back);

  const aura = createAura(card.tier);
  group.add(aura);

  group.userData = { card, frontMat, backMat, bodyMat, front, back, accent, aura };
  return group;
}

export function updateCardPhoto(group, card, photo) {
  const u = group.userData;
  u.card = card;
  u.frontMat.uniforms.uMap.value = faceTexture(card, photo);
  u.frontMat.uniforms.uFoil.value = card.foil;
  u.frontMat.uniforms.uTier.value = card.tier;
  u.backMat.uniforms.uFoil.value = 0.5;
  const accent = new THREE.Color(TIER_HEX[card.tier] || 0x9aa6b8);
  u.frontMat.uniforms.uAccent.value = accent;
  u.backMat.uniforms.uAccent.value = accent;
  u.bodyMat.color = new THREE.Color(0x1a1f2b).lerp(accent, 0.28);
  u.bodyMat.emissive = accent.clone().multiplyScalar(0.06);
  u.accent = accent;
  setAuraTier(u.aura, card.tier);
}

// 每帧刷新着色器 uniform（stage / duel / pack 共用）
export function updateCardUniforms(group, t) {
  const u = group.userData;
  group.updateMatrixWorld();
  const m = new THREE.Matrix4().extractRotation(group.matrixWorld);
  const invRot = new THREE.Matrix3().setFromMatrix4(m).transpose();
  for (const mat of [u.frontMat, u.backMat]) {
    mat.uniforms.uTime.value = t;
    mat.uniforms.uInvRot.value.copy(invRot);
  }
  updateAura(u.aura, t);
}

/* ============================ 舞台 ============================ */

export class CardStage {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.style.display = 'block';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
    this.camera.position.set(0, 0, 4.6);

    this.scene.add(new THREE.AmbientLight(0xffffff, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(-2, 3, 4);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x88bbff, 1.4);
    rim.position.set(3, -1, -2);
    this.scene.add(rim);

    this.cards = new Map();
    this.mode = 'single';
    this.rot = { x: 0, y: 0, tx: 0, ty: 0, vx: 0, vy: 0 };
    this.dragging = false;
    this.lastPointer = null;
    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.running = true;
    this.onFrame = null;

    this._bindPointer();
    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);
    if (window.ResizeObserver) {
      this._ro = new ResizeObserver(this._resize);
      this._ro.observe(container);
    }
    this.resize();
    this._loop();
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this._fit();
  }

  _fit() {
    const aspect = this.camera.aspect;
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const distForHeight = (CARD_H * 1.18 / 2) / Math.tan(vFov / 2);
    const distForWidth = (CARD_W * 1.12 / 2) / (Math.tan(vFov / 2) * aspect);
    this.baseDist = Math.max(distForHeight, distForWidth) + 0.2;
    if (this.mode === 'single') this.camera.position.z = this.baseDist;
    else this.camera.position.z = this.baseDist * 1.42;
  }

  setCard(card, photo, name = 'main') {
    let g = this.cards.get(name);
    if (!g) {
      g = createCardMesh(card, photo);
      this.scene.add(g);
      this.cards.set(name, g);
    } else {
      updateCardPhoto(g, card, photo);
    }
    return g;
  }

  clear(name) {
    const g = this.cards.get(name);
    if (!g) return;
    this.scene.remove(g);
    this.cards.delete(name);
  }

  layout(mode) {
    this.mode = mode;
    this._fit();
    for (const [name, g] of this.cards) {
      if (mode === 'single') {
        g.position.set(0, 0, 0);
        g.rotation.set(0, 0, 0);
      } else if (mode === 'duel') {
        const left = name === 'a';
        g.position.set(left ? -0.62 : 0.62, left ? -0.02 : 0.02, 0);
        g.rotation.set(0, left ? 0.34 : -0.34, left ? 0.06 : -0.06);
        g.scale.setScalar(0.92);
      }
    }
    if (mode === 'duel') {
      this.rot.x = 0; this.rot.y = 0; this.rot.tx = 0; this.rot.ty = 0;
    }
  }

  _bindPointer() {
    const el = this.renderer.domElement;
    const down = e => {
      if (this.mode !== 'single') return;
      this.dragging = true;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.rot.vx = 0; this.rot.vy = 0;
      el.setPointerCapture?.(e.pointerId);
    };
    const move = e => {
      if (!this.dragging || !this.lastPointer) return;
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.rot.ty += dx * 0.011;
      this.rot.tx = THREE.MathUtils.clamp(this.rot.tx + dy * 0.009, -1.05, 1.05);
      this.rot.vy = dx * 0.011;
      this.rot.vx = dy * 0.009;
    };
    const up = e => {
      this.dragging = false;
      this.lastPointer = null;
      try { el.releasePointerCapture?.(e.pointerId); } catch {}
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', up);
    this._unbind = () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('pointerleave', up);
    };
  }

  reset() {
    this.rot.tx = 0; this.rot.ty = 0; this.rot.vx = 0; this.rot.vy = 0;
  }

  _loop = () => {
    if (!this.running) return;
    this._raf = requestAnimationFrame(this._loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed += dt;
    const t = this.elapsed;

    const main = this.cards.get('main');
    if (main && this.mode === 'single') {
      if (!this.dragging) {
        this.rot.ty += this.rot.vy;
        this.rot.tx = THREE.MathUtils.clamp(this.rot.tx + this.rot.vx, -1.05, 1.05);
        this.rot.vy *= 0.92;
        this.rot.vx *= 0.90;
        const idle = Math.abs(this.rot.vy) < 0.0006 && Math.abs(this.rot.vx) < 0.0006;
        if (idle) {
          this.rot.ty += Math.sin(t * 0.6) * 0.0009;
          this.rot.tx += Math.sin(t * 0.45 + 1.2) * 0.0004;
        }
      }
      this.rot.y += (this.rot.ty - this.rot.y) * Math.min(1, dt * 12);
      this.rot.x += (this.rot.tx - this.rot.x) * Math.min(1, dt * 12);
      main.rotation.y = this.rot.y;
      main.rotation.x = this.rot.x;
      main.position.y = Math.sin(t * 0.9) * 0.008;
    }

    for (const g of this.cards.values()) updateCardUniforms(g, t);

    if (this.onFrame) this.onFrame(t, dt);
    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    this.running = false;
    cancelAnimationFrame(this._raf);
    window.removeEventListener('resize', this._resize);
    this._ro?.disconnect();
    this._unbind?.();
    for (const g of this.cards.values()) this.scene.remove(g);
    this.cards.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
