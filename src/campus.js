// 场景装配 —— 主轴（南大门 → 中轴路 → 升旗台 → 科教中心大楼）与其余楼群。
// （非官方个人作品，与广西科技大学无关。）
//
// 接口（固定，T4 / T6 / T8 按此对接）：
//   buildMainAxis({ THREE, layout, tex }) → { group, colliders: { rects, circles }, spawn, anchors }
//   buildRest({ THREE, layout, tex })     → 同结构（T6 填；目前是空壳）
//   colliders 是场景里「额外」的碰撞体（树、校名石墙、门柱、围栏、升旗平台、花坛……），
//   rects: [{ cx, cz, w, d, rot, kind }]（w 沿 X、d 沿 Z，rot = 0 即轴对齐）、circles: [{ x, z, r, kind }]。
//   建筑本体的碰撞体由 T4 的 makeColliders(layout, extra) 按 layout 生成，这里不重复给。
//
// 坐标：X 向东为正、Z 向南为正（北为 −Z）、Y 向上，单位米（与 layout.js 一致）。
// yaw：弧度，等于 stickman.group.rotation.y；0 = 朝 +Z（南），π = 朝北（−Z）。
//
// ── 约定（T6 接手 buildRest 时请沿用）─────────────────────────────────────
//   1. 底面（草地）由 buildMainAxis 建，buildRest 不要再建第二块底面。
//   2. 地面按 LAYERS 分层：同一层里的面片会互相重叠（道路交叉、铺地压路），
//      所以每一层除固定高差外还带 polygonOffset（factor = 0、units = −4·order），
//      远近、俯视都不会 z-fighting。T6 的道路 / 铺地 / 绿地请走 layerMat(ctx, kind, spec, 'road' …)。
//   3. 材质一律来自 tex.surfaceMaterial（不引用外部图片）；需要改 metalness / side 时用 layerMat 的克隆，
//      不要直接改缓存里的共享材质。
//   4. 树用 InstancedMesh（树干 + 树冠各一个），并把 UV 固定成一个点（setUvConst），
//      这样 'facade' + style:'plain' 的纯色材质在树冠上不会出现贴图暗带。
//   5. 文本贴图（校名）用 textCanvas() 现场画，不画校徽。

import { BUILDING_LOOK, DEFAULT_LOOK } from './data/look.js';

export const LAYERS = {
  ground:   { y: 0.0,   order: 0 },   // 草地底面
  roadCity: { y: 0.01,  order: 1 },   // 校外道路（文昌路）
  under:    { y: 0.015, order: 1.5 }, // 垫底面片：比路面宽一圈，压在路面 / 铺地之下，只为盖住边对边的细缝
  road:     { y: 0.02,  order: 2 },   // 校内道路（默认）
  roadTop:  { y: 0.025, order: 3 },   // 压在别的道路之上的道路（落客环道、中轴路）
  lawn:     { y: 0.03,  order: 4 },   // 草坪（带割草条纹）
  plaza:    { y: 0.04,  order: 5 },   // 铺地
  water:    { y: -0.15, order: 0 },   // 水面（底面在此处开了洞，不与任何面片共面）
  // ── T6 新增（buildRest 用；顺序号只影响 polygonOffset，见文件头约定 2）──
  //   注：压在底面之上的面片离底面 1–4 cm，order ≥ 2（偏移 ≥ 8 步）。底面只有 4 个顶点、6 个超大三角形，
  //   掠射角下它的深度插值误差远大于 24 位深度的一步（实测湖面 order 1、离底面 8 mm 时会被底面吃掉）。
  hill:      { y: 0.0,   order: 1 },    // 山体：平裙边压在公园绿地之下，坡面从绿地里升起来
  lake:      { y: 0.012, order: 3 },    // 湖面：底面没开洞，水面只比草地高 1.2 cm，比一切道路低
  green:     { y: 0.020, order: 4 },    // 成片绿地：高于底面与湖面，低于道路（道路压绿地）；与主轴草坪同 order 但互不重叠
  fieldBase: { y: 0.022, order: 4.5 },  // 田径场外框（红色颗粒面）
  field:     { y: 0.040, order: 5.5 },  // 田径场跑道与内场
  roadCity2: { y: 0.030, order: 2 },    // 校外道路：与 roadCity 相接 / 交叉的那几条各占一个 order
  roadCity3: { y: 0.032, order: 3 },
  road6:     { y: 0.035, order: 6 },    // 校内道路：按「相互交叉的两条路不同 order」自动分配（6 起），
  road7:     { y: 0.036, order: 7 },    //   交叉处由 order 大的一条压住，不靠 y 高差（远处 y 差会被深度精度吃掉）
  road8:     { y: 0.037, order: 8 },
  road9:     { y: 0.038, order: 9 },
  road10:    { y: 0.039, order: 10 },
  road11:    { y: 0.040, order: 11 },
  road12:    { y: 0.041, order: 12 },
};
export const OFFSET_UNITS = 4;        // polygonOffsetUnits = −OFFSET_UNITS · order

export const BAY = 3.4;                // 立面开间宽（米），与 textures.js 的建议一致
export const PARAPET = 1.0;            // 女儿墙高度（米）：墙身到 h − PARAPET，上面是一圈白压顶
export const WING_BAR = 13;            // 两翼回字形的边梁进深（米）
export const FONT_STACK = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC","Source Han Sans SC",sans-serif';

// ───────────────────────────── 上下文与材质 ─────────────────────────────

function makeCtx(THREE, layout, tex) {
  return {
    THREE, layout, tex,
    group: new THREE.Group(),
    rects: [], circles: [],
    mats: new Map(),          // 共享材质 → 分层克隆
    pools: layout.WATERS.filter((w) => w.shape === 'rect'),
  };
}

/** 取某类表面的材质；带 layer 时返回按 LAYERS 做了 polygonOffset 的克隆（同规格只克隆一次）。 */
export function layerMat(ctx, kind, spec = {}, layer = null) {
  const base = ctx.tex.surfaceMaterial(kind, spec);
  if (!layer) return base;
  const key = `${base.uuid}|${layer}`;
  let m = ctx.mats.get(key);
  if (!m) {
    m = base.clone();
    m.polygonOffset = true;
    m.polygonOffsetFactor = 0;
    m.polygonOffsetUnits = -OFFSET_UNITS * LAYERS[layer].order;
    m.name = `${base.name}|${layer}`;
    ctx.mats.set(key, m);
  }
  return m;
}

/** 在克隆材质上改几个参数（metalness / roughness / side …），返回新的独立材质。 */
export function tweakMat(mat, props) {
  const m = mat.clone();
  Object.assign(m, props);
  return m;
}

/** 把几何体的 UV 固定成一个点：纯色材质（'facade' + style:'plain'）不会带上贴图里的暗带。 */
export function setUvConst(geo, u = 0.5, v = 0.5) {
  const a = geo.attributes.uv;
  for (let i = 0; i < a.count; i++) a.setXY(i, u, v);
  a.needsUpdate = true;
  return geo;
}

// ───────────────────────────── 几何工具 ─────────────────────────────

/** 合并若干几何体（全部转成非索引），返回一个新的 BufferGeometry（position / normal / uv）。 */
export function mergeGeometries(THREE, geos) {
  const list = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const total = list.reduce((n, g) => n + g.attributes.position.count, 0);
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of list) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array.subarray(0, n * 3), o * 3);
    nor.set(g.attributes.normal.array.subarray(0, n * 3), o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array.subarray(0, n * 2), o * 2);
    o += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

/** 平面多边形 [[x,z],…] → 朝上的面片；UV = 世界坐标（米），配合 repeat = 1/tile 平铺。 */
export function polygonGeometry(THREE, poly) {
  const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);          // (x, y, 0) → (x, 0, −y)，即 z = −y
  return geo;
}

/**
 * 矩形底面（可带矩形洞）按网格细分。outer / holes 都是 [[x,z],…] 的轴对齐矩形。
 * 底面若只有几个超大三角形，掠射角下深度插值误差会把离地 1–4 cm 的道路 / 铺地吃掉（实测）；
 * 细分到每格 ≤ cell 米后消失。UV = (x, −z)，与 polygonGeometry 一致（世界坐标米，配合 repeat = 1/tile）。
 */
