// 《照见》主控：上传 → 显影 → 检视 → 开房 → 三局两胜 → 结算
// 铁律：照片不落盘、卡牌不保存、对局结束即散。

import { forgeCard, ATTR_NAMES, ATTR_FULL, fmtLife, cardDigest } from './forge.js';
import { readPhoto, loadImage, pickImage, enqueuePick } from './photo.js';
import { CardStage, TIER_CSS, TIER_GLOW_CSS } from './stage.js';
import { PackScene } from './pack.js';
import { DuelScene } from './duel.js';
import { P2P, sessionCode } from './p2p.js';
import { qrCanvas } from './qr.js';
import { startScan, scanFile } from './scan.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));

const ROUNDS = [
  { key: 'total',  label: '合力', desc: '六维相加，重者胜' },
  { key: 'single', label: '单项', desc: '取同一维，正面撞' },
  { key: 'peak',   label: '极值', desc: '最高一维，锋者胜' },
];

const S = {
  screen: 'home',
  busy: false,
  card: null,
  photo: null,
  room: null,
  role: null,
  inBattle: false,
};

const B = {
  round: 1,
  mine: null,
  theirs: null,
  score: { me: 0, op: 0 },
  history: [],
  duel: null,
  resolving: false,
  meNext: false,
  peerNext: false,
  meRematch: false,
  peerRematch: false,
};

let p2p = null;
let solo = false;
let inspectStage = null;

// 邀请码交换的临时状态
const L = {
  mode: null,      // 'host' | 'guest'
  code: '',        // 我这边要展示的那串码
  offer: '',       // 房主的 offer（客人留着算编号）
  answer: '',      // 客人的 answer
  scan: null,      // 扫码控制器
  timer: 0,
};

/* ============================ 基础 ============================ */

function go(name) {
  for (const el of $$('.screen')) el.classList.toggle('on', el.dataset.screen === name);
  S.screen = name;
}

let toastTimer = 0;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2200);
}

function applyTier(tier) {
  document.documentElement.style.setProperty('--tier', TIER_CSS[tier]);
  document.documentElement.style.setProperty('--tier-glow', TIER_GLOW_CSS[tier]);
}

