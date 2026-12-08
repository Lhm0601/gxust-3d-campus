// 碰撞体与推出（纯逻辑：不依赖 DOM / Three，Node 里可直接跑）
//
// 坐标系与 src/data/layout.js 一致：X 向东为正、Z 向南为正（北为 −Z）、Y 向上，单位米。
//
// 用法：
//   const col = makeColliders(layout, { rects: [...], circles: [...] });
//   const { x, z, hit, nx, nz } = col.resolve(x, z, 0.4);   // 把半径 0.4 的圆推出所有碰撞体
//
// ── 形状 ────────────────────────────────────────────────────────────────
//   1. 有向矩形 rect  { cx, cz, w, d, rot = 0, kind }
//      rot 约定与 tools/check_layout.mjs 一致：长边方向 u = (cos a, −sin a)、短边方向 v = (sin a, cos a)
//      （a = rot·π/180），等价于 Three.js 里 mesh.rotation.y = +rot（弧度）。
//   2. 圆 circle      { x, z, r, kind }
//   3. 凸多边形 poly  由椭圆水域 / 弓形水域生成。取**外切**多边形（包住真实轮廓），
//      96 边时与真实椭圆的最大偏差 ≤ max(rx, rz)·(1/cos(π/96) − 1)（鹿鸣湖约 6 cm）。
//   4. 校园边界 boundary：BOUNDARY 多边形，角色圆必须整个留在多边形内（凹多边形，按最近边推回）。
//
// ── 约定（与工单描述有出入的地方见文末"备注"）─────────────────────────────
//   · 椭圆水域 { cx, cz, rx, rz, rot }：rx 轴方向 (cos a, +sin a)、rz 轴方向 (−sin a, cos a)，
//     与 .tmp/俯视图/render_map.mjs 的 SVG rotate(rot) 同义（屏幕上顺时针）。
//     ⚠ 与建筑 rot 的方向相反（建筑是正 = 长边北端向东偏）；建网格时 mesh.rotation.y = −rot。
//   · 弓形水域 { shape:'segment', cx, cz, r, chordZ }：圆 (cx,cz,r) 被弦 z = chordZ 截出的弓形，
//     默认取**不含圆心**的一侧（与升旗台"圆弧朝南"同口径）；加 flip:true 取含圆心的一侧。
//   · 建筑带 portal（通高门洞）时按门洞把矩形切成左右两块，门洞整栋进深可走；opts.portals=false 可关。
//   · 回字形楼（边梁 + 内院）：场景可传 opts.rings / extra.rings = { 建筑 id: [边梁矩形…] }，
//     这栋楼就按边梁生成碰撞体、内院留空；不传则按 layout 的整块矩形（内院进不去）。
//   · enterable 的建筑不进列表（室内由 T7 自己处理）。
//   · layout.GATES（校名石墙 / 门柱）、树、围栏按工单口径由场景通过 extra 传入，本模块不自动添加。
//
// ── 保证 ────────────────────────────────────────────────────────────────
//   resolve(x, z, r) 返回的位置与**所有**碰撞体不相交（col.penetration(x, z, r) === 0）：
//   迭代推出（每轮按 AABB 预筛）→ 若仍未收敛（夹缝 / 尖角），在附近环形搜索最近的自由点
//   → 若圆心落在连成一片的碰撞体深处、附近 10 m 内没有自由点，从输入点沿 8 个方向同步向外找最近的出口。
//   极极端情况下都找不到（res.stuck === true），调用方应放弃这一步位移。
//
// 性能：矩形 ≤ 200、圆数百个时，每帧 1–3 次 resolve 约十几微秒，不做网格索引。

const TAU = Math.PI * 2;
const SKIN = 1e-6;            // 推出时多推 1 µm，保证推出后严格不相交（穿透深度恒为 0）
const MAX_ITER = 12;          // 迭代推出上限
const ELLIPSE_SEGMENTS = 96;  // 椭圆 / 弓形外切多边形的边数
const RING_STEP = 0.05;       // 兜底环形搜索的环距（米）
const RING_MAX = 200;         // 兜底搜索最大环数（10 m）
const MARCH_STEP = 0.05;      // 兜底定向搜索的步长（米）
const MARCH_MAX = 8000;       // 兜底定向搜索最大步数（400 m）
const MARCH_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]
  .map(([a, b]) => { const l = Math.hypot(a, b); return [a / l, b / l]; });

