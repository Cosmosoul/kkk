// 二维码编码器（Byte 模式 · 纠错 L · 版本 1–40 自适应）
// 自己写而不是拉库：整个项目要能零依赖丢进静态托管，多一个 vendor 就多一个漏传的机会。
// 分块表与对齐图案位置由 ISO/IEC 18004 标准表导出（见 _qrtable.py），算法自己实现。

// [块数, 每块总码字, 每块数据码字] —— L 级
const BLOCKS = {
  1:[[1,26,19]], 2:[[1,44,34]], 3:[[1,70,55]], 4:[[1,100,80]], 5:[[1,134,108]],
  6:[[2,86,68]], 7:[[2,98,78]], 8:[[2,121,97]], 9:[[2,146,116]], 10:[[2,86,68],[2,87,69]],
  11:[[4,101,81]], 12:[[2,116,92],[2,117,93]], 13:[[4,133,107]], 14:[[3,145,115],[1,146,116]],
  15:[[5,109,87],[1,110,88]], 16:[[5,122,98],[1,123,99]], 17:[[1,135,107],[5,136,108]],
  18:[[5,150,120],[1,151,121]], 19:[[3,141,113],[4,142,114]], 20:[[3,135,107],[5,136,108]],
  21:[[4,144,116],[4,145,117]], 22:[[2,139,111],[7,140,112]], 23:[[4,151,121],[5,152,122]],
  24:[[6,147,117],[4,148,118]], 25:[[8,132,106],[4,133,107]], 26:[[10,142,114],[2,143,115]],
  27:[[8,152,122],[4,153,123]], 28:[[3,147,117],[10,148,118]], 29:[[7,146,116],[7,147,117]],
  30:[[5,145,115],[10,146,116]], 31:[[13,145,115],[3,146,116]], 32:[[17,145,115]],
  33:[[17,145,115],[1,146,116]], 34:[[13,145,115],[6,146,116]], 35:[[12,151,121],[7,152,122]],
  36:[[6,151,121],[14,152,122]], 37:[[17,152,122],[4,153,123]], 38:[[4,152,122],[18,153,123]],
  39:[[20,147,117],[4,148,118]], 40:[[19,148,118],[6,149,119]],
};

// 对齐图案中心坐标（v1 无）
const ALIGN = {
  1:[], 2:[6,18], 3:[6,22], 4:[6,26], 5:[6,30], 6:[6,34],
  7:[6,22,38], 8:[6,24,42], 9:[6,26,46], 10:[6,28,50], 11:[6,30,54], 12:[6,32,58],
  13:[6,34,62], 14:[6,26,46,66], 15:[6,26,48,70], 16:[6,26,50,74], 17:[6,30,54,78],
  18:[6,30,56,82], 19:[6,30,58,86], 20:[6,34,62,90], 21:[6,28,50,72,94],
  22:[6,26,50,74,98], 23:[6,30,54,78,102], 24:[6,28,54,80,106], 25:[6,32,58,84,110],
  26:[6,30,58,86,114], 27:[6,34,62,90,118], 28:[6,26,50,74,98,122],
  29:[6,30,54,78,102,126], 30:[6,26,52,78,104,130], 31:[6,30,56,82,108,134],
  32:[6,34,60,86,112,138], 33:[6,30,58,86,114,142], 34:[6,34,62,90,118,146],
  35:[6,30,54,78,102,126,150], 36:[6,24,50,76,102,128,154], 37:[6,28,54,80,106,132,158],
  38:[6,32,58,84,110,136,162], 39:[6,26,54,82,110,138,166], 40:[6,30,58,86,114,142,170],
};

/* ---------------- GF(256) ---------------- */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(function () {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

const gmul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

const genCache = new Map();
function genPoly(n) {
  const hit = genCache.get(n);
  if (hit) return hit;
  let g = [1];                       // 高次项在前：g[k] 是 x^(deg-k) 的系数
  for (let i = 0; i < n; i++) {
    const a = EXP[i];                // 根 α^i
    const ng = new Array(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) {
      ng[j] ^= g[j];                 // g[j] * x        → 同下标
      ng[j + 1] ^= gmul(g[j], a);    // g[j] * α^i      → 下标 +1
    }
    g = ng;
  }
  genCache.set(n, g);
  return g;
}

function rsEncode(data, ecLen) {
  const g = genPoly(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (!coef) continue;
    for (let j = 0; j < g.length; j++) res[i + j] ^= gmul(g[j], coef);
  }
  return res.subarray(data.length);
}

/* ---------------- 位流 ---------------- */

function capacity(version) {
  let n = 0;
  for (const [b, total, data] of BLOCKS[version]) n += b * data;
  return n;
}

const countBits = v => (v <= 9 ? 8 : 16);

function utf8Bytes(str) {
  return new TextEncoder().encode(str);
}

function pickVersion(byteLen) {
  for (let v = 1; v <= 40; v++) {
    const need = 4 + countBits(v) + byteLen * 8;
    if (need <= capacity(v) * 8) return v;
  }
  throw new Error('内容太长，一个二维码装不下');
}

function buildCodewords(bytes, version) {
  const cap = capacity(version);
  const bits = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };

  push(0b0100, 4);                    // byte 模式
  push(bytes.length, countBits(version));
  for (const b of bytes) push(b, 8);

  const maxBits = cap * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);

  const words = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    words.push(b);
  }
  const PAD = [0xec, 0x11];
  let k = 0;
  while (words.length < cap) words.push(PAD[k++ % 2]);
  return words;
}