function fmtPts(v) {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/* ============================ 显影 / 检视 ============================ */

async function startForge() {
  if (S.busy) return;
  const file = await pickImage();
  if (!file) return;
  S.busy = true;

  let ph;
  try {
    ph = await readPhoto(file);
  } catch {
    toast('这张图读不出来');
    return;
  }

  const card = forgeCard(ph.bytes);
  S.card = card;
  S.photo = ph;

  go('forge');
  $('#forge-phase').textContent = '封 缄';
  $('#forge-hint').textContent = '轻触撕开';
  await sleep(60);

  const pack = new PackScene($('#forge-stage'));
  S.pack = pack;
  pack.onPhase = p => {
    if (p === 'sealed') {
      $('#forge-phase').textContent = '封 缄';
      $('#forge-hint').textContent = '轻触撕开';
    } else if (p === 'tearing') {
      $('#forge-phase').textContent = '显 影';
      $('#forge-hint').textContent = '';
    } else {
      $('#forge-phase').textContent = '';
      $('#forge-hint').textContent = '';
    }
  };

  try {
    await pack.play(card, ph.img);
  } finally {
    pack.dispose();
    S.pack = null;
    S.busy = false;
  }
  await openInspect(card, ph.img);
}

async function openInspect(card, img) {
  go('inspect');
  applyTier(card.tier);
  fillSheet(card);
  await sleep(50);

  inspectStage?.dispose();
  inspectStage = null;
  inspectStage = new CardStage($('#inspect-stage'));
  inspectStage.setCard(card, img, 'main');
}

function fillSheet(card) {
  $('#i-name').textContent = card.name;
  $('#i-tier').textContent = `${card.tierEn} · ${card.tierKey}`;
  $('#i-serial').textContent = card.serial;
  $('#i-total').textContent = card.total;
  $('#inspect-tier').textContent = card.tierEn;
  $('#i-seal').textContent = card.celeb.z.slice(0, 1);
  $('#i-celeb').textContent = card.celeb.z;
  $('#i-life').textContent = `${fmtLife(card.celeb)} · ${card.celeb.r}`;
  $('#i-move').textContent = card.move;
  $('#i-verse').textContent = `「${card.verse}」`;

  const top = Math.max(...card.attrs);
  $('#i-attrs').innerHTML = card.attrs.map((v, i) => `
    <div class="attr${v === top ? ' top' : ''}">
      <span class="k">${ATTR_NAMES[i]}</span>
      <span class="bar"><i style="width:${v}%"></i></span>
      <span class="v">${v}</span>
    </div>`).join('');
}

/* ============================ 直连（真 P2P） ============================ */
// 没有任何服务器参与：房主出一串 offer，对面扫/粘之后回一串 answer，
// 通道一通就直接开打。静态托管（GitHub Pages）也照样能玩。

function newPeer() {
  p2p?.close();
  p2p = new P2P();
  p2p.onmessage = m => onRelay(m);
  p2p.onopen = () => {
    clearTimeout(L.timer);
    hideScan();
    startBattle();
  };
  p2p.onclose = () => {
    if (!S.inBattle) return;
    S.inBattle = false;
    toast('直连断了');
    cleanupBattle();
    go('home');
  };
  return p2p;
}

function setLinkUI({ title, kicker, tip, qr = true, copy = true, scan = true, paste = true }) {
  $('#link-title').textContent = title;
  $('#link-k').textContent = kicker;
  if (tip) $('#link-tip').textContent = tip;
  $('#qr-wrap').hidden = !qr;
  $('#link-ghost').hidden = qr;
  $('#btn-copy').hidden = !copy;
  $('#btn-scan').hidden = !scan;
  $('#link-acts').hidden = !copy && !scan;
  $('#paste-row').hidden = !paste;
}

/** 加入方第一步：先拿到对面的邀请码（扫码或粘贴），此时还没出二维码 */
function guestEntry() {
  solo = false;
  L.mode = 'guest';
  L.offer = '';
  L.code = '';
  L.answer = '';
  L.err = '';
  go('link');
  setLinkUI({
    title: '加 入',
    kicker: '扫对面的邀请码',
    tip: '对面先点「我来开局」。他屏幕上那串码，扫一下，或者让他发给你粘上。',
    qr: false, copy: false, scan: true, paste: true,
  });
}

function showQR(code) {
  const box = $('#qr-box');
  box.innerHTML = '';
  // .qr-wrap 宽度是 min(76vw, 292px)，减去 12px×2 内边距就是画布的 CSS 宽度。
  // 按 CSS 宽度 × 像素比取整数倍，画布和设备像素基本 1:1，模块边缘才不会糊。
  const cssW = Math.max(160, Math.min(window.innerWidth * 0.76, 292) - 24);
  const target = cssW * (window.devicePixelRatio || 1);
  const cv = qrCanvas(code, { target });
  cv.style.width = '100%';
  cv.style.height = 'auto';
  cv.style.imageRendering = 'pixelated';
  box.appendChild(cv);
  $('#qr-fade').hidden = true;
}

function waitScreen(session) {
  showCode(session);
  $('#wait-txt').textContent = '正在打通直连';
  go('wait');
}

/** 房主：出 offer，等对面回 answer */
async function hostGame() {
  solo = false;
  L.mode = 'host';
  L.offer = '';
  L.code = '';
  L.answer = '';
  L.err = '';
  go('link');
  setLinkUI({
    title: '邀 请',
    kicker: '让对面扫这张码',
    tip: '对面扫完会回一张应答码，你再扫回来就连上了。',
  });
  $('#link-session').textContent = '';
  $('#qr-box').innerHTML = '';
  $('#qr-fade').hidden = false;

  const p = newPeer();
  try {
    L.offer = await p.host();
  } catch (e) {
    toast(e.message || '邀请码没生成出来');
    go('lobby');
    return;
  }
  L.code = L.offer;
  showQR(L.offer);
  $('#link-session').textContent = sessionCode(L.offer);
}

/** 客人：拿 offer 算 answer */
async function guestGame(offerCode) {
  solo = false;
  L.mode = 'guest';
  L.offer = offerCode.trim();
  L.code = '';
  L.answer = '';
  go('link');
  setLinkUI({
    title: '应 答',
    kicker: '把这张码给房主扫',
    tip: '房主扫完，两边就直连上了。',
    qr: true, copy: true, scan: false, paste: false,
  });
  $('#link-session').textContent = sessionCode(L.offer);
  $('#qr-box').innerHTML = '';
  $('#qr-fade').hidden = false;

  const p = newPeer();
  try {
    L.answer = await p.guest(L.offer);
  } catch (e) {
    toast('这串码对不上');
    go('lobby');
    return;
  }
  L.code = L.answer;
  showQR(L.answer);
}

/** 房主：收回 answer */
async function takeAnswer(answerCode) {
  if (!p2p || L.mode !== 'host') return;
  try {
    await p2p.accept(answerCode.trim());
  } catch (e) {
    L.err = e?.message || String(e);
    toast('应答码对不上');
    return;
  }
  waitScreen(sessionCode(L.offer));
  // 通道正常几秒内就通；超时给个提示，别让人干等
  clearTimeout(L.timer);
  L.timer = setTimeout(() => {
    if (S.screen === 'wait') $('#wait-txt').textContent = '还没通，可能网络挡了 UDP';
  }, 9000);
}

function netRelay(p) {
  if (solo) { fakePeer(p); return; }
  p2p?.send(p);
}

function cleanupBattle() {
  B.duel?.dispose();
  B.duel = null;
  B.mine = null;
  B.theirs = null;
  B.resolving = false;
}

function showCode(code) {
  const box = $('#code-big');
  [...code].forEach((ch, i) => { box.children[i].textContent = ch; });
}

/* ---------------- 扫码 ---------------- */

async function openScan() {
  const layer = $('#scan');
  const video = $('#scan-video');
  layer.hidden = false;
  $('#scan-tip').textContent = '把对面的二维码放进框里';

  try {
    L.scan = await startScan(video, text => {
      hideScan();
      onScanned(text);
    }, hint => { if (hint) $('#scan-tip').textContent = hint; });
  } catch {
    $('#scan-tip').textContent = '摄像头打不开——用「从相册选」，或者直接粘贴';
  }
}

function hideScan() {
  L.scan?.stop();
  L.scan = null;
  $('#scan').hidden = true;
}

function onScanned(text) {
  const t = String(text || '').trim();
  if (!t) return;
  if (L.mode === 'host') takeAnswer(t);
  else guestGame(t);
}

/* ============================ 对战流程 ============================ */

async function startBattle() {
  S.inBattle = true;
  go('round');
  await sleep(60);

  B.duel?.dispose();
  B.duel = new DuelScene($('#duel-stage'));
  window.__duel = B.duel;

  B.round = 1;
  B.score = { me: 0, op: 0 };
  B.history = [];
  B.meRematch = false;
  B.peerRematch = false;
  setupRound();
}

function setupRound() {
  B.mine = null;
  B.theirs = null;
  B.resolving = false;
  B.meNext = false;
  B.peerNext = false;

  $('#r-round').textContent = ['第一局', '第二局', '第三局'][B.round - 1];
  $('#r-rule').textContent = ROUNDS[B.round - 1].label;
  renderScore();

  $('#v-res').className = 'vres';
  $('#btn-next').disabled = false;
  $('#btn-next').textContent = B.round >= 3 ? '看结果' : '下一局';
  $('#btn-pick').disabled = false;

  B.duel?.clear();
  setCap('me', null);
  setCap('op', null);
  showPB('pick');
}

function showPB(name) {
  for (const el of $$('.pb')) el.classList.toggle('on', el.id === 'pb-' + name);
}

// 卡脚下的身份条：谁出了什么牌，一眼看清
function setCap(side, card) {
  const el = $(side === 'me' ? '#cap-me' : '#cap-op');
  const b = el.querySelector('b');
  $('#duel-stage').classList.toggle(side === 'me' ? 'has-me' : 'has-op', !!card);
  if (!card) {
    b.textContent = '待出牌';
    b.style.color = '';
    el.classList.remove('ready');
    return;
  }
  b.textContent = `${card.tierEn} · ${card.name}`;
  b.style.color = TIER_GLOW_CSS[card.tier];
  el.classList.add('ready');
}

function renderScore() {
  $('#r-me').textContent = fmtPts(B.score.me);
  $('#r-op').textContent = fmtPts(B.score.op);
}

async function onPick() {
  if (B.mine) return;
  const file = await pickImage();
  if (!file) return;

  let ph;
  try {
    ph = await readPhoto(file);
  } catch {
    toast('这张图读不出来');
    return;
  }

  const card = forgeCard(ph.bytes);
  B.mine = { card, img: ph.img };
  applyTier(card.tier);

  B.duel?.setSide('a', card, ph.img);
  setCap('me', card);
  netRelay({ k: 'play', round: B.round, card, photo: ph.send, digest: cardDigest(card) });
  showPB('wait');
  maybeResolve();
}

async function onRelay(p) {
  if (!p || !p.k) return;

  if (p.k === 'play') {
    if (p.round !== B.round) return;
    B.theirs = p;
    let img = p.img || null;
    if (!img) {
      try { img = await loadImage(p.photo); } catch {}
    }
    B.theirs.img = img;
    B.duel?.setSide('b', p.card, img);
    setCap('op', p.card);
    maybeResolve();
    return;
  }

  if (p.k === 'next') {
    B.peerNext = true;
    if (B.meNext) advance();
    else if ($('#pb-verdict').classList.contains('on') && !$('#btn-next').disabled) {
      $('#btn-next').textContent = '对面已就位';
    }
    return;
  }

  if (p.k === 'rematch') {
    B.peerRematch = true;
    if (B.meRematch) doRematch();
    else if (S.screen === 'result') toast('对面想再来一局');
  }
}

function maybeResolve() {
  if (!B.mine || !B.theirs || B.resolving) return;
  resolveRound();
}

function attrIndex(m1, m2, round) {
  let s = (round * 7 + 11) >>> 0;
  for (let i = 0; i < 32; i++) {
    s = (Math.imul(s, 31) + m1.charCodeAt(i) + m2.charCodeAt(i)) >>> 0;
  }
  return s % 6;
}

function cmp(x, y) {
  return { x, y, win: x > y ? 'a' : y > x ? 'b' : 'draw' };
}

function judge(rule, a, b) {
  if (rule.key === 'total') return cmp(a.total, b.total);
  if (rule.key === 'peak') return cmp(Math.max(...a.attrs), Math.max(...b.attrs));
  const idx = attrIndex(a.md5, b.md5, B.round);
  return { ...cmp(a.attrs[idx], b.attrs[idx]), idx };
}

async function resolveRound() {
  B.resolving = true;
  const rule = ROUNDS[B.round - 1];
  const res = judge(rule, B.mine.card, B.theirs.card);

  await B.duel?.reveal();
  await sleep(200);

  const label = rule.key === 'single' ? `${rule.label} · ${ATTR_FULL[res.idx]}` : rule.label;
  $('#v-rule').textContent = `本局比法 · ${label}`;
  $('#v-me').textContent = res.x;
  $('#v-op').textContent = res.y;
  $('#v-me').parentElement.classList.toggle('win', res.win === 'a');
  $('#v-op').parentElement.classList.toggle('win', res.win === 'b');
  showPB('verdict');

  await sleep(560);
  await B.duel?.clash(res.win);
  await sleep(160);

  const pts = res.win === 'a' ? [1, 0] : res.win === 'b' ? [0, 1] : [0.5, 0.5];
  B.score.me += pts[0];
  B.score.op += pts[1];
  B.history.push({ rule: label, x: res.x, y: res.y, win: res.win });
  renderScore();

  const vres = $('#v-res');
  vres.textContent = res.win === 'a' ? '本 局 · 胜' : res.win === 'b' ? '本 局 · 负' : '本 局 · 平';
  vres.className = 'vres on ' + (res.win === 'a' ? 'win' : res.win === 'b' ? 'lose' : 'draw');
  $('#btn-next').disabled = false;

  B.resolving = false;
  if (B.meNext && B.peerNext) advance();
}

function advance() {
  if (!B.meNext || !B.peerNext) return;
  if (B.round >= 3) { finishMatch(); return; }
  B.round++;
  setupRound();
}

function finishMatch() {
  S.inBattle = false;
  B.duel?.dispose();
  B.duel = null;

  const me = B.score.me, op = B.score.op;
  const kind = me > op ? 'win' : me < op ? 'lose' : 'draw';
  const seal = $('#res-seal');
  seal.className = 'res-seal ' + kind;
  seal.textContent = kind === 'win' ? '胜' : kind === 'lose' ? '负' : '平';
  $('#res-me').textContent = fmtPts(me);
  $('#res-op').textContent = fmtPts(op);

  $('#res-rounds').innerHTML = B.history.map((h, i) => `
    <li>
      <span class="rn">第${'一二三'[i]}局</span>
      <span>${h.rule}</span>
      <span class="rv">${h.x} : ${h.y}</span>
      <span class="rw ${h.win === 'a' ? 'w' : h.win === 'b' ? 'l' : 'd'}">${h.win === 'a' ? '胜' : h.win === 'b' ? '负' : '平'}</span>
    </li>`).join('');

  go('result');
}

async function doRematch() {
  B.meRematch = false;
  B.peerRematch = false;
  const btn = $('#btn-rematch');
  btn.disabled = false;
  btn.textContent = '再来一局';

  S.inBattle = true;
  go('round');
  await sleep(60);

  B.duel?.dispose();
  B.duel = new DuelScene($('#duel-stage'));

  B.round = 1;
  B.score = { me: 0, op: 0 };
  B.history = [];
  setupRound();
}

/* ============================ 单人试演（假的对面） ============================ */

function fakePhotoDataURL() {
  const w = 480, h = 600;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  const hue = Math.floor(Math.random() * 360);

  const g = x.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, `hsl(${hue},34%,34%)`);
  g.addColorStop(1, `hsl(${(hue + 60) % 360},30%,11%)`);
  x.fillStyle = g;
  x.fillRect(0, 0, w, h);

  for (let i = 0; i < 24; i++) {
    x.fillStyle = `hsla(${(hue + i * 13) % 360},55%,62%,${0.025 + Math.random() * 0.05})`;
    x.beginPath();
    x.ellipse(Math.random() * w, Math.random() * h, 30 + Math.random() * 120, 30 + Math.random() * 120, Math.random() * 3, 0, 7);
    x.fill();
  }

  x.fillStyle = 'rgba(8,10,16,0.5)';
  x.beginPath(); x.ellipse(w * 0.5, h * 0.42, w * 0.14, h * 0.15, 0, 0, 7); x.fill();
  x.beginPath(); x.ellipse(w * 0.5, h * 1.02, w * 0.30, h * 0.34, 0, 0, 7); x.fill();

  return c.toDataURL('image/jpeg', 0.78);
}

