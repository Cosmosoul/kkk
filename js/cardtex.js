// 卡面 / 卡背纹理绘制（纯 Canvas 2D，无外部资源）
// 输出 1024×1462 的贴图，映射到 0.7×1.0 的卡面（比例一致）

import { ATTR_NAMES, ATTR_FULL, TIERS, fmtLife } from './forge.js';

export const TEX_W = 1024;
export const TEX_H = 1462;

const SERIF = '"Songti SC","SimSun","STSong","Source Han Serif SC","Noto Serif SC",serif';
const SANS = '"PingFang SC","Microsoft YaHei","Helvetica Neue",sans-serif';
const MONO = '"SF Mono","Cascadia Code",Consolas,monospace';

// 稀有度视觉体系（对照原版 .N/.R/.SR/.SSR/.UR 的 chip / slab / glow）
const TIER_STYLE = [
  { // N 凡
    c1: '#b4ad9f', c2: '#8d8678',
    chip: ['#cfc7b6', '#b3aa97'], ink: '#332f27',
    frame: ['#c9cfd9', '#6b7686', '#eef2f7', '#8d95a4'],
  },
  { // R 秀
    c1: '#6ea8ff', c2: '#2f62b8',
    chip: ['#1d4590', '#3f78d6'], ink: '#eef6ff',
    frame: ['#9ec6ff', '#2f62b8', '#dcecff', '#4a7fd0'],
  },
  { // SR 异
    c1: '#b78cff', c2: '#6b3fc0',
    chip: ['#4f2796', '#8d5fe0'], ink: '#f8efff',
    frame: ['#d3bef8', '#6b3fc0', '#f0e2ff', '#8f68d6'],
  },
  { // SSR 绝
    c1: '#f1c253', c2: '#b77a12',
    chip: ['#a86c0d', '#f3cf68'], ink: '#3a2500',
    frame: ['#a8720e', '#f3cf68', '#fff3c2', '#d99f2a', '#f7dc86', '#a8720e'],
  },
  { // UR 神
    c1: '#ffd9ec', c2: '#8a63d2',
    chip: ['#ffb3d1', '#a9c8ff'], ink: '#2b1c40',
    frame: ['#ff5fa2', '#ffb74d', '#ffe76a', '#5fe3b0', '#56a8ff', '#b07bff', '#ff5fa2'],
  },
];

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
  const k = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

function hexRgb(h) { return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); }
function rgba(h, a) { const [r, g, b] = hexRgb(h); return `rgba(${r},${g},${b},${a})`; }