const P = { x: 0, z: 0 };     // 推出结果的暂存（避免热循环里分配对象）

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// ───────────────────────── 构造 ─────────────────────────

function makeRect(r) {
  const rot = Number.isFinite(r.rot) ? r.rot : 0;
  const a = (rot * Math.PI) / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  const hw = r.w / 2, hd = r.d / 2;
  const ex = Math.abs(cos) * hw + Math.abs(sin) * hd;   // AABB 半宽 / 半高
  const ez = Math.abs(sin) * hw + Math.abs(cos) * hd;
  return {
    shape: 'rect', kind: r.kind || 'extra', id: r.id || '', name: r.name || '',
    cx: r.cx, cz: r.cz, w: r.w, d: r.d, rot,
    ux: cos, uz: -sin, vx: sin, vz: cos, hw, hd,
    minX: r.cx - ex, maxX: r.cx + ex, minZ: r.cz - ez, maxZ: r.cz + ez,
  };
}

function makeCircle(c) {
  return {
    shape: 'circle', kind: c.kind || 'extra', id: c.id || '', name: c.name || '',
    x: c.x, z: c.z, r: c.r,
    minX: c.x - c.r, maxX: c.x + c.r, minZ: c.z - c.r, maxZ: c.z + c.r,
  };
}

// 凸多边形：xs/zs 为顶点，nx/nz 为各边的**外**法线（由有向面积定绕向，不依赖顶点顺序）
function makePoly(pts, meta) {
  const n = pts.length;
  const xs = new Float64Array(n), zs = new Float64Array(n);
  const nx = new Float64Array(n), nz = new Float64Array(n);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    xs[i] = pts[i][0]; zs[i] = pts[i][1];
    if (xs[i] < minX) minX = xs[i];
    if (xs[i] > maxX) maxX = xs[i];
    if (zs[i] < minZ) minZ = zs[i];
    if (zs[i] > maxZ) maxZ = zs[i];
  }
  let area = 0;                                 // 有向面积：先填完顶点再算（正 = 在 (x, z) 平面里逆时针）
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += xs[i] * zs[j] - xs[j] * zs[i]; }
  const sgn = area > 0 ? 1 : -1;                // 逆时针时外法线 = (ez, −ex)，顺时针取反
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ex = xs[j] - xs[i], ez = zs[j] - zs[i];
    const len = Math.hypot(ex, ez) || 1;
    nx[i] = (sgn * ez) / len;
    nz[i] = (-sgn * ex) / len;
  }
  return { shape: 'poly', ...meta, n, xs, zs, nx, nz, minX, maxX, minZ, maxZ };
}

// 校园边界：inx/inz 为各边的**内**法线
function makeBoundary(pts) {
  const n = pts.length;
  const xs = new Float64Array(n), zs = new Float64Array(n);
  const inx = new Float64Array(n), inz = new Float64Array(n);
  for (let i = 0; i < n; i++) { xs[i] = pts[i][0]; zs[i] = pts[i][1]; }
  let area = 0;                                 // 先填完顶点再算有向面积（正 = 逆时针）
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += xs[i] * zs[j] - xs[j] * zs[i]; }
  const sgn = area > 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ex = xs[j] - xs[i], ez = zs[j] - zs[i];
    const len = Math.hypot(ex, ez) || 1;
    inx[i] = (-sgn * ez) / len;   // 内法线 = −外法线
    inz[i] = (sgn * ex) / len;
  }
  return { n, xs, zs, inx, inz };
}

// 椭圆 → 外切 96 边形
function ellipsePolygon(w) {
  const a = ((w.rot || 0) * Math.PI) / 180;
  const ux = Math.cos(a), uz = Math.sin(a);     // rx 轴
  const vx = -Math.sin(a), vz = Math.cos(a);    // rz 轴
  const n = ELLIPSE_SEGMENTS, k = 1 / Math.cos(Math.PI / n);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) / n) * TAU;
    const lu = w.rx * Math.cos(t) * k, lv = w.rz * Math.sin(t) * k;
    pts.push([w.cx + ux * lu + vx * lv, w.cz + uz * lu + vz * lv]);
  }
  return pts;
}