async function fakePeer(p) {
  if (p.k === 'play') {
    await sleep(650 + Math.random() * 650);
    const photo = fakePhotoDataURL();
    const card = forgeCard(new TextEncoder().encode(photo));
    let img = null;
    try { img = await loadImage(photo); } catch {}
    onRelay({ k: 'play', round: p.round, card, photo, digest: cardDigest(card), img });
  } else if (p.k === 'next') {
    await sleep(420 + Math.random() * 520);
    onRelay({ k: 'next', n: p.n });
  } else if (p.k === 'rematch') {
    await sleep(600);
    onRelay({ k: 'rematch' });
  }
}

/* ============================ 绑定 ============================ */

$('#btn-forge').addEventListener('click', startForge);
$('#btn-duel').addEventListener('click', () => go('lobby'));
$('#inspect-back').addEventListener('click', () => {
  inspectStage?.dispose();
  inspectStage = null;
  go('home');
});
$('#btn-again').addEventListener('click', startForge);
$('#btn-home').addEventListener('click', () => {
  inspectStage?.dispose();
  inspectStage = null;
  go('home');
});

$('#lobby-back').addEventListener('click', () => go('home'));

$('#btn-host').addEventListener('click', hostGame);

// 「扫码加入」先开摄像头；打不开就用相册或粘贴
$('#btn-guest').addEventListener('click', guestEntry);

