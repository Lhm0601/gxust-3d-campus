// 程序化贴图与材质 —— 全部用 canvas 现场生成，零外部图片。
// （Spec「不做」第 9 条：不引入外部图片 / 模型资产，不使用官网照片作贴图。）
//
// 美术方向：候选 A · 写实日间。配色取自官网《文昌校区全景图》航拍的主色（白墙、蓝灰窗、
// 灰白水泥路、暖米色广场铺装、红棕跑道、绿色草地与草坪），只目视取色，未使用该图作贴图。
//
// 用法（ES Modules；importmap 里 `three` → vendor/three.module.js）：
//
//   import * as THREE from 'three';
//   import { facadeTexture, grassTexture, repeatTexture, surfaceMaterial, PALETTE } from './textures.js';
//
//   // 立面：按「开间列数 × 层数」生成，贴图恰好铺满一面墙（UV 0..1，不平铺）。
//   // 建议 cols = round(面宽 / 3.4)、rows = 层数。
//   const mat = surfaceMaterial('facade', { cols: 20, rows: 11, style: 'grid' });
//   // BoxGeometry 六面材质顺序 [+x, -x, +y, -y, +z, -z]：四面墙各用对应列数的立面贴图，
//   // 顶面用 roofTexture()，底面可留空或用屋顶色块。
//
//   // 地面：一块贴图覆盖 tile 米见方并平铺；不同尺寸的地面用 repeatTexture 克隆
//   // （只换 UV 重复次数，共享同一张画布与 GPU 贴图）。
//   const grass = repeatTexture(grassTexture({ tile: 8 }), w / 8, d / 8);
//   // 或直接要材质：surfaceMaterial('grass', { tile: 8, repeat: [w / 8, d / 8] })
//
// 缓存：同一规格（类型 + 规范化参数）只生成一次，之后返回同一个对象；
//       getTextureStats() 给出 条目数 / 请求数 / 命中数，供验收脚本核对。
//
// 全部贴图：colorSpace = SRGBColorSpace，anisotropy 默认 8（可用 setAnisotropy 按渲染器上限调整）。

import * as THREE from 'three';

// ───────────────────────────── 配色 ─────────────────────────────

export const PALETTE = {
  // 立面（2026-12-08 按官网照片受光面取色替换：原 #ecebe6 / #e9e1d2 过白过冷）
  wall: '#d8d1c0',        // 主楼群墙色（科教中心 / 两翼）：暖浅灰
  wallWarm: '#ddd6c5',    // 米白墙（两翼、宿舍）
  plinth: '#bdb9b0',      // 勒脚
  frame: '#f6f5f1',       // 窗框
  glass: '#6f8ea8',       // 蓝灰窗
  // 地面
  lawn: '#8aab50',        // 草地 · 浅条
  lawnDark: '#76993f',    // 草地 · 深条
  road: '#cbc8c0',        // 灰白水泥路
  roadJoint: '#9d9a92',   // 水泥路伸缩缝
  plaza: '#dccfb8',       // 暖米色广场铺装
  plazaAlt: '#d0c2a8',    // 铺装 · 深一档
  plazaJoint: '#a89b84',  // 铺装砖缝
  track: '#b4553f',       // 红棕塑胶跑道
  trackLine: '#f1eee6',   // 跑道线
  turf: '#5a8f48',        // 人造草坪 · 浅条
  turfDark: '#4d8240',    // 人造草坪 · 深条
  water: '#4a8a94',       // 水面
  waterDeep: '#39727d',
  waterLight: '#8cc3c8',
  // 屋顶色块
  roof: { grey: '#a2a5a9', brown: '#8f8279', red: '#a65a4a', blue: '#7f97ad' },
};

