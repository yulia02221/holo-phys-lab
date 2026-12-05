// ============================================================================
// 程序化贴图：全部在运行时用 Canvas 生成，保证离线可用、零外部资源
// ============================================================================
import * as THREE from 'three';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function canvasTexture(c, { repeat = null, srgb = false, aniso = 16, wrap = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  return t;
}

/** 由高度图（灰度）生成切线空间法线贴图，支持无缝平铺 */
export function heightToNormalCanvas(src, strength = 1) {
  const w = src.width;
  const h = src.height;
  const sd = src.getContext('2d').getImageData(0, 0, w, h).data;
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d');
  const od = octx.createImageData(w, h);
  const d = od.data;
  const H = (x, y) => sd[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      // 画布 y 向下、贴图 v 向上（flipY），故 ny 取 +dy
      let nx = -dx;
      let ny = dy;
      let nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l;
      ny /= l;
      nz /= l;
      const i = (y * w + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255;
      d[i + 1] = (ny * 0.5 + 0.5) * 255;
      d[i + 2] = (nz * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  octx.putImageData(od, 0, 0);
  return out;
}

/** 平滑值噪声（可平铺），返回灰度画布 */
export function noiseCanvas({ size = 512, cells = 16, seed = 3, octaves = 3 } = {}) {
  const rnd = mulberry32(seed);
  const out = makeCanvas(size, size);
  const g = out.getContext('2d');
  g.fillStyle = '#808080';
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'overlay';
  for (let o = 0; o < octaves; o++) {
    const n = cells * 2 ** o;
    const small = makeCanvas(n, n);
    const sg = small.getContext('2d');
    const img = sg.createImageData(n, n);
    for (let i = 0; i < n * n; i++) {
      const v = rnd() * 255;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    sg.putImageData(img, 0, 0);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.globalAlpha = 1 / (o + 1);
    // 四方连续：先画 3×3 再裁切中心
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) g.drawImage(small, dx * size, dy * size, size, size);
  }
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  return out;
}

/** 拉丝金属高度图：沿 x 方向的细密条纹 */
export function brushedMetalCanvas({ size = 512, seed = 7, contrast = 0.55, density = 5200 } = {}) {
  const rnd = mulberry32(seed);
  const c = makeCanvas(size, size);
  const g = c.getContext('2d');
  g.fillStyle = '#808080';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < density; i++) {
    const y = rnd() * size;
    const x = rnd() * size;
    const len = 30 + rnd() * 240;
    const v = Math.round(128 + (rnd() - 0.5) * 255 * contrast);
    g.strokeStyle = `rgba(${v},${v},${v},${0.1 + rnd() * 0.24})`;
    g.lineWidth = 0.5 + rnd() * 1.1;
    for (const off of [0, -size]) {
      g.beginPath();
      g.moveTo(x + off, y);
      g.lineTo(x + off + len, y + (rnd() - 0.5) * 1.2);
      g.stroke();
    }
  }
  return c;
}

/** 光学平台（面包板）单孔贴图：25 mm 孔距、M6 螺纹孔 */
export function breadboardCanvases({ size = 256, hole = 0.105, seed = 11 } = {}) {
  const rnd = mulberry32(seed);
  const cx = size / 2;
  const r = size * hole;
  // 颜色
  const col = makeCanvas(size, size);
  const g = col.getContext('2d');
  g.fillStyle = '#b9bfc6';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 900; i++) {
    const v = 150 + rnd() * 70;
    g.fillStyle = `rgba(${v},${v + 2},${v + 5},${0.05 + rnd() * 0.08})`;
    g.fillRect(rnd() * size, rnd() * size, 20 + rnd() * 80, 1);
  }
  const grad = g.createRadialGradient(cx, cx, r * 0.2, cx, cx, r * 1.32);
  grad.addColorStop(0, '#040506');
  grad.addColorStop(0.7, '#090b0e');
  grad.addColorStop(0.84, '#3d434a');
  grad.addColorStop(1, 'rgba(185,191,198,0)');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(cx, cx, r * 1.35, 0, Math.PI * 2);
  g.fill();
  // 高度
  const hgt = makeCanvas(size, size);
  const h = hgt.getContext('2d');
  h.fillStyle = '#b4b4b4';
  h.fillRect(0, 0, size, size);
  const hg = h.createRadialGradient(cx, cx, r * 0.5, cx, cx, r * 1.22);
  hg.addColorStop(0, '#000000');
  hg.addColorStop(0.78, '#1c1c1c');
  hg.addColorStop(1, '#b4b4b4');
  h.fillStyle = hg;
  h.beginPath();
  h.arc(cx, cx, r * 1.25, 0, Math.PI * 2);
  h.fill();
  // 粗糙度（孔内粗糙、孔外拉丝）
  const rough = makeCanvas(size, size);
  const rg = rough.getContext('2d');
  rg.fillStyle = '#5c5c5c';
  rg.fillRect(0, 0, size, size);
  for (let i = 0; i < 700; i++) {
    const v = 90 + rnd() * 60;
    rg.fillStyle = `rgba(${v},${v},${v},${0.12 + rnd() * 0.2})`;
    rg.fillRect(rnd() * size, rnd() * size, 20 + rnd() * 90, 1);
  }
  rg.fillStyle = '#e8e8e8';
  rg.beginPath();
  rg.arc(cx, cx, r * 1.05, 0, Math.PI * 2);
  rg.fill();
  return { color: col, height: hgt, rough };
}

/** 碳纤维 2×2 斜纹 */
export function carbonCanvases({ size = 128, cells = 4 } = {}) {
  const cs = size / cells;
  const hgt = makeCanvas(size, size);
  const h = hgt.getContext('2d');
  const col = makeCanvas(size, size);
  const g = col.getContext('2d');
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const horiz = (i + j) % 4 < 2;
      const x = i * cs;
      const y = j * cs;
      const gr = horiz ? h.createLinearGradient(0, y, 0, y + cs) : h.createLinearGradient(x, 0, x + cs, 0);
      gr.addColorStop(0, '#404040');
      gr.addColorStop(0.5, '#d0d0d0');
      gr.addColorStop(1, '#404040');
      h.fillStyle = gr;
      h.fillRect(x, y, cs, cs);
      g.fillStyle = horiz ? '#23262b' : '#14161a';
      g.fillRect(x, y, cs, cs);
      const cg = horiz ? g.createLinearGradient(0, y, 0, y + cs) : g.createLinearGradient(x, 0, x + cs, 0);
      cg.addColorStop(0, 'rgba(255,255,255,0)');
      cg.addColorStop(0.5, 'rgba(255,255,255,0.09)');
      cg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = cg;
      g.fillRect(x, y, cs, cs);
    }
  }
  return { color: col, height: hgt };
}