// 弓形（圆被弦 z = chordZ 截出的一侧）→ 1 或 2 个**凸**外切多边形；空集返回 []
//   劣弓形（不含圆心，≤ 半圆）：弧 + 弦，1 个凸多边形。
//   优弓形（含圆心，> 半圆）：不是凸集，拆成"半圆"+"弦与直径之间的带"，两个都是凸集。
function segmentPolygons(w) {
  const r = w.r, d = w.chordZ - w.cz;
  let s = d > 0 ? 1 : d < 0 ? -1 : 1;            // 保留弦的哪一侧（默认不含圆心的一侧）
  if (w.flip) s = -s;
  if (s * d >= r) return [];                     // 弦在弧顶之外：空
  const n = ELLIPSE_SEGMENTS, R = r / Math.cos(Math.PI / n);
  const arcPts = (a0, a1) => {
    const m = Math.max(2, Math.ceil((a1 - a0) / (TAU / n))), pts = [];
    for (let i = 0; i <= m; i++) { const t = a0 + ((a1 - a0) * i) / m; pts.push([w.cx + R * Math.cos(t), w.cz + R * Math.sin(t)]); }
    return pts;
  };
  if (s * d <= -r) return [arcPts(0, TAU - TAU / n)];      // 弦在圆的另一侧之外：整圆
  const t0 = Math.asin(clamp(d / R, -1, 1));      // 外切圆与弦的交点角（x = cx + R·cos t0，z = chordZ）
  const onChord = (p) => { p[1] = w.chordZ; return p; };
  if (s * d >= 0) {                             // 劣弓形：弧（s=+1 朝南 / s=−1 朝北）+ 弦
    const a = s > 0 ? arcPts(t0, Math.PI - t0) : arcPts(Math.PI - t0, TAU + t0);
    return [[onChord(a[0]), ...a.slice(1, -1), onChord(a[a.length - 1])]];
  }
  // 优弓形：半圆（弦同侧的直径一侧）+ 带（弦与直径之间）；带的两端落在弦上（θ = t0 与 π − t0）
  const half = s > 0 ? arcPts(0, Math.PI) : arcPts(Math.PI, TAU);
  const band = s > 0
    ? [...arcPts(t0, 0), ...arcPts(Math.PI, Math.PI - t0)]
    : [...arcPts(0, t0), ...arcPts(Math.PI - t0, Math.PI)];
  return [half, band];
}

// ───────────────────────── 单个形状的推出 ─────────────────────────
// 每个 push 函数返回穿透深度（> 0 表示相交），并把推出后的位置写进 P。

function rectPush(c, x, z, r) {
  if (x < c.minX - r || x > c.maxX + r || z < c.minZ - r || z > c.maxZ + r) return 0;
  const dx = x - c.cx, dz = z - c.cz;
  const lu = dx * c.ux + dz * c.uz, lv = dx * c.vx + dz * c.vz;
  const qu = lu < -c.hw ? -c.hw : lu > c.hw ? c.hw : lu;
  const qv = lv < -c.hd ? -c.hd : lv > c.hd ? c.hd : lv;
  const du = lu - qu, dv = lv - qv;
  const d2 = du * du + dv * dv;
  if (d2 > 0) {                                  // 圆心在矩形外：沿最近点方向推
    const d = Math.sqrt(d2);
    if (d >= r) return 0;
    const k = (r - d + SKIN) / d;
    P.x = x + (du * c.ux + dv * c.vx) * k;
    P.z = z + (du * c.uz + dv * c.vz) * k;
    return r - d;
  }
  // 圆心在矩形内：沿最近的边推出去
  const pu = c.hw - Math.abs(lu), pv = c.hd - Math.abs(lv);
  if (pu < pv) {
    const k = (lu >= 0 ? 1 : -1) * (pu + r + SKIN);
    P.x = x + c.ux * k; P.z = z + c.uz * k;
    return pu + r;
  }
  const k = (lv >= 0 ? 1 : -1) * (pv + r + SKIN);
  P.x = x + c.vx * k; P.z = z + c.vz * k;
  return pv + r;
}

function circlePush(c, x, z, r) {
  const dx = x - c.x, dz = z - c.z, R = c.r + r;
  if (dx >= R || dx <= -R || dz >= R || dz <= -R) return 0;
  const d2 = dx * dx + dz * dz;
  if (d2 >= R * R) return 0;
  const d = Math.sqrt(d2);
  if (d < 1e-12) { P.x = x + R + SKIN; P.z = z; return R; }   // 圆心重合：任取 +X 方向
  const k = (R - d + SKIN) / d;
  P.x = x + dx * k; P.z = z + dz * k;
  return R - d;
}