export function gridGroundGeometry(THREE, outer, holes = [], cell = 150) {
  const xs0 = Math.min(...outer.map((p) => p[0])), xs1 = Math.max(...outer.map((p) => p[0]));
  const zs0 = Math.min(...outer.map((p) => p[1])), zs1 = Math.max(...outer.map((p) => p[1]));
  const hx = [], hz = [];
  for (const h of holes) { hx.push(Math.min(...h.map((p) => p[0])), Math.max(...h.map((p) => p[0]))); hz.push(Math.min(...h.map((p) => p[1])), Math.max(...h.map((p) => p[1]))); }
  const lines = (a, b, edges) => {
    const set = [a, b, ...edges.filter((e) => e > a + 1e-6 && e < b - 1e-6)];
    const n = Math.max(1, Math.ceil((b - a) / cell));
    for (let i = 1; i < n; i++) {
      const v = a + ((b - a) * i) / n;
      if (edges.every((e) => Math.abs(e - v) > 12)) set.push(v);      // 离洞边太近的网格线让给洞边，避免细长条
    }
    return [...new Set(set)].sort((p, q) => p - q);
  };
  const xs = lines(xs0, xs1, hx), zs = lines(zs0, zs1, hz);
  const inHole = (x, z) => holes.some((h) => x > Math.min(...h.map((p) => p[0])) && x < Math.max(...h.map((p) => p[0])) && z > Math.min(...h.map((p) => p[1])) && z < Math.max(...h.map((p) => p[1])));
  const pos = [], nor = [], uv = [];
  const tri = (a, b, c) => { for (const [x, z] of [a, b, c]) { pos.push(x, 0, z); nor.push(0, 1, 0); uv.push(x, -z); } };
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) {
    const x0 = xs[i], x1 = xs[i + 1], z0 = zs[j], z1 = zs[j + 1];
    if (inHole((x0 + x1) / 2, (z0 + z1) / 2)) continue;
    tri([x0, z0], [x0, z1], [x1, z1]);
    tri([x0, z0], [x1, z1], [x1, z0]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  return geo;
}

/** 带洞的平面（底面开池洞用）。outer / holes 都是 [[x,z],…]。 */
export function polygonWithHolesGeometry(THREE, outer, holes = []) {
  const shape = new THREE.Shape(outer.map(([x, z]) => new THREE.Vector2(x, -z)));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/** 折线拐角圆化（Chaikin，端点不动）：把数据里的折角磨成小圆弧，免得一宽路在拐点处鼓出一块。 */
export function smoothPath(pts, iterations = 2) {
  let p = pts;
  for (let k = 0; k < iterations; k++) {
    if (p.length < 3) break;
    const out = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const a = p[i], b = p[i + 1];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    out.push(p[p.length - 1]);
    p = out;
  }
  return p;
}

/** 折线道路 → 带状面片（斜接拐角，一整条不重叠）。UV：u 沿路长、v 跨路宽（米 / tile）。 */
export function ribbonGeometry(THREE, pts, width, tile = 6) {
  const n = pts.length, hw = width / 2;
  const pos = [], uv = [], idx = [];
  let acc = 0;
  const dir = (a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const d0 = i > 0 ? dir(pts[i - 1], p) : null;
    const d1 = i < n - 1 ? dir(p, pts[i + 1]) : null;
    let d = d1 || d0;
    if (d0 && d1) { const sx = d0[0] + d1[0], sz = d0[1] + d1[1], l = Math.hypot(sx, sz) || 1; d = [sx / l, sz / l]; }
    const k = d0 && d1 ? 1 / Math.max(0.5, d[0] * d1[0] + d[1] * d1[1]) : 1;   // 斜接系数（夹角过大时封顶）
    if (i > 0) acc += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    const nx = -d[1], nz = d[0];
    pos.push(p[0] + nx * hw * k, 0, p[1] + nz * hw * k, p[0] - nx * hw * k, 0, p[1] - nz * hw * k);
    uv.push(acc / tile, 0, acc / tile, width / tile);
    if (i < n - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  // 保证朝上
  const A = new THREE.Vector3(pos[0], pos[1], pos[2]), B = new THREE.Vector3(pos[3], pos[4], pos[5]), C = new THREE.Vector3(pos[6], pos[7], pos[8]);
  const ny = B.clone().sub(A).cross(C.clone().sub(A)).y;
  if (ny < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } geo.setIndex(idx); }
  const nor = new Float32Array(pos.length);
  for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return geo;
}

/** 把多边形裁到 xmin ≤ x ≤ xmax（Sutherland–Hodgman）。 */
export function clipPolygonX(poly, xmin = -Infinity, xmax = Infinity) {
  const clip = (pts, keep, cut) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ka = keep(a), kb = keep(b);
      if (ka) out.push(a);
      if (ka !== kb) { const t = cut(a, b); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    return out;
  };
  let p = poly;
  if (xmin > -Infinity) p = clip(p, (q) => q[0] >= xmin, (a, b) => (xmin - a[0]) / (b[0] - a[0]));
  if (xmax < Infinity) p = clip(p, (q) => q[0] <= xmax, (a, b) => (xmax - a[0]) / (b[0] - a[0]));
  return p;
}

/** 矩形（中心 + 尺寸）→ 多边形点。 */
export function rectPoly(cx, cz, w, d) {
  return [[cx - w / 2, cz - d / 2], [cx + w / 2, cz - d / 2], [cx + w / 2, cz + d / 2], [cx - w / 2, cz + d / 2]];
}

/** 弓形（圆的一段 + 弦）：圆心 (cx,cz)、半径 r、直边在 chordZ、圆弧朝南（z 更大的一侧）。 */
export function segmentPoly(cx, cz, r, chordZ, steps = 48) {
  const s = Math.max(-1, Math.min(1, (chordZ - cz) / r));        // sinθ0
  const t0 = Math.asin(s), t1 = Math.PI - t0;
  const pts = [];
  for (let i = 0; i <= steps; i++) { const t = t1 + (t0 - t1) * (i / steps); pts.push([cx + r * Math.cos(t), cz + r * Math.sin(t)]); }
  return pts;
}

/** 折线上 z 处的 x（按 z 单调递减的折线用；主轴路、楼前路都满足）。 */
export function xAtZ(pts, z) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if ((z <= a[1] && z >= b[1]) || (z >= a[1] && z <= b[1])) {
      const t = b[1] === a[1] ? 0 : (z - a[1]) / (b[1] - a[1]);
      return a[0] + (b[0] - a[0]) * t;
    }
  }
  return pts[pts.length - 1][0];
}

// ───────────────────────────── 文本贴图 ─────────────────────────────

/**
 * 现场画一行文字的贴图（校名用；不画校徽）。字符逐个排，可设字距。
 * @param {object} o  { text, w, h（像素）, px（字号）, color, gap（字距像素）, bg（底色，可空）, stroke, strokeW, border }
 */
export function textCanvas(THREE, o) {
  const c = document.createElement('canvas');
  c.width = o.w; c.height = o.h;
  const g = c.getContext('2d');
  if (o.bg) { g.fillStyle = o.bg; g.fillRect(0, 0, o.w, o.h); }
  if (o.border) { g.strokeStyle = o.border; g.lineWidth = o.borderW || 6; g.strokeRect(g.lineWidth / 2, g.lineWidth / 2, o.w - g.lineWidth, o.h - g.lineWidth); }
  g.font = `${o.weight || 'bold'} ${o.px}px ${FONT_STACK}`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const chars = [...o.text];
  const ws = chars.map((ch) => g.measureText(ch).width);
  const gap = o.gap ?? o.px * 0.3;
  const total = ws.reduce((a, b) => a + b, 0) + gap * (chars.length - 1);
  let x = (o.w - total) / 2;
  const y = o.h / 2 + (o.dy || 0);
  for (let i = 0; i < chars.length; i++) {
    const cx = x + ws[i] / 2;
    if (o.stroke) { g.lineJoin = 'round'; g.lineWidth = o.strokeW || 6; g.strokeStyle = o.stroke; g.strokeText(chars[i], cx, y); }
    g.fillStyle = o.color; g.fillText(chars[i], cx, y);
    x += ws[i] + gap;
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// ───────────────────────────── 通用构件 ─────────────────────────────

function addMesh(ctx, geo, mat, o = {}) {
  const m = new ctx.THREE.Mesh(geo, mat);
  if (o.pos) m.position.set(o.pos[0], o.pos[1], o.pos[2]);
  if (o.rotY) m.rotation.y = o.rotY;
  if (o.name) m.name = o.name;
  m.castShadow = o.cast !== false;
  m.receiveShadow = o.receive !== false;
  (o.parent || ctx.group).add(m);
  return m;
}

/** 地面面片（朝上的平面 / 多边形 / 带状）。 */
function addFlat(ctx, geo, mat, layer, name) {
  const m = addMesh(ctx, geo, mat, { pos: [0, LAYERS[layer].y, 0], name, cast: false });
  m.userData.layer = layer;
  return m;
}

/** 把盒体顶 / 底面的 UV 改成世界坐标（米 / tile）：相邻体块的屋面拼在一起时贴图连续、看不到接缝。 */
export function worldRoofUV(THREE, geo, cx, cz, tile = 6) {
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 8; i < 16; i++) uv.setXY(i, (pos.getX(i) + cx) / tile, (pos.getZ(i) + cz) / tile);   // +y 面 8..11、−y 面 12..15
  uv.needsUpdate = true;
  return geo;
}

/**
 * 一段建筑体块：四面立面贴图（cols 按面宽 / BAY、rows = 层数）+ 屋顶色块。
 * faces 里为 false 的面不生成（与相邻体块贴合的内表面），避免共面闪烁。
 */
export function addBlock(ctx, o) {
  const { THREE, tex } = ctx;
  const w = o.x1 - o.x0, d = o.z1 - o.z0, h = o.y1 - o.y0;
  const cx = (o.x0 + o.x1) / 2, cz = (o.z0 + o.z1) / 2;
  const floors = o.floors ?? Math.max(1, Math.round(h / 3.8));
  const base = { style: o.style || 'grid', wall: o.wall || tex.PALETTE.wall, plinth: o.plinth !== false };
  if (o.glass) base.glass = o.glass;
  if (o.seed != null) base.seed = o.seed;
  const face = (len, over) => tex.surfaceMaterial('facade', { cols: Math.max(1, Math.round(len / BAY)), rows: floors, ...base, ...(over || {}) });
  const top = tex.surfaceMaterial('roof', { tone: o.roof || 'grey' });
  const under = o.under || top;
  const f = { px: true, nx: true, pz: true, nz: true, ...(o.faces || {}) };
  const mats = [
    f.px ? face(d, o.pxSpec) : null, f.nx ? face(d, o.nxSpec) : null,
    o.noTop ? null : top, o.noBottom ? null : under,
    f.pz ? face(w, o.pzSpec) : null, f.nz ? face(w, o.nzSpec) : null,
  ];
  const geo = worldRoofUV(THREE, new THREE.BoxGeometry(w, h, d), cx, cz);
  const mesh = new THREE.Mesh(geo, mats);
  mesh.position.set(cx, (o.y0 + o.y1) / 2, cz);
  mesh.castShadow = true; mesh.receiveShadow = true;
  if (o.name) mesh.name = o.name;
  ctx.group.add(mesh);
  return mesh;
}

/** 屋顶女儿墙：一圈白压顶（侧面 plain、顶面屋顶色块）。 */
export function addParapet(ctx, o) {
  const { THREE, tex } = ctx;
  const w = o.x1 - o.x0, d = o.z1 - o.z0, h = o.y1 - o.y0;
  const cx = (o.x0 + o.x1) / 2, cz = (o.z0 + o.z1) / 2;
  const side = tex.surfaceMaterial('facade', { cols: 1, rows: 1, style: 'plain', wall: o.wall || '#f1f0ea', plinth: false, cellW: 128, cellH: 128 });
  const top = tex.surfaceMaterial('roof', { tone: o.roof || 'grey' });
  const f = { px: true, nx: true, pz: true, nz: true, ...(o.faces || {}) };
  const mats = [f.px ? side : null, f.nx ? side : null, top, null, f.pz ? side : null, f.nz ? side : null];
  const geo = worldRoofUV(THREE, new THREE.BoxGeometry(w, h, d), cx, cz);
  const mesh = new THREE.Mesh(geo, mats);
  mesh.position.set(cx, (o.y0 + o.y1) / 2, cz);
  mesh.castShadow = true; mesh.receiveShadow = true;
  if (o.name) mesh.name = o.name;
  ctx.group.add(mesh);
  return mesh;
}

/** 纯色材质（走 tex.surfaceMaterial 的 facade / plain，不引入新贴图种类）。 */
export function plainMat(ctx, color, o = {}) {
  return ctx.tex.surfaceMaterial('facade', { cols: 1, rows: 1, style: 'plain', wall: color, plinth: false, cellW: 128, cellH: 128, ...o });
}

/** 两翼回字形的四条边梁矩形（供 T4 拆碰撞体用）。 */
export function ringRects(b, bar = WING_BAR) {
  const x0 = b.cx - b.w / 2, x1 = b.cx + b.w / 2, z0 = b.cz - b.d / 2, z1 = b.cz + b.d / 2;
  return [
    { cx: (x0 + x1) / 2, cz: z1 - bar / 2, w: b.w, d: bar, rot: 0, kind: 'building' },   // 南
    { cx: (x0 + x1) / 2, cz: z0 + bar / 2, w: b.w, d: bar, rot: 0, kind: 'building' },   // 北
    { cx: x0 + bar / 2, cz: (z0 + z1) / 2, w: bar, d: b.d - 2 * bar, rot: 0, kind: 'building' },   // 西
    { cx: x1 - bar / 2, cz: (z0 + z1) / 2, w: bar, d: b.d - 2 * bar, rot: 0, kind: 'building' },   // 东
  ];
}

// ───────────────────────────── 主轴：地面系统 ─────────────────────────────

function buildGround(ctx) {
  const { THREE, layout, tex } = ctx;
  // 底面：校园边界外接矩形 + 2500 m；景观水池处开洞，水面才能低于地面
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of layout.BOUNDARY) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  const pad = 2500;                 // 留足外扩，地面边缘落在雾里
  const outer = rectPoly((minX + maxX) / 2, (minZ + maxZ) / 2, maxX - minX + 2 * pad, maxZ - minZ + 2 * pad);
  const holes = ctx.pools.map((p) => rectPoly(p.cx, p.cz, p.w, p.d));
  const mat = layerMat(ctx, 'grass', { tile: 8, stripes: 0, repeat: [1 / 8, 1 / 8] }, 'ground');
  // 细分到每格 ≤ 150 m：底面若只有 6 个超大三角形，掠射角下深度插值误差会把贴地面片吃掉（T6 实测）
  addFlat(ctx, gridGroundGeometry(THREE, outer, holes, 150), mat, 'ground', 'ground');
}

function buildRoads(ctx) {
  const { THREE, layout } = ctx;
  const road = (id) => layout.ROADS.find((r) => r.id === id);
  const add = (r, layer, spec = {}, smooth = 0) => {
    const pts = smooth ? smoothPath(r.points, smooth) : r.points;
    return addFlat(ctx, ribbonGeometry(THREE, pts, r.width, 6), layerMat(ctx, 'road', { tile: 6, ...spec }, layer), layer, 'road-' + r.id);
  };

  add(road('wenchang'), 'roadCity', { joint: 0, tone: '#b3b0a9' });   // 文昌路（校外，车行道）
  add(road('liliu'), 'road');
  add(road('fore-road'), 'road');
  add(road('gate-arc'), 'roadTop');
  add(road('axis'), 'roadTop', {}, 1);
  // 垫底：比路面每侧宽 0.6 m、压在铺地与路面之下，避免「路面与铺地边对边」处露出草色细缝
  for (const id of ['axis', 'fore-road']) {
    const r = road(id);
    if (!r) continue;
    const pts = id === 'axis' ? smoothPath(r.points, 1) : r.points;
    addFlat(ctx, ribbonGeometry(THREE, pts, r.width + 1.2, 6), layerMat(ctx, 'road', { tile: 6 }, 'under'), 'under', 'road-under-' + id);
  }

  // 池上通道：两块水池之间、中轴路两侧各有 2 m 窄缝，用同材质路面垫满（垫在路面之下）
  const axis = road('axis');
  if (axis) {
    for (const p of ctx.pools) {
      const xc = xAtZ(axis.points, p.cz);
      const xe = p.cx < xc ? p.cx + p.w / 2 : p.cx - p.w / 2;       // 靠中轴路一侧的池沿
      if (Math.abs(xe - xc) > axis.width / 2 + 4) continue;         // 只处理夹着中轴路的水池
      addFlat(ctx, polygonGeometry(THREE, rectPoly((xe + xc) / 2, p.cz, Math.abs(xc - xe), p.d)),
        layerMat(ctx, 'road', { tile: 6 }, 'under'), 'under', 'causeway-' + p.id);
    }
  }

  // 门前铺地：落客环道与校名石墙之间的硬质场地（环道压在它上面）
  const arc = road('gate-arc');
  if (arc) {
    const gate = layout.GATES.filter((g) => g.kind === 'gate');
    const gx0 = Math.min(...gate.map((g) => g.x0)), gx1 = Math.max(...gate.map((g) => g.x1));
    const wall = layout.GATES.find((g) => g.kind === 'wall');
    const zWall = wall ? wall.z + wall.thickness / 2 : -34.6;
    const a = arc.points[0], z = arc.points[arc.points.length - 1][1];
    const poly = [...smoothPath(arc.points, 2), [gx1, z], [gx1, zWall], [gx0, zWall], [gx0, a[1]]];
    addFlat(ctx, polygonGeometry(THREE, poly), layerMat(ctx, 'road', { tile: 6, wear: false }, 'road'), 'road', 'gate-forecourt');
  }
}

function buildPlazas(ctx) {
  const { THREE, layout } = ctx;
  const plaza = (id) => layout.PLAZAS.find((p) => p.id === id);
  const mat = layerMat(ctx, 'plaza', { tile: 6, repeat: [1 / 6, 1 / 6] }, 'plaza');
  const axis = layout.ROADS.find((r) => r.id === 'axis');

  const gp = plaza('gate-plaza');
  if (gp) addFlat(ctx, polygonGeometry(THREE, rectPoly(gp.cx, gp.cz, gp.w, gp.d)), mat, 'plaza', 'plaza-gate');

  // 升旗台弓形铺地：让出中轴路（路从中间穿过）
  const fp = plaza('flag-platform');
  const fore = layout.ROADS.find((r) => r.id === 'fore-road');
  if (fp && fp.shape === 'segment') {
    const seg = segmentPoly(fp.cx, fp.cz, fp.r, fp.chordZ);
    // 数据里弦在 z=−175、楼前东西路南缘在 z=−178，中间 3 m 补同材质铺地，避免出现一条草色细带
    if (fore) {
      const zr = fore.points[0][1] + fore.width / 2;
      if (zr < fp.chordZ) seg.push([seg[seg.length - 1][0], zr], [seg[0][0], zr]);
    }
    const half = axis ? axis.width / 2 : 9;
    const xc = axis ? xAtZ(axis.points, fp.chordZ) : fp.cx;
    const grey = layerMat(ctx, 'plaza', { tile: 6, tone: '#d6d2c8', repeat: [1 / 6, 1 / 6] }, 'plaza');
    const west = clipPolygonX(seg, -Infinity, xc - half), east = clipPolygonX(seg, xc + half, Infinity);
    if (west.length > 2) addFlat(ctx, polygonGeometry(THREE, west), grey, 'plaza', 'plaza-flag-w');
    if (east.length > 2) addFlat(ctx, polygonGeometry(THREE, east), grey, 'plaza', 'plaza-flag-e');
  }

  // 楼前铺地：楼前东西路北缘以北、科教中心南立面以南、两翼之间；同样让出中轴路
  const k = layout.BUILDINGS.find((b) => b.id === 'kejiao');
  const wings = layout.BUILDINGS.filter((b) => b.id === 'kejiao-west' || b.id === 'east-wing');
  if (k && wings.length === 2 && axis && fore) {
    const x0 = Math.min(...wings.map((b) => b.cx + b.w / 2)), x1 = Math.max(...wings.map((b) => b.cx - b.w / 2));
    const z0 = k.cz + k.d / 2, z1 = fore.points[0][1] - fore.width / 2;      // 贴楼前东西路北缘
    const half = axis.width / 2, xc = xAtZ(axis.points, z0);
    const mid = (z0 + z1) / 2, dep = z1 - z0;
    addFlat(ctx, polygonGeometry(THREE, rectPoly((x0 + xc - half) / 2, mid, xc - half - x0, dep)), mat, 'plaza', 'plaza-fore-w');
    addFlat(ctx, polygonGeometry(THREE, rectPoly((x1 + xc + half) / 2, mid, x1 - xc - half, dep)), mat, 'plaza', 'plaza-fore-e');
  }

  // 门洞内的地面：中轴路只画到南立面，门洞里补一块与楼前铺地同材质的铺地（按门洞全宽），
  // 从南立面外 0.5 m 一直通到北立面外 0.5 m —— 门洞整栋进深贯通，地面不留草色
  if (k) {
    const p = k.portal || { x0: k.cx - 12, x1: k.cx + 12 };
    const z0 = k.cz - k.d / 2 - 0.5, z1 = k.cz + k.d / 2 + 0.5;
    addFlat(ctx, polygonGeometry(THREE, rectPoly((p.x0 + p.x1) / 2, (z0 + z1) / 2, p.x1 - p.x0, z1 - z0)),
      mat, 'plaza', 'plaza-portal');
  }
}

function buildLawns(ctx) {
  const { THREE, layout } = ctx;
  let seed = 101;
  for (const g of layout.GREENS) {
    if (!g.poly) continue;
    const mat = layerMat(ctx, 'grass', { tile: 24, stripes: 4, axis: 'u', seed: seed++, repeat: [1 / 24, 1 / 24] }, 'lawn');
    addFlat(ctx, polygonGeometry(THREE, g.poly), mat, 'lawn', 'lawn-' + g.id);
  }
}

function buildWaters(ctx) {
  const { THREE, tex } = ctx;
  const RIM_W = 0.6, RIM_H = 0.35, yW = LAYERS.water.y;
  const stone = plainMat(ctx, '#cfcbc1');
  for (const p of ctx.pools) {
    const { cx, cz, w, d } = p;
    const parts = [];
    const box = (bw, bh, bd, x, y, z) => { const g = new THREE.BoxGeometry(bw, bh, bd); g.translate(x, y, z); parts.push(g); };
    // 石沿：一圈矮石沿，落在池口外侧（底面的洞就开在池口上，石沿压住洞边）
    box(w + 2 * RIM_W, RIM_H, RIM_W, 0, RIM_H / 2, -d / 2 - RIM_W / 2);
    box(w + 2 * RIM_W, RIM_H, RIM_W, 0, RIM_H / 2, d / 2 + RIM_W / 2);
    box(RIM_W, RIM_H, d, -w / 2 - RIM_W / 2, RIM_H / 2, 0);
    box(RIM_W, RIM_H, d, w / 2 + RIM_W / 2, RIM_H / 2, 0);
    // 池壁：从石沿顶一直到水面以下，四面朝池内
    const wh = RIM_H - yW + 0.05, wy = (RIM_H + yW - 0.05) / 2;
    const plane = (pw, x, z, ry) => { const g = new THREE.PlaneGeometry(pw, wh); g.rotateY(ry); g.translate(x, wy, z); parts.push(g); };
    plane(w, 0, -d / 2, 0);                 // 北壁，朝南（池内）
    plane(w, 0, d / 2, Math.PI);            // 南壁，朝北
    plane(d, -w / 2, 0, Math.PI / 2);       // 西壁，朝东
    plane(d, w / 2, 0, -Math.PI / 2);       // 东壁，朝西
    const rim = addMesh(ctx, mergeGeometries(THREE, parts), stone, { pos: [cx, 0, cz], name: 'water-rim-' + p.id });
    rim.userData.pool = p.id;
    const wg = new THREE.PlaneGeometry(w, d);
    wg.rotateX(-Math.PI / 2);
    addMesh(ctx, wg, tex.surfaceMaterial('water', { tile: 10, repeat: [w / 10, d / 10] }), { pos: [cx, yW, cz], name: 'water-' + p.id, cast: false });
  }
}

// ───────────────────────────── 主轴：南大门 ─────────────────────────────

function buildGate(ctx) {
  const { THREE, layout, tex } = ctx;
  const g = (kind) => layout.GATES.filter((x) => x.kind === kind);
  const wall = g('wall')[0];
  if (!wall) return;
  const stone = '#e4d6c3';
  const wLen = wall.x1 - wall.x0, wcx = (wall.x0 + wall.x1) / 2;
  // 校名石墙（墙身走 facade / plain；校名是现场画的文字贴图）。
  // 石墙南面朝外（向阳），北面朝门内（背光）；贴图在 canvas 最上面一行取样，给北面一点提亮
  const wallMat = plainMat(ctx, stone);
  const wallShade = tweakMat(wallMat, { emissive: new THREE.Color('#6b6257'), emissiveIntensity: 0.55 });   // 北面（背光）略微提亮
  addMesh(ctx, new THREE.BoxGeometry(wLen, wall.h, wall.thickness), [wallMat, wallMat, wallMat, wallMat, wallMat, wallShade],
    { pos: [wcx, wall.h / 2, wall.z], name: 'gate-wall' });
  // 石墙顶上的压顶石
  addMesh(ctx, new THREE.BoxGeometry(wLen + 0.5, 0.22, wall.thickness + 0.5), plainMat(ctx, '#efe6d8'),
    { pos: [wcx, wall.h + 0.11, wall.z], name: 'gate-wall-cap' });
  ctx.rects.push({ cx: wcx, cz: wall.z, w: wLen, d: wall.thickness, rot: 0, kind: 'gate-wall' });

  // 校名：南面（校外）与北面（门内）各一块，金字；不画校徽。
  // 文字用 toneMapped: false 的独立材质，保证背光面（北面）也读得清
  const tW = Math.min(wLen - 6, 30), tH = tW * 200 / 2400;
  const signTex = textCanvas(THREE, { text: wall.text || '广西科技大学', w: 2400, h: 200, px: 160, gap: 100, color: '#f0c040', stroke: 'rgba(60,40,10,0.9)', strokeW: 12 });
  const signMat = new THREE.MeshBasicMaterial({ map: signTex, transparent: true, alphaTest: 0.3, toneMapped: false });
  for (const s of [1, -1]) {
    const pg = new THREE.PlaneGeometry(tW, tH);
    addMesh(ctx, pg, signMat, { pos: [wcx, wall.h / 2 + 0.02, wall.z + s * (wall.thickness / 2 + 0.03)], rotY: s > 0 ? 0 : Math.PI, name: 'gate-wall-text', cast: false, receive: false });
  }

  // 门柱（红）+ 白色柱帽
  const red = plainMat(ctx, '#a8372d'), capMat = plainMat(ctx, '#eeeae0');
  for (const p of g('pillar')) {
    addMesh(ctx, new THREE.BoxGeometry(p.w, p.h, p.d), red, { pos: [p.cx, p.h / 2, p.cz], name: p.id });
    addMesh(ctx, new THREE.BoxGeometry(p.w + 0.3, 0.35, p.d + 0.3), capMat, { pos: [p.cx, p.h + 0.175, p.cz], name: p.id + '-cap' });
    ctx.rects.push({ cx: p.cx, cz: p.cz, w: p.w, d: p.d, rot: 0, kind: 'gate-pillar' });
  }

  // 电动伸缩门：收拢在紧贴石墙（门柱）的一端，外侧留出约 32 m 的可通行缺口；地上留一道滑轨
  const metal = tweakMat(plainMat(ctx, '#9aa0a6'), { metalness: 0.65, roughness: 0.38 });
  const bars = [];
  const STACK = 3.0, trackMat = plainMat(ctx, '#8b8f93');
  for (const gt of g('gate')) {
    const near = Math.abs(gt.x0 - wcx) < Math.abs(gt.x1 - wcx) ? gt.x0 : gt.x1;   // 紧贴石墙的一端
    const dir = Math.sign(near - wcx) || 1;                                       // 从石墙往外
    const lo = Math.min(near, near + dir * STACK), hi = Math.max(near, near + dir * STACK);
    for (let i = 0; i < 14; i++) bars.push([lo + 0.12 + (i * (STACK - 0.24)) / 13, gt.z]);
    for (const y of [0.12, gt.h - 0.1]) addMesh(ctx, new THREE.BoxGeometry(STACK, 0.08, 0.1), metal, { pos: [(lo + hi) / 2, y, gt.z], name: gt.id + '-rail' });
    addMesh(ctx, new THREE.BoxGeometry(gt.x1 - gt.x0, 0.03, 0.14), trackMat, { pos: [(gt.x0 + gt.x1) / 2, LAYERS.roadTop.y + 0.012, gt.z], name: gt.id + '-track', cast: false });
    ctx.rects.push({ cx: (lo + hi) / 2, cz: gt.z, w: STACK, d: 0.7, rot: 0, kind: 'gate' });
  }
  const barGeo = new THREE.BoxGeometry(0.06, 1.5, 0.06);
  barGeo.translate(0, 0.75 + 0.04, 0);
  const barMesh = new THREE.InstancedMesh(barGeo, metal, bars.length);
  const m4 = new THREE.Matrix4();
  bars.forEach(([x, z], i) => { m4.makeTranslation(x, 0, z); barMesh.setMatrixAt(i, m4); });
  barMesh.instanceMatrix.needsUpdate = true;
  barMesh.castShadow = true; barMesh.receiveShadow = true; barMesh.name = 'gate-bars';
  ctx.group.add(barMesh);

  // 校园围墙：从电动门两端一直接到校园边界
  const fenceMat = plainMat(ctx, '#d6d1c4');
  const b = layout.BOUNDARY;
  const edgeX = (z, side) => {            // 边界多边形在给定 z 处、给定一侧（西 / 东）的 x
    let best = null;
    for (let i = 0; i < b.length; i++) {
      const p = b[i], q = b[(i + 1) % b.length];
      if ((p[1] - z) * (q[1] - z) > 0) continue;
      const t = (z - p[1]) / (q[1] - p[1]);
      const x = p[0] + (q[0] - p[0]) * t;
      if (best == null || (side < 0 ? x < best : x > best)) best = x;
    }
    return best;
  };
  const gates = g('gate');
  const ends = [[Math.min(...gates.map((x) => x.x0)), -1], [Math.max(...gates.map((x) => x.x1)), 1]];
  for (const [x0, side] of ends) {
    const x1 = edgeX(wall.z, side);
    if (x1 == null || Math.abs(x1 - x0) < 4) continue;
    const lo = Math.min(x0, x1), hi = Math.max(x0, x1), len = hi - lo, FH = 1.9, FT = 0.35;
    addMesh(ctx, new THREE.BoxGeometry(len, FH, FT), fenceMat, { pos: [(lo + hi) / 2, FH / 2, wall.z], name: 'gate-fence' + (side < 0 ? '-w' : '-e') });
    ctx.rects.push({ cx: (lo + hi) / 2, cz: wall.z, w: len, d: FT, rot: 0, kind: 'fence' });
  }
}

// ───────────────────────────── 主轴：花坛 / 升旗台 ─────────────────────────────

function buildFlowerBed(ctx) {
  const { THREE, layout } = ctx;
  const fb = layout.PLAZAS.find((p) => p.id === 'flower-bed');
  if (!fb) return;
  const H = 0.5;
  const curb = new THREE.CylinderGeometry(fb.r, fb.r, H, 64);
  addMesh(ctx, curb, plainMat(ctx, '#cbc7bd'), { pos: [fb.cx, H / 2, fb.cz], name: 'flower-bed-curb' });
  const turf = new THREE.CircleGeometry(fb.r - 0.55, 64);
  turf.rotateX(-Math.PI / 2);
  setUvConst(turf);
  addMesh(ctx, turf, plainMat(ctx, '#5f9143'), { pos: [fb.cx, H + 0.012, fb.cz], name: 'flower-bed-green', cast: false });
  // 景石：主石 + 两块配石
  const rockMat = tweakMat(plainMat(ctx, '#c8963e'), { flatShading: true });
  const rocks = [[0, 0, 2.7, 1.7, 1.9, 0.5], [-2.9, 1.4, 1.2, 0.8, 1.0, 1.3], [2.4, -1.9, 1.0, 0.7, 0.9, 2.2]];
  for (const [dx, dz, sx, sy, sz, ry] of rocks) {
    const rg = new THREE.IcosahedronGeometry(1, 1);
    rg.scale(sx, sy, sz);
    rg.rotateY(ry);
    setUvConst(rg);
    addMesh(ctx, rg, rockMat, { pos: [fb.cx + dx, H + sy * 0.72, fb.cz + dz], name: 'flower-bed-rock' });
  }
  ctx.circles.push({ x: fb.cx, z: fb.cz, r: fb.r, kind: 'flower-bed' });
}

function buildFlagPlatform(ctx) {
  const { THREE, layout } = ctx;
  const fp = layout.PLAZAS.find((p) => p.id === 'flag-platform');
  if (!fp) return;
  const axis = layout.ROADS.find((r) => r.id === 'axis');
  const px = axis ? xAtZ(axis.points, fp.chordZ) : fp.cx;      // 北缘（弦）中点
  const W = 14, D = 5, H = 0.6, pz = fp.chordZ - D / 2;
  addMesh(ctx, new THREE.BoxGeometry(W, H, D), plainMat(ctx, '#d8d4ca'), { pos: [px, H / 2, pz], name: 'flag-platform' });
  addMesh(ctx, new THREE.BoxGeometry(W + 0.8, 0.12, D + 0.8), plainMat(ctx, '#e6e2d8'), { pos: [px, 0.06, pz], name: 'flag-platform-step' });
  ctx.rects.push({ cx: px, cz: pz, w: W, d: D, rot: 0, kind: 'flag-platform' });
  // 旗杆 + 素面红旗（不画国旗图案）
  const POLE_H = 21;
  const pole = new THREE.CylinderGeometry(0.07, 0.12, POLE_H, 12);
  pole.translate(0, POLE_H / 2, 0);
  addMesh(ctx, pole, tweakMat(plainMat(ctx, '#c9cdd2'), { metalness: 0.7, roughness: 0.32 }), { pos: [px, H, pz], name: 'flag-pole' });
  const fg = new THREE.PlaneGeometry(3.6, 2.4);
  setUvConst(fg);
  addMesh(ctx, fg, tweakMat(plainMat(ctx, '#c8102e'), { side: THREE.DoubleSide }), { pos: [px + 1.9, H + POLE_H - 1.5, pz], name: 'flag' });
  ctx.circles.push({ x: px, z: pz, r: 0.35, kind: 'flag-pole' });
}

// ───────────────────────────── 主轴：主楼群 ─────────────────────────────

function buildKejiao(ctx) {
  const { THREE, layout, tex } = ctx;
  const k = layout.BUILDINGS.find((b) => b.id === 'kejiao');
  if (!k) return;
  const x0 = k.cx - k.w / 2, x1 = k.cx + k.w / 2, z0 = k.cz - k.d / 2, z1 = k.cz + k.d / 2;
  const yTop = k.h - PARAPET;
  const p = k.portal || { x0: k.cx - 12, x1: k.cx + 12, h: 19 };
  const portalSpec = { style: 'band', glass: '#5b7893' };      // 门洞两侧：玻璃幕墙面
  const common = { z0, z1, floors: k.floors, style: 'grid', wall: tex.PALETTE.wall, roof: 'grey' };

  // 门洞左右两段 + 门洞上方的连体（门洞整栋进深贯通，可走进去）
  addBlock(ctx, { ...common, x0, x1: p.x0, y0: 0, y1: yTop, pxSpec: portalSpec, name: 'kejiao-w' });
  addBlock(ctx, { ...common, x0: p.x1, x1, y0: 0, y1: yTop, nxSpec: portalSpec, name: 'kejiao-e' });
  const bridgeFloors = Math.max(1, Math.round((yTop - p.h) / (yTop / k.floors)));
  const bandSpec = { style: 'band', pier: 4 };                              // 门洞上方：带形窗（对照官网照片）
  addBlock(ctx, { ...common, x0: p.x0, x1: p.x1, y0: p.h, y1: yTop, floors: bridgeFloors, plinth: false, pzSpec: bandSpec, nzSpec: bandSpec, faces: { px: false, nx: false }, name: 'kejiao-bridge' });
  addParapet(ctx, { x0, x1: p.x0, z0, z1, y0: yTop, y1: k.h, name: 'kejiao-w-cap' });
  addParapet(ctx, { x0: p.x1, x1, z0, z1, y0: yTop, y1: k.h, name: 'kejiao-e-cap' });
  addParapet(ctx, { x0: p.x0, x1: p.x1, z0, z1, y0: yTop, y1: k.h, faces: { px: false, nx: false }, name: 'kejiao-bridge-cap' });

  // 楼顶校名：门洞上方、屋顶南缘的立牌（蓝字白底，不画校徽）
  const sW = 32, sH = 4.6, sy = k.h + 0.4;
  const signTex = textCanvas(THREE, { text: '广西科技大学', w: 2048, h: 294, px: 200, gap: 44, color: '#1f5fa8', bg: '#edf2f7', border: '#9fb6cf', borderW: 8 });
  const board = plainMat(ctx, '#e9edf1');
  const sign = new THREE.Mesh(new THREE.BoxGeometry(sW, sH, 0.5), [board, board, board, board, new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.7 }), board]);
  sign.position.set((p.x0 + p.x1) / 2, sy + sH / 2, z1 - 2.2);
  sign.castShadow = true; sign.receiveShadow = true; sign.name = 'kejiao-sign';
  ctx.group.add(sign);
}