function interleave(words, version) {
  const dataBlocks = [];
  const ecBlocks = [];
  let off = 0;
  for (const [n, total, dlen] of BLOCKS[version]) {
    for (let b = 0; b < n; b++) {
      const d = words.slice(off, off + dlen);
      off += dlen;
      dataBlocks.push(d);
      ecBlocks.push(rsEncode(Uint8Array.from(d), total - dlen));
    }
  }
  const out = [];
  const maxD = Math.max(...dataBlocks.map(b => b.length));
  for (let i = 0; i < maxD; i++) for (const b of dataBlocks) if (i < b.length) out.push(b[i]);
  const maxE = Math.max(...ecBlocks.map(b => b.length));
  for (let i = 0; i < maxE; i++) for (const b of ecBlocks) if (i < b.length) out.push(b[i]);
  return out;
}

/* ---------------- BCH ---------------- */

function bch(data, poly, polyBits, totalBits) {
  const shift = polyBits - 1;              // 生成多项式的次数 = 校验位数
  const top = data << shift;
  let v = top;
  for (let i = totalBits - 1; i >= shift; i--) {
    if ((v >>> i) & 1) v ^= poly << (i - shift);
  }
  return top | v;
}

const formatBits = (mask) => bch(0b01 << 3 | mask, 0b10100110111, 11, 15) ^ 0b101010000010010;
const versionBits = (v) => bch(v, 0b1111100100101, 13, 18);

/* ---------------- 矩阵 ---------------- */

function buildMatrix(version) {
  const size = version * 4 + 17;
  const mod = new Int8Array(size * size).fill(-1);   // -1 = 空，0/1 = 固定
  const fn = new Uint8Array(size * size);            // 1 = 功能模块，不参与掩码

  const set = (x, y, v) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    mod[y * size + x] = v;
    fn[y * size + x] = 1;
  };

  // 定位图案 + 分隔符
  for (const [ox, oy] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const x = ox + dx, y = oy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const inside = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
        const ring = dx === 0 || dx === 6 || dy === 0 || dy === 6;
        const core = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
        set(x, y, inside ? (ring || core ? 1 : 0) : 0);
      }
    }
  }

  // 定时图案
  for (let i = 8; i < size - 8; i++) {
    set(i, 6, i % 2 === 0 ? 1 : 0);
    set(6, i, i % 2 === 0 ? 1 : 0);
  }

  // 对齐图案
  const ap = ALIGN[version] || [];
  for (const cy of ap) {
    for (const cx of ap) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const ring = Math.max(Math.abs(dx), Math.abs(dy));
          set(cx + dx, cy + dy, ring === 1 ? 0 : 1);
        }
      }
    }
  }

  // 暗模块
  set(8, size - 8, 1);

  // 预留格式信息区
  // 副本1：(8,0..5) (8,7) (8,8) (7,8) (5..0,8)
  // 副本2：(size-1..size-8, 8) 共 8 格；(8, size-7..size-1) 只有 7 格
  //       —— 纵向千万不能留到 size-8，那一格是暗模块
  const reserveFormat = () => {
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) { set(i, 8, 0); set(8, i, 0); }
    }
    for (let i = 0; i <= 7; i++) set(size - 1 - i, 8, 0);
    for (let i = 0; i <= 6; i++) set(8, size - 1 - i, 0);
  };
  reserveFormat();

  // 版本信息（v >= 7）：18 位，bit i 放在 (行 size-11+i%3, 列 i/3) 及其镜像
  if (version >= 7) {
    const vb = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vb >>> i) & 1;
      const a = Math.floor(i / 3), b = i % 3;
      set(a, size - 11 + b, bit);      // 左下块：列 a、行 size-11+b
      set(size - 11 + b, a, bit);      // 右上块：列 size-11+b、行 a
    }
  }

  return { size, mod, fn };
}