function polyPush(p, x, z, r) {
  if (x < p.minX - r || x > p.maxX + r || z < p.minZ - r || z > p.maxZ + r) return 0;
  const n = p.n, xs = p.xs, zs = p.zs;
  let maxSigned = -Infinity, best = Infinity, qx = 0, qz = 0, bi = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = xs[j], az = zs[j], ex = xs[i] - ax, ez = zs[i] - az;
    const sd = (x - ax) * p.nx[j] + (z - az) * p.nz[j];      // 到边所在直线的有向距离（外法线：外为正、内为负）
    if (sd > maxSigned) maxSigned = sd;
    const ee = ex * ex + ez * ez;
    let t = ee > 0 ? ((x - ax) * ex + (z - az) * ez) / ee : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = ax + ex * t, cz = az + ez * t;
    const ddx = x - cx, ddz = z - cz, d2 = ddx * ddx + ddz * ddz;
    if (d2 < best) { best = d2; qx = cx; qz = cz; bi = j; }
  }
  const d = Math.sqrt(best);
  if (maxSigned > 0) {                           // 圆心在多边形外：沿"最近边界点 → 圆心"方向推（凸集上推出后最近点不变）
    if (d >= r) return 0;
    if (d > 1e-12) {
      const k = (r - d + SKIN) / d;
      P.x = x + (x - qx) * k; P.z = z + (z - qz) * k;
      return r - d;
    }
    P.x = x + p.nx[bi] * (r + SKIN); P.z = z + p.nz[bi] * (r + SKIN);   // 恰在边上：沿外法线推
    return r;
  }
  // 圆心在多边形内：穿过最近的边界点推出去（以 x 为心、d 为半径的球只在该点与边界相切，
  // 所以这个方向就是该点的外法线方向，推出后到多边形的距离恰为 r）
  if (d > 1e-12) {
    const k = (r + SKIN) / d;
    P.x = qx + (qx - x) * k; P.z = qz + (qz - z) * k;
    return d + r;
  }
  P.x = x + p.nx[bi] * (r + SKIN); P.z = z + p.nz[bi] * (r + SKIN);
  return r;
}

function boundaryPush(B, x, z, r) {
  const n = B.n, xs = B.xs, zs = B.zs;
  let inside = false, best = Infinity, qx = 0, qz = 0, bi = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = xs[i], zi = zs[i], xj = xs[j], zj = zs[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    const ex = xi - xj, ez = zi - zj;
    const ee = ex * ex + ez * ez;
    let t = ee > 0 ? ((x - xj) * ex + (z - zj) * ez) / ee : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = xj + ex * t, cz = zj + ez * t;
    const dx = x - cx, dz = z - cz, d2 = dx * dx + dz * dz;
    if (d2 < best) { best = d2; qx = cx; qz = cz; bi = j; }
  }
  const d = Math.sqrt(best);
  if (inside) {
    if (d >= r) return 0;
    if (d > 1e-12) {                             // 在边界内但太近：沿"最近边界点 → 圆心"方向推回
      const k = (r - d + SKIN) / d;
      P.x = x + (x - qx) * k; P.z = z + (z - qz) * k;
      return r - d;
    }
    P.x = x + B.inx[bi] * (r + SKIN); P.z = z + B.inz[bi] * (r + SKIN);
    return r;
  }
  // 圆心在边界外：先回到最近的边界点，再沿该边内法线推入 r
  P.x = qx + B.inx[bi] * (r + SKIN); P.z = qz + B.inz[bi] * (r + SKIN);
  return r + d;
}

// ───────────────────────── 对外接口 ─────────────────────────

/**
 * @param layout  src/data/layout.js 的导出（只读 BUILDINGS / WATERS / BOUNDARY）
 * @param extra   场景额外给的碰撞体 { rects: [{cx,cz,w,d,rot,kind}], circles: [{x,z,r,kind}] }
 * @param opts    { portals = true, rings }  portals：是否按 portal 把带门洞的建筑切成两块；
 *                rings：{ 建筑 id: [边梁矩形…] }，把回字形楼拆成边梁、内院留空（也可写在 extra.rings）
 * @returns {{ rects, circles, polys, boundary, addRect, addCircle, resolve, penetration, stats }}
 */