function buildWings(ctx) {
  const { layout, tex } = ctx;
  const bar = WING_BAR;
  for (const b of layout.BUILDINGS) {
    if (b.id !== 'kejiao-west' && b.id !== 'east-wing') continue;
    const x0 = b.cx - b.w / 2, x1 = b.cx + b.w / 2, z0 = b.cz - b.d / 2, z1 = b.cz + b.d / 2;
    const yTop = b.h - PARAPET;
    const common = { y0: 0, y1: yTop, floors: b.floors, style: 'band', wall: tex.PALETTE.wallWarm, roof: 'brown' };
    // 回字形：南北两条通长边梁 + 东西两条夹在中间，内院留空
    addBlock(ctx, { ...common, x0, x1, z0: z1 - bar, z1, name: b.id + '-s' });
    addBlock(ctx, { ...common, x0, x1, z0, z1: z0 + bar, name: b.id + '-n' });
    addBlock(ctx, { ...common, x0, x1: x0 + bar, z0: z0 + bar, z1: z1 - bar, faces: { pz: false, nz: false }, name: b.id + '-w' });
    addBlock(ctx, { ...common, x0: x1 - bar, x1, z0: z0 + bar, z1: z1 - bar, faces: { pz: false, nz: false }, name: b.id + '-e' });
    addParapet(ctx, { x0, x1, z0: z1 - bar, z1, y0: yTop, y1: b.h, roof: 'brown', name: b.id + '-s-cap' });
    addParapet(ctx, { x0, x1, z0, z1: z0 + bar, y0: yTop, y1: b.h, roof: 'brown', name: b.id + '-n-cap' });
    addParapet(ctx, { x0, x1: x0 + bar, z0: z0 + bar, z1: z1 - bar, y0: yTop, y1: b.h, roof: 'brown', faces: { pz: false, nz: false }, name: b.id + '-w-cap' });
    addParapet(ctx, { x0: x1 - bar, x1, z0: z0 + bar, z1: z1 - bar, y0: yTop, y1: b.h, roof: 'brown', faces: { pz: false, nz: false }, name: b.id + '-e-cap' });
  }
}