$('#link-back').addEventListener('click', () => {
  hideScan();
  clearTimeout(L.timer);
  p2p?.close();
  p2p = null;
  L.mode = null;
  L.code = '';
  L.offer = '';
  L.answer = '';
  go('lobby');
});

$('#btn-copy').addEventListener('click', async () => {
  const code = L.code;
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    toast('已复制，发给对面就行');
  } catch {
    // 没有剪贴板权限就把码摊开，让人手动选
    $('#paste-in').value = code;
    $('#paste-in').select();
    toast('已填进输入框，长按复制');
  }
});

$('#btn-scan').addEventListener('click', openScan);

$('#btn-paste').addEventListener('click', () => {
  const v = ($('#paste-in').value || '').trim();
  if (!v) return toast('先把对面那串码粘进来');
  onScanned(v);
});

$('#paste-in').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('#btn-paste').click();
});

$('#scan-cancel').addEventListener('click', hideScan);

$('#scan-file').addEventListener('change', async e => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  $('#scan-tip').textContent = '正在识别…';
  const text = await scanFile(f).catch(() => '');
  if (!text) {
    $('#scan-tip').textContent = '这张图里没找到二维码，再试一张';
    return;
  }
  hideScan();
  onScanned(text);
});

$('#btn-solo').addEventListener('click', () => {
  solo = true;
  S.room = 'SOLO';
  startBattle();
});

