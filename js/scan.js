// 扫码：优先用浏览器原生 BarcodeDetector（Android Chrome / macOS 有），
// 没有就退回 jsQR（vendor/jsqr.js，UMD 挂到 window.jsQR）。

const canNative = typeof window.BarcodeDetector !== 'undefined';

function nativeDetector() {
  try { return new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { return null; }
}

let detector = null;

/**
 * 打开摄像头持续识别，识别到就回调一次并自动收工。
 * @returns {Promise<{stop:()=>void}>}
 */
export async function startScan(video, onText, onHint) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('这个浏览器不给用摄像头');

  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });

  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play().catch(() => {});

  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  let alive = true;
  let raf = 0;

  if (canNative && !detector) detector = nativeDetector();

  const stop = () => {
    if (!alive) return;
    alive = false;
    cancelAnimationFrame(raf);
    for (const t of stream.getTracks()) t.stop();
    video.srcObject = null;
  };

  const tick = async () => {
    if (!alive) return;
    if (video.readyState >= 2 && video.videoWidth) {
      // 缩到 640 宽足够识别，省电也省 CPU
      const w = 640;
      const h = Math.round((video.videoHeight / video.videoWidth) * w);
      if (cv.width !== w) { cv.width = w; cv.height = h; }
      ctx.drawImage(video, 0, 0, w, h);

      let text = '';
      try {
        if (detector) {
          const hits = await detector.detect(cv);
          if (hits?.length) text = hits[0].rawValue || '';
        }
        if (!text && window.jsQR) {
          const img = ctx.getImageData(0, 0, w, h);
          const r = window.jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
          if (r?.data) text = r.data;
        }
      } catch {}

      if (text) {
        stop();
        onText(text);
        return;
      }
    }
    raf = requestAnimationFrame(tick);
  };

  raf = requestAnimationFrame(tick);
  onHint?.(window.jsQR || detector ? '' : '扫码组件没加载，改用粘贴吧');
  return { stop };
}

/** 从一张图片文件里解二维码（摄像头不可用时的退路） */
export async function scanFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });

    if (canNative) {
      const d = nativeDetector();
      if (d) {
        const hits = await d.detect(img);
        if (hits?.length) return hits[0].rawValue || '';
      }
    }

    if (!window.jsQR) return '';
    const cv = document.createElement('canvas');
    cv.width = img.naturalWidth;
    cv.height = img.naturalHeight;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, cv.width, cv.height);
    return window.jsQR(data.data, cv.width, cv.height)?.data || '';
  } finally {
    URL.revokeObjectURL(url);
  }
}