// ───────────────────────────── 主轴：行道树与绿化 ─────────────────────────────

/** 大王椰：细高树干 + 一圈下垂的羽状叶（合并成一个几何体，便于实例化）。 */
function palmGeometries(THREE) {
  const trunk = new THREE.CylinderGeometry(0.26, 0.42, 10, 8);
  trunk.translate(0, 5, 0);
  setUvConst(trunk);
  const fronds = [];
  const N = 18;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + (i % 2) * 0.17;
    const lift = i % 3 === 0 ? 0.62 : i % 3 === 1 ? 0.18 : -0.32;       // 上 / 平 / 下垂
    const g = new THREE.SphereGeometry(1, 6, 4);
    g.scale(0.38, 0.09, 2.4);
    g.translate(0, 0, 2.0);
    g.rotateX(-lift);
    g.rotateY(a);
    fronds.push(g);
  }
  const core = new THREE.SphereGeometry(0.55, 8, 6);
  fronds.push(core);
  const crown = mergeGeometries(THREE, fronds);
  crown.translate(0, 10.1, 0);                 // 树冠在树干顶
  setUvConst(crown);
  return { trunk, crown };
}

function roundTreeGeometries(THREE) {
  const trunk = new THREE.CylinderGeometry(0.16, 0.22, 2.8, 6);
  trunk.translate(0, 1.4, 0);
  setUvConst(trunk);
  const crown = new THREE.IcosahedronGeometry(2.5, 1);
  crown.scale(1, 0.9, 1);
  crown.translate(0, 4.3, 0);
  setUvConst(crown);
  return { trunk, crown };
}

function buildTrees(ctx) {
  const { THREE, layout } = ctx;
  const axis = layout.ROADS.find((r) => r.id === 'axis');
  const palms = [];
  // 中轴路两侧（花坛以北到升旗台弧边）
  if (axis) {
    const off = axis.width / 2 + 3.5;
    for (const z of [-104, -118, -132, -144]) {
      const xc = xAtZ(axis.points, z);
      palms.push([xc - off, z], [xc + off, z]);
    }
  }
  // 景观水池北缘
  for (const p of ctx.pools) {
    const x0 = p.cx - p.w / 2 + 6, x1 = p.cx + p.w / 2 - 6, n = 8;
    for (let i = 0; i < n; i++) palms.push([x0 + ((x1 - x0) * i) / (n - 1), p.cz - p.d / 2 - 2.6]);
  }
  // 大门内、校名石墙后面
  for (const x of [-42, -25, 29, 46]) palms.push([x, -41.5]);

  const rounds = [];
  // 升旗台两侧、科教中心门前
  rounds.push([-23, -169], [19, -169], [-34, -222.5], [25, -222.5]);
  // 大草坪外缘
  for (const z of [-92, -109, -126, -143, -160, -176]) rounds.push([-139.5, z], [142.5, z]);
  // 落客环道内的绿岛（留出中轴正前方，门外看门洞不被挡）
  rounds.push([-30, -1], [-13, -6], [15, -6], [32, -1]);

  const mk = (geos, list, trunkColor, leafColor, name) => {
    const m4 = new THREE.Matrix4();
    const t = new THREE.InstancedMesh(geos.trunk, plainMat(ctx, trunkColor), list.length);
    const c = new THREE.InstancedMesh(geos.crown, plainMat(ctx, leafColor), list.length);
    list.forEach(([x, z], i) => {
      m4.makeTranslation(x, 0, z);
      t.setMatrixAt(i, m4); c.setMatrixAt(i, m4);
      ctx.circles.push({ x, z, r: 0.5, kind: 'tree' });
    });
    for (const im of [t, c]) { im.instanceMatrix.needsUpdate = true; im.castShadow = true; im.receiveShadow = true; im.name = name; ctx.group.add(im); }
  };
  mk(palmGeometries(THREE), palms, '#8a7a66', '#3f7d3a', 'palm');
  mk(roundTreeGeometries(THREE), rounds, '#6e5238', '#4a8a40', 'round-tree');
}

// ───────────────────────────── T6：其余楼群与地物 ─────────────────────────────
// （以下常量 / 工具 / buildRest 由 T6 补；buildMainAxis 与上面的共享工具不动。）

const TAU = Math.PI * 2;
const MAIN_AXIS_BUILDINGS = new Set(['kejiao', 'kejiao-west', 'east-wing']);      // 主轴三栋由 buildMainAxis 建
const MAIN_AXIS_ROADS = new Set(['axis', 'fore-road', 'gate-arc', 'liliu', 'wenchang']);
const MAIN_AXIS_ROADTOP = new Set(['axis', 'gate-arc']);                          // 主轴压在最上面的两条路
const CITY_ROADS = new Set(['tanzhong', 'xueyuan', 'donghuan']);                  // 校外道路
// 螺蛳山剖面（归一化半径 r = 椭圆方程的平方根）：0..top 山顶平台，top..skirt 坡面，skirt..1 平裙边，>1 埋在底面以下
const HILL_SHAPE = { top: 0.09, skirt: 0.88, base: 0.01, out: -0.3 };
const PAD_BLEND = 14;          // 建筑场地整平后向自然坡面过渡的距离（米）；越小切坡越陡
const BENCH_BLEND = 8;         // 道路路基整平后向自然坡面过渡的距离（米）
const PAD_SLOPE = 2.2, BENCH_SLOPE = 2.2;   // 边坡水平宽度 / 原坡高（smoothstep 峰值坡度 = 1.5 / 该值 ≈ 0.68，约 34°）
const CURB_W = 0.8, CURB_H = 0.4;   // 湖岸矮石沿：宽 / 高（石沿落在数据椭圆以内，角色正好被水面碰撞体挡在石沿外）
const PARK_GRASS = { tile: 12, stripes: 0, light: '#9dbb5c', dark: '#8fae52', seed: 909, repeat: [1 / 12, 1 / 12] };   // 公园：比底面浅一档
// buildMainAxis 的 buildTrees 里写死的树位（T6 种行道树时避开，免得两排树挤在一起）
const MAIN_AXIS_TREES = [
  ...[-104, -118, -132, -144].flatMap((z) => [[-13.5, z], [11.5, z]]),
  ...[-92, -109, -126, -143, -160, -176].flatMap((z) => [[-139.5, z], [142.5, z]]),
  [-23, -169], [19, -169], [-34, -222.5], [25, -222.5],
];

const smooth01 = (t) => { const k = t < 0 ? 0 : t > 1 ? 1 : t; return k * k * (3 - 2 * k); };

// ── 地形（螺蛳山）：自然剖面 + 建筑场地 / 道路路基整平 + 湖盆 ──

function hillProfile(h, x, z) {
  const r = Math.hypot((x - h.cx) / h.rx, (z - h.cz) / h.rz);
  if (r >= 1) return HILL_SHAPE.out;
  if (r >= HILL_SHAPE.skirt) return HILL_SHAPE.base;
  if (r <= HILL_SHAPE.top) return h.h;
  const t = (HILL_SHAPE.skirt - r) / (HILL_SHAPE.skirt - HILL_SHAPE.top);
  return HILL_SHAPE.base + (h.h - HILL_SHAPE.base) * (t * t * (3 - 2 * t));
}