// 防伪底纹：两组正弦线干涉，像钞票的 guilloche
function guilloche(ctx, w, h, color, alpha, seedPhase) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  for (let k = 0; k < 3; k++) {
    ctx.beginPath();
    for (let x = 0; x <= w; x += 4) {
      const t = x / w;
      const y = h * 0.5
        + Math.sin(t * Math.PI * (6 + k * 2) + seedPhase + k) * h * 0.10
        + Math.sin(t * Math.PI * (17 + k * 3) + seedPhase * 1.7) * h * 0.018;
      x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

// 胶片颗粒
function grain(ctx, w, h, amount, seed) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  let s = seed >>> 0 || 1;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  for (let i = 0; i < d.length; i += 4) {
    if (rnd() > amount) continue;
    const v = (rnd() - 0.5) * 34;
    d[i] += v; d[i + 1] += v; d[i + 2] += v;
  }
  ctx.putImageData(img, 0, 0);
}

// 篆刻印：方框 + 反白字
function seal(ctx, text, cx, cy, size, color, filled) {
  ctx.save();
  ctx.translate(cx, cy);
  const half = size / 2;
  if (filled) {
    ctx.fillStyle = color;
    rr(ctx, -half, -half, size, size, size * 0.10);
    ctx.fill();
    ctx.fillStyle = 'rgba(6,8,14,0.92)';
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = size * 0.075;
    rr(ctx, -half, -half, size, size, size * 0.10);
    ctx.stroke();
    ctx.fillStyle = color;
  }
  const n = [...text].length;
  ctx.font = `700 ${Math.round(size * (n > 1 ? 0.44 : 0.58))}px ${SERIF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (n === 1) {
    ctx.fillText(text, 0, size * 0.02);
  } else if (n === 2) {
    ctx.fillText(text[0], 0, -size * 0.19);
    ctx.fillText(text[1], 0, size * 0.21);
  } else {
    ctx.fillText(text[0], 0, -size * 0.17);
    ctx.fillText(text[1], 0, size * 0.19);
  }
  ctx.restore();
}

function coverDraw(ctx, img, x, y, w, h) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const scale = Math.max(w / iw, h / ih);
  const sw = w / scale, sh = h / scale;
  const sx = (iw - sw) / 2, sy = (ih - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

// ============ 卡面 ============
// 排版按"手机上卡宽约 340 CSS px"反推：纹理 1024 宽 → 1px 纹理 ≈ 0.33 CSS px
// 所以正文最小 30px（≈10 CSS px），标题 60px（≈20 CSS px）
export function drawCardFace(ctx, card, photo) {
  const W = TEX_W, H = TEX_H;
  const style = TIER_STYLE[card.tier];
  const c1 = style.c1, c2 = style.c2;
  const tier = TIERS[card.tier];

  ctx.clearRect(0, 0, W, H);

  // 底：深墨 + 顶部一层稀有度色雾
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, '#0d1220');
  bg.addColorStop(0.5, '#090d17');
  bg.addColorStop(1, '#05070d');
  ctx.fillStyle = bg;
  rr(ctx, 0, 0, W, H, 34);
  ctx.fill();

  ctx.save();
  rr(ctx, 0, 0, W, H, 34);
  ctx.clip();
  const haze = ctx.createRadialGradient(W * 0.5, -H * 0.1, 0, W * 0.5, -H * 0.1, H * 0.75);
  haze.addColorStop(0, rgba(c1, 0.28));
  haze.addColorStop(1, rgba(c1, 0));
  ctx.fillStyle = haze;
  ctx.fillRect(0, 0, W, H);
  guilloche(ctx, W, H, rgba(c1, 0.55), 0.09, (card.md5.charCodeAt(0) % 100) / 15);
  ctx.restore();

  // 稀有度外框：N 银 / R 蓝 / SR 紫 / SSR 金流光 / UR 彩虹
  ctx.save();
  const frame = ctx.createLinearGradient(0, 0, W, H);
  style.frame.forEach((c, i, a) => frame.addColorStop(i / (a.length - 1), c));
  ctx.strokeStyle = frame;
  ctx.lineWidth = card.tier >= 3 ? 10 : 8;
  if (card.tier >= 3) {
    ctx.shadowColor = c1;
    ctx.shadowBlur = card.tier >= 4 ? 28 : 18;
  }
  rr(ctx, 5, 5, W - 10, H - 10, 32);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,0.24)';
  ctx.lineWidth = 1.8;
  rr(ctx, 14, 14, W - 28, H - 28, 26);
  ctx.stroke();
  ctx.restore();

  const M = 44;
  let y = 46;

  // ---- 顶部：稀有度标签 + 编号 ----
  ctx.save();
  const badgeH = 80;
  const badgeW = card.tierEn.length >= 3 ? 214 : card.tierEn.length === 2 ? 158 : 116;
  const bgr = ctx.createLinearGradient(M, y, M + badgeW, y + badgeH);
  bgr.addColorStop(0, style.chip[0]);
  bgr.addColorStop(1, style.chip[1]);
  ctx.fillStyle = bgr;
  rr(ctx, M, y, badgeW, badgeH, 16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.34)';
  ctx.lineWidth = 1.6;
  rr(ctx, M + 1, y + 1, badgeW - 2, badgeH - 2, 15);
  ctx.stroke();

  // 英文稀有度代号是主视觉（N / R / SR / SSR / UR）
  ctx.fillStyle = style.ink;
  ctx.font = `800 ${card.tierEn.length >= 3 ? 44 : 50}px ${SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '2px';
  ctx.fillText(card.tierEn, M + badgeW / 2, y + badgeH / 2 + 2);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';

  const rate = tier.weight / 1611 * 100;
  const rateText = rate >= 1 ? rate.toFixed(1) + '%' : rate.toFixed(3) + '%';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = rgba(c1, 0.98);
  ctx.font = `700 32px ${SERIF}`;
  ctx.fillText(card.tierKey, M + badgeW + 20, y + 36);
  ctx.fillStyle = 'rgba(255,255,255,0.42)';
  ctx.font = `500 21px ${MONO}`;
  ctx.fillText(rateText, M + badgeW + 20, y + 68);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.font = `500 27px ${MONO}`;
  ctx.fillText(card.serial, W - M, y + 34);
  ctx.fillStyle = 'rgba(255,255,255,0.26)';
  ctx.font = `500 19px ${SANS}`;
  ctx.fillText('相 编', W - M, y + 64);
  ctx.restore();

  y += badgeH + 20;

  // ---- 照片窗 ----
  const pw = W - M * 2;
  const ph = 720;
  ctx.save();
  rr(ctx, M, y, pw, ph, 14);
  ctx.clip();
  ctx.fillStyle = '#05070c';
  ctx.fillRect(M, y, pw, ph);
  if (photo) {
    coverDraw(ctx, photo, M, y, pw, ph);
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = 'rgba(128,128,128,0.16)';
    ctx.fillRect(M, y, pw, ph);
    ctx.globalCompositeOperation = 'overlay';
    ctx.fillStyle = 'rgba(128,128,128,0.16)';
    ctx.fillRect(M, y, pw, ph);
    ctx.globalCompositeOperation = 'source-over';
    const vg = ctx.createRadialGradient(M + pw / 2, y + ph * 0.45, pw * 0.18, M + pw / 2, y + ph * 0.5, pw * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(3,5,10,0.68)');
    ctx.fillStyle = vg;
    ctx.fillRect(M, y, pw, ph);
    const leak = ctx.createLinearGradient(0, y, 0, y + 130);
    leak.addColorStop(0, rgba(c1, 0.16));
    leak.addColorStop(1, rgba(c1, 0));
    ctx.fillStyle = leak;
    ctx.fillRect(M, y, pw, 130);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.font = `500 30px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('无相', M + pw / 2, y + ph / 2);
  }
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.lineWidth = 1.8;
  rr(ctx, M + 0.5, y + 0.5, pw - 1, ph - 1, 14);
  ctx.stroke();
  ctx.restore();

  if (card.resonance) seal(ctx, '共鸣', M + pw - 62, y + ph - 60, 88, rgba(c1, 0.95), false);

  y += ph + 24;

  // ---- 相名 + 总评 ----
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f4f0e6';
  ctx.font = `700 62px ${SERIF}`;
  ctx.fillText(card.name, M, y + 56);

  const nameW = ctx.measureText(card.name).width;
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.font = `500 24px ${MONO}`;
  ctx.fillText('之相', M + nameW + 16, y + 54);

  ctx.textAlign = 'right';
  ctx.fillStyle = rgba(c1, 0.98);
  ctx.font = `700 52px ${MONO}`;
  ctx.fillText(String(card.total), W - M, y + 62);
  ctx.fillStyle = 'rgba(255,255,255,0.30)';
  ctx.font = `500 18px ${SANS}`;
  ctx.fillText('六维合', W - M, y + 15);
  ctx.restore();

  y += 74;

  // 分隔线
  ctx.save();
  const dg = ctx.createLinearGradient(M, 0, W - M, 0);
  dg.addColorStop(0, rgba(c1, 0.0));
  dg.addColorStop(0.5, rgba(c1, 0.5));
  dg.addColorStop(1, rgba(c1, 0.0));
  ctx.fillStyle = dg;
  ctx.fillRect(M, y, W - M * 2, 1.8);
  ctx.restore();
  y += 18;

  // ---- 六维（两列三行）----
  const colW = (pw - 58) / 2;
  const rowH = 58;
  const topVal = Math.max(...card.attrs);

  // 中缝
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fillRect(M + colW + 29, y + 6, 1.4, 3 * rowH - 22);
  ctx.restore();

  for (let i = 0; i < 6; i++) {
    const col = i % 2, row = (i / 2) | 0;
    const cx0 = M + col * (colW + 58);
    const cy0 = y + row * rowH;
    const v = card.attrs[i];
    const isTop = v === topVal;

    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = isTop ? rgba(c1, 0.98) : 'rgba(255,255,255,0.52)';
    ctx.font = `600 30px ${SERIF}`;
    ctx.fillText(ATTR_NAMES[i], cx0, cy0 + 18);

    const barX = cx0 + 40;
    const barW = colW - 40 - 50;
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    rr(ctx, barX, cy0 + 12, barW, 12, 6);
    ctx.fill();

    const fw = Math.max(7, barW * (v / 100));
    const fg = ctx.createLinearGradient(barX, 0, barX + fw, 0);
    fg.addColorStop(0, rgba(c2, 0.85));
    fg.addColorStop(1, rgba(c1, 1));
    ctx.fillStyle = fg;
    rr(ctx, barX, cy0 + 12, fw, 12, 6);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.26)';
    rr(ctx, barX + 2, cy0 + 13.5, Math.max(2, fw - 4), 3, 1.5);
    ctx.fill();

    ctx.textAlign = 'right';
    ctx.fillStyle = isTop ? rgba(c1, 1) : 'rgba(255,255,255,0.60)';
    ctx.font = `600 30px ${MONO}`;
    ctx.fillText(String(v), cx0 + colW, cy0 + 18);
    ctx.restore();
  }

  y += 3 * rowH + 4;

  // ---- 替身 ----
  ctx.save();
  seal(ctx, card.celeb.z.slice(0, 1), M + 38, y + 50, 78, rgba(c1, 0.92), true);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255,255,255,0.34)';
  ctx.font = `500 19px ${SANS}`;
  ctx.fillText('替 身', M + 92, y + 26);

  ctx.fillStyle = '#ece6d8';
  let dn = card.celeb.z;
  let fs = 34;
  ctx.font = `700 ${fs}px ${SERIF}`;
  while (ctx.measureText(dn).width > pw - 100 && fs > 22) {
    fs -= 2;
    ctx.font = `700 ${fs}px ${SERIF}`;
  }
  ctx.fillText(dn, M + 92, y + 64);

  ctx.fillStyle = 'rgba(255,255,255,0.40)';
  ctx.font = `500 23px ${SANS}`;
  ctx.fillText(`${fmtLife(card.celeb)} · ${card.celeb.r}`, M + 92, y + 96);
  ctx.restore();

  y += 118;

  // ---- 判词 ----
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255,255,255,0.56)';
  ctx.font = `400 30px ${SERIF}`;
  ctx.fillText(`「${card.verse}」`, M, y + 26);

  // 相术（招式名）：补住下半部留白，也让对战时"招式"有出处
  ctx.fillStyle = 'rgba(255,255,255,0.26)';
  ctx.font = `500 19px ${SANS}`;
  ctx.fillText('相 术', M, y + 78);
  ctx.fillStyle = rgba(c1, 0.95);
  ctx.font = `700 34px ${SERIF}`;
  ctx.fillText(card.move, M + 78, y + 80);
  ctx.restore();

  // ---- 底部 ----
  const by = H - 54;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(255,255,255,0.24)';
  ctx.font = `500 20px ${MONO}`;
  ctx.fillText(`MD5 ${card.md5.slice(0, 16).toUpperCase()}`, M, by);

  ctx.textAlign = 'right';
  ctx.fillStyle = rgba(c1, 0.55);
  ctx.font = `600 26px ${SERIF}`;
  ctx.fillText('照见', W - M, by);
  ctx.restore();

  // SSR / UR：整卡一层稀有度薄膜（原版 .card.SSR/.UR 的 slab 流光）
  if (card.tier >= 3) {
    ctx.save();
    rr(ctx, 0, 0, W, H, 34);
    ctx.clip();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = card.tier >= 4 ? 0.11 : 0.07;
    const sheen = ctx.createLinearGradient(0, 0, W, H * 0.85);
    if (card.tier >= 4) {
      ['#ff3d7f', '#ff9f0a', '#f5c400', '#18c98f', '#2f9bff', '#a855f7']
        .forEach((c, i, a) => sheen.addColorStop(i / (a.length - 1), c));
    } else {
      sheen.addColorStop(0, '#fff3c2');
      sheen.addColorStop(0.5, '#d99f2a');
      sheen.addColorStop(1, '#ffe9a8');
    }
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  // 颗粒
  grain(ctx, W, H, 0.05, parseInt(card.md5.slice(8, 16), 16));
}

// ============ 卡背（统一） ============
export function drawCardBack(ctx) {
  const W = TEX_W, H = TEX_H;
  ctx.clearRect(0, 0, W, H);

  const bg = ctx.createRadialGradient(W / 2, H * 0.42, 40, W / 2, H * 0.5, H * 0.8);
  bg.addColorStop(0, '#151d2e');
  bg.addColorStop(0.55, '#0a0f1a');
  bg.addColorStop(1, '#04060b');
  ctx.fillStyle = bg;
  rr(ctx, 0, 0, W, H, 34);
  ctx.fill();

  ctx.save();
  rr(ctx, 0, 0, W, H, 34);
  ctx.clip();

  // 放射线
  const cx = W / 2, cy = H * 0.47;
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < 72; i++) {
    ctx.rotate((Math.PI * 2) / 72);
    const g = ctx.createLinearGradient(0, 60, 0, H * 0.62);
    g.addColorStop(0, 'rgba(140,190,255,0.16)');
    g.addColorStop(1, 'rgba(140,190,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-2.2, 60);
    ctx.lineTo(2.2, 60);
    ctx.lineTo(9, H * 0.62);
    ctx.lineTo(-9, H * 0.62);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // 同心圆
  ctx.save();
  for (let r = 120; r < 620; r += 46) {
    ctx.strokeStyle = `rgba(150,200,255,${0.12 - r / 7000})`;
    ctx.lineWidth = r % 92 === 28 ? 1.6 : 0.8;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // 菱形网格
  ctx.save();
  ctx.globalAlpha = 0.10;
  ctx.strokeStyle = '#9fc6ff';
  ctx.lineWidth = 0.9;
  for (let i = -H; i < W + H; i += 34) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + H, H); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i - H, H); ctx.stroke();
  }
  ctx.restore();
  ctx.restore();

  // 中央印
  seal(ctx, '照见', cx, cy, 210, 'rgba(180,215,255,0.72)', false);

  // 上下小字
  ctx.save();
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(190,215,255,0.30)';
  ctx.font = `500 19px ${MONO}`;
  ctx.fillText('ZHAO JIAN · THE MIRROR DECK', cx, H - 96);
  ctx.font = `400 17px ${SANS}`;
  ctx.fillText('一相一世界', cx, 108);
  ctx.restore();

  // 外框
  ctx.save();
  ctx.strokeStyle = 'rgba(160,200,255,0.35)';
  ctx.lineWidth = 6;
  rr(ctx, 3, 3, W - 6, H - 6, 32);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1.4;
  rr(ctx, 14, 14, W - 28, H - 28, 24);
  ctx.stroke();
  ctx.restore();

  grain(ctx, W, H, 0.05, 20261203);
}

// 给 2D 预览用的小尺寸卡（HTML 列表里显示）
export function drawCardThumb(canvas, card, photo) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.save();
  ctx.scale(w / TEX_W, h / TEX_H);
  drawCardFace(ctx, card, photo);
  ctx.restore();
}
