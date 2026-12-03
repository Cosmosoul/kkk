// 显影：撕开一个封套，卡从光里升起来
// 稀有度越高，光越强、粒子越多、卡翻得越久（N 干脆利落，UR 有 nova 感）

import * as THREE from '../vendor/three.module.js';
import { makeStage, easeOutCubic, easeInOutCubic, easeOutBack, easeOutQuint, radialTexture } from './gl.js';
import { createCardMesh, updateCardUniforms, TIER_GLOW_CSS } from './stage.js';

const PW = 0.94;
const PH = 1.34;

const SERIF = '"Songti SC","STZhongsong","Source Han Serif SC","Noto Serif SC","SimSun",serif';
const SANS = '"PingFang SC","Microsoft YaHei",sans-serif';
const MONO = '"SF Mono","Cascadia Code",Consolas,monospace';

function rr(x, a, b, w, h, r) {
  x.beginPath();
  if (x.roundRect) { x.roundRect(a, b, w, h, r); return; }
  x.moveTo(a + r, b);
  x.arcTo(a + w, b, a + w, b + h, r);
  x.arcTo(a + w, b + h, a, b + h, r);
  x.arcTo(a, b + h, a, b, r);
  x.arcTo(a, b, a + w, b, r);
  x.closePath();
}

/* ---------------- 封套贴图 ---------------- */
function packTexture() {
  const W = 1024, H = 1462;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');

  const bg = x.createLinearGradient(0, 0, W * 0.6, H);
  bg.addColorStop(0, '#1e2230');
  bg.addColorStop(0.42, '#12161f');
  bg.addColorStop(1, '#080a11');
  x.fillStyle = bg;
  x.fillRect(0, 0, W, H);

  const shaft = x.createLinearGradient(W * 0.22, 0, W * 0.78, 0);
  shaft.addColorStop(0, 'rgba(217,184,119,0)');
  shaft.addColorStop(0.5, 'rgba(217,184,119,0.11)');
  shaft.addColorStop(1, 'rgba(217,184,119,0)');
  x.fillStyle = shaft;
  x.fillRect(0, 0, W, H);

  // 纸纤维
  x.globalAlpha = 0.045;
  x.strokeStyle = '#ffffff';
  x.lineWidth = 1;
  for (let y = 0; y < H; y += 4) {
    x.beginPath(); x.moveTo(0, y); x.lineTo(W, y); x.stroke();
  }
  x.globalAlpha = 1;

  // 双金线
  x.strokeStyle = 'rgba(217,184,119,0.72)';
  x.lineWidth = 7;
  x.strokeRect(40, 40, W - 80, H - 80);
  x.strokeStyle = 'rgba(217,184,119,0.30)';
  x.lineWidth = 3;
  x.strokeRect(56, 56, W - 112, H - 112);

  const corner = (cx, cy, sx, sy) => {
    x.save();
    x.translate(cx, cy);
    x.scale(sx, sy);
    x.strokeStyle = 'rgba(217,184,119,0.62)';
    x.lineWidth = 7;
    x.beginPath(); x.moveTo(0, 52); x.lineTo(0, 0); x.lineTo(52, 0); x.stroke();
    x.lineWidth = 3;
    x.beginPath(); x.moveTo(14, 34); x.lineTo(14, 14); x.lineTo(34, 14); x.stroke();
    x.restore();
  };
  corner(76, 76, 1, 1); corner(W - 76, 76, -1, 1);
  corner(76, H - 76, 1, -1); corner(W - 76, H - 76, -1, -1);

  // 中央环形符阵
  x.save();
  x.translate(W / 2, H * 0.45);
  [300, 332, 386].forEach((r, i) => {
    x.strokeStyle = `rgba(217,184,119,${i === 1 ? 0.16 : 0.30})`;
    x.lineWidth = i === 1 ? 3 : 5;
    x.beginPath();
    x.arc(0, 0, r, 0, Math.PI * 2);
    x.stroke();
  });
  x.strokeStyle = 'rgba(217,184,119,0.22)';
  x.lineWidth = 4;
  for (let i = 0; i < 48; i++) {
    x.save();
    x.rotate((i * Math.PI * 2) / 48);
    x.beginPath();
    x.moveTo(0, -386);
    x.lineTo(0, i % 4 === 0 ? -410 : -398);
    x.stroke();
    x.restore();
  }
  x.restore();

  // 水印「封」
  x.save();
  x.globalAlpha = 0.10;
  x.fillStyle = '#e8dcc0';
  x.font = `700 720px ${SERIF}`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText('封', W / 2, H * 0.45);
  x.restore();

  // 顶部
  x.textAlign = 'center';
  x.fillStyle = 'rgba(217,184,119,0.5)';
  x.font = `500 30px ${MONO}`;
  if ('letterSpacing' in x) x.letterSpacing = '9px';
  x.fillText('ZHAO JIAN', W / 2, 124);
  if ('letterSpacing' in x) x.letterSpacing = '6px';
  x.fillStyle = 'rgba(236,229,212,0.26)';
  x.font = `400 27px ${SANS}`;
  x.fillText('一 相 一 世 界', W / 2, 172);
  if ('letterSpacing' in x) x.letterSpacing = '0px';

  // 竖排标题
  x.save();
  x.translate(W - 148, 310);
  x.fillStyle = 'rgba(240,234,220,0.92)';
  x.font = `700 96px ${SERIF}`;
  x.textAlign = 'center';
  x.fillText('照', 0, 0);
  x.fillText('见', 0, 114);
  x.strokeStyle = 'rgba(217,184,119,0.34)';
  x.lineWidth = 1.4;
  x.beginPath(); x.moveTo(0, 138); x.lineTo(0, 236); x.stroke();
  x.restore();

  // 撕裂线
  const ty = H / 2;
  x.save();
  x.strokeStyle = 'rgba(217,184,119,0.34)';
  x.lineWidth = 2;
  x.setLineDash([10, 12]);
  x.beginPath(); x.moveTo(72, ty); x.lineTo(W - 72, ty); x.stroke();
  x.setLineDash([]);
  x.fillStyle = 'rgba(217,184,119,0.42)';
  x.beginPath(); x.moveTo(W / 2 - 16, ty - 10); x.lineTo(W / 2 + 15, ty - 9); x.lineTo(W / 2, ty + 9); x.closePath(); x.fill();
  x.restore();

  // 封印
  x.save();
  x.translate(W / 2, H * 0.705);
  x.rotate(-0.055);
  const s = 186;
  x.fillStyle = 'rgba(188,56,35,0.94)';
  rr(x, -s / 2, -s / 2, s, s, 14);
  x.fill();
  x.strokeStyle = 'rgba(255,186,156,0.32)';
  x.lineWidth = 3;
  rr(x, -s / 2 + 10, -s / 2 + 10, s - 20, s - 20, 8);
  x.stroke();
  x.fillStyle = 'rgba(255,240,228,0.95)';
  x.font = `700 104px ${SERIF}`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText('照', 0, 6);
  x.restore();

  // 底部：一行小注，替代重复的提示
  x.textAlign = 'center';
  x.textBaseline = 'alphabetic';
  x.fillStyle = 'rgba(236,229,212,0.26)';
  x.font = `400 28px ${MONO}`;
  if ('letterSpacing' in x) x.letterSpacing = '8px';
  x.fillText('S E A L E D', W / 2, H - 150);
  if ('letterSpacing' in x) x.letterSpacing = '0px';

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/* ---------------- 封套材质：带一层油膜扫光 ---------------- */
const PACK_VS = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const PACK_FS = /* glsl */`
precision highp float;
uniform sampler2D uMap;
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  vec4 t = texture2D(uMap, vUv);
  float s = fract(vUv.x * 0.55 + vUv.y * 0.45 - uTime * 0.05);
  float sheen = smoothstep(0.34, 0.5, s) * smoothstep(0.68, 0.5, s);
  vec3 col = t.rgb + vec3(0.40, 0.48, 0.66) * sheen * 0.10;
  gl_FragColor = vec4(col, t.a * uOpacity);
}
`;

export class PackScene {
  constructor(container) {
    this.st = makeStage(container, { fov: 30, dist: 3.4 });
    this.st.onResize = () => this.fit();
    this.fit();

    this.packGroup = new THREE.Group();
    this.st.scene.add(this.packGroup);

    this.tex = packTexture();
    this.halves = [];
    this._buildHalves();

    this.flashSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: radialTexture('#ffffff'),
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      opacity: 0,
    }));
    this.flashSprite.position.set(0, 0, 0.6);
    this.st.scene.add(this.flashSprite);

    this.beam = this._buildBeam();
    this.st.scene.add(this.beam);

    this.dust = this._buildDust();
    this.st.scene.add(this.dust);

    this.card = null;
    this.torn = false;
    this.onPhase = null;

    this.st.onUpdate = (t, dt) => this._update(t, dt);
  }

  fit() {
    const a = this.st.camera.aspect || 1;
    const vFov = THREE.MathUtils.degToRad(this.st.camera.fov);
    const dH = (PH * 1.34 / 2) / Math.tan(vFov / 2);
    const dW = (PW * 1.05 / 2) / (Math.tan(vFov / 2) * a);
    this.baseDist = Math.max(dH, dW) + 0.15;
    this.st.camera.position.z = this.baseDist;
  }

  _buildHalves() {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.tex },
        uTime: { value: 0 },
        uOpacity: { value: 1 },
      },
      vertexShader: PACK_VS,
      fragmentShader: PACK_FS,
      transparent: true,
      side: THREE.DoubleSide,
    });
    this.halfMat = mat;

    for (let i = 0; i < 2; i++) {
      const top = i === 1;
      const g = new THREE.PlaneGeometry(PW, PH / 2);
      const uv = g.attributes.uv;
      for (let k = 0; k < uv.count; k++) {
        uv.setY(k, uv.getY(k) * 0.5 + (top ? 0.5 : 0));
      }
      uv.needsUpdate = true;

      const m = new THREE.Mesh(g, mat);
      m.position.set(0, top ? PH / 4 : -PH / 4, 0);
      this.packGroup.add(m);
      this.halves.push({ mesh: m, top, homeY: m.position.y });
    }
  }

  _buildBeam() {
    const W = 128, H = 512;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, H, 0, 0);
    g.addColorStop(0, 'rgba(255,248,232,0.95)');
    g.addColorStop(0.35, 'rgba(255,240,210,0.42)');
    g.addColorStop(1, 'rgba(255,235,200,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    // 横向收边
    const h = x.createLinearGradient(0, 0, W, 0);
    h.addColorStop(0, 'rgba(0,0,0,1)');
    h.addColorStop(0.35, 'rgba(0,0,0,0)');
    h.addColorStop(0.65, 'rgba(0,0,0,0)');
    h.addColorStop(1, 'rgba(0,0,0,1)');
    x.globalCompositeOperation = 'destination-out';
    x.fillStyle = h;
    x.fillRect(0, 0, W, H);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(1.15, 3.0),
      new THREE.MeshBasicMaterial({
        map: tex,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        opacity: 0,
      })
    );
    m.position.set(0, 0.1, -0.05);
    return m;
  }

  _buildDust() {
    const N = 220;
    const pos = new Float32Array(N * 3);
    const spd = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 1.5;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 2.0;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 0.8;
      spd[i] = 0.04 + Math.random() * 0.16;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({
      map: radialTexture('#fff6e2'),
      size: 0.028,
      sizeAttenuation: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0,
    });
    const p = new THREE.Points(g, m);
    p.userData = { spd };
    return p;
  }

  _update(t, dt) {
    this.halfMat.uniforms.uTime.value = t;

    // 封套悬停
    if (!this.torn) {
      this.packGroup.position.y = Math.sin(t * 1.1) * 0.012;
      this.packGroup.rotation.y = Math.sin(t * 0.55) * 0.05;
      this.packGroup.rotation.x = Math.sin(t * 0.4 + 1) * 0.018;
    }

    // 尘埃
    if (this.dust.material.opacity > 0.01) {
      const arr = this.dust.geometry.attributes.position.array;
      const spd = this.dust.userData.spd;
      for (let i = 0; i < spd.length; i++) {
        arr[i * 3 + 1] += spd[i] * dt;
        if (arr[i * 3 + 1] > 1.1) arr[i * 3 + 1] = -1.1;
      }
      this.dust.geometry.attributes.position.needsUpdate = true;
      this.dust.rotation.z = Math.sin(t * 0.2) * 0.05;
    }

    if (this.card) updateCardUniforms(this.card, t);
  }

  /* ---------- 等待撕开 ---------- */
  _waitTap(autoMs = 2600) {
    return new Promise(resolve => {
      let done = false;
      const fin = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        el.removeEventListener('pointerdown', fin);
        resolve();
      };
      const el = this.st.renderer.domElement;
      el.addEventListener('pointerdown', fin);
      const timer = setTimeout(fin, autoMs);
    });
  }

  async play(card, photo, autoMs = 2600) {
    this.card = createCardMesh(card, photo);
    this.card.rotation.y = Math.PI;
    this.card.position.set(0, -0.2, 0.14);
    this.card.scale.setScalar(0.8);
    this.st.scene.add(this.card);
    this.card.visible = false;

    this.onPhase?.('sealed');
    await this._waitTap(autoMs);
    await this.tear(card);
  }

  tear(card) {
    return new Promise(resolve => {
      this.torn = true;
      this.onPhase?.('tearing');

      const top = this.halves.find(h => h.top);
      const bot = this.halves.find(h => !h.top);
      const tier = card.tier;

      // 撕开：上下两半向外翻飞
      this.st.ticker.add({
        dur: 0.9,
        ease: easeOutCubic,
        onUpdate: e => {
          const fly = 0.72 * e + 0.25 * e * e;
          top.mesh.position.y = top.homeY + fly;
          top.mesh.position.z = -0.55 * e;
          top.mesh.rotation.x = -1.15 * e;
          top.mesh.rotation.z = 0.16 * e;

          bot.mesh.position.y = bot.homeY - fly;
          bot.mesh.position.z = -0.55 * e;
          bot.mesh.rotation.x = 1.15 * e;
          bot.mesh.rotation.z = -0.16 * e;

          this.halfMat.uniforms.uOpacity.value = Math.max(0, 1 - e * e * 1.1);
        },
        onDone: () => {
          this.packGroup.visible = false;
        },
      });

      // 闪光
      const flashColor = TIER_GLOW_CSS[tier] || '#ffffff';
      this.flashSprite.material.color = new THREE.Color(flashColor);
      this.st.ticker.add({
        dur: 0.75,
        ease: easeOutCubic,
        onUpdate: e => {
          this.flashSprite.material.opacity = Math.max(0, 0.95 * (1 - e * e));
          const s = 0.5 + (tier >= 3 ? 4.2 : 2.6) * e;
          this.flashSprite.scale.set(s, s, 1);
        },
      });

      // 光柱
      this.st.ticker.add({
        delay: 0.08,
        dur: 1.15,
        ease: easeOutCubic,
        onUpdate: e => {
          this.beam.material.opacity = Math.max(0, 0.85 * (1 - e));
          this.beam.scale.x = 0.15 + 1.15 * e;
        },
      });

      // 尘埃
      this.st.ticker.add({
        delay: 0.1,
        dur: 0.9,
        onUpdate: e => {
          this.dust.material.opacity = 0.85 * Math.sin(e * Math.PI);
        },
      });

      // 相机轻微推近
      this.st.ticker.add({
        dur: 1.4,
        ease: easeOutCubic,
        onUpdate: e => {
          this.st.camera.position.z = this.baseDist - 0.30 * e;
        },
      });

      // 卡：升起 + 翻面
      const c = this.card;
      c.visible = true;
      const dur = tier >= 4 ? 1.25 : tier >= 3 ? 1.05 : 0.85;

      this.st.ticker.add({
        delay: 0.2,
        dur,
        ease: easeOutQuint,
        onUpdate: e => {
          c.position.y = -0.2 + 0.2 * e;
          c.position.z = 0.14 + 0.3 * e;
          const sc = 0.8 + 0.2 * (tier >= 4 ? easeOutBack(e) : e);
          c.scale.setScalar(sc);
          c.rotation.y = Math.PI * (1 - e);
          c.userData.frontMat.uniforms.uSweep.value = e;
        },
        onDone: () => {
          this.st.ticker.add({
            dur: 0.5,
            onUpdate: e => {
              c.userData.frontMat.uniforms.uSweep.value = 1 - e;
            },
          });
          this.onPhase?.('revealed');
          setTimeout(resolve, 260);
        },
      });
    });
  }

  dispose() {
    this.st.dispose();
  }
}