/** 椭圆上参数 t 处的点（k = 1 为数据椭圆；rot 口径同 layout / colliders）。 */
function ellipsePoint(w, t, k = 1) {
  const a = ((w.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const lu = w.rx * k * Math.cos(t), lv = w.rz * k * Math.sin(t);
  return [w.cx + lu * c - lv * s, w.cz + lu * s + lv * c];
}

/** 点到椭圆边界的有向距离近似（外正内负，米；一阶近似，边界附近足够准）。 */
function ellipseDistance(w, x, z) {
  const a = ((w.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = x - w.cx, dz = z - w.cz;
  const lu = dx * c + dz * s, lv = -dx * s + dz * c;
  const k = Math.hypot(lu / w.rx, lv / w.rz);
  if (k < 1e-6) return -Math.min(w.rx, w.rz);
  const g = Math.hypot(lu / (w.rx * w.rx), lv / (w.rz * w.rz)) / k;
  return (k - 1) / g;
}

/** 点到有向矩形（建筑）的距离：矩形内为 0。 */
function rectDistance(b, x, z) {
  const a = ((b.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = x - b.cx, dz = z - b.cz;
  const lu = Math.abs(dx * c - dz * s) - b.w / 2, lv = Math.abs(dx * s + dz * c) - b.d / 2;
  return Math.hypot(Math.max(lu, 0), Math.max(lv, 0));
}

function polylineDistance(pts, x, z) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], az = pts[i][1], ex = pts[i + 1][0] - ax, ez = pts[i + 1][1] - az;
    const ee = ex * ex + ez * ez;
    let t = ee > 0 ? ((x - ax) * ex + (z - az) * ez) / ee : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - ax - ex * t, z - az - ez * t);
    if (d < best) best = d;
  }
  return best;
}

/** 线段 a→b 落在椭圆（外扩 pad 米）内的参数区间 [t0, t1]；不相交返回 null。 */
function insideEllipseInterval(w, a, b, pad = 0) {
  const ang = ((w.rot || 0) * Math.PI) / 180, c = Math.cos(ang), s = Math.sin(ang);
  const rx = w.rx + pad, rz = w.rz + pad;
  const f = (x, z) => { const dx = x - w.cx, dz = z - w.cz; return [(dx * c + dz * s) / rx, (-dx * s + dz * c) / rz]; };
  const [u0, v0] = f(a[0], a[1]), [u1, v1] = f(b[0], b[1]);
  const du = u1 - u0, dv = v1 - v0;
  const A = du * du + dv * dv, B = 2 * (u0 * du + v0 * dv), C = u0 * u0 + v0 * v0 - 1;
  if (A < 1e-12) return C <= 0 ? [0, 1] : null;
  const disc = B * B - 4 * A * C;
  if (disc <= 0) return null;
  const sq = Math.sqrt(disc);
  const t0 = Math.max(0, (-B - sq) / (2 * A)), t1 = Math.min(1, (-B + sq) / (2 * A));
  return t1 - t0 > 1e-4 ? [t0, t1] : null;
}

function pointInPolygon(poly, x, z) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * 地形：返回 { hill, natural(x,z), height(x,z), heightAt(x,z), lakesOnHill }。
 * height 是网格与角色共用的地面高度；heightAt 把裙边 / 底面以下都归到 0（角色脚底）。
 */
function makeTerrain(layout) {
  const hill = (layout.HILLS || [])[0] || null;
  const lakes = (layout.WATERS || []).filter((w) => !w.shape && w.rx > 0 && w.rz > 0);
  const lakesOnHill = hill
    ? lakes.filter((w) => Math.hypot((w.cx - hill.cx) / hill.rx, (w.cz - hill.cz) / hill.rz) < 1 + Math.max(w.rx, w.rz) / Math.min(hill.rx, hill.rz))
    : [];
  const buildings = layout.BUILDINGS || [];
  const roads = (layout.ROADS || []).map((r) => ({ pts: r.points, hw: r.width / 2 }));
  const natural = (x, z) => (hill ? hillProfile(hill, x, z) : HILL_SHAPE.out);
  const height = (x, z) => {
    let y = natural(x, z);
    if (y <= HILL_SHAPE.base) return y;                    // 平裙边 / 底面以下：没有可整平的
    // 场地 / 路基整平：楼脚与路面压到地面，免得被山坡埋掉；边坡宽度随原坡高加大（坡度上限约 35°），
    // 数据里落在山腰上的楼（崇文园 7/8/13 栋）周围因此是一圈缓坡而不是陡坎
    for (const b of buildings) {
      const d = rectDistance(b, x, z), blend = Math.max(PAD_BLEND, PAD_SLOPE * (y - HILL_SHAPE.base));
      if (d < blend) y = Math.min(y, HILL_SHAPE.base + (y - HILL_SHAPE.base) * smooth01(d / blend));
    }
    for (const r of roads) {
      const d = polylineDistance(r.pts, x, z) - r.hw - 1, blend = Math.max(BENCH_BLEND, BENCH_SLOPE * (y - HILL_SHAPE.base));
      if (d < blend) y = Math.min(y, HILL_SHAPE.base + (y - HILL_SHAPE.base) * smooth01(d / blend));
    }
    for (const w of lakesOnHill) {                          // 湖盆：岸线外 1.5 m 起一道矮埂，再过渡回自然坡面
      const e = ellipseDistance(w, x, z);
      if (e >= 13.5) continue;
      const lip = Math.min(Math.max(y, 0.25), 1.2);         // 岸埂最高 1.2 m，免得山坡上的湖岸变成一道陡坎
      if (e <= -1) y = -0.4;
      else if (e < 1.5) y = -0.4 + (lip + 0.4) * ((e + 1) / 2.5);
      else y = lip + (y - lip) * smooth01((e - 1.5) / 12);
    }
    return y;
  };
  return { hill, lakes, lakesOnHill, natural, height, heightAt: (x, z) => { const y = height(x, z); return y > 0.05 ? y : 0; } };
}

// ── 几何小工具 ──

/** 攒四边形的小批次：quad(a,b,c,d,n) 自动纠正绕向，geometry() 出一个非索引几何体。 */
function quadBatch() {
  const pos = [], nor = [], uv = [];
  return {
    quad(a, b, c, d, n) {
      const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2], e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
      const fx = e1y * e2z - e1z * e2y, fy = e1z * e2x - e1x * e2z, fz = e1x * e2y - e1y * e2x;
      if (fx * n[0] + fy * n[1] + fz * n[2] < 0) { const t = b; b = d; d = t; }
      for (const p of [a, b, c, a, c, d]) { pos.push(p[0], p[1], p[2]); nor.push(n[0], n[1], n[2]); uv.push(0.5, 0.5); }
    },
    geometry(THREE) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      return g;
    },
  };
}

/** 有向矩形的四角（世界坐标），顺序：西北、东北、东南、西南。 */
function rectCorners(p) {
  const a = ((p.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), hw = p.w / 2, hd = p.d / 2;
  const at = (lx, lz) => [p.cx + lx * c + lz * s, p.cz - lx * s + lz * c];
  return [at(-hw, -hd), at(hw, -hd), at(hw, hd), at(-hw, hd)];
}

/** 圆角矩形多边形（顺时针：右上 → 右下 → 左下 → 左上）。 */
function roundedRectPoly(cx, cz, w, d, r, seg = 8) {
  const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, pts = [];
  const corner = (ox, oz, a0) => { for (let i = 0; i <= seg; i++) { const a = a0 + ((i / seg) * Math.PI) / 2; pts.push([ox + r * Math.cos(a), oz + r * Math.sin(a)]); } };
  corner(x1 - r, z0 + r, -Math.PI / 2);
  corner(x1 - r, z1 - r, 0);
  corner(x0 + r, z1 - r, Math.PI / 2);
  corner(x0 + r, z0 + r, Math.PI);
  return pts;
}

/** 闭合环带（跑道）：UV 的 u = 弧长 / tileLen（取整重复，接缝处贴图连续）、v = 0..1 横跨整个环宽。 */
function loopRibbonGeometry(THREE, pts, width, tileLen) {
  const n = pts.length, hw = width / 2;
  const unit = (x, z) => { const l = Math.hypot(x, z) || 1; return [x / l, z / l]; };
  const pos = [], uv = [], idx = [], arcs = [0];
  for (let i = 1; i <= n; i++) arcs.push(arcs[i - 1] + Math.hypot(pts[i % n][0] - pts[i - 1][0], pts[i % n][1] - pts[i - 1][1]));
  const total = arcs[n], tl = total / Math.max(1, Math.round(total / tileLen));
  for (let i = 0; i <= n; i++) {
    const j = i % n, p = pts[j], a = pts[(j + n - 1) % n], b = pts[(j + 1) % n];
    const d0 = unit(p[0] - a[0], p[1] - a[1]), d1 = unit(b[0] - p[0], b[1] - p[1]), d = unit(d0[0] + d1[0], d0[1] + d1[1]);
    const k = 1 / Math.max(0.5, d[0] * d0[0] + d[1] * d0[1]);
    const nx = -d[1], nz = d[0];
    pos.push(p[0] + nx * hw * k, 0, p[1] + nz * hw * k, p[0] - nx * hw * k, 0, p[1] - nz * hw * k);
    uv.push(arcs[i] / tl, 0, arcs[i] / tl, 1);
    if (i < n) { const q = i * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
  }
  const A = new THREE.Vector3(pos[0], pos[1], pos[2]), B = new THREE.Vector3(pos[3], pos[4], pos[5]), C = new THREE.Vector3(pos[6], pos[7], pos[8]);
  if (B.clone().sub(A).cross(C.clone().sub(A)).y < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const nor = new Float32Array(pos.length);
  for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setIndex(idx);
  return geo;
}

/** 椭圆水面（扇形，本地坐标；UV = 本地米 / tile）。 */
function ellipseFanGeometry(THREE, rx, rz, seg, tile) {
  const pos = [0, 0, 0], uv = [0, 0], nor = [0, 1, 0], idx = [];
  for (let i = 0; i < seg; i++) {
    const t = (i / seg) * TAU, x = rx * Math.cos(t), z = rz * Math.sin(t);
    pos.push(x, 0, z); uv.push(x / tile, z / tile); nor.push(0, 1, 0);
    idx.push(0, 1 + ((i + 1) % seg), 1 + i);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

/** 椭圆矮石沿：外缘 = 数据椭圆，内缘 = (rx − width, rz − width)；skip(t) 为真的分段不生成，断口补端面。 */
function ellipseCurbGeometry(THREE, rx, rz, width, height, seg, skip) {
  const batch = quadBatch();
  const up = [0, 1, 0];
  const P = (ax, az, t, y) => [ax * Math.cos(t), y, az * Math.sin(t)];
  const nrm = (t) => { const x = Math.cos(t) / rx, z = Math.sin(t) / rz, l = Math.hypot(x, z) || 1; return [x / l, 0, z / l]; };
  const on = (i) => !skip((i / seg) * TAU) && !skip((((i + 1) % seg) / seg) * TAU);
  for (let i = 0; i < seg; i++) {
    if (!on(i)) continue;
    const t0 = (i / seg) * TAU, t1 = (((i + 1) % seg) / seg) * TAU, tm = (t0 + t1) / 2;
    const o0 = P(rx, rz, t0, 0), o1 = P(rx, rz, t1, 0), i0 = P(rx - width, rz - width, t0, 0), i1 = P(rx - width, rz - width, t1, 0);
    const up_ = (p) => [p[0], height, p[2]];
    batch.quad(up_(o0), up_(o1), up_(i1), up_(i0), up);                      // 顶面
    const n = nrm(tm);
    batch.quad(o0, o1, up_(o1), up_(o0), n);                                 // 外壁
    batch.quad(i0, i1, up_(i1), up_(i0), [-n[0], 0, -n[2]]);                 // 内壁
    if (!on((i + seg - 1) % seg)) batch.quad(o0, i0, up_(i0), up_(o0), [-Math.sin(t0), 0, Math.cos(t0)]);   // 起端面
    if (!on((i + 1) % seg)) batch.quad(o1, i1, up_(i1), up_(o1), [Math.sin(t1), 0, -Math.cos(t1)]);          // 末端面
  }
  return batch.geometry(THREE);
}

// ── 建筑 ──

/**
 * 建筑外观：查 `src/data/look.js` 的表，查不到走 DEFAULT_LOOK。
 * 细化建筑时改那张表即可，不用碰这里的几何代码；`bay` 留空 = 全局 BAY。
 */
function buildingLook(b) {
  return BUILDING_LOOK[b.id] || DEFAULT_LOOK;
}

/** 回字形四条边梁（世界坐标的有向矩形；long = 长边沿本地 X 还是 Z）。 */
function ringBars(b, bar) {
  const a = ((b.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), hw = b.w / 2, hd = b.d / 2;
  const at = (lx, lz, w, d, faces, long) => ({ cx: b.cx + lx * c + lz * s, cz: b.cz - lx * s + lz * c, w, d, rot: b.rot || 0, faces, long });
  return [
    at(0, hd - bar / 2, b.w, bar, {}, 'x'),
    at(0, -hd + bar / 2, b.w, bar, {}, 'x'),
    at(-hw + bar / 2, 0, bar, b.d - 2 * bar, { pz: false, nz: false }, 'z'),
    at(hw - bar / 2, 0, bar, b.d - 2 * bar, { pz: false, nz: false }, 'z'),
  ];
}

/** 回字形楼的碰撞矩形（给 T4 的 rings 选项：内院可走）。 */
function ringColliderRects(b, bar) {
  return ringBars(b, bar).map((p) => (p.long === 'x'
    ? { cx: p.cx, cz: p.cz, w: p.w, d: p.d, rot: p.rot, kind: 'building' }
    : { cx: p.cx, cz: p.cz, w: p.d, d: p.w, rot: p.rot + 90, kind: 'building' }));
}

function addBuildingPart(ctx, part, b, look, name, acc) {
  const { THREE, tex } = ctx;
  const h = b.h, yTop = h - PARAPET, a = ((part.rot || 0) * Math.PI) / 180;
  const bay = look.bay || BAY;          // 柱距：外观表里没写就用全局 BAY（3.4 m）
  const face = (len) => tex.surfaceMaterial('facade', {
    cols: Math.max(1, Math.round(len / bay)), rows: b.floors, style: look.style, wall: look.wall,
    ...(look.glass ? { glass: look.glass } : {}), ...(look.pier ? { pier: look.pier } : {}),
  });
  const f = { px: true, nx: true, pz: true, nz: true, ...(part.faces || {}) };
  // 墙体：四面立面贴图（cols = 面宽 / BAY、rows = 层数）；顶 / 底面不生成（屋顶与女儿墙另行合并）
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(part.w, yTop, part.d),
    [f.px ? face(part.d) : null, f.nx ? face(part.d) : null, null, null, f.pz ? face(part.w) : null, f.nz ? face(part.w) : null]);
  mesh.position.set(part.cx, yTop / 2, part.cz);
  mesh.rotation.y = a;
  mesh.castShadow = true; mesh.receiveShadow = true; mesh.name = name;
  ctx.group.add(mesh);
  // 屋顶色块：朝上的面片，UV = 世界坐标（相邻体块的屋面拼在一起时贴图连续）
  const roof = new THREE.PlaneGeometry(part.w, part.d);
  roof.rotateX(-Math.PI / 2); roof.rotateY(a); roof.translate(part.cx, h, part.cz);
  const pos = roof.attributes.position, uv = roof.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / 6, pos.getZ(i) / 6);
  (acc.roofs[look.roof] = acc.roofs[look.roof] || []).push(roof);
  // 女儿墙：外露的四个侧面（白压顶）
  const c = rectCorners(part), cs = Math.cos(a), sn = Math.sin(a);
  const side = [[c[0], c[1], [-sn, -cs]], [c[1], c[2], [cs, -sn]], [c[2], c[3], [sn, cs]], [c[3], c[0], [-cs, sn]]];
  ['nz', 'px', 'pz', 'nx'].forEach((k, i) => {
    if (!f[k]) return;
    const [p, q, n] = side[i];
    acc.caps.quad([p[0], yTop, p[1]], [q[0], yTop, q[1]], [q[0], h, q[1]], [p[0], h, p[1]], [n[0], 0, n[1]]);
  });
}

function buildBuildings(ctx) {
  const { THREE, tex } = ctx;
  const acc = { roofs: {}, caps: quadBatch() };
  for (const b of ctx.layout.BUILDINGS) {
    if (MAIN_AXIS_BUILDINGS.has(b.id)) continue;
    const look = buildingLook(b, tex);
    if (look.ring) {
      const names = ['s', 'n', 'w', 'e'];
      ringBars(b, look.ring).forEach((p, i) => addBuildingPart(ctx, p, b, look, `bld-${b.id}-${names[i]}`, acc));
      ctx.rings[b.id] = ringColliderRects(b, look.ring);
    } else addBuildingPart(ctx, b, b, look, 'bld-' + b.id, acc);
  }
  for (const tone of Object.keys(acc.roofs)) {
    addMesh(ctx, mergeGeometries(THREE, acc.roofs[tone]), tex.surfaceMaterial('roof', { tone }), { name: 'roofs-' + tone, cast: false });
  }
  addMesh(ctx, acc.caps.geometry(THREE), plainMat(ctx, '#f1f0ea'), { name: 'parapets' });
}

// ── 道路 ──

/** 道路中心线：拐角圆化一遍，两端各外伸 0.5 m（端对端相接的两条路略有重叠、按层序决胜，不留草色细缝）。 */
function roadCenterline(r, smooth = true) {
  const pts = smooth && r.points.length >= 3 ? smoothPath(r.points, 1) : r.points;
  const ext = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [a[0] + ((a[0] - b[0]) / l) * 0.5, a[1] + ((a[1] - b[1]) / l) * 0.5]; };
  return [ext(pts[0], pts[1]), ...pts, ext(pts[pts.length - 1], pts[pts.length - 2])];
}

function minPolylineDistance(a, b) {
  let m = Infinity;
  for (let i = 0; i < a.length - 1; i++) {
    const p = a[i], q = a[i + 1], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 3));
    for (let k = 0; k <= n; k++) { const d = polylineDistance(b, p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n); if (d < m) m = d; }
  }
  return m;
}

/** 贪心给每条路一个 order（长的先给）：相互交叉的两条路 order 不同，交叉处由 order 大的一条压住。 */
function assignRoadOrders(roads, lines, from) {
  const len = (pts) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
  const sorted = [...roads].sort((p, q) => len(lines.get(q.id)) - len(lines.get(p.id)));
  const order = {};
  for (const r of sorted) {
    const used = new Set();
    for (const o of sorted) {
      if (order[o.id] == null) continue;
      if (minPolylineDistance(lines.get(r.id), lines.get(o.id)) < (r.width + o.width) / 2) used.add(order[o.id]);
    }
    let k = from;
    while (used.has(k)) k++;
    order[r.id] = k;
  }
  return order;
}

/** 折线 pts 与另一条路 top（主轴压在最上面的路）交叉处挖一段缺口：缺口完全落在 top 的路幅内，两头不重叠、不露草。 */
function cutAcross(pts, r, top) {
  const tp = smoothPath(top.points, 1);
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i], q = pts[i + 1], ex = q[0] - p[0], ez = q[1] - p[1];
    for (let j = 0; j < tp.length - 1; j++) {
      const a = tp[j], b = tp[j + 1], fx = b[0] - a[0], fz = b[1] - a[1];
      const den = ex * fz - ez * fx;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((a[0] - p[0]) * fz - (a[1] - p[1]) * fx) / den, u = ((a[0] - p[0]) * ez - (a[1] - p[1]) * ex) / den;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const L = Math.hypot(ex, ez), dx = ex / L, dz = ez / L, nx = -dz, nz = dx, hw = r.width / 2;
      const inside = (s) => {
        const cx = p[0] + ex * t + dx * s, cz = p[1] + ez * t + dz * s;
        return polylineDistance(tp, cx + nx * hw, cz + nz * hw) < top.width / 2 - 0.15 && polylineDistance(tp, cx - nx * hw, cz - nz * hw) < top.width / 2 - 0.15;
      };
      if (!inside(0)) return [pts];
      let s0 = 0, s1 = 0;
      while (s0 > -40 && inside(s0 - 0.1)) s0 -= 0.1;
      while (s1 < 40 && inside(s1 + 0.1)) s1 += 0.1;
      s0 += 0.2; s1 -= 0.2;
      if (s1 - s0 < 0.5) return [pts];
      const at = (s) => [p[0] + ex * t + dx * s, p[1] + ez * t + dz * s];
      return [[...pts.slice(0, i + 1), at(s0)], [at(s1), ...pts.slice(i + 1)]];
    }
  }
  return [pts];
}

