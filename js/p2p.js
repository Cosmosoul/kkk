// 真 P2P：WebRTC 数据通道直连，不经过任何中继服务器。
//
// 静态托管（GitHub Pages）没有后端，所以信令只能离线交换：
//   房主生成 offer → 二维码 / 复制文本 → 对面扫或粘 → 回一个 answer → 房主扫回来 → 通道打通。
//
// STUN 只用来问「我公网长什么样」，它不转发任何游戏数据，所以不算中继。
// 如果 STUN 也不可达，两端在同一局域网里仍能靠 host 候选直连。

const ICE = [
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.chat.bilibili.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];

const RTC_CFG = {
  iceServers: ICE,
  bundlePolicy: 'max-bundle',
};

const VER = '1';

/* ---------------- SDP 压缩 / 还原 ---------------- */

// 只留真正影响连通性的字段，其余骨架在接收端重建。
// 一条 datachannel 的 offer 原始约 1.4KB，压完通常 250~420 字符，二维码才扫得动。
export function packDesc(desc) {
  const sdp = String(desc.sdp || '');
  const grab = re => {
    const m = sdp.match(re);
    return m ? m[1] : '';
  };

  const ufrag = grab(/a=ice-ufrag:(\S+)/);
  const pwd = grab(/a=ice-pwd:(\S+)/);
  const fp = grab(/a=fingerprint:sha-256 (\S+)/).replace(/:/g, '').toLowerCase();
  const setup = grab(/a=setup:(\S+)/) || 'actpass';

  if (!ufrag || !pwd || !fp) throw new Error('SDP 里缺少 ICE 凭据');

  // candidate:<foundation> <component> <transport> <priority> <ip> <port> typ <type> [...]
  // 只要 UDP：数据通道用不上 TCP 候选，留着还得多带 tcptype 字段，白白把码撑长。
  const cands = [];
  for (const m of sdp.matchAll(/^a=(candidate:.*)$/gm)) {
    const t = m[1].split(/\s+/);
    if (t.length < 8) continue;
    const f = t[0].replace(/^candidate:/, '');
    const [comp, proto, prio, ip, port] = t.slice(1, 6);
    if (proto !== 'udp') continue;
    const typ = t[t.indexOf('typ') + 1];
    if (!typ) continue;
    cands.push({ typ, s: `${f},${comp},${proto},${prio},${ip},${port},${typ}` });
  }

  // 候选太多会把二维码撑到扫不动。公网地址优先，最多留 6 个。
  const rank = { srflx: 0, relay: 1, prflx: 2, host: 3 };
  cands.sort((a, b) => (rank[a.typ] ?? 9) - (rank[b.typ] ?? 9));

  return [VER, ufrag, pwd, fp, setup, ...cands.slice(0, 6).map(c => c.s)].join('~');
}

function candLine(s) {
  const [f, comp, proto, prio, ip, port, typ] = s.split(',');
  return `a=candidate:${f} ${comp} ${proto} ${prio} ${ip} ${port} typ ${typ}`;
}

export function unpackDesc(code, type) {
  const parts = String(code).trim().replace(/\s+/g, '').split('~');
  if (parts[0] !== VER) throw new Error('这段码的版本对不上');
  const [, ufrag, pwd, fp, setup, ...cands] = parts;
  if (!ufrag || !pwd || !fp || fp.length !== 64) throw new Error('这段码不完整');

  const fpColon = (fp.match(/.{2}/g) || []).join(':').toUpperCase();

  const lines = [
    'v=0',
    'o=- 0 0 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    'a=ice-ufrag:' + ufrag,
    'a=ice-pwd:' + pwd,
    'a=ice-options:trickle',
    'a=fingerprint:sha-256 ' + fpColon,
    'a=setup:' + setup,
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    ...cands.filter(Boolean).map(candLine),
    'a=end-of-candidates',
    '',
  ];
  return { type, sdp: lines.join('\r\n') };
}

/** 从邀请码里取一个四位对局编号：两边算出来必然一样，用来肉眼核对是不是同一个局 */
export function sessionCode(code) {
  const fp = String(code).split('~')[3] || '';
  let h = 0x811c9dc5;
  for (let i = 0; i < fp.length; i++) {
    h = (Math.imul(h ^ fp.charCodeAt(i), 0x01000193)) >>> 0;
  }
  return String(h % 10000).padStart(4, '0');
}

/* ---------------- 候选收集 ---------------- */

// 等到「有一个能跨网用的候选」再多等一小会儿（让 host 候选也一起进去），
// 或者收集完成就停。总预算 8 秒，超时就把手上有的打包走。
function waitIce(pc, ms = 8000) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();

  return new Promise(resolve => {
    let done = false;
    let settle = 0;
    let cap = 0;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(settle);
      clearTimeout(cap);
      pc.removeEventListener('icegatheringstatechange', onState);
      pc.removeEventListener('icecandidate', onCand);
      resolve();
    };

    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };

    const onCand = e => {
      if (!e.candidate) { finish(); return; }         // null 候选 = 收集结束
      const t = e.candidate.type;
      if ((t === 'srflx' || t === 'relay') && !settle) {
        settle = setTimeout(finish, 400);             // 公网地址到手，稍等一下收尾
      }
    };

    pc.addEventListener('icegatheringstatechange', onState);
    pc.addEventListener('icecandidate', onCand);
    cap = setTimeout(finish, ms);
  });
}

/* ---------------- 连接 ---------------- */

export class P2P {
  constructor() {
    this.pc = null;
    this.dc = null;
    this.open = false;
    this.onmessage = null;
    this.onopen = null;
    this.onclose = null;
    this._closed = false;
  }

  _newPC() {
    const pc = new RTCPeerConnection(RTC_CFG);
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'failed' || s === 'closed') this.close();
      else if (s === 'disconnected') {
        // 抖动先等一会儿，真的没回来再断
        setTimeout(() => {
          if (pc.connectionState === 'disconnected') this.close();
        }, 6000);
      }
    };
    return pc;
  }

  _bindDC(dc) {
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.onopen = () => {
      this.open = true;
      this.onopen?.();
    };
    dc.onmessage = e => {
      let msg = e.data;
      if (typeof msg === 'string') {
        try { msg = JSON.parse(msg); } catch { return; }
      }
      this.onmessage?.(msg);
    };
    dc.onclose = () => this.close();
  }

  /** 房主：出 offer */
  async host() {
    this.pc = this._newPC();
    this._bindDC(this.pc.createDataChannel('zj', { ordered: true }));
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await waitIce(this.pc);
    return packDesc(this.pc.localDescription);
  }

  /** 客人：拿 offer 出 answer */
  async guest(offerCode) {
    this.pc = this._newPC();
    this.pc.ondatachannel = e => this._bindDC(e.channel);
    await this.pc.setRemoteDescription(unpackDesc(offerCode, 'offer'));
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    await waitIce(this.pc);
    return packDesc(this.pc.localDescription);
  }

  /** 房主：收回 answer */
  async accept(answerCode) {
    if (!this.pc) throw new Error('还没出邀请码');
    if (this.pc.remoteDescription) return;
    await this.pc.setRemoteDescription(unpackDesc(answerCode, 'answer'));
  }

  send(payload) {
    if (!this.open || !this.dc) return false;
    try {
      this.dc.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  close() {
    if (this._closed) return;
    this._closed = true;
    this.open = false;
    try { this.dc?.close(); } catch {}
    try { this.pc?.close(); } catch {}
    this.dc = null;
    this.pc = null;
    this.onclose?.();
  }
}