function placeData(m, words) {
  const { size, mod, fn } = m;
  let bitIdx = 0;
  const total = words.length * 8;
  let up = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;   // 跳过定时列
    for (let vert = 0; vert < size; vert++) {
      const y = up ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (fn[y * size + x]) continue;
        let bit = 0;
        if (bitIdx < total) bit = (words[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1;
        mod[y * size + x] = bit;
        bitIdx++;
      }
    }
    up = !up;
  }
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => ((y >> 1) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function applyMask(m, maskId) {
  const { size, mod, fn } = m;
  const out = Int8Array.from(mod);
  const f = MASKS[maskId];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (fn[y * size + x]) continue;
      if (f(x, y)) out[y * size + x] ^= 1;
    }
  }
  return out;
}

function writeFormat(m, grid, maskId) {
  const { size } = m;
  const bits = formatBits(maskId);
  const at = i => (bits >>> i) & 1;

  // 副本1：bit0..5 沿列8自顶向下，绕拐角，bit9..14 沿行8向左（ISO 18004 位序）
  for (let i = 0; i <= 5; i++) grid[i * size + 8] = at(i);        // (行 i, 列 8)
  grid[7 * size + 8] = at(6);                                     // (行 7, 列 8)
  grid[8 * size + 8] = at(7);                                     // (行 8, 列 8)
  grid[8 * size + 7] = at(8);                                     // (行 8, 列 7)
  for (let i = 9; i <= 14; i++) grid[8 * size + (14 - i)] = at(i); // (行 8, 列 14-i)

  // 副本2：bit0..7 沿行8靠右，bit8..14 沿列8靠下
  for (let i = 0; i <= 7; i++) grid[8 * size + (size - 1 - i)] = at(i);
  for (let i = 8; i <= 14; i++) grid[(size - 7 + (i - 8)) * size + 8] = at(i);
}

function penalty(grid, size) {
  let score = 0;

  // 规则 1：连续同色 ≥5
  for (let i = 0; i < size; i++) {
    for (const horiz of [true, false]) {
      let run = 1;
      for (let j = 1; j < size; j++) {
        const a = horiz ? grid[i * size + j] : grid[j * size + i];
        const b = horiz ? grid[i * size + j - 1] : grid[(j - 1) * size + i];
        if (a === b) { run++; } else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
  }

  // 规则 2：2x2 同色
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const a = grid[y * size + x];
      if (a === grid[y * size + x + 1] && a === grid[(y + 1) * size + x] && a === grid[(y + 1) * size + x + 1]) score += 3;
    }
  }

  // 规则 3：类定位图案
  const P1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const P2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  const match = (get, i, p) => { for (let k = 0; k < 11; k++) if (get(i + k) !== p[k]) return false; return true; };
  for (let i = 0; i < size; i++) {
    for (let j = 0; j + 11 <= size; j++) {
      if (match(k => grid[i * size + k], j, P1) || match(k => grid[i * size + k], j, P2)) score += 40;
      if (match(k => grid[k * size + i], j, P1) || match(k => grid[k * size + i], j, P2)) score += 40;
    }
  }

  // 规则 4：暗色比例
  let dark = 0;
  for (let i = 0; i < size * size; i++) dark += grid[i];
  const pct = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;

  return score;
}

/**
 * 编码成模块矩阵。
 * @returns {{size:number, modules:Uint8Array, version:number, mask:number}}
 */
export function encodeQR(text, opts = {}) {
  const bytes = utf8Bytes(String(text));
  const version = pickVersion(bytes.length);
  const words = opts.words || interleave(buildCodewords(bytes, version), version);

  const m = buildMatrix(version);
  placeData(m, words);

  const tryList = opts.mask != null ? [opts.mask] : [0, 1, 2, 3, 4, 5, 6, 7];
  let best = null;
  for (const mask of tryList) {
    const grid = applyMask(m, mask);
    writeFormat(m, grid, mask);
    const p = penalty(grid, m.size);
    if (!best || p < best.p) best = { grid, mask, p };
  }

  const out = { size: m.size, modules: best.grid, version, mask: best.mask };
  if (opts.debug) out.debug = { mod: m.mod, fn: m.fn, words };
  return out;
}

/** 画到 canvas，返回 canvas（调用方自己插进 DOM） */
export function qrCanvas(text, { target = 640, margin = 2, dark = '#0b0f18', light = '#ffffff' } = {}) {
  const q = encodeQR(text);
  const mods = q.size + margin * 2;
  // 按目标像素取整数倍，避免画布被 CSS 缩放糊掉模块边缘
  const scale = Math.max(2, Math.round(target / mods));
  const px = mods * scale;

  const c = document.createElement('canvas');
  c.width = c.height = px;
  const ctx = c.getContext('2d');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = dark;
  for (let y = 0; y < q.size; y++) {
    for (let x = 0; x < q.size; x++) {
      if (q.modules[y * q.size + x]) {
        ctx.fillRect((x + margin) * scale, (y + margin) * scale, scale, scale);
      }
    }
  }
  c.dataset.version = q.version;
  c.dataset.modules = q.size;
  return c;
}