/** 从折线里挖掉若干轴对齐矩形（按路半宽外扩）：道路压到主轴水池的那一段不画，免得路面悬在水面上。 */
function subtractRects(pts, rects, pad) {
  let pieces = [pts];
  for (const r of rects) {
    const x0 = r.cx - r.w / 2 - 0.2, x1 = r.cx + r.w / 2 + 0.2, z0 = r.cz - r.d / 2 - pad, z1 = r.cz + r.d / 2 + pad;
    const next = [];
    for (const p of pieces) {
      let cur = [p[0]];
      for (let i = 0; i < p.length - 1; i++) {
        const a = p[i], b = p[i + 1], dx = b[0] - a[0], dz = b[1] - a[1];
        let t0 = 0, t1 = 1, ok = true;
        const clip = (pp, qq) => {
          if (Math.abs(pp) < 1e-12) { if (qq < 0) ok = false; return; }
          const t = qq / pp;
          if (pp < 0) { if (t > t1) ok = false; else if (t > t0) t0 = t; } else { if (t < t0) ok = false; else if (t < t1) t1 = t; }
        };
        clip(-dx, a[0] - x0); clip(dx, x1 - a[0]); clip(-dz, a[1] - z0); clip(dz, z1 - a[1]);
        if (!ok || t1 - t0 < 1e-6) { cur.push(b); continue; }
        const at = (t) => [a[0] + dx * t, a[1] + dz * t];
        if (t0 > 1e-6) cur.push(at(t0));
        if (cur.length >= 2) next.push(cur);
        cur = t1 < 1 - 1e-6 ? [at(t1), b] : [at(t1)];
      }
      if (cur.length >= 2) next.push(cur);
    }
    pieces = next;
  }
  return pieces;
}

function buildRestRoads(ctx, lines) {
  const { THREE, layout } = ctx;
  const todo = layout.ROADS.filter((r) => !MAIN_AXIS_ROADS.has(r.id));
  const city = todo.filter((r) => CITY_ROADS.has(r.id)), campus = todo.filter((r) => !CITY_ROADS.has(r.id));
  const order = { ...assignRoadOrders(city, lines, 1), ...assignRoadOrders(campus, lines, 6) };
  const layerOf = (k) => (k <= 1 ? 'roadCity' : k === 2 ? 'roadCity2' : k === 3 ? 'roadCity3' : 'road' + k);
  const top = layout.ROADS.filter((r) => MAIN_AXIS_ROADTOP.has(r.id));
  const pools = layout.WATERS.filter((w) => w.shape === 'rect');            // 主轴的矩形水池（底面开了洞、水面低于地面）
  ctx.roadOrder = order;
  for (const r of todo) {
    const layer = layerOf(order[r.id]);
    const spec = CITY_ROADS.has(r.id) ? { joint: 0, tone: '#b3b0a9' } : {};
    let pieces = [lines.get(r.id)];
    for (const t of top) pieces = pieces.flatMap((p) => cutAcross(p, r, t));                 // 让开主轴压在最上面的路
    pieces = pieces.flatMap((p) => subtractRects(p, pools, r.width / 2 + 0.1));             // 让开主轴的两块水池
    pieces = pieces.filter((p) => p.length >= 2 && Math.hypot(p[p.length - 1][0] - p[0][0], p[p.length - 1][1] - p[0][1]) > 1);
    pieces.forEach((p, i) => {
      if (p.length < 2) return;
      addFlat(ctx, ribbonGeometry(THREE, p, r.width, 6), layerMat(ctx, 'road', { tile: 6, ...spec }, layer), layer,
        'road-' + r.id + (pieces.length > 1 ? '-' + (i + 1) : ''));
    });
  }
}

// ── 绿地 / 田径场 / 水体 / 山 ──

/** 把多边形裁到校园边界内：角落在边界外的，按最近那条边界边的内半平面裁。 */
function clipPolyToBoundary(poly, boundary) {
  let out = poly;
  for (let pass = 0; pass < 4; pass++) {
    const bad = out.find(([x, z]) => !pointInPolygon(boundary, x, z));
    if (!bad) break;
    let best = Infinity, edge = null;
    for (let i = 0; i < boundary.length; i++) {
      const d = polylineDistance([boundary[i], boundary[(i + 1) % boundary.length]], bad[0], bad[1]);
      if (d < best) { best = d; edge = i; }
    }
    if (!edge) break;
    const a = boundary[edge], b = boundary[(edge + 1) % boundary.length];
    const cross = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    // 内侧：边界是凹多边形，不能拿一个「校园中心」判内外；用这条边中点往法线两侧各探 0.5 m，取落在多边形内的一侧
    const el = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ex = (b[0] - a[0]) / el, ez = (b[1] - a[1]) / el;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    const sign = pointInPolygon(boundary, mx - ez * 0.5, mz + ex * 0.5) ? 1 : -1, keep = [], n = out.length;
    for (let i = 0; i < n; i++) {
      const p = out[i], q = out[(i + 1) % n], kp = cross(p) * sign, kq = cross(q) * sign;
      if (kp >= 0) keep.push(p);
      if ((kp >= 0) !== (kq >= 0)) { const t = kp / (kp - kq); keep.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
    if (keep.length < 3) return [];
    out = keep;
  }
  return out;
}

function buildGreens(ctx, terrain) {
  const { THREE, layout } = ctx;
  const looks = {
    'taohualin': { tile: 12, stripes: 0, light: '#8aab50', dark: '#7c9d47', seed: 911, repeat: [1 / 12, 1 / 12] },
    'dorm-east-lawn': { tile: 24, stripes: 4, axis: 'u', seed: 912, repeat: [1 / 24, 1 / 24] },
    'west-open': { tile: 16, stripes: 0, light: '#9aa55e', dark: '#8c9652', seed: 913, repeat: [1 / 16, 1 / 16] },   // 裸土与草地混杂：偏黄
  };
  for (const g of layout.GREENS) {
    if (g.poly) continue;                                   // 带 poly 的两块大草坪由主轴建
    const poly = clipPolyToBoundary(rectPoly(g.cx, g.cz, g.w, g.d), layout.BOUNDARY);
    if (poly.length < 3) continue;
    if (g.id === 'luoshishan-park') {                       // 公园：与山体共用同一张草地贴图；湖面处开洞
      const holes = terrain.lakesOnHill.map((w) => Array.from({ length: 48 }, (_, i) => ellipsePoint(w, (i / 48) * TAU)));
      addFlat(ctx, polygonWithHolesGeometry(THREE, poly, holes), layerMat(ctx, 'grass', PARK_GRASS, 'green'), 'green', 'green-' + g.id);
    } else {
      const spec = looks[g.id] || { tile: 12, stripes: 0, seed: 914, repeat: [1 / 12, 1 / 12] };
      addFlat(ctx, polygonGeometry(THREE, poly), layerMat(ctx, 'grass', spec, 'green'), 'green', 'green-' + g.id);
    }
  }
}

function buildFields(ctx) {
  const { THREE } = ctx;
  for (const f of ctx.layout.FIELDS) {
    // 外框：红色塑胶颗粒面（长轴南北）
    addFlat(ctx, polygonGeometry(THREE, roundedRectPoly(f.cx, f.cz, f.w, f.d, 12)), layerMat(ctx, 'track', { lanes: 0, tileLen: 6, repeat: [1 / 6, 1 / 6] }, 'fieldBase'), 'fieldBase', 'field-' + f.id + '-apron');
    // 跑道：8 道 × 1.22 m 的圆角矩形环（外缘贴着外框），道线随环连续
    const LANES = 8, LW = 1.22, TW = LANES * LW, RC = 30;
    const path = roundedRectPoly(f.cx, f.cz, f.w - TW, f.d - TW, RC - TW / 2, 12);
    addFlat(ctx, loopRibbonGeometry(THREE, path, TW, 4), layerMat(ctx, 'track', { lanes: LANES, laneW: LW, tileLen: 4 }, 'field'), 'field', 'field-' + f.id + '-track');
    // 内场：足球场（长边南北）；贴图按 (w + 2·margin) × (d + 2·margin) 铺满一块，不平铺
    const margin = 1.5, pw = Math.min(92, f.d - 2 * TW - 2 * margin - 12), pd = Math.min(71, f.w - 2 * TW - 2 * margin - 1);
    const turf = new THREE.PlaneGeometry(pw + 2 * margin, pd + 2 * margin);
    turf.rotateX(-Math.PI / 2); turf.rotateY(Math.PI / 2);        // 贴图的 U（球场长）转到南北向
    const mesh = addFlat(ctx, turf, layerMat(ctx, 'turf', { pitch: { w: pw, d: pd, margin } }, 'field'), 'field', 'field-' + f.id + '-turf');
    mesh.position.set(f.cx, LAYERS.field.y, f.cz);
  }
}

function buildRestWaters(ctx, terrain, lines) {
  const { THREE, layout } = ctx;
  const all = layout.ROADS.map((r) => ({ r, pts: lines.get(r.id) || r.points }));
  for (const w of layout.WATERS) {
    if (w.shape) continue;                                   // 南大门两块矩形水池由主轴建
    const onHill = terrain.lakesOnHill.includes(w);
    const inset = onHill ? 0 : CURB_W;                       // 平地上的湖：石沿占掉外圈，水面略小；山上的湖靠地形岸
    const ang = -((w.rot || 0) * Math.PI) / 180;
    const tile = Math.max(10, Math.round(Math.max(w.rx, w.rz) / 5));          // 大湖用大一点的贴图块，免得一屏碎波光
    const water = addMesh(ctx, ellipseFanGeometry(THREE, w.rx - inset, w.rz - inset, 96, tile),
      layerMat(ctx, 'water', { tile, repeat: [1 / tile, 1 / tile] }, 'lake'), { pos: [w.cx, LAYERS.lake.y, w.cz], rotY: ang, name: 'water-' + w.id, cast: false });
    water.userData.water = w.id;
    if (!onHill) {
      const skip = (t) => {
        const [x, z] = ellipsePoint(w, t);
        if (all.some(({ r, pts }) => polylineDistance(pts, x, z) < r.width / 2 + 0.5)) return true;      // 道路穿湖处留缺口
        return layout.BUILDINGS.some((b) => rectDistance(b, x, z) < 0.3);                                 // 楼体压到湖岸处不生成
      };
      const curb = addMesh(ctx, ellipseCurbGeometry(THREE, w.rx, w.rz, CURB_W, CURB_H, 360, skip), plainMat(ctx, '#cfcbc1'),
        { pos: [w.cx, 0, w.cz], rotY: ang, name: 'water-curb-' + w.id });
      curb.userData.water = w.id;
    }
    // 跨湖的路：两侧各一道栏杆（桥）
    const boxes = [];
    for (const { r, pts } of all) {
      for (let i = 0; i < pts.length - 1; i++) {
        const iv = insideEllipseInterval(w, pts[i], pts[i + 1], 1.0);
        if (!iv) continue;
        const p = pts[i], q = pts[i + 1];
        const a = [p[0] + (q[0] - p[0]) * iv[0], p[1] + (q[1] - p[1]) * iv[0]], b = [p[0] + (q[0] - p[0]) * iv[1], p[1] + (q[1] - p[1]) * iv[1]];
        const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
        if (L < 0.5) continue;
        const nx = -dz / L, nz = dx / L, off = r.width / 2 + 0.25;
        for (const s of [1, -1]) {
          const g = new THREE.BoxGeometry(L + 0.6, 0.9, 0.3);
          g.rotateY(Math.atan2(-dz, dx));
          g.translate((a[0] + b[0]) / 2 + nx * off * s, 0.45, (a[1] + b[1]) / 2 + nz * off * s);
          boxes.push(g);
        }
      }
    }
    if (boxes.length) {
      const rails = addMesh(ctx, mergeGeometries(THREE, boxes), plainMat(ctx, '#e6e2d8'), { name: 'bridge-rails-' + w.id });
      rails.userData.water = w.id;
    }
  }
}

function buildHill(ctx, terrain) {
  const { THREE } = ctx;
  const h = terrain.hill;
  if (!h) return;
  const STEP = 2.5, M = 4;
  const x0 = h.cx - h.rx - M, x1 = h.cx + h.rx + M, z0 = h.cz - h.rz - M, z1 = h.cz + h.rz + M;
  const nx = Math.round((x1 - x0) / STEP), nz = Math.round((z1 - z0) / STEP), sx = (x1 - x0) / nx, sz = (z1 - z0) / nz;
  const count = (nx + 1) * (nz + 1);
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), uv = new Float32Array(count * 2), ys = new Float32Array(count);
  for (let j = 0, p = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++, p++) {
      const x = x0 + i * sx, z = z0 + j * sz, y = terrain.height(x, z);
      ys[p] = y;
      pos[p * 3] = x; pos[p * 3 + 1] = y; pos[p * 3 + 2] = z;
      uv[p * 2] = x / 12; uv[p * 2 + 1] = -z / 12;              // 与公园绿地同一套世界坐标 UV，裙边与绿地接缝处看不出
      const k = y <= 0.05 ? 0 : smooth01(y / 12);                // 从坡脚起逐渐变深（12 m 以上最深），俯视时山体轮廓清楚
      col[p * 3] = 1 - 0.30 * k; col[p * 3 + 1] = 1 - 0.17 * k; col[p * 3 + 2] = 1 - 0.32 * k;
    }
  }
  const idx = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      if (ys[a] < -0.2 && ys[b] < -0.2 && ys[c] < -0.2 && ys[d] < -0.2) continue;   // 完全埋在底面以下的格子不生成
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = tweakMat(layerMat(ctx, 'grass', PARK_GRASS, 'hill'), { vertexColors: true });
  const mesh = addMesh(ctx, geo, mat, { name: 'hill-' + h.id });
  mesh.userData.hill = h.id;
}

