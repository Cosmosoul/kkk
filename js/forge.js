// 卡牌锻造：照片字节 → md5 → 确定性卡牌
// 铁律：同一个文件字节，任何设备、任何时间，得到的卡完全一致（数值/替身/名字/判词全部来自 md5）

import { md5 } from './md5.js';
import { CELEBS } from './celebs.js';

export const ATTR_KEYS = ['ti', 'zhi', 'fu', 'ming', 'mao', 'yun'];
export const ATTR_NAMES = ['体', '智', '福', '名', '貌', '运'];
export const ATTR_FULL = ['体质', '智识', '福缘', '名声', '相貌', '气运'];

export const TIERS = [
  { key: '凡', en: 'N',   weight: 1000, mean: 42, spread: 16, band: [480, 700], hue: 210, foil: 0 },
  { key: '秀', en: 'R',   weight: 500,  mean: 52, spread: 16, band: [300, 480], hue: 205, foil: 0.35 },
  { key: '异', en: 'SR',  weight: 100,  mean: 62, spread: 15, band: [140, 300], hue: 275, foil: 0.62 },
  { key: '绝', en: 'SSR', weight: 10,   mean: 72, spread: 14, band: [40, 140],  hue: 40,  foil: 0.82 },
  { key: '神', en: 'UR',  weight: 1,    mean: 84, spread: 12, band: [0, 40],    hue: 320, foil: 1 },
];

// —— 由 md5 派生的确定性随机源（xorshift128，四段互不干扰）——
function rngFrom(hex, offset) {
  const w = i => parseInt(hex.substr(offset + i * 8, 8), 16) >>> 0;
  let a = w(0) || 0x9e3779b9, b = w(1) || 0x85ebca6b,
      c = w(2) || 0xc2b2ae35, d = w(3) || 0x27d4eb2f;
  return function () {
    let t = (a ^ (a << 11)) >>> 0;
    a = b; b = c; c = d;
    d = ((d ^ (d >>> 19)) ^ (t ^ (t >>> 8))) >>> 0;
    return d / 4294967296;
  };
}

function rollTier(rng) {
  const total = TIERS.reduce((s, t) => s + t.weight, 0);
  let x = rng() * total;
  for (let i = 0; i < TIERS.length; i++) {
    if ((x -= TIERS[i].weight) < 0) return i;
  }
  return 0;
}

// —— 命格：由替身的职业/类别决定主属性，用于叙事与"共鸣"标记 ——
const ROLE_RULES = [
  [/物理|化学|数学|天文|生物|医学|科学|发明|工程|博物/, 1],
  [/哲学|思想|逻辑|经济|法学|心理/, 1],
  [/皇帝|国王|女王|君主|总统|首相|总理|领袖|法老|苏丹|哈里发|可汗|独裁|执政|主席/, 3],
  [/将|军|帅|将军|元帅|统帅|司令|武士|骑士|征服/, 0],
  [/大臣|宰相|丞相|书记|部长|外交|谋士/, 1],
  [/教|佛|僧|神父|牧师|先知|圣人|修道|主教|拉比/, 2],
  [/画|雕塑|音乐|作曲|作家|诗人|小说|剧作|导演|演员|歌唱|舞|建筑|设计|书法/, 4],
  [/航海|探险|旅行|运动|飞行|竞技/, 5],
  [/商|企业|投资|金融|工业/, 5],
];
function affinityOf(celeb) {
  for (const [re, idx] of ROLE_RULES) if (re.test(celeb.r)) return idx;
  return [1, 3, 1, 0, 2, 4][celeb.c] ?? 5;
}

// —— 相名：两个字，从固定字库里按 md5 取 ——
const NAME_A = '沉霜孤寒清照流断残微远长古苍白青玄赤空明幽疏薄厚';
const NAME_B = '砚序川野舟灯弦刃尘影痕书镜雪雨风月星河山海林沙烟钟';
function makeName(rng) {
  const a = NAME_A[Math.floor(rng() * NAME_A.length)];
  const b = NAME_B[Math.floor(rng() * NAME_B.length)];
  return a + b;
}