/** 实验室地面：深色环氧地坪 + 1 m 网格线 */
export function floorCanvases({ size = 512, seed = 5 } = {}) {
  const rnd = mulberry32(seed);
  const col = makeCanvas(size, size);
  const g = col.getContext('2d');
  g.fillStyle = '#080b10';
  g.fillRect(0, 0, size, size);
  const noise = noiseCanvas({ size, cells: 8, seed: seed + 1, octaves: 3 });
  g.globalAlpha = 0.1;
  g.globalCompositeOperation = 'overlay';
  g.drawImage(noise, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.strokeStyle = 'rgba(110, 200, 240, 0.11)';
  g.lineWidth = 3;
  g.strokeRect(0, 0, size, size);
  g.strokeStyle = 'rgba(110, 200, 240, 0.035)';
  g.lineWidth = 1.5;
  for (let i = 1; i < 4; i++) {
    g.beginPath();
    g.moveTo((i * size) / 4, 0);
    g.lineTo((i * size) / 4, size);
    g.moveTo(0, (i * size) / 4);
    g.lineTo(size, (i * size) / 4);
    g.stroke();
  }
  for (let i = 0; i < 60; i++) {
    g.fillStyle = `rgba(0,0,0,${0.05 + rnd() * 0.1})`;
    g.beginPath();
    g.arc(rnd() * size, rnd() * size, 2 + rnd() * 10, 0, Math.PI * 2);
    g.fill();
  }
  const rough = makeCanvas(size, size);
  const rg = rough.getContext('2d');
  rg.fillStyle = '#5c5c5c';
  rg.fillRect(0, 0, size, size);
  rg.globalCompositeOperation = 'overlay';
  rg.drawImage(noiseCanvas({ size, cells: 6, seed: seed + 9, octaves: 4 }), 0, 0);
  rg.globalCompositeOperation = 'source-over';
  return { color: col, rough };
}

/** 墙面：深色吸音板 + 分缝 */
export function wallCanvas({ size = 512, seed = 21 } = {}) {
  const rnd = mulberry32(seed);
  const c = makeCanvas(size, size);
  const g = c.getContext('2d');
  g.fillStyle = '#0c1117';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 1400; i++) {
    const v = rnd() * 26;
    g.fillStyle = `rgba(${v},${v + 4},${v + 9},0.22)`;
    g.fillRect(rnd() * size, rnd() * size, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  g.strokeStyle = 'rgba(0,0,0,0.85)';
  g.lineWidth = 5;
  g.strokeRect(0, 0, size, size);
  g.strokeStyle = 'rgba(120, 210, 255, 0.10)';
  g.lineWidth = 1.5;
  g.strokeRect(5, 5, size - 10, size - 10);
  return c;
}

/** 机柜指示灯贴图（用作 emissiveMap） */
export function rackLightsCanvas({ w = 256, h = 512, seed = 31 } = {}) {
  const rnd = mulberry32(seed);
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  const colors = ['#6fe6ff', '#3ff0d0', '#7dffb0', '#ffb454', '#6fe6ff', '#ff6fb5'];
  const rows = 26;
  for (let r = 0; r < rows; r++) {
    const y = 14 + (r * (h - 28)) / rows;
    g.fillStyle = 'rgba(40,70,95,0.5)';
    g.fillRect(14, y - 4, w - 28, 1);
    const n = 3 + Math.floor(rnd() * 9);
    for (let k = 0; k < n; k++) {
      const x = 20 + rnd() * (w - 44);
      g.fillStyle = colors[Math.floor(rnd() * colors.length)];
      g.globalAlpha = 0.45 + rnd() * 0.55;
      g.fillRect(x, y - 1.5, 4 + rnd() * 6, 3);
    }
    g.globalAlpha = 1;
  }
  return c;
}

/**
 * 通用绘制贴图：把 2D 画布交给调用者自由绘制（刻度尺、文字标牌等）
 * draw(ctx, w, h)
 */
export function drawnTexture(draw, { w = 1024, h = 128, srgb = true, aniso = 16, wrap = false } = {}) {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  draw(g, w, h);
  return canvasTexture(c, { srgb, aniso, wrap });
}