// ── 围墙 ──

/** 校园围墙：沿边界多边形立矮墙。与城市道路重合的边（潭中东路 / 学院路 / 东环大道）与南缘（文昌路）不建；
 *  南大门一线已由主轴的围栏接到边界，T6 从那两个端点起沿边界往北。返回 { mesh, segs }（segs 供种树带）。 */
function buildBoundary(ctx) {
  const { THREE, layout } = ctx;
  const B = layout.BOUNDARY;
  if (!B || B.length < 3) return [];
  const n = B.length;
  const city = layout.ROADS.filter((r) => CITY_ROADS.has(r.id));
  // 与城市道路重合 / 紧贴的边界边（潭中东路、学院路、东环大道）：墙不建在这些边上
  const isCityEdge = (i) => { const a = B[i], b = B[(i + 1) % n]; return city.some((r) => polylineDistance(r.points, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2) < r.width / 2 + 6); };
  const wall = layout.GATES.find((g) => g.kind === 'wall');
  const zFence = wall ? wall.z : -36;
  const edgeX = (z, side) => {
    let best = null;
    for (let i = 0; i < n; i++) {
      const p = B[i], q = B[(i + 1) % n];
      if ((p[1] - z) * (q[1] - z) > 0) continue;
      const x = p[0] + ((q[0] - p[0]) * (z - p[1])) / (q[1] - p[1]);
      if (best == null || (side < 0 ? x < best : x > best)) best = x;
    }
    return best;
  };
  const chains = [];
  for (const side of [-1, 1]) {
    const x = edgeX(zFence, side);
    if (x == null) continue;
    // 围栏端点落在哪条边界边上（按 x 范围判定：东西两侧各只有一条边经过 z = zFence）
    const e = B.findIndex((p, i) => { const q = B[(i + 1) % n]; return (p[1] - zFence) * (q[1] - zFence) <= 0 && p[1] !== q[1] && x >= Math.min(p[0], q[0]) - 0.01 && x <= Math.max(p[0], q[0]) + 0.01; });
    if (e < 0 || isCityEdge(e)) continue;
    const dir = B[e][1] < B[(e + 1) % n][1] ? -1 : 1;          // 沿边界往北（z 减小）的方向
    const pts = [[x, zFence]];
    let i = e;
    for (let guard = 0; guard < n; guard++) {
      i = (i + dir + n) % n;
      pts.push(B[i]);
      if (isCityEdge(dir > 0 ? i : (i - 1 + n) % n)) break;
    }
    chains.push(pts);
  }
  const parts = [], segs = [], FH = 1.9, FT = 0.35;
  for (const pts of chains) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
      if (L < 1) continue;
      const rot = Math.atan2(-dz, dx), cx = (a[0] + b[0]) / 2, cz = (a[1] + b[1]) / 2;
      const g = new THREE.BoxGeometry(L, FH, FT);
      g.rotateY(rot); g.translate(cx, FH / 2, cz);
      parts.push(g);
      segs.push({ a, b, L });
      ctx.rects.push({ cx, cz, w: L, d: FT, rot: (rot * 180) / Math.PI, kind: 'fence' });
    }
    for (const p of pts) {                                    // 墙垛
      const g = new THREE.BoxGeometry(0.55, FH + 0.35, 0.55);
      g.translate(p[0], (FH + 0.35) / 2, p[1]);
      parts.push(g);
    }
  }
  if (parts.length) addMesh(ctx, mergeGeometries(THREE, parts), plainMat(ctx, '#d6d1c4'), { name: 'boundary-wall' });
  return segs;
}

// ── 树 ──

// ───────────────────────────── 细节：屋顶设备 / 入口 / 路灯 ─────────────────────────────
//
// 让建筑"有细节"而不是一个盒子。全部程序化、确定性（按 building.id 哈希取随机种子），
// 按材质合并成少数几个 mesh，避免 61 栋 × 每栋几个盒子把 draw call 打爆。

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rngOf(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** 细节构件：按材质收集几何体，最后各合并成一个 mesh。 */
function buildDetails(ctx) {
  const { THREE, layout } = ctx;
  const buckets = new Map();                      // 材质 key → { mat, geos: [] }
  const push = (matKey, mat, geo) => {
    if (!buckets.has(matKey)) buckets.set(matKey, { mat, geos: [] });
    buckets.get(matKey).geos.push(geo);
  };
  const box = (w, h, d, x, y, z, ry = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    return g;
  };
  const cyl = (r1, r2, h, x, y, z, seg = 12) => {
    const g = new THREE.CylinderGeometry(r1, r2, h, seg);
    g.translate(x, y, z);
    return g;
  };

  const MAT = {
    equip: plainMat(ctx, '#a8a49b'),      // 设备灰（楼梯间、风机）
    tank: plainMat(ctx, '#d9d6cf'),       // 水箱白
    panel: plainMat(ctx, '#3b4652'),      // 太阳能板深蓝
    ac: plainMat(ctx, '#c9c6be'),         // 空调外机
    canopy: plainMat(ctx, '#cfcac0'),     // 雨棚
    step: plainMat(ctx, '#c4c0b7'),       // 台阶
    pole: plainMat(ctx, '#6b6f72'),       // 灯杆
    lamp: plainMat(ctx, '#f2efe6'),       // 灯罩
  };

  const isDorm = (id) => /^(shangli|chongwen|grad|south-grad)/.test(id);
  const isCanteen = (id) => /^canteen/.test(id);
  const isBig = (b) => b.floors >= 5;

  for (const b of layout.BUILDINGS) {
    const rnd = rngOf(hashStr(b.id));
    const x0 = b.cx - b.w / 2, x1 = b.cx + b.w / 2;
    const z0 = b.cz - b.d / 2, z1 = b.cz + b.d / 2;
    const roof = b.h - PARAPET;            // 屋面（女儿墙底）
    const top = b.h;                       // 女儿墙顶
    const small = Math.min(b.w, b.d);

    // ── 屋顶：楼梯出屋面（每栋必有，位置随机偏在一侧）──
    const sw = Math.min(5.5, Math.max(3.2, b.w * 0.16));
    const sd = Math.min(5.0, Math.max(3.0, b.d * 0.30));
    const sh = 2.6 + rnd() * 0.9;
    const sx = x0 + b.w * (0.18 + rnd() * 0.64);
    const sz = z0 + b.d * (0.25 + rnd() * 0.50);
    push('equip', MAT.equip, box(sw, sh, sd, sx, roof + sh / 2, sz));
    // 顶盖（挑出 0.25 m）
    push('equip', MAT.equip, box(sw + 0.5, 0.18, sd + 0.5, sx, roof + sh + 0.09, sz));

    // ── 屋顶：水箱（宿舍 2 个、食堂 2 个、其余 1 个；小的楼不放）──
    if (small >= 10) {
      const n = isDorm(b.id) || isCanteen(b.id) ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const tx = x0 + b.w * (0.22 + 0.28 * i + rnd() * 0.12);
        const tz = z0 + b.d * (0.30 + rnd() * 0.40);
        const tr = 0.85 + rnd() * 0.45, th = 1.9 + rnd() * 0.8;
        push('tank', MAT.tank, cyl(tr, tr, th, tx, roof + th / 2 + 0.35, tz, 12));
        // 支座
        push('equip', MAT.equip, box(tr * 2 + 0.2, 0.35, tr * 2 + 0.2, tx, roof + 0.175, tz));
      }
    }

    // ── 屋顶：太阳能热水器（仅宿舍，一排斜板 —— 卫星读图时见崇文园屋顶有一排）──
    if (isDorm(b.id) && b.w >= 20) {
      const cols = Math.max(2, Math.floor((b.w - 6) / 3.2));
      for (let i = 0; i < cols; i++) {
        const px_ = x0 + 3.0 + i * 3.2;
        const pz_ = z0 + b.d * 0.62;
        const g = new THREE.BoxGeometry(2.4, 0.10, 1.5);
        g.rotateX(-Math.PI / 5);                    // 30° 仰角
        g.translate(px_, roof + 0.95, pz_);
        push('panel', MAT.panel, g);
        // 支架
        push('equip', MAT.equip, box(0.10, 0.9, 0.10, px_ - 1.0, roof + 0.45, pz_ - 0.6));
        push('equip', MAT.equip, box(0.10, 0.9, 0.10, px_ + 1.0, roof + 0.45, pz_ - 0.6));
      }
    }

    // ── 南立面：空调外机（5 层以上、非食堂，随机 2–4 台）──
    if (isBig(b) && !isCanteen(b.id) && b.w >= 12) {
      const n = 2 + Math.floor(rnd() * 3);
      for (let i = 0; i < n; i++) {
        const ax = x0 + b.w * (0.15 + rnd() * 0.70);
        const fl = 1 + Math.floor(rnd() * Math.max(1, b.floors - 1));
        const ay = Math.min(roof - 1.2, fl * 3.3 + 0.9);
        push('ac', MAT.ac, box(0.85, 0.62, 0.38, ax, ay, z1 + 0.20));
      }
    }

    // ── 入口：南面正中雨棚 + 台阶（主轴三栋另有专门做法，这里跳过）──
    if (!/^(kejiao|kejiao-west|east-wing)$/.test(b.id) && b.w >= 12) {
      const cw = Math.min(9, Math.max(5, b.w * 0.24));
      const cd = 2.2;
      const cy = 3.35;
      push('canopy', MAT.canopy, box(cw, 0.22, cd, b.cx, cy, z1 + cd / 2));   // 雨棚
      push('canopy', MAT.canopy, box(0.16, 0.16, cd, b.cx - cw / 2 + 0.1, cy - 0.30, z1 + cd / 2)); // 拉杆
      push('canopy', MAT.canopy, box(0.16, 0.16, cd, b.cx + cw / 2 - 0.1, cy - 0.30, z1 + cd / 2));
      // 台阶两级
      push('step', MAT.step, box(cw * 0.62, 0.15, 0.55, b.cx, 0.075, z1 + 0.28));
      push('step', MAT.step, box(cw * 0.50, 0.15, 0.50, b.cx, 0.225, z1 + 0.02));
    }
  }

  // ── 路灯：沿中轴路 + 楼前东西路 + 主要道路 ──
  const lampAt = (x, z) => {
    push('pole', MAT.pole, cyl(0.09, 0.12, 4.2, x, 2.1, z, 6));
    push('pole', MAT.pole, box(0.12, 0.12, 0.9, x, 4.18, z));       // 横臂
    push('lamp', MAT.lamp, box(0.42, 0.20, 0.68, x, 4.06, z + 0.42)); // 灯罩
  };
  const road = (id) => (layout.ROADS || []).find((r) => r.id === id);
  const along = (r, spacing) => {
    if (!r || !r.points) return;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [ax, az] = r.points[i], [bx, bz] = r.points[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.floor(len / spacing));
      const nx = -(bz - az) / (len || 1), nz = (bx - ax) / (len || 1);   // 法向
      const off = (r.width || 6) / 2 + 1.4;
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        const x = ax + (bx - ax) * t + nx * off * (k % 2 ? 1 : -1);
        const z = az + (bz - az) * t + nz * off * (k % 2 ? 1 : -1);
        lampAt(x, z);
      }
    }
  };
  along(road('axis'), 22);
  along(road('fore-road'), 26);
  along(road('liliu'), 30);
  along(road('zongyuan-m'), 34);

  // ── 合并 ──
  let meshes = 0, tris = 0;
  for (const [key, { mat, geos }] of buckets) {
    if (!geos.length) continue;
    const g = mergeGeometries(ctx.THREE, geos);
    const m = new THREE.Mesh(g, mat);
    m.name = 'detail-' + key;
    m.castShadow = true; m.receiveShadow = true;
    ctx.group.add(m);
    meshes++;
    tris += g.attributes.position.count / 3;
  }
  return { meshes, triangles: Math.round(tris), buckets: buckets.size };
}

