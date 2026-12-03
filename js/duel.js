// 对战舞台：两张卡先背面相对，翻开，然后撞在一起
// winner: 'a' | 'b' | 'draw'

import * as THREE from '../vendor/three.module.js';
import { makeStage, easeOutCubic, easeInCubic, easeOutBack, radialTexture } from './gl.js';
import { createCardMesh, updateCardUniforms, TIER_GLOW_CSS } from './stage.js';

const HOME_X = 0.37;

// 舞台背景：一片地光 + 一个大字水印，避免竖屏上方空成一片黑
function glyphTexture(ch) {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.font = `700 ${Math.round(s * 0.78)}px "Songti SC","STZhongsong","SimSun",serif`;
  x.fillText(ch, s / 2, s / 2 + s * 0.02);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class DuelScene {
  constructor(container) {
    this.st = makeStage(container, { fov: 32 });
    this.cards = {};
    this.shake = 0;
    this.baseDist = 4;
    this.st.onResize = () => this.fit();
    this.fit();

    // 地面光池
    this.floor = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 0.92),
      new THREE.MeshBasicMaterial({
        map: radialTexture('rgba(150,190,255,0.85)', 256, 'rgba(150,190,255,0)'),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.10,
      })
    );
    this.floor.position.set(0, -0.70, -0.6);
    this.st.scene.add(this.floor);

    // 背景大字
    this.mark = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glyphTexture('對'),
      transparent: true,
      depthWrite: false,
      opacity: 0.02,
    }));
    this.mark.scale.set(1.25, 1.25, 1);
    this.mark.position.set(0, 0.04, -1.4);
    this.st.scene.add(this.mark);

    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({
      map: radialTexture('#ffffff'),
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      opacity: 0,
    }));
    this.flash.position.set(0, 0, 1.2);
    this.st.scene.add(this.flash);

    this.st.onUpdate = (t, dt) => {
      for (const g of Object.values(this.cards)) {
        updateCardUniforms(g, t);
        if (!g.userData.busy && !g.userData.settled) {
          g.position.y = g.userData.base.y + Math.sin(t * 1.15 + g.userData.phase) * 0.012;
        }
      }
      // 地光缓慢呼吸；空场时水印隐去，别抢空位的戏
      const hasCard = !!(this.cards.a || this.cards.b);
      this.floor.material.opacity = 0.085 + Math.sin(t * 0.7) * 0.022 + this.shake * 1.2;
      this.mark.material.opacity = (hasCard ? 0.016 : 0) + Math.sin(t * 0.5) * 0.004;

      const s = this.shake;
      this.st.camera.position.x = (Math.random() - 0.5) * s;
      this.st.camera.position.y = (Math.random() - 0.5) * s;
      this.shake *= 0.86;
      if (this.shake < 0.001) this.shake = 0;
    };
  }

  fit() {
    const a = this.st.camera.aspect || 1;
    const vFov = THREE.MathUtils.degToRad(this.st.camera.fov);
    const dH = (1.30 / 2) / Math.tan(vFov / 2);
    const dW = (1.54 / 2) / (Math.tan(vFov / 2) * a);
    this.baseDist = Math.max(dH, dW) + 0.12;
    this.st.camera.position.z = this.baseDist;
  }

  _tween(dur, fn, ease) {
    return new Promise(res => {
      this.st.ticker.add({ dur, ease: ease || easeOutCubic, onUpdate: fn, onDone: res });
    });
  }

  _dim(g, v) {
    g.userData.frontMat.uniforms.uDim.value = v;
    g.userData.backMat.uniforms.uDim.value = v;
  }

  setSide(side, card, photo) {
    const old = this.cards[side];
    if (old) {
      this.st.scene.remove(old);
      delete this.cards[side];
    }

    const g = createCardMesh(card, photo);
    const x = side === 'a' ? -HOME_X : HOME_X;
    g.position.set(x, 0, 0);
    g.rotation.set(0, Math.PI, 0);
    g.scale.setScalar(0.95);
    g.userData.base = { x, y: 0 };
    g.userData.busy = true;
    g.userData.settled = false;
    g.userData.phase = Math.random() * 6.28;
    g.userData.tier = card.tier;

    this.st.scene.add(g);
    this.cards[side] = g;

    this.st.ticker.add({
      dur: 0.55,
      ease: easeOutBack,
      onUpdate: e => {
        g.scale.setScalar(0.68 + 0.27 * e);
        g.rotation.y = Math.PI * (1 - Math.min(1, e * 0.55));
      },
      onDone: () => {
        g.rotation.y = Math.PI;
        g.userData.busy = false;
      },
    });
  }

  reveal() {
    const a = this.cards.a, b = this.cards.b;
    if (!a || !b) return Promise.resolve();
    a.userData.busy = true;
    b.userData.busy = true;

    return this._tween(0.95, e => {
      a.rotation.y = Math.PI * (1 - e);
      b.rotation.y = Math.PI * (1 - e);
      const lift = Math.sin(e * Math.PI) * 0.16;
      a.position.z = lift;
      b.position.z = lift;
    }, easeOutCubic).then(() => {
      a.userData.busy = false;
      b.userData.busy = false;
    });
  }

  _burst(tier) {
    this.flash.material.color = new THREE.Color(TIER_GLOW_CSS[tier] || '#ffffff');
    this.flash.material.opacity = 1;
    this.flash.scale.set(0.3, 0.3, 1);
    this.st.ticker.add({
      dur: 0.55,
      ease: easeOutCubic,
      onUpdate: e => {
        this.flash.scale.set(0.3 + 2.6 * e, 0.3 + 2.6 * e, 1);
        this.flash.material.opacity = Math.max(0, 1 - e) * 0.95;
      },
    });
  }

  async clash(winner) {
    const a = this.cards.a, b = this.cards.b;
    if (!a || !b) return;
    a.userData.busy = true;
    b.userData.busy = true;

    // 对撞
    await this._tween(0.24, e => {
      a.position.x = -HOME_X + 0.43 * e;
      b.position.x = HOME_X - 0.43 * e;
      a.position.z = 0.30 * e;
      b.position.z = 0.30 * e;
      a.rotation.z = 0.06 * e;
      b.rotation.z = -0.06 * e;
    }, easeInCubic);

    const wt = winner === 'a' ? a.userData.tier : winner === 'b' ? b.userData.tier : Math.max(a.userData.tier, b.userData.tier);
    this._burst(wt);
    this.shake = winner === 'draw' ? 0.05 : 0.075;

    if (winner === 'draw') {
      await this._tween(0.55, e => {
        a.position.x = -0.12 - 0.26 * e;
        b.position.x = 0.12 + 0.26 * e;
        a.position.z = 0.30 - 0.30 * e;
        b.position.z = 0.30 - 0.30 * e;
        a.rotation.z = 0.06 * (1 - e);
        b.rotation.z = -0.06 * (1 - e);
        this._dim(a, 1 - 0.22 * e);
        this._dim(b, 1 - 0.22 * e);
      });
    } else {
      const w = winner === 'a' ? a : b;
      const l = winner === 'a' ? b : a;
      const sgn = winner === 'a' ? 1 : -1;
      await this._tween(0.6, e => {
        w.position.x = (sgn * 0.12) * (1 - e);
        w.position.z = 0.30 + 0.42 * e;
        w.scale.setScalar(0.95 + 0.16 * e);
        w.rotation.z = 0;
        l.position.x = (sgn * 0.12) + sgn * 0.70 * e;
        l.position.y = -0.14 * e;
        l.rotation.y = -sgn * 0.72 * e;
        l.rotation.z = sgn * 0.24 * e;
        this._dim(l, 1 - 0.58 * e);
      });
    }

    a.userData.busy = false;
    b.userData.busy = false;
    a.userData.settled = true;
    b.userData.settled = true;
  }

  clear() {
    for (const k of Object.keys(this.cards)) {
      this.st.scene.remove(this.cards[k]);
      delete this.cards[k];
    }
    this.st.ticker.clear();
    this.shake = 0;
  }

  dispose() {
    this.st.dispose();
  }
}