// ───────────────────────────── 内部工具 ─────────────────────────────

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round3 = (v) => Math.round(v * 1000) / 1000;
const pot = (v, lo = 64, hi = 2048) => clamp(2 ** Math.round(Math.log2(clamp(v, lo, hi))), lo, hi);
const MAX_SIDE = 2048;          // 单边像素上限
const MAX_PIXELS = 1.6e6;       // 单张贴图像素上限（超出则等比缩小）

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mixRgb(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
function css(c, a = 1) {
  const r = clamp(Math.round(c[0]), 0, 255), g = clamp(Math.round(c[1]), 0, 255), b = clamp(Math.round(c[2]), 0, 255);
  return a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
}

// 可复现的伪随机（mulberry32）：同一规格每次生成的结果完全一致
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 可平铺的值噪声：u、v ∈ [0,1)，在 px × py 个格点上取随机值并平滑插值，格点按周期回绕
function tileNoise(seed, px, py) {
  const r = rng(seed);
  const g = new Float32Array(px * py);
  for (let i = 0; i < g.length; i++) g[i] = r();
  return (u, v) => {
    const x = u * px, y = v * py;
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px;
    const y0 = ((yi % py) + py) % py, y1 = (y0 + 1) % py;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = g[y0 * px + x0], b = g[y0 * px + x1], c = g[y1 * px + x0], d = g[y1 * px + x1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

// 分形叠加：每个倍频的格点数翻倍，仍然可平铺；返回 0..1
function fbm(seed, px, py, octaves = 3) {
  const layers = [];
  for (let o = 0; o < octaves; o++) layers.push(tileNoise(seed + o * 7919, px << o, py << o));
  const norm = 1 - Math.pow(0.5, octaves);
  return (u, v) => {
    let s = 0, amp = 0.5;
    for (let o = 0; o < octaves; o++) { s += layers[o](u, v) * amp; amp *= 0.5; }
    return s / norm;
  };
}

function makeCanvas(w, h) {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);   // 无 DOM 环境（Worker 等）
}

// 逐像素上色：fn(u, v, out) 把 [r, g, b]（0..255）写进 out
function paint(g, w, h, fn) {
  const img = g.createImageData(w, h);
  const d = img.data, out = [0, 0, 0];
  let p = 0;
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      fn((x + 0.5) / w, v, out);
      d[p++] = out[0]; d[p++] = out[1]; d[p++] = out[2]; d[p++] = 255;
    }
  }
  g.putImageData(img, 0, 0);
}

// 在可平铺画布上画一个小图元：越界部分回绕到另一侧，保证接缝连续
function wrapEach(w, h, x, y, reach, fn) {
  const xs = x - reach < 0 ? [x, x + w] : x + reach > w ? [x, x - w] : [x];
  const ys = y - reach < 0 ? [y, y + h] : y + reach > h ? [y, y - h] : [y];
  for (const xx of xs) for (const yy of ys) fn(xx, yy);
}

// ───────────────────────────── 缓存 ─────────────────────────────

const CACHE = new Map();
const STATS = { requests: 0, hits: 0, misses: 0 };
let ANISOTROPY = 8;

function specKey(v) {
  if (Array.isArray(v)) return `[${v.map(specKey).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${k}:${specKey(v[k])}`).join(',')}}`;
  return String(v);
}

// 同一 key 只生成一次；之后返回同一个 CanvasTexture 对象
function cached(kind, spec, build, wrap = 'clamp', info = {}) {
  const key = `${kind}|${specKey(spec)}`;
  STATS.requests++;
  const hit = CACHE.get(key);
  if (hit) { STATS.hits++; return hit; }
  STATS.misses++;
  const tex = new THREE.CanvasTexture(build());
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = ANISOTROPY;
  tex.wrapS = wrap === 'repeat' || wrap === 'repeatU' ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = wrap === 'repeat' ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.name = key;
  tex.userData = { kind, ...info };
  CACHE.set(key, tex);
  return tex;
}

// ───────────────────────────── 立面：窗格 ─────────────────────────────

const CELL_W = 40;   // 每个开间的像素宽
const CELL_H = 56;   // 每层的像素高

function normFacade(o) {
  const cols = Math.max(1, Math.round(o.cols ?? 8));
  const rows = Math.max(1, Math.round(o.rows ?? 4));
  const style = o.style === 'band' || o.style === 'plain' ? o.style : 'grid';
  let cw = clamp(Math.round(o.cellW ?? CELL_W), 8, 128);
  let ch = clamp(Math.round(o.cellH ?? CELL_H), 12, 160);
  // 超出预算时整体等比缩小，保证每个开间、每层仍然完整
  const k = Math.min(1, MAX_SIDE / (cols * cw), MAX_SIDE / (rows * ch), Math.sqrt(MAX_PIXELS / (cols * cw * rows * ch)));
  cw = Math.max(8, Math.floor(cw * k));
  ch = Math.max(12, Math.floor(ch * k));
  return {
    cols, rows, style, cw, ch,
    wall: o.wall ?? PALETTE.wall,
    glass: o.glass ?? PALETTE.glass,
    plinth: o.plinth === false ? 0 : 0.2,          // 勒脚占首层高度的比例
    pier: style === 'band' ? clamp(Math.round(o.pier ?? 0), 0, 16) : 0,   // 带形窗每隔几个开间一道窗间墙
    seed: (o.seed ?? (cols * 131 + rows * 17)) >>> 0,
  };
}

function drawFacade(s) {
  const W = s.cols * s.cw, H = s.rows * s.ch;
  const c = makeCanvas(W, H), g = c.getContext('2d');
  const wall = hexRgb(s.wall), glass = hexRgb(s.glass);
  const glassLo = mixRgb(glass, [0, 0, 0], 0.16), glassHi = mixRgb(glass, [255, 255, 255], 0.16);
  const frame = hexRgb(PALETTE.frame);
  const r = rng(s.seed);
  const px = Math.max(1, Math.round(s.cw / 20));        // 线宽随分辨率缩放（默认 2px）
  const blot = fbm(s.seed + 11, 3, 3, 2);
  const wallK = (v) => (1 - 0.03 * v);                  // 自上而下略微变暗

  // 墙面：极轻的明暗起伏，避免大面积纯色发死
  paint(g, W, H, (u, v, out) => {
    const k = (1 + (blot(u, v) - 0.5) * 0.04) * wallK(v);
    out[0] = wall[0] * k; out[1] = wall[1] * k; out[2] = wall[2] * k;
  });

  const top = Math.round(s.ch * 0.2), sill = Math.round(s.ch * 0.26);
  const winH = s.ch - top - sill;

  // 一块玻璃：每扇明暗略有差异（反射天空 / 室内深浅），上亮下暗
  function glassRect(x, y, w, h) {
    g.fillStyle = css(mixRgb(glassLo, glassHi, r()));
    g.fillRect(x, y, w, h);
    const grad = g.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, 'rgba(255,255,255,0.30)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.04)');
    grad.addColorStop(1, 'rgba(8,18,28,0.16)');
    g.fillStyle = grad;
    g.fillRect(x, y, w, h);
  }

  if (s.style === 'grid') {
    // 独立窗：每开间一扇，四周留白墙
    const mx = Math.round(s.cw * 0.2), winW = s.cw - 2 * mx;
    for (let j = 0; j < s.rows; j++) {
      const y = j * s.ch + top;
      for (let i = 0; i < s.cols; i++) {
        const x = i * s.cw + mx;
        g.fillStyle = css(frame);
        g.fillRect(x - px, y - px, winW + 2 * px, winH + 2 * px);
        glassRect(x, y, winW, winH);
        g.fillStyle = 'rgba(244,247,250,0.60)';
        g.fillRect(x + Math.round(winW / 2) - Math.floor(px / 2), y, px, winH);        // 竖梃
        g.fillRect(x, y + Math.round(winH * 0.32), winW, Math.max(1, px - 1));        // 横档
      }
    }
  } else if (s.style === 'band') {
    // 带形窗：每层一条通长窗带，窗带之间是白墙
    const seg = Math.max(2, Math.round(s.cw / 2));
    for (let j = 0; j < s.rows; j++) {
      const y = j * s.ch + top;
      g.fillStyle = css(frame);
      g.fillRect(0, y - px, W, winH + 2 * px);
      for (let x = 0; x < W; x += seg) {
        glassRect(x, y, Math.min(seg, W - x), winH);
        g.fillStyle = 'rgba(244,247,250,0.55)';
        g.fillRect(x, y, Math.max(1, px - 1), winH);                                   // 竖梃
      }
      if (s.pier > 0) {
        const pw = Math.round(s.cw * 0.4), k = wallK((y + winH / 2) / H);
        g.fillStyle = css([wall[0] * k, wall[1] * k, wall[2] * k]);
        for (let i = s.pier; i < s.cols; i += s.pier) g.fillRect(i * s.cw - Math.round(pw / 2), y - px, pw, winH + 2 * px);
      }
    }
  }

  // 楼层线：楼板处一道暗线 + 一道亮边
  for (let j = 1; j < s.rows; j++) {
    const y = j * s.ch;
    g.fillStyle = 'rgba(0,0,0,0.09)';
    g.fillRect(0, y - px, W, px);
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.fillRect(0, y, W, 1);
  }
  // 顶部压顶线
  g.fillStyle = 'rgba(0,0,0,0.10)';
  g.fillRect(0, 0, W, px);
  // 勒脚
  if (s.plinth > 0) {
    const ph = Math.round(s.ch * s.plinth);
    g.fillStyle = css(hexRgb(PALETTE.plinth));
    g.fillRect(0, H - ph, W, ph);
    g.fillStyle = 'rgba(0,0,0,0.14)';
    g.fillRect(0, H - ph, W, 1);
  }
  return c;
}

/**
 * 立面窗格贴图（白墙 + 蓝灰窗 + 楼层线），按 cols × rows 生成，恰好铺满一面墙。
 * @param {object} [o]
 * @param {number} [o.cols=8]      开间列数（建议 round(面宽 / 3.4)）
 * @param {number} [o.rows=4]      层数
 * @param {'grid'|'band'|'plain'} [o.style='grid']  独立窗 / 带形窗 / 无窗（门柱、围墙）
 * @param {string} [o.wall]        墙色（默认 PALETTE.wall）
 * @param {string} [o.glass]       玻璃色（默认 PALETTE.glass）
 * @param {boolean} [o.plinth=true] 首层是否画勒脚
 * @param {number} [o.pier=0]      带形窗每隔几个开间一道窗间墙（0 = 通长）
 * @param {number} [o.seed]        玻璃明暗变化的种子（同规格默认一致）
 * @param {number} [o.cellW=40]    每个开间的像素宽
 * @param {number} [o.cellH=56]    每层的像素高
 * @returns {THREE.CanvasTexture}
 */
export function facadeTexture(o = {}) {
  const s = normFacade(o);
  return cached('facade', s, () => drawFacade(s), 'clamp', { cols: s.cols, rows: s.rows });
}

// ───────────────────────────── 草地（含割草条纹） ─────────────────────────────

function normGrass(o) {
  return {
    size: pot(o.size ?? 512),
    tile: round3(clamp(o.tile ?? 8, 1, 64)),                 // 一块贴图覆盖的米数
    stripes: clamp(Math.round(o.stripes ?? 4), 0, 16),       // 一块贴图里的割草条数（0 = 不画条纹）
    axis: o.axis === 'v' ? 'v' : 'u',                        // 明暗沿哪条 UV 轴交替
    light: o.light ?? PALETTE.lawn,
    dark: o.dark ?? PALETTE.lawnDark,
    seed: (o.seed ?? 101) >>> 0,
  };
}

function drawGrass(s) {
  const N = s.size, c = makeCanvas(N, N), g = c.getContext('2d');
  const A = hexRgb(s.light), B = hexRgb(s.dark);
  const blot = fbm(s.seed + 1, 3, 3, 3), fine = fbm(s.seed + 2, 20, 20, 2), r = rng(s.seed + 3);
  const n = s.stripes, soft = 3;                            // 条带边缘过渡 3px
  paint(g, N, N, (u, v, out) => {
    let t = 0.5;
    if (n > 0) {
      const a = (s.axis === 'u' ? u : v) * n, f = a - Math.floor(a);
      const edge = clamp((Math.min(f, 1 - f) * N) / n / soft, 0, 1);
      t = Math.floor(a) % 2 === 0 ? 0.5 - 0.5 * edge : 0.5 + 0.5 * edge;
    }
    const k = 1 + (blot(u, v) - 0.5) * 0.05 + (fine(u, v) - 0.5) * 0.10 + (r() - 0.5) * 0.08;
    out[0] = (A[0] + (B[0] - A[0]) * t) * k;
    out[1] = (A[1] + (B[1] - A[1]) * t) * k;
    out[2] = (A[2] + (B[2] - A[2]) * t) * k;
  });
  // 草叶碎点
  const q = rng(s.seed + 5), count = Math.round((N * N) / 110);
  for (let i = 0; i < count; i++) {
    const x = q() * N, y = q() * N, len = 1 + Math.floor(q() * 3);
    g.fillStyle = q() < 0.55 ? 'rgba(214,232,150,0.30)' : 'rgba(40,70,24,0.26)';
    wrapEach(N, N, x, y, len, (xx, yy) => g.fillRect(Math.round(xx), Math.round(yy), 1, len));
  }
  return c;
}

/**
 * 草地贴图（含割草条纹），可平铺。
 * @param {object} [o]
 * @param {number} [o.tile=8]      一块贴图覆盖的米数（贴图 userData.tile 可读）
 * @param {number} [o.stripes=4]   一块贴图里的明暗条数（0 = 不画条纹）
 * @param {'u'|'v'} [o.axis='u']   明暗沿哪条 UV 轴交替（u：条纹沿 V 方向延伸）
 * @param {string} [o.light]       浅条色（默认 PALETTE.lawn）
 * @param {string} [o.dark]        深条色（默认 PALETTE.lawnDark）
 * @param {number} [o.size=512]    贴图边长（像素，自动取 2 的幂）
 * @param {number} [o.seed=101]
 * @returns {THREE.CanvasTexture}
 */
export function grassTexture(o = {}) {
  const s = normGrass(o);
  return cached('grass', s, () => drawGrass(s), 'repeat', { tile: s.tile });
}

// ───────────────────────────── 水泥路 ─────────────────────────────

function normRoad(o) {
  return {
    size: pot(o.size ?? 512),
    tile: round3(clamp(o.tile ?? 6, 1, 64)),
    joint: round3(clamp(o.joint ?? 3, 0, 64)),               // 伸缩缝间距（米，0 = 不画）
    wear: o.wear === false ? 0 : 1,                          // 车辙压暗
    tone: o.tone ?? PALETTE.road,
    seed: (o.seed ?? 202) >>> 0,
  };
}

function drawRoad(s) {
  const N = s.size, c = makeCanvas(N, N), g = c.getContext('2d');
  const base = hexRgb(s.tone);
  const blot = fbm(s.seed + 1, 3, 3, 3), fine = fbm(s.seed + 2, 18, 18, 2), r = rng(s.seed + 3);
  paint(g, N, N, (u, v, out) => {
    // 沿 U 方向的两道车辙轻微压暗
    const track = Math.exp(-(((v - 0.3) / 0.07) ** 2)) + Math.exp(-(((v - 0.7) / 0.07) ** 2));
    const k = (1 + (blot(u, v) - 0.5) * 0.04 + (fine(u, v) - 0.5) * 0.06 + (r() - 0.5) * 0.06) * (1 - 0.04 * track * s.wear);
    out[0] = base[0] * k; out[1] = base[1] * k; out[2] = base[2] * k;
  });
  // 伸缩缝：暗缝 + 亮边
  const joints = s.joint > 0 ? Math.max(1, Math.round(s.tile / s.joint)) : 0;
  for (let i = 0; i < joints; i++) {
    const p = Math.round((i * N) / joints);
    g.fillStyle = css(hexRgb(PALETTE.roadJoint), 0.55);
    g.fillRect(p, 0, 2, N); g.fillRect(0, p, N, 2);
    g.fillStyle = 'rgba(255,255,255,0.30)';
    g.fillRect(p + 2, 0, 1, N); g.fillRect(0, p + 2, N, 1);
  }
  // 骨料碎点
  const q = rng(s.seed + 5), count = Math.round((N * N) / 160);
  for (let i = 0; i < count; i++) {
    const x = q() * N, y = q() * N;
    g.fillStyle = q() < 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(70,66,58,0.20)';
    wrapEach(N, N, x, y, 1, (xx, yy) => g.fillRect(Math.round(xx), Math.round(yy), 1, 1));
  }
  return c;
}

/**
 * 水泥路贴图（灰白），可平铺；带伸缩缝与轻微车辙。
 * @param {object} [o]
 * @param {number} [o.tile=6]    一块贴图覆盖的米数（userData.tile 可读）
 * @param {number} [o.joint=3]   伸缩缝间距（米，0 = 不画）
 * @param {boolean} [o.wear=true] 是否画车辙压暗
 * @param {string} [o.tone]      路面基色（默认 PALETTE.road）
 * @param {number} [o.size=512]
 * @param {number} [o.seed=202]
 * @returns {THREE.CanvasTexture}
 */
export function roadTexture(o = {}) {
  const s = normRoad(o);
  return cached('road', s, () => drawRoad(s), 'repeat', { tile: s.tile });
}

// ───────────────────────────── 广场铺装 ─────────────────────────────

function normPlaza(o) {
  const tile = round3(clamp(o.tile ?? 6, 1, 64));
  const pavers = Math.max(1, Math.round(tile / clamp(o.paver ?? 0.6, 0.1, 64)));   // 一块贴图里的地砖数（取整以保证可平铺）
  let accent = 0;                                                                  // 每隔几块砖一档深色（须整除 pavers）
  if (o.accent !== false && pavers >= 4) for (const d of [5, 4, 3]) if (pavers % d === 0) { accent = d; break; }
  return {
    size: pot(o.size ?? 512),
    tile, pavers, accent,
    tone: o.tone ?? PALETTE.plaza,
    seed: (o.seed ?? 303) >>> 0,
  };
}

function drawPlaza(s) {
  const N = s.size, n = s.pavers, cell = N / n;
  const c = makeCanvas(N, N), g = c.getContext('2d');
  const A = hexRgb(s.tone), B = hexRgb(PALETTE.plazaAlt);
  const ACC = mixRgb(B, hexRgb(PALETTE.plazaJoint), 0.5);
  const r = rng(s.seed + 3), tone = new Float32Array(n * n);
  for (let i = 0; i < tone.length; i++) tone[i] = r() * 0.7;
  const blot = fbm(s.seed + 1, 3, 3, 3), q = rng(s.seed + 4);
  paint(g, N, N, (u, v, out) => {
    const a = u * n, b = v * n, i = Math.floor(a), j = Math.floor(b);
    const fa = a - i, fb = b - j;
    let t = tone[j * n + i];
    if (s.accent > 0 && (i % s.accent === 0 || j % s.accent === 0)) t += 0.45;
    const d = Math.min(Math.min(fa, 1 - fa), Math.min(fb, 1 - fb)) * cell;   // 到最近砖缝的像素距离
    const k = (1 + (blot(u, v) - 0.5) * 0.035 + (q() - 0.5) * 0.045) * (1 - 0.17 * clamp(1 - d / 1.6, 0, 1));
    out[0] = (A[0] + (B[0] - A[0]) * t) * k;
    out[1] = (A[1] + (B[1] - A[1]) * t) * k;
    out[2] = (A[2] + (B[2] - A[2]) * t) * k;
    if (s.accent > 0 && (i % s.accent === 0 || j % s.accent === 0)) {          // 深色带略偏砖缝色
      out[0] += (ACC[0] - out[0]) * 0.12; out[1] += (ACC[1] - out[1]) * 0.12; out[2] += (ACC[2] - out[2]) * 0.12;
    }
  });
  return c;
}

/**
 * 广场铺装贴图（暖米色地砖），可平铺。
 * @param {object} [o]
 * @param {number} [o.tile=6]      一块贴图覆盖的米数（userData.tile 可读）
 * @param {number} [o.paver=0.6]   地砖边长（米；会取整到 tile 的整数分之一）
 * @param {boolean} [o.accent=true] 是否每隔几块砖压一档深色带
 * @param {string} [o.tone]        基色（默认 PALETTE.plaza）
 * @param {number} [o.size=512]
 * @param {number} [o.seed=303]
 * @returns {THREE.CanvasTexture}
 */
export function plazaTexture(o = {}) {
  const s = normPlaza(o);
  return cached('plaza', s, () => drawPlaza(s), 'repeat', { tile: s.tile });
}

// ───────────────────────────── 塑胶跑道 ─────────────────────────────

function normTrack(o) {
  return {
    size: pot(o.size ?? 512),
    lanes: clamp(Math.round(o.lanes ?? 0), 0, 12),           // 道数（0 = 不画道线，纯粹颗粒面）
    laneW: round3(clamp(o.laneW ?? 1.22, 0.5, 4)),           // 每道宽（米）
    tileLen: round3(clamp(o.tileLen ?? 4, 0.5, 64)),         // 沿跑道方向一块贴图覆盖的米数
    seed: (o.seed ?? 404) >>> 0,
  };
}

function drawTrack(s) {
  const H = s.size;
  const W = s.lanes > 0 ? Math.max(32, Math.round((s.tileLen * H) / (s.lanes * s.laneW))) : H;
  const c = makeCanvas(W, H), g = c.getContext('2d');
  const base = hexRgb(PALETTE.track);
  const blot = fbm(s.seed + 1, 3, 3, 3), fine = fbm(s.seed + 2, 24, 24, 2), r = rng(s.seed + 3);
  paint(g, W, H, (u, v, out) => {
    // 塑胶颗粒：亮 / 暗两种颗粒随机散布
    const q = r();
    const speck = q < 0.09 ? 1.22 : q > 0.91 ? 0.80 : 1 + (q - 0.5) * 0.10;
    const k = (1 + (blot(u, v) - 0.5) * 0.05 + (fine(u, v) - 0.5) * 0.08) * speck;
    out[0] = base[0] * k; out[1] = base[1] * k; out[2] = base[2] * k;
  });
  if (s.lanes > 0) {
    const lw = Math.max(2, Math.round((0.05 * H) / (s.lanes * s.laneW)));   // 5cm 道线
    g.fillStyle = css(hexRgb(PALETTE.trackLine), 0.92);
    for (let i = 0; i <= s.lanes; i++) g.fillRect(0, Math.round((i * H) / s.lanes) - Math.floor(lw / 2), W, lw);
  }
  return c;
}

/**
 * 塑胶跑道贴图（红棕颗粒面）。
 * - lanes = 0（默认）：纯颗粒面，四方连续平铺，用在弯道内外的半圆区等处。
 * - lanes > 0：带道线。U 沿跑道方向（可重复），V 恰好跨过 lanes 条道（不平铺）。
 *   用带状几何（UV = 弧长 / tileLen，径向 0..1）铺，弯道上也有连续道线；
 *   直道用矩形 + repeatTexture(tex, 长 / tileLen, 1)。
 * @param {object} [o]
 * @param {number} [o.lanes=0]
 * @param {number} [o.laneW=1.22]  每道宽（米）
 * @param {number} [o.tileLen=4]   沿跑道方向一块贴图覆盖的米数
 * @param {number} [o.size=512]    贴图高度（像素）；带道线时宽度按 tileLen 折算
 * @param {number} [o.seed=404]
 * @returns {THREE.CanvasTexture}
 */
export function trackTexture(o = {}) {
  const s = normTrack(o);
  return cached('track', s, () => drawTrack(s), s.lanes > 0 ? 'repeatU' : 'repeat', { tile: s.tileLen, lanes: s.lanes });
}

// ───────────────────────────── 人造草坪 ─────────────────────────────

function normTurf(o) {
  const p = o.pitch;
  const pitch = p ? {
    w: round3(clamp(p.w ?? 105, 20, 200)),                   // 球场长（米）
    d: round3(clamp(p.d ?? 68, 15, 150)),                    // 球场宽（米）
    margin: round3(clamp(p.margin ?? 2, 0, 20)),             // 球场四周留的草坪边（米）
  } : null;
  return {
    size: pot(o.size ?? 512),
    tile: round3(clamp(o.tile ?? 8, 1, 64)),
    stripes: clamp(Math.round(o.stripes ?? 4), 0, 16),
    pitch,
    light: o.light ?? PALETTE.turf,
    dark: o.dark ?? PALETTE.turfDark,
    seed: (o.seed ?? 505) >>> 0,
  };
}

function drawTurf(s) {
  const A = hexRgb(s.light), B = hexRgb(s.dark);
  const blot = fbm(s.seed + 1, 3, 3, 3), fine = fbm(s.seed + 2, 22, 22, 2), r = rng(s.seed + 3);
  let W, H, n;
  if (s.pitch) {
    const m = s.pitch.margin, w = s.pitch.w + 2 * m, d = s.pitch.d + 2 * m;
    const ppm = Math.min(12, MAX_SIDE / Math.max(w, d));
    W = Math.round(w * ppm); H = Math.round(d * ppm);
    n = s.stripes > 0 ? Math.max(2, Math.round(s.pitch.w / 6)) : 0;   // 每 6 米一条明暗带
  } else {
    W = H = s.size; n = s.stripes;
  }
  const c = makeCanvas(W, H), g = c.getContext('2d');
  paint(g, W, H, (u, v, out) => {
    let t = 0.5;
    if (n > 0) {
      const a = u * n, f = a - Math.floor(a);
      const edge = clamp((Math.min(f, 1 - f) * W) / n / 3, 0, 1);
      t = Math.floor(a) % 2 === 0 ? 0.5 - 0.5 * edge : 0.5 + 0.5 * edge;
    }
    const k = 1 + (blot(u, v) - 0.5) * 0.035 + (fine(u, v) - 0.5) * 0.09 + (r() - 0.5) * 0.09;
    out[0] = (A[0] + (B[0] - A[0]) * t) * k;
    out[1] = (A[1] + (B[1] - A[1]) * t) * k;
    out[2] = (A[2] + (B[2] - A[2]) * t) * k;
  });
  // 草丝碎点
  const q = rng(s.seed + 5), count = Math.round((W * H) / 120);
  for (let i = 0; i < count; i++) {
    const x = q() * W, y = q() * H;
    g.fillStyle = q() < 0.5 ? 'rgba(190,225,150,0.26)' : 'rgba(20,60,26,0.24)';
    wrapEach(W, H, x, y, 1, (xx, yy) => g.fillRect(Math.round(xx), Math.round(yy), 1, 1));
  }

  if (s.pitch) {
    // 足球场标线（105 × 68 标准尺寸）：边线、中线、中圈、罚球区、球门区、罚球弧、角球弧
    const { w, d, margin: m } = s.pitch;
    const ppm = W / (w + 2 * m);
    const X = (x) => (x + m) * ppm, Y = (y) => (y + m) * ppm;
    g.strokeStyle = 'rgba(246,246,240,0.92)';
    g.fillStyle = 'rgba(246,246,240,0.92)';
    g.lineWidth = Math.max(2, Math.round(0.12 * ppm));
    const rect = (x, y, ww, dd) => g.strokeRect(X(x), Y(y), ww * ppm, dd * ppm);
    const line = (x0, y0, x1, y1) => { g.beginPath(); g.moveTo(X(x0), Y(y0)); g.lineTo(X(x1), Y(y1)); g.stroke(); };
    const arc = (cx, cy, rad, a0, a1) => { g.beginPath(); g.arc(X(cx), Y(cy), rad * ppm, a0, a1); g.stroke(); };
    rect(0, 0, w, d);
    line(w / 2, 0, w / 2, d);
    arc(w / 2, d / 2, 9.15, 0, Math.PI * 2);
    g.beginPath(); g.arc(X(w / 2), Y(d / 2), Math.max(2, 0.3 * ppm), 0, Math.PI * 2); g.fill();
    for (const side of [0, 1]) {
      const x0 = side ? w - 16.5 : 0, x1 = side ? w - 5.5 : 0;
      rect(x0, d / 2 - 20.16, 16.5, 40.32);                  // 罚球区
      rect(x1, d / 2 - 9.16, 5.5, 18.32);                    // 球门区
      const px = side ? w - 11 : 11;
      g.beginPath(); g.arc(X(px), Y(d / 2), Math.max(2, 0.25 * ppm), 0, Math.PI * 2); g.fill();
      const half = Math.acos(5.5 / 9.15);                    // 罚球弧在罚球区外的张角
      if (side) arc(px, d / 2, 9.15, Math.PI - half, Math.PI + half);
      else arc(px, d / 2, 9.15, -half, half);
      const cx = side ? w : 0;                               // 角球弧（画布 y 向下）
      if (side) { arc(cx, 0, 1, Math.PI / 2, Math.PI); arc(cx, d, 1, Math.PI, Math.PI * 1.5); }
      else { arc(cx, 0, 1, 0, Math.PI / 2); arc(cx, d, 1, -Math.PI / 2, 0); }
    }
  }
  return c;
}

/**
 * 人造草坪贴图。
 * - 默认：可平铺的草坪面（带明暗条带）。
 * - pitch 给定时：整块足球场（含标线，不平铺），贴图覆盖 (w + 2·margin) × (d + 2·margin) 米，
 *   实际米数写在 userData.w / userData.d，铺地面时按这个尺寸建平面。
 * @param {object} [o]
 * @param {number} [o.tile=8]      平铺时一块贴图覆盖的米数
 * @param {number} [o.stripes=4]   平铺时一块贴图里的明暗条数（0 = 不画）
 * @param {{w?:number,d?:number,margin?:number}} [o.pitch]  足球场尺寸（米），默认 105 × 68，四周留 2 米
 * @param {string} [o.light]       浅条色（默认 PALETTE.turf）
 * @param {string} [o.dark]        深条色（默认 PALETTE.turfDark）
 * @param {number} [o.size=512]
 * @param {number} [o.seed=505]
 * @returns {THREE.CanvasTexture}
 */
export function turfTexture(o = {}) {
  const s = normTurf(o);
  const info = s.pitch
    ? { w: s.pitch.w + 2 * s.pitch.margin, d: s.pitch.d + 2 * s.pitch.margin }
    : { tile: s.tile };
  return cached('turf', s, () => drawTurf(s), s.pitch ? 'clamp' : 'repeat', info);
}

// ───────────────────────────── 水面 ─────────────────────────────

function normWater(o) {
  return {
    size: pot(o.size ?? 512),
    tile: round3(clamp(o.tile ?? 10, 1, 128)),
    seed: (o.seed ?? 606) >>> 0,
  };
}

function drawWater(s) {
  const N = s.size, c = makeCanvas(N, N), g = c.getContext('2d');
  const deep = hexRgb(PALETTE.waterDeep), base = hexRgb(PALETTE.water), light = hexRgb(PALETTE.waterLight);
  const broad = fbm(s.seed + 1, 3, 3, 3), rip = fbm(s.seed + 2, 5, 24, 3), r = rng(s.seed + 3);   // rip：横向拉长的细波纹
  paint(g, N, N, (u, v, out) => {
    const t = clamp(0.25 + broad(u, v) * 0.5, 0, 1);                // 深浅
    const hl = clamp((rip(u, v) - 0.58) / 0.25, 0, 1) * 0.5;        // 波峰高光
    const k = 1 + (r() - 0.5) * 0.04;
    for (let i = 0; i < 3; i++) out[i] = (deep[i] + (base[i] - deep[i]) * t) * k * (1 - hl) + light[i] * hl;
  });
  // 粼粼波光：短横线
  const q = rng(s.seed + 5), count = Math.round((N * N) / 520);
  for (let i = 0; i < count; i++) {
    const x = q() * N, y = q() * N, len = 4 + Math.round(q() * 14);
    g.fillStyle = `rgba(214,240,242,${(0.10 + q() * 0.14).toFixed(3)})`;
    wrapEach(N, N, x, y, len, (xx, yy) => g.fillRect(Math.round(xx), Math.round(yy), len, 1));
  }
  return c;
}

/**
 * 水面贴图（蓝绿，可平铺）。水面在场景里是静态的；想要流动感可逐帧改 texture.offset。
 * @param {object} [o]
 * @param {number} [o.tile=10]   一块贴图覆盖的米数（userData.tile 可读）
 * @param {number} [o.size=512]
 * @param {number} [o.seed=606]
 * @returns {THREE.CanvasTexture}
 */
export function waterTexture(o = {}) {
  const s = normWater(o);
  return cached('water', s, () => drawWater(s), 'repeat', { tile: s.tile });
}

// ───────────────────────────── 屋顶色块 ─────────────────────────────

function normRoof(o) {
  const tone = Object.prototype.hasOwnProperty.call(PALETTE.roof, o.tone) ? o.tone : 'grey';
  return {
    size: pot(o.size ?? 256),
    tile: round3(clamp(o.tile ?? 6, 1, 64)),
    seam: round3(clamp(o.seam ?? 3, 0, 64)),                 // 分格缝间距（米，0 = 不画）
    tone,
    seed: (o.seed ?? 707) >>> 0,
  };
}

function drawRoof(s) {
  const N = s.size, c = makeCanvas(N, N), g = c.getContext('2d');
  const base = hexRgb(PALETTE.roof[s.tone]);
  const blot = fbm(s.seed + 1, 3, 3, 3), fine = fbm(s.seed + 2, 16, 16, 2), r = rng(s.seed + 3);
  paint(g, N, N, (u, v, out) => {
    const k = 1 + (blot(u, v) - 0.5) * 0.06 + (fine(u, v) - 0.5) * 0.07 + (r() - 0.5) * 0.05;
    out[0] = base[0] * k; out[1] = base[1] * k; out[2] = base[2] * k;
  });
  // 屋面分格缝
  const seams = s.seam > 0 ? Math.max(1, Math.round(s.tile / s.seam)) : 0;
  for (let i = 0; i < seams; i++) {
    const p = Math.round((i * N) / seams);
    g.fillStyle = 'rgba(0,0,0,0.14)';
    g.fillRect(p, 0, 1, N); g.fillRect(0, p, N, 1);
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.fillRect(p + 1, 0, 1, N); g.fillRect(0, p + 1, N, 1);
  }
  if (s.tone === 'red') {                                    // 瓦屋面：横向瓦垄
    const rows = 16;
    for (let i = 0; i < rows; i++) {
      const p = Math.round((i * N) / rows);
      g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(0, p, N, 1);
      g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(0, p + 1, N, 1);
    }
  } else if (s.tone === 'blue') {                            // 彩钢屋面：竖向波纹
    const cols = 24;
    for (let i = 0; i < cols; i++) {
      const p = Math.round((i * N) / cols);
      g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(p, 0, 1, N);
    }
  }
  return c;
}

/**
 * 屋顶色块贴图，可平铺。
 * @param {object} [o]
 * @param {'grey'|'brown'|'red'|'blue'} [o.tone='grey']  灰（混凝土）/ 棕灰 / 红瓦 / 蓝灰彩钢
 * @param {number} [o.tile=6]    一块贴图覆盖的米数（userData.tile 可读）
 * @param {number} [o.seam=3]    分格缝间距（米，0 = 不画）
 * @param {number} [o.size=256]
 * @param {number} [o.seed=707]
 * @returns {THREE.CanvasTexture}
 */
export function roofTexture(o = {}) {
  const s = normRoof(o);
  return cached('roof', s, () => drawRoof(s), 'repeat', { tile: s.tile });
}

// ───────────────────────────── 材质与辅助 ─────────────────────────────

const SURFACES = {
  facade: { tex: facadeTexture, roughness: 0.86, metalness: 0 },
  grass: { tex: grassTexture, roughness: 0.96, metalness: 0 },
  road: { tex: roadTexture, roughness: 0.92, metalness: 0 },
  plaza: { tex: plazaTexture, roughness: 0.90, metalness: 0 },
  track: { tex: trackTexture, roughness: 0.86, metalness: 0 },
  turf: { tex: turfTexture, roughness: 0.92, metalness: 0 },
  water: { tex: waterTexture, roughness: 0.25, metalness: 0.05 },
  roof: { tex: roofTexture, roughness: 0.90, metalness: 0 },
};
const MATERIALS = new Map();

/**
 * 克隆一张贴图并设置 UV 重复次数（只换 UV 变换，共享同一张画布与 GPU 贴图）。
 * 地面尺寸各不相同而规格相同，用它避免为每块地面各生成一张。
 * @param {THREE.Texture} tex
 * @param {number} rx  U 方向重复次数
 * @param {number} ry  V 方向重复次数
 * @returns {THREE.Texture}
 */
export function repeatTexture(tex, rx, ry) {
  const t = tex.clone();
  t.repeat.set(rx, ry);
  t.needsUpdate = true;
  return t;
}

/**
 * 取某类表面的标准材质（MeshStandardMaterial + 对应程序化贴图），同规格返回同一个材质对象。
 * @param {'facade'|'grass'|'road'|'plaza'|'track'|'turf'|'water'|'roof'} kind
 * @param {object} [spec]  该类贴图的参数；另可带 repeat: [rx, ry]（见 repeatTexture）
 * @returns {THREE.MeshStandardMaterial}
 */
export function surfaceMaterial(kind, spec = {}) {
  const def = SURFACES[kind];
  if (!def) throw new Error(`surfaceMaterial: 未知表面类型 "${kind}"`);
  const { repeat, ...rest } = spec;
  const key = `${kind}|${specKey(rest)}|${repeat ? repeat.join('x') : ''}`;
  const hit = MATERIALS.get(key);
  if (hit) return hit;
  const map = repeat ? repeatTexture(def.tex(rest), repeat[0], repeat[1]) : def.tex(rest);
  const mat = new THREE.MeshStandardMaterial({ map, roughness: def.roughness, metalness: def.metalness });
  mat.name = key;
  MATERIALS.set(key, mat);
  return mat;
}

/**
 * 设定各向异性（建议取 renderer.capabilities.getMaxAnisotropy()，不超过 16）。
 * 缓存里的贴图会一并更新；此前用 repeatTexture 克隆出来的需重新克隆或手动赋值。
 */
export function setAnisotropy(n) {
  ANISOTROPY = clamp(Math.round(n) || 1, 1, 16);
  for (const t of CACHE.values()) { t.anisotropy = ANISOTROPY; t.needsUpdate = true; }
  return ANISOTROPY;
}
export function getAnisotropy() { return ANISOTROPY; }

/** 缓存统计：entries 条目数 / requests 请求数 / hits 命中数 / misses 实际生成数。 */
export function getTextureStats() {
  return { entries: CACHE.size, requests: STATS.requests, hits: STATS.hits, misses: STATS.misses, materials: MATERIALS.size };
}

/** 清空贴图与材质缓存（主要给测试与热重载用）。调用后请一并丢弃已取到的贴图、克隆与材质引用。 */
export function clearTextureCache() {
  for (const t of CACHE.values()) t.dispose();
  for (const m of MATERIALS.values()) m.dispose();
  CACHE.clear();
  MATERIALS.clear();
  STATS.requests = STATS.hits = STATS.misses = 0;
}