$('#wait-cancel').addEventListener('click', () => {
  clearTimeout(L.timer);
  p2p?.close();
  p2p = null;
  L.mode = null;
  go('home');
});

$('#btn-pick').addEventListener('click', onPick);

$('#btn-next').addEventListener('click', () => {
  B.meNext = true;
  $('#btn-next').disabled = true;
  $('#btn-next').textContent = '等对面…';
  netRelay({ k: 'next', n: B.round });
  if (B.peerNext) advance();
});

$('#btn-rematch').addEventListener('click', () => {
  B.meRematch = true;
  const btn = $('#btn-rematch');
  btn.disabled = true;
  btn.textContent = '等对面…';
  netRelay({ k: 'rematch' });
  if (B.peerRematch) doRematch();
});

$('#btn-result-home').addEventListener('click', () => {
  p2p?.close();
  p2p = null;
  solo = false;
  S.room = null;
  S.inBattle = false;
  B.meRematch = false;
  B.peerRematch = false;
  go('home');
});

/* ============================ 测试入口 ============================ */

go('home');

const qs = new URLSearchParams(location.search);
const testMode = qs.get('test');

/* ============================ 端到端验收钩子 ============================ */
// 只在 ?e2e=1 时挂出来，正常游玩不暴露任何东西

if (qs.get('e2e')) {
  let pumpTimer = 0;

  const makePhoto = seed => new Promise(resolve => {
    const c = document.createElement('canvas');
    c.width = 600; c.height = 800;
    const x = c.getContext('2d');
    let s = (seed * 2654435761) >>> 0 || 12345;
    const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;

    const hue = Math.floor(rnd() * 360);
    const g = x.createLinearGradient(0, 0, 600, 800);
    g.addColorStop(0, `hsl(${hue},40%,38%)`);
    g.addColorStop(1, `hsl(${(hue + 70) % 360},34%,12%)`);
    x.fillStyle = g;
    x.fillRect(0, 0, 600, 800);
    for (let i = 0; i < 18; i++) {
      x.fillStyle = `hsla(${(hue + i * 17) % 360},60%,64%,${0.05 + rnd() * 0.08})`;
      x.beginPath();
      x.ellipse(rnd() * 600, rnd() * 800, 40 + rnd() * 140, 40 + rnd() * 140, rnd() * 3, 0, 7);
      x.fill();
    }
    x.fillStyle = 'rgba(6,8,14,0.55)';
    x.beginPath(); x.ellipse(300, 330, 84, 96, 0, 0, 7); x.fill();
    x.beginPath(); x.ellipse(300, 820, 180, 270, 0, 0, 7); x.fill();

    c.toBlob(b => resolve(new File([b], `e2e-${seed}.jpg`, { type: 'image/jpeg' })), 'image/jpeg', 0.92);
  });

  window.__zj = {
    screen: () => S.screen,
    code: () => [...$('#code-big').children].map(e => e.textContent).join(''),
    // 直连握手：不走摄像头，直接拿码 / 喂码，等价于扫码那一步
    offer: () => L.offer,
    answer: () => L.answer,
    err: () => L.err,
    raw: () => p2p?.pc?.localDescription?.sdp || '',
    ice: () => p2p?.pc ? {
      conn: p2p.pc.connectionState,
      ice: p2p.pc.iceConnectionState,
      gather: p2p.pc.iceGatheringState,
      dc: p2p.dc ? p2p.dc.readyState : 'none',
    } : null,
    linkCode: () => L.code,
    session: () => sessionCode(L.offer || ''),
    connected: () => !!p2p?.open,
    guest: code => guestGame(code),
    accept: code => takeAnswer(code),
    host: () => hostGame(),
    round: () => B.round,
    score: () => ({ me: B.score.me, op: B.score.op }),
    mine: () => B.mine && { digest: cardDigest(B.mine.card), total: B.mine.card.total, tier: B.mine.card.tierEn, name: B.mine.card.name },
    theirs: () => B.theirs && { digest: cardDigest(B.theirs.card), total: B.theirs.card.total, tier: B.theirs.card.tierEn },
    verdict: () => ({
      on: $('#v-res').classList.contains('on'),
      text: $('#v-res').textContent.trim(),
      me: $('#v-me').textContent,
      op: $('#v-op').textContent,
    }),
    nextReady: () => !$('#btn-next').disabled,
    result: () => ({
      me: $('#res-me').textContent,
      op: $('#res-op').textContent,
      seal: $('#res-seal').textContent,
      rows: $$('#res-rounds li').length,
    }),
    ls: () => localStorage.length,
    enqueue: async seed => { enqueuePick(await makePhoto(seed)); return seed; },
    // 同一份字节分别喂给两端，验证「同图必同卡」
    makeB64: async seed => {
      const f = await makePhoto(seed);
      const buf = new Uint8Array(await f.arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
      return btoa(s);
    },
    enqueueB64: (b64, name) => {
      const bin = atob(b64);
      const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      enqueuePick(new File([u], name || 'photo.jpg', { type: 'image/jpeg' }));
      return u.length;
    },
    // 无头环境 rAF 被降频（dt 上限 0.05），靠这个把补间推完
    pump: (on = true) => {
      clearInterval(pumpTimer);
      if (on) pumpTimer = setInterval(() => {
        (window.__duel || S.pack)?.st.fastForward(0.12);
      }, 30);
    },
  };
}

if (testMode) {
  const tier = Number(qs.get('tier') ?? 4);
  (async () => {
    if (testMode === 'lobby') { go('lobby'); return; }
    if (testMode === 'wait') { showCode('4821'); go('wait'); return; }

    if (testMode === 'solo') { solo = true; startBattle(); return; }

    if (testMode === 'pack') {
      const buf = new Uint8Array(32);
      let card = null;
      for (let i = 0; i < 500000 && !card; i++) {
        crypto.getRandomValues(buf);
        const c = forgeCard(buf.slice());
        if (c.tier === tier) card = c;
      }
      const url = fakePhotoDataURL();
      const img = await loadImage(url);
      go('forge');
      await sleep(60);

      const auto = Number(qs.get('auto') ?? 200);
      const ff = Number(qs.get('ff') ?? 0);
      const pack = new PackScene($('#forge-stage'));
      window.__pack = pack;
      pack.onPhase = p => {
        $('#forge-phase').textContent = p === 'sealed' ? '封 缄' : p === 'tearing' ? '显 影' : '';
        $('#forge-hint').textContent = p === 'sealed' ? '轻触撕开' : '';
      };
      pack.play(card, img, auto);

      if (ff > 0) {
        await sleep(auto + 120);
        pack.st.fastForward(ff);
      } else {
        for (let i = 0; i < 60; i++) {
          await sleep(110);
          pack.st.fastForward(0.9);
        }
      }
      return;
    }

    if (testMode === 'duel' || testMode === 'result') {
      solo = true;
      await startBattle();

      const myUrl = fakePhotoDataURL();
      const myImg = await loadImage(myUrl);
      const myCard = forgeCard(new TextEncoder().encode(myUrl));
      B.mine = { card: myCard, img: myImg };
      B.duel.setSide('a', myCard, myImg);

      const opUrl = fakePhotoDataURL();
      const opImg = await loadImage(opUrl);
      const opCard = forgeCard(new TextEncoder().encode(opUrl));
      B.theirs = { card: opCard, img: opImg };
      B.duel.setSide('b', opCard, opImg);

      if (testMode === 'result') {
        B.score = { me: 2, op: 1 };
        B.history = [
          { rule: '合力', x: myCard.total, y: opCard.total, win: 'a' },
          { rule: '单项 · 智识', x: myCard.attrs[1], y: opCard.attrs[1], win: 'b' },
          { rule: '极值', x: Math.max(...myCard.attrs), y: Math.max(...opCard.attrs), win: 'a' },
        ];
        finishMatch();
      } else {
        maybeResolve();
        // 无头环境 rAF 帧极少，这里手动把补间推完，便于截图验证
        for (let i = 0; i < 30; i++) {
          await sleep(80);
          B.duel?.st.fastForward(1.6);
        }
      }
      return;
    }

    // inspect
    const buf = new Uint8Array(32);
    let card = null;
    for (let i = 0; i < 500000 && !card; i++) {
      crypto.getRandomValues(buf);
      const c = forgeCard(buf.slice());
      if (c.tier === tier) card = c;
    }
    const url = fakePhotoDataURL();
    const img = await loadImage(url);
    openInspect(card, img);
  })();
}
