// WebSocket 房间客户端（配合 server.js）
// 只做三件事：开房 / 进房 / 转发。不存任何东西。

export class Net {
  constructor() {
    this.ws = null;
    this.handlers = new Map();
    this.queue = [];
    this.ready = false;
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(fn);
    return this;
  }

  emit(type, payload) {
    const set = this.handlers.get(type);
    if (set) for (const fn of set) fn(payload);
  }

  connect() {
    if (this.ready) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      let ws;
      try {
        ws = new WebSocket(`${proto}//${location.host}`);
      } catch (e) {
        reject(e);
        return;
      }
      this.ws = ws;

      const timer = setTimeout(() => reject(new Error('连接超时')), 8000);

      ws.onopen = () => {
        clearTimeout(timer);
        this.ready = true;
        for (const m of this.queue) ws.send(JSON.stringify(m));
        this.queue = [];
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        if (!this.ready) reject(new Error('无法连接服务器'));
      };
      ws.onclose = () => {
        this.ready = false;
        this.emit('closed');
      };
      ws.onmessage = e => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg && msg.t) this.emit(msg.t, msg);
      };
    });
  }

  send(obj) {
    if (this.ws && this.ready) this.ws.send(JSON.stringify(obj));
    else this.queue.push(obj);
  }

  relay(payload) { this.send({ t: 'relay', payload }); }

  close() {
    this.ready = false;
    this.queue = [];
    try { this.ws?.close(); } catch {}
    this.ws = null;
  }
}
