// 照片读取：原始字节（算 md5）+ 可绘制图像 + 用于传输的压缩副本
// 注意：md5 永远算「原始文件字节」，所以同一个文件在任何设备上都是同一张卡。

export function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('图片读取失败'));
    img.src = src;
  });
}

export function compress(img, max = 820, q = 0.74) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const s = Math.min(1, max / Math.max(iw, ih));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(iw * s));
  c.height = Math.max(1, Math.round(ih * s));
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}

export async function readPhoto(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const url = URL.createObjectURL(file);
  let img;
  try {
    img = await loadImage(url);
  } finally {
    // 图已解码，可以立刻释放
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return {
    bytes,
    img,
    send: compress(img),
    name: file.name || 'photo',
    w: img.naturalWidth,
    h: img.naturalHeight,
  };
}

// 自动化验收用：先塞一个 File 进队列，pickImage 就跳过系统选择器
// 走的仍然是真实链路（原始字节 → md5 → 压缩副本），只是不弹窗
const pickQueue = [];
export function enqueuePick(file) {
  pickQueue.push(file);
}

export function pickImage() {
  if (pickQueue.length) return Promise.resolve(pickQueue.shift());
  return new Promise(resolve => {
    const input = document.getElementById('file');
    let done = false;

    const finish = file => {
      if (done) return;
      done = true;
      input.removeEventListener('change', onChange);
      window.removeEventListener('focus', onFocus);
      resolve(file || null);
    };
    const onChange = () => {
      finish(input.files && input.files[0] ? input.files[0] : null);
    };
    // 用户点「取消」时不会触发 change，靠回到页面来兜底
    const onFocus = () => setTimeout(() => {
      if (!done) finish(input.files && input.files[0] ? input.files[0] : null);
    }, 400);

    input.addEventListener('change', onChange);
    window.addEventListener('focus', onFocus);
    input.value = '';
    input.click();
  });
}