function buildRestTrees(ctx, terrain, lines, wallSegs) {
  const { THREE, layout } = ctx;
  const geos = roundTreeGeometries(THREE);
  const B = layout.BOUNDARY;
  const roads = layout.ROADS.map((r) => ({ pts: lines.get(r.id) || r.points, hw: r.width / 2 }));
  const campus = layout.ROADS.filter((r) => !MAIN_AXIS_ROADS.has(r.id) && !CITY_ROADS.has(r.id));
  const ok = (x, z, pad) => {
    if (!pointInPolygon(B, x, z)) return false;
    if (polylineDistance([...B, B[0]], x, z) < 2.5) return false;
    for (const b of layout.BUILDINGS) if (rectDistance(b, x, z) < 2.2) return false;
    for (const w of layout.WATERS) if (w.shape === 'rect' ? rectDistance(w, x, z) < 3 : ellipseDistance(w, x, z) < 3) return false;
    for (const r of roads) if (polylineDistance(r.pts, x, z) < r.hw + pad) return false;
    for (const f of layout.FIELDS) if (rectDistance({ ...f, rot: 0 }, x, z) < 2) return false;
    for (const [tx, tz] of MAIN_AXIS_TREES) if (Math.hypot(tx - x, tz - z) < 6) return false;
    return true;
  };
  const cell = new Map(), key = (x, z) => `${Math.floor(x / 8)},${Math.floor(z / 8)}`;
  const near = (x, z, r) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const list = cell.get(`${Math.floor(x / 8) + i},${Math.floor(z / 8) + j}`);
      if (list) for (const p of list) if (Math.hypot(p[0] - x, p[1] - z) < r) return true;
    }
    return false;
  };
  const put = (list, x, z, y, s, color) => {
    list.push({ x, z, y, s, color });
    const k = key(x, z);
    if (!cell.has(k)) cell.set(k, []);
    cell.get(k).push([x, z]);
  };
  let seed = 20261208;
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const tint = (hex, k) => { const n = parseInt(hex.slice(1), 16); const f = (v) => Math.max(0, Math.min(255, Math.round(v * k))); return (f((n >> 16) & 255) << 16) | (f((n >> 8) & 255) << 8) | f(n & 255); };

  // 1) 行道树：沿每条校内道路两侧按路宽定间距
  const street = [];
  for (const r of campus) {
    const pts = lines.get(r.id), spacing = r.width >= 8 ? 16 : r.width >= 5 ? 20 : 24, off = r.width / 2 + 2.8;
    let acc = spacing / 2;
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i], q = pts[i + 1], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L < 1e-6) continue;
      const dx = (q[0] - p[0]) / L, dz = (q[1] - p[1]) / L;
      while (acc < L) {
        for (const s of [1, -1]) {
          const x = p[0] + dx * acc - dz * off * s, z = p[1] + dz * acc + dx * off * s;
          if (terrain.height(x, z) > 0.05 || near(x, z, 5) || !ok(x, z, 1.6)) continue;
          put(street, x, z, 0, 0.85 + rnd() * 0.3, tint('#4a8a40', 0.92 + rnd() * 0.16));
        }
        acc += spacing;
      }
      acc -= L;
    }
  }
  // 2) 山林：坡面上随机撒，避开山顶平台、整平的场地 / 路基 / 湖盆
  const hill = [];
  if (terrain.hill) {
    const h = terrain.hill;
    for (let i = 0; i < 4200 && hill.length < 210; i++) {
      const r = Math.sqrt(rnd()) * 0.86, t = rnd() * TAU, x = h.cx + h.rx * r * Math.cos(t), z = h.cz + h.rz * r * Math.sin(t);
      const y = terrain.height(x, z);
      if (y < 1.5 || Math.hypot(x - h.cx, z - h.cz) < 12 || near(x, z, 6.5)) continue;
      put(hill, x, z, y, 0.9 + rnd() * 0.45, tint('#3f7440', 0.9 + rnd() * 0.2));
    }
  }
  // 3) 围墙树带：墙内侧 6.5 m
  const belt = [];
  for (const s of wallSegs) {
    const dx = (s.b[0] - s.a[0]) / s.L, dz = (s.b[1] - s.a[1]) / s.L;
    let nx = -dz, nz = dx;
    const mx = (s.a[0] + s.b[0]) / 2, mz = (s.a[1] + s.b[1]) / 2;
    if (!pointInPolygon(B, mx + nx * 1.5, mz + nz * 1.5)) { nx = -nx; nz = -nz; }      // 法线取朝校园内的一侧
    for (let d = 13; d < s.L - 6; d += 26) {
      const x = s.a[0] + dx * d + nx * 6.5, z = s.a[1] + dz * d + nz * 6.5;
      if (near(x, z, 6) || !ok(x, z, 1.8)) continue;
      put(belt, x, z, 0, 0.9 + rnd() * 0.35, tint('#437f3c', 0.9 + rnd() * 0.2));
    }
  }
  // 4) 桃花林：粉色小树，网格加抖动
  const peach = [];
  for (const g of layout.GREENS) {
    if (g.id !== 'taohualin') continue;
    const nx = Math.max(2, Math.round(g.w / 11)), nz = Math.max(2, Math.round(g.d / 11));
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const x = g.cx - g.w / 2 + ((i + 0.5) / nx) * g.w + (rnd() - 0.5) * 5, z = g.cz - g.d / 2 + ((j + 0.5) / nz) * g.d + (rnd() - 0.5) * 5;
      if (near(x, z, 4.5) || !ok(x, z, 1.6)) continue;
      put(peach, x, z, 0, 0.55 + rnd() * 0.2, tint('#f3a9bd', 0.9 + rnd() * 0.2));
    }
  }

  const trunkMat = plainMat(ctx, '#6e5238'), crownMat = plainMat(ctx, '#ffffff');
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color();
  const groups = { street, hill, belt, peach };
  const counts = {};
  for (const kind of Object.keys(groups)) {
    const list = groups[kind];
    counts[kind] = list.length;
    if (!list.length) continue;
    const t = new THREE.InstancedMesh(geos.trunk, trunkMat, list.length), cr = new THREE.InstancedMesh(geos.crown, crownMat, list.length);
    list.forEach((p, i) => {
      q.setFromAxisAngle(up, rnd() * TAU);
      m4.compose(v.set(p.x, p.y, p.z), q, sc.set(p.s, p.s, p.s));
      t.setMatrixAt(i, m4); cr.setMatrixAt(i, m4);
      cr.setColorAt(i, c.setHex(p.color));
      ctx.circles.push({ x: p.x, z: p.z, r: kind === 'peach' ? 0.35 : 0.5, kind: 'tree' });
    });
    for (const im of [t, cr]) { im.instanceMatrix.needsUpdate = true; im.castShadow = true; im.receiveShadow = true; im.name = 'trees-' + kind + (im === t ? '-trunk' : '-crown'); ctx.group.add(im); }
    cr.instanceColor.needsUpdate = true;
  }
  return counts;
}


/**
 * 主轴场景：文昌路 → 落客环道 → 南大门 → 门内广场 → 立柳路 → 景观水体 → 圆形花坛 → 大草坪
 *          → 升旗台 → 楼前东西路 → 楼前铺地 → 科教中心大楼 + 两翼回字形内院楼 + 行道树。
 */
export function buildMainAxis({ THREE, layout, tex }) {
  const ctx = makeCtx(THREE, layout, tex);
  ctx.group.name = 'main-axis';
  buildGround(ctx);
  buildRoads(ctx);
  buildPlazas(ctx);
  buildLawns(ctx);
  buildWaters(ctx);
  buildGate(ctx);
  buildFlowerBed(ctx);
  buildFlagPlatform(ctx);
  buildKejiao(ctx);
  buildWings(ctx);
  buildTrees(ctx);

  const fb = layout.PLAZAS.find((p) => p.id === 'flower-bed');
  const fp = layout.PLAZAS.find((p) => p.id === 'flag-platform');
  const k = layout.BUILDINGS.find((b) => b.id === 'kejiao');
  const N = Math.PI;                                          // yaw：朝北（−Z）
  const spawn = { x: 1, z: -47, yaw: N };                     // 门内广场，面向北
  const anchors = {
    gate: { x: 2, z: -24, yaw: N },                           // 门外正对校名石墙
    water: { x: -40, z: -84, yaw: 0 },                        // 西池北岸，面向南看水池与大门
    flowerBed: { x: -3, z: -68, yaw: N },                     // 花坛南侧的中轴路上
    flagPlatform: { x: -2, z: -160, yaw: N },                 // 升旗台前的弓形铺地上
    kejiao: { x: -4.5, z: -208, yaw: N },                     // 科教中心门前
  };
  if (fb) anchors.flowerBed = { x: fb.cx + 2, z: fb.cz + fb.r + 8, yaw: N };
  if (fp) anchors.flagPlatform = { x: fp.cx, z: fp.chordZ + 15, yaw: N };
  if (k) anchors.kejiao = { x: k.cx, z: k.cz + k.d / 2 + 19, yaw: N };

  return {
    group: ctx.group,
    colliders: { rects: ctx.rects, circles: ctx.circles },
    spawn,
    anchors,
  };
}

/**
 * 其余楼群与地物（T6）：主轴三栋以外的全部建筑、鹿鸣湖 / 积微湖、螺蛳山、田径场、成片绿地、
 * 主轴以外的全部道路（含校外的潭中东路 / 学院路 / 东环大道）、校园围墙、行道树与山林。
 *
 * 返回结构与 buildMainAxis 相同，另加两个只读字段：
 *   heightAt(x, z)  地面高度（米）：螺蛳山坡面 / 山顶按地形起伏，其余为 0。
 *                   角色控制器（src/controller.js）把角色与镜头固定在 y = 0；要让小条真正站上山，
 *                   需要页面在 controller.update() 之后用 heightAt 抬升 stickman.group.position.y 与 camera.position.y。
 *   stats           { trees: {street, hill, belt, peach}, roadOrder: { 道路 id: LAYERS order } }
 */
export function buildRest({ THREE, layout, tex }) {
  const ctx = makeCtx(THREE, layout, tex);
  ctx.group.name = 'rest';
  ctx.rings = {};                                       // 回字形楼的边梁矩形（给 T4 的 rings 选项）
  const terrain = makeTerrain(layout);
  const lines = new Map();
  for (const r of layout.ROADS) if (!MAIN_AXIS_ROADS.has(r.id)) lines.set(r.id, roadCenterline(r));

  buildBuildings(ctx);
  buildRestRoads(ctx, lines);
  buildGreens(ctx, terrain);
  buildFields(ctx);
  buildRestWaters(ctx, terrain, lines);
  buildHill(ctx, terrain);
  const wallSegs = buildBoundary(ctx);
  const trees = buildRestTrees(ctx, terrain, lines, wallSegs);
  const details = buildDetails(ctx);

  const N = Math.PI;                                    // yaw：朝北（−Z）
  const anchors = {};
  const hill = terrain.hill, lake = (id) => layout.WATERS.find((w) => w.id === id), field = (layout.FIELDS || [])[0];
  if (hill) anchors.luoshishan = { x: hill.cx, z: hill.cz, yaw: N };                         // 螺蛳山顶
  if (lake('luming')) anchors.luming = { x: lake('luming').cx, z: lake('luming').cz + lake('luming').rz + 12, yaw: N };   // 鹿鸣湖南岸
  if (lake('jiwei')) anchors.jiwei = { x: lake('jiwei').cx, z: lake('jiwei').cz + lake('jiwei').rz + 12, yaw: N };       // 积微湖南端
  if (field) anchors.track = { x: field.cx, z: field.cz + field.d / 2 + 10, yaw: N };       // 田径场南侧
  // 宿舍区：站在楼群南缘外（尚理园再往南让开南缘路；崇文园取北块南沿与大礼堂北沿之间的空地）
  const southOf = (re, pad) => { const l = layout.BUILDINGS.filter((b) => re.test(b.id)); return l.length ? { x: l.reduce((s, b) => s + b.cx, 0) / l.length, z: Math.max(...l.map((b) => b.cz + b.d / 2)) + pad, yaw: N } : null; };
  const sl = southOf(/^shangli-/, 26), aud = layout.BUILDINGS.find((b) => b.id === 'auditorium');
  if (sl) anchors.shangli = sl;
  const north = layout.BUILDINGS.filter((b) => /^chongwen-/.test(b.id) && b.cz < -1100);
  if (north.length && aud) anchors.chongwen = { x: north.reduce((s, b) => s + b.cx, 0) / north.length, z: (Math.max(...north.map((b) => b.cz + b.d / 2)) + aud.cz - aud.d / 2) / 2, yaw: N };
  for (const k of Object.keys(anchors)) anchors[k].y = terrain.heightAt(anchors[k].x, anchors[k].z);   // 地面高度（螺蛳山顶 35 m，其余 0）；页面要用 heightAt 抬升角色

  return {
    group: ctx.group,
    colliders: { rects: ctx.rects, circles: ctx.circles, rings: ctx.rings },
    spawn: { x: 1, z: -47, yaw: N },                    // 与主轴一致（main.js 实际用的是 buildMainAxis 的 spawn）
    anchors,
    heightAt: terrain.heightAt,
    stats: { trees, details, roadOrder: ctx.roadOrder || {} },
  };
}