// —— 判词：主属性一句 + 最弱项一句 ——
const VERSE_MAIN = [
  ['骨相如刀', '一身筋骨可撑天'],
  ['眼里有未拆的谜', '思虑深过井'],
  ['生来被偏爱', '命里少风霜'],
  ['名字比人先到', '未开口已满座'],
  ['皮相是天赋', '照见即惊艳'],
  ['掷骰子总朝上', '风总在背后'],
];
const VERSE_WEAK = [
  '，可惜身薄。', '，只是不肯多想。', '，却难得安宁。',
  '，无人知晓。', '，照不出光彩。', '，偏偏差一口气。',
];
const VERSE_UR = ['此相不可再照。', '千年一遇，见者当记。', '再照一次，便不是它了。', '万相之中，只此一张。'];

// —— 招式：每局比拼属性 → 招式名 ——
const MOVES = [
  ['撼', '摧山', '撑天'], ['推演', '勘破', '洞见'], ['荫庇', '余庆', '守拙'],
  ['敕令', '名动', '扬声'], ['照影', '惊鸿', '夺目'], ['转机', '逆流', '掷命'],
];
const MOVE_VERB = [1, 1, 1, 3, 2, 0, 4];

export function forgeCard(bytes) {
  const hex = md5(bytes);
  const tierRng = rngFrom(hex, 0);
  const attrRng = rngFrom(hex, 8);
  const celebRng = rngFrom(hex, 16);
  const miscRng = rngFrom(hex, 24);

  const tierIdx = rollTier(tierRng);
  const tier = TIERS[tierIdx];

  // 六维：以档位均值为中心做个体分布，再给一个主属性加成，让卡有"长相"
  const attrs = new Array(6);
  for (let i = 0; i < 6; i++) {
    const u = attrRng();
    let v = tier.mean + (u * 2 - 1) * tier.spread + (attrRng() - 0.5) * 7;
    attrs[i] = v;
  }
  const hero = Math.floor(attrRng() * 6);
  const heroBoost = 4 + attrRng() * 7;
  attrs[hero] += heroBoost;

  // 极端反差：偶尔一项特别低，让卡有故事（也是田忌赛马的空间）
  if (miscRng() < 0.34) {
    let lowest = 0;
    for (let i = 1; i < 6; i++) if (attrs[i] < attrs[lowest]) lowest = i;
    if (lowest !== hero) attrs[lowest] -= 8 + miscRng() * 14;
  }

  const values = attrs.map(v => Math.max(1, Math.min(99, Math.round(v))));

  // 替身：稀有度决定名气段，md5 在段内定点
  const [lo, hi] = tier.band;
  const poolHi = Math.min(hi, CELEBS.length);
  const celebIdx = lo + Math.floor(celebRng() * Math.max(1, poolHi - lo));
  const celeb = CELEBS[celebIdx];

  const affinity = affinityOf(celeb);
  const top = values.indexOf(Math.max(...values));
  const resonance = affinity === top;

  const name = makeName(miscRng);
  const verse = tierIdx === 4
    ? VERSE_UR[Math.floor(miscRng() * VERSE_UR.length)]
    : VERSE_MAIN[top][Math.floor(miscRng() * 2)] + VERSE_WEAK[values.indexOf(Math.min(...values))];

  const total = values.reduce((a, b) => a + b, 0);

  return {
    md5: hex,
    serial: `${hex.slice(0, 4).toUpperCase()}-${hex.slice(4, 8).toUpperCase()}`,
    tier: tierIdx,
    tierKey: tier.key,
    tierEn: tier.en,
    foil: tier.foil,
    attrs: values,
    total,
    avg: Math.round(total / 6),
    hero,
    affinity,
    resonance,
    name,
    verse,
    celeb,
    move: MOVES[affinity][Math.floor(miscRng() * 3)],
    moveVerb: MOVE_VERB[affinity],
    sex: celeb.f,
    born: celeb.b,
    died: celeb.d,
  };
}

// 年份格式化：负数为公元前
export function fmtYear(y) {
  if (y === null || y === undefined) return '—';
  return y < 0 ? `前${Math.abs(y)}` : `${y}`;
}

export function fmtLife(c) {
  return `${fmtYear(c.born)} — ${fmtYear(c.died)}`;
}

// 校验：用于对战时确认双方算出的卡一致（只比关键字段）
export function cardDigest(card) {
  return [card.md5, card.tier, card.attrs.join('.'), card.celeb.i, card.name].join('|');
}