export function makeColliders(layout = {}, extra = {}, opts = {}) {
  const rects = [];
  const circles = [];
  const polys = [];
  let boundary = null;
  const info = {
    buildings: 0, buildingRects: 0, enterableSkipped: 0, portalSplits: 0, ringSplits: 0,
    waters: 0, waterRects: 0, waterPolys: 0, waterCircles: 0, waterEmpty: 0,
    extraRects: 0, extraCircles: 0,
  };

  function addRect(r) {
    if (!r || !Number.isFinite(r.cx) || !Number.isFinite(r.cz) || !(r.w > 0) || !(r.d > 0)) return null;
    const c = makeRect(r);
    rects.push(c);
    return c;
  }
  function addCircle(c) {
    if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.z) || !(c.r > 0)) return null;
    const o = makeCircle(c);
    circles.push(o);
    return o;
  }

  // 1) 建筑：按 cx/cz/w/d/rot 的有向矩形；enterable 不进列表
  const rings = { ...((extra && extra.rings) || {}), ...(opts.rings || {}) };   // 回字形楼的边梁矩形
  for (const b of layout.BUILDINGS || []) {
    info.buildings++;
    if (b.enterable) { info.enterableSkipped++; continue; }
    const meta = { kind: 'building', id: b.id || '', name: b.name || '' };
    const rot = b.rot || 0;
    const ring = Array.isArray(rings[b.id]) ? rings[b.id] : null;
    if (ring && ring.length) {                      // 回字形：按场景给的边梁生成，内院留空
      for (const r of ring) if (addRect({ ...r, rot: Number.isFinite(r.rot) ? r.rot : rot, ...meta })) info.buildingRects++;
      info.ringSplits++;
      continue;
    }
    const p = opts.portals === false ? null : b.portal;
    const a = (rot * Math.PI) / 180, ux = Math.cos(a), uz = -Math.sin(a);
    if (p && Number.isFinite(p.x0) && Number.isFinite(p.x1) && p.x1 > p.x0 && Math.abs(ux) > 0.5) {
      // 门洞：把长边方向 u 上 [x0, x1] 的一段整栋进深挖掉（按楼体中线投影；rot = 0 时 u = x − cx）
      const u0 = (p.x0 - b.cx) * ux, u1 = (p.x1 - b.cx) * ux;
      const lo = Math.max(-b.w / 2, Math.min(u0, u1)), hi = Math.min(b.w / 2, Math.max(u0, u1));
      for (const [s, e] of [[-b.w / 2, lo], [hi, b.w / 2]]) {
        const width = e - s;
        if (width < 0.01) continue;
        const uc = (s + e) / 2;
        addRect({ cx: b.cx + ux * uc, cz: b.cz + uz * uc, w: width, d: b.d, rot, ...meta });
        info.buildingRects++;
      }
      info.portalSplits++;
      continue;
    }
    addRect({ cx: b.cx, cz: b.cz, w: b.w, d: b.d, rot, ...meta });
    info.buildingRects++;
  }

  // 2) 水域：不可进入
  for (const w of layout.WATERS || []) {
    info.waters++;
    const meta = { kind: 'water', id: w.id || '', name: w.name || '' };
    if (w.shape === 'rect') {
      addRect({ cx: w.cx, cz: w.cz, w: w.w, d: w.d, rot: w.rot || 0, ...meta });
      info.waterRects++;
    } else if (w.shape === 'segment') {
      const list = segmentPolygons(w);
      for (const pts of list) polys.push(makePoly(pts, meta));
      if (list.length) info.waterPolys++; else info.waterEmpty++;
    } else if (w.shape === 'circle' && w.r > 0) {
      addCircle({ x: w.cx, z: w.cz, r: w.r, ...meta });
      info.waterCircles++;
    } else if (w.rx > 0 && w.rz > 0) {
      polys.push(makePoly(ellipsePolygon(w), meta));
      info.waterPolys++;
    } else info.waterEmpty++;
  }

  // 3) 校园边界
  if (Array.isArray(layout.BOUNDARY) && layout.BOUNDARY.length >= 3) boundary = makeBoundary(layout.BOUNDARY);

  // 4) 场景额外给的：树、校名石墙、门柱、围栏等
  for (const r of (extra && extra.rects) || []) if (addRect(r)) info.extraRects++;
  for (const c of (extra && extra.circles) || []) if (addCircle(c)) info.extraCircles++;

  /** 所有碰撞体对半径 r 的圆的最大穿透深度（0 = 不与任何碰撞体相交） */
  function penetration(x, z, r) {
    let m = 0, d;
    for (let i = 0; i < rects.length; i++) { d = rectPush(rects[i], x, z, r); if (d > m) m = d; }
    for (let i = 0; i < circles.length; i++) { d = circlePush(circles[i], x, z, r); if (d > m) m = d; }
    for (let i = 0; i < polys.length; i++) { d = polyPush(polys[i], x, z, r); if (d > m) m = d; }
    if (boundary) { d = boundaryPush(boundary, x, z, r); if (d > m) m = d; }
    return m;
  }

  // 兜底 1：迭代没收敛（夹缝 / 尖角）时，在附近环形搜索最近的自由点
  function searchFree(x, z, r) {
    for (let ring = 1; ring <= RING_MAX; ring++) {
      const rho = ring * RING_STEP;
      const m = Math.min(64, 8 * ring);
      const off = ring * 0.37;                   // 各环错开采样角，避免同向漏点
      for (let k = 0; k < m; k++) {
        const a = (k / m) * TAU + off;
        const px = x + Math.cos(a) * rho, pz = z + Math.sin(a) * rho;
        if (penetration(px, pz, r) === 0) return { x: px, z: pz };
      }
    }
    return null;
  }

  // 兜底 2：圆心在连成一片的碰撞体深处（调试参数 / 传送落在楼里），10 m 内没有自由点 →
  // 从原始输入点沿 8 个方向同步向外走，取最近的出口
  function marchOut(ox, oz, r) {
    for (let k = 1; k <= MARCH_MAX; k++) {
      const d = k * MARCH_STEP;
      for (let i = 0; i < 8; i++) {
        const px = ox + MARCH_DIRS[i][0] * d, pz = oz + MARCH_DIRS[i][1] * d;
        if (penetration(px, pz, r) === 0) return { x: px, z: pz };
      }
    }
    return null;
  }

  /**
   * 把半径 r 的圆推出所有碰撞体。
   * @returns {{ x, z, hit, nx, nz, depth, stuck, fallback }}
   *   hit   是否发生碰撞；nx/nz 推出方向（总位移的单位向量，未碰撞为 0）
   *   depth  返回位置的穿透深度（正常为 0）；stuck 兜底搜索也没找到自由点（调用方应放弃这一步）
   *   fallback  0 = 只靠迭代推出；1 = 环形搜索；2 = 定向搜索（圆心落在碰撞体深处）
   */
  function resolve(x, z, r = 0.4) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return { x, z, hit: false, nx: 0, nz: 0, depth: 0, stuck: false, fallback: 0 };
    if (!(r > 0)) r = 0;
    const ox = x, oz = z;
    let hit = false;
    for (let iter = 0; iter < MAX_ITER; iter++) {
      let moved = false;
      for (let i = 0; i < rects.length; i++) if (rectPush(rects[i], x, z, r) > 0) { x = P.x; z = P.z; moved = true; }
      for (let i = 0; i < circles.length; i++) if (circlePush(circles[i], x, z, r) > 0) { x = P.x; z = P.z; moved = true; }
      for (let i = 0; i < polys.length; i++) if (polyPush(polys[i], x, z, r) > 0) { x = P.x; z = P.z; moved = true; }
      if (boundary && boundaryPush(boundary, x, z, r) > 0) { x = P.x; z = P.z; moved = true; }
      if (!moved) break;
      hit = true;
    }
    let depth = penetration(x, z, r), fallback = 0;
    if (depth > 0) {
      let f = searchFree(x, z, r);
      fallback = 1;
      if (!f) { f = marchOut(ox, oz, r); fallback = 2; }
      if (f) { x = f.x; z = f.z; depth = 0; }
    }
    const dx = x - ox, dz = z - oz, len = Math.hypot(dx, dz);
    return {
      x, z, hit: hit || len > 0,
      nx: len > 0 ? dx / len : 0, nz: len > 0 ? dz / len : 0,
      depth, stuck: depth > 0, fallback,
    };
  }

  function stats() {
    return {
      ...info,
      rects: rects.length, circles: circles.length, polys: polys.length,
      polyEdges: polys.reduce((s, p) => s + p.n, 0),
      boundaryEdges: boundary ? boundary.n : 0,
    };
  }

  return { rects, circles, polys, boundary, addRect, addCircle, resolve, penetration, stats };
}

// ── 备注 ────────────────────────────────────────────────────────────────
// · 工单写"矩形碰撞体列表"，这里水面用外切多边形而不是外接矩形：鹿鸣湖若用外接矩形，
//   四个角会多出最多约 27 m 的空气墙。建筑 / 石墙 / 门柱 / 围栏 / 矩形水池仍是矩形。
// · 工单没提 portal：layout 的 kejiao 带 portal，按"门洞可走"切分，理由见文件头。
