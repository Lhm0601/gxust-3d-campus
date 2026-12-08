// T4 撞击测试 + controller 自测（纯逻辑：Node 直接跑，无 DOM、无 Three）
// 运行：node tools/test_colliders.mjs
// 证据：.tmp/t4/撞击测试_T4.txt、.tmp/t4/controller自测_T4.txt
// 退出码：所有用例的穿透深度都是 0 且自测全过 → 0，否则 1
//
// 穿透深度用两套互相独立的算法核对：
//   · 模块口径：colliders.penetration(x, z, r)
//   · 独立复核：本文件里另写的一套几何（矩形 / 圆 / 椭圆 / 弓形 / 边界），
//     水域按**真实椭圆 / 真实弓形**算（碰撞体用的是外切 96 边形，比真实轮廓略大，所以这是更严的一侧）。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as L from '../src/data/layout.js';
import { makeColliders } from '../src/colliders.js';
import {
  makeController, makeDomInput, WALK_SPEED, RUN_SPEED, RADIUS, CAM_DIST_DEFAULT, CAM_DIST_MIN, CAM_DIST_MAX,
  CAM_PITCH_DEFAULT, LOOK_SENS, ZOOM_STEP,
} from '../src/controller.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, '.tmp', 't4');
const R = RADIUS;            // 角色碰撞半径 0.4 m
const TAU = Math.PI * 2;
const TOL = 1e-9;            // 穿透深度判定阈值（深度 ≤ 1e-9 视为 0）
const STEP = 0.05;           // 撞击步长（米）≈ 60 fps 下 3 m/s
const PRESS = 20;            // 首次撞上后再顶 20 步（1 m），模拟"贴着目标继续走"

const lines = [];
const log = (s = '') => { lines.push(s); console.log(s); };
let failures = 0;
const fail = (m) => { failures++; log(`  ✗ ${m}`); };
const pass = (m) => log(`  ✓ ${m}`);

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const fmt = (v, n = 3) => (Object.is(v, -0) ? 0 : v).toFixed(n);
const f6 = (v) => (v === 0 ? '0' : v.toExponential(2));
const wide = (s) => String(s).length + (String(s).match(/[\u2E80-\u9FFF\uFF00-\uFFEF]/g) || []).length;
const pad = (s, n) => String(s) + ' '.repeat(Math.max(0, n - wide(s)));
const padL = (s, n) => ' '.repeat(Math.max(0, n - wide(s))) + String(s);

// ───────────────────────── 1. 场景里额外给的碰撞体 ─────────────────────────
const wall = L.GATES.find((g) => g.kind === 'wall');
const pillars = L.GATES.filter((g) => g.kind === 'pillar');
const extra = {
  rects: [
    { cx: (wall.x0 + wall.x1) / 2, cz: wall.z, w: wall.x1 - wall.x0, d: wall.thickness, rot: 0, kind: 'wall', name: wall.name },
    ...pillars.map((p) => ({ cx: p.cx, cz: p.cz, w: p.w, d: p.d, rot: 0, kind: 'pillar', name: p.name })),
  ],
  circles: [
    { x: 0, z: -120, r: 0.35, kind: 'tree', name: '测试树（中轴路）' },
    { x: -12, z: -120, r: 0.35, kind: 'tree', name: '行道树' },
    { x: 12, z: -120, r: 0.35, kind: 'tree', name: '行道树' },
  ],
};
// layout 里没有弓形水体（升旗台是铺地不是水），按工单"弓形也要支持"另加一处合成水域做测试
const CAP = { id: 'test-cap', name: '测试弓形水体（合成）', shape: 'segment', cx: -2, cz: -214, r: 70, chordZ: -175 };
const CAP_FLIP = { id: 'test-cap-flip', name: '测试弓形水体（取含圆心一侧，合成）', shape: 'segment', cx: -680, cz: -800, r: 30, chordZ: -800, flip: true };
const CAP_BIG = { id: 'test-cap-big', name: '测试弓形水体（优弓形·含圆心，合成）', shape: 'segment', cx: -680, cz: -870, r: 30, chordZ: -885, flip: true };
const SYNTH = [CAP, CAP_FLIP, CAP_BIG];
// 独立对拍用的旋转矩形 / 圆（layout 里建筑 rot 全为 0，旋转分支单靠 layout 测不到）
const ROT_RECTS = [
  { id: 'test-rot-30', name: '测试旋转矩形（rot 30°）', cx: -20, cz: -120, w: 16, d: 5, rot: 30, kind: 'test' },
  { id: 'test-rot--75', name: '测试旋转矩形（rot −75°）', cx: 30, cz: -120, w: 10, d: 3, rot: -75, kind: 'test' },
];
const TEST_CIRCLES = [{ id: 'test-circle', name: '测试圆', x: -60, z: -120, r: 3, kind: 'test' }];
// 两处夹缝（V 形，夹角 2θ）：θ=30° 的 12 轮内能收敛；θ=20° 的 12 轮收敛不了，必须靠兜底搜索
function wedgeRects(id, name, ax, az, thetaDeg, L = 12, d = 2) {
  const t = (thetaDeg * Math.PI) / 180;
  return [
    { id: id + '-a', name: `${name}·左壁`, cx: ax + (L / 2) * Math.sin(t) + (d / 2) * Math.cos(t), cz: az + (L / 2) * Math.cos(t) - (d / 2) * Math.sin(t), w: L, d, rot: thetaDeg - 90, kind: 'test' },
    { id: id + '-b', name: `${name}·右壁`, cx: ax - (L / 2) * Math.sin(t) - (d / 2) * Math.cos(t), cz: az + (L / 2) * Math.cos(t) - (d / 2) * Math.sin(t), w: L, d, rot: 90 - thetaDeg, kind: 'test' },
  ];
}
const WEDGE_A = { id: 'test-wedge-30', name: '夹缝（30°）', ax: -700, az: -1150, theta: 30 };
const WEDGE_B = { id: 'test-wedge-20', name: '夹缝（20°）', ax: -650, az: -1150, theta: 20 };
const extraAll = { rects: [...extra.rects, ...ROT_RECTS, ...wedgeRects(WEDGE_A.id, WEDGE_A.name, WEDGE_A.ax, WEDGE_A.az, WEDGE_A.theta), ...wedgeRects(WEDGE_B.id, WEDGE_B.name, WEDGE_B.ax, WEDGE_B.az, WEDGE_B.theta)], circles: [...extra.circles, ...TEST_CIRCLES] };

const colReal = makeColliders(L, extra);                                    // 正式场景（统计用）
const col = makeColliders({ ...L, WATERS: [...L.WATERS, ...SYNTH] }, extraAll); // 含合成水体与旋转矩形（撞击测试用）

// 回字形楼：与 campus.js 的 ringRects(b, bar) 同一套算式（这里另写一遍，不 import 场景模块）
function ringRects(b, bar) {
  const x0 = b.cx - b.w / 2, x1 = b.cx + b.w / 2, z0 = b.cz - b.d / 2, z1 = b.cz + b.d / 2;
  return [
    { cx: (x0 + x1) / 2, cz: z1 - bar / 2, w: b.w, d: bar, rot: 0, kind: 'building' },
    { cx: (x0 + x1) / 2, cz: z0 + bar / 2, w: b.w, d: bar, rot: 0, kind: 'building' },
    { cx: x0 + bar / 2, cz: (z0 + z1) / 2, w: bar, d: b.d - 2 * bar, rot: 0, kind: 'building' },
    { cx: x1 - bar / 2, cz: (z0 + z1) / 2, w: bar, d: b.d - 2 * bar, rot: 0, kind: 'building' },
  ];
}
const WING_BAR = 13, WING = L.BUILDINGS.find((b) => b.id === 'kejiao-west');
const colRing = makeColliders(L, { ...extra, rings: { [WING.id]: ringRects(WING, WING_BAR) } });

// ───────────────────────── 2. 独立的几何模型（不复用 colliders.js 的算法）─────────────────────────
function buildModel(extraWaters) {
  const rects = [], circles = [], ellipses = [], caps = [];
  for (const b of L.BUILDINGS) {
    if (b.enterable) continue;
    const p = b.portal;
    if (p && p.x1 > p.x0) {                       // 门洞：两侧各一块（同一规则，另写一遍）
      const a = ((b.rot || 0) * Math.PI) / 180, ux = Math.cos(a), uz = -Math.sin(a);
      const u0 = (p.x0 - b.cx) * ux, u1 = (p.x1 - b.cx) * ux;
      const lo = Math.max(-b.w / 2, Math.min(u0, u1)), hi = Math.min(b.w / 2, Math.max(u0, u1));
      for (const [s, e] of [[-b.w / 2, lo], [hi, b.w / 2]]) {
        if (e - s < 0.01) continue;
        const uc = (s + e) / 2;
        rects.push({ cx: b.cx + ux * uc, cz: b.cz + uz * uc, w: e - s, d: b.d, rot: b.rot || 0, name: b.name, own: b.id });
      }
    } else rects.push({ cx: b.cx, cz: b.cz, w: b.w, d: b.d, rot: b.rot || 0, name: b.name, own: b.id });
  }
  for (const w of [...L.WATERS, ...extraWaters]) {
    if (w.shape === 'rect') rects.push({ cx: w.cx, cz: w.cz, w: w.w, d: w.d, rot: w.rot || 0, name: w.name, own: w.id });
    else if (w.shape === 'segment') caps.push(w);
    else ellipses.push(w);
  }
  for (const r of extraAll.rects) rects.push({ ...r, own: r.id || r.name });
  for (const c of extraAll.circles) circles.push({ ...c, own: c.id || c.name });
  for (const c of rects) { const a = ((c.rot || 0) * Math.PI) / 180; c.cos = Math.cos(a); c.sin = Math.sin(a); }
  return { rects, circles, ellipses, caps, boundary: L.BOUNDARY };
}
const model = buildModel(SYNTH);

function rectDist(c, x, z) {                      // 到有向矩形（实心）的距离，内部为 0
  if (c.cos === undefined) { const a = ((c.rot || 0) * Math.PI) / 180; c.cos = Math.cos(a); c.sin = Math.sin(a); }
  const dx = x - c.cx, dz = z - c.cz;
  const lu = dx * c.cos - dz * c.sin, lv = dx * c.sin + dz * c.cos;
  return Math.hypot(Math.max(Math.abs(lu) - c.w / 2, 0), Math.max(Math.abs(lv) - c.d / 2, 0));
}
function circleDist(c, x, z) { return Math.max(0, Math.hypot(x - c.x, z - c.z) - c.r); }
function ellipseLocal(w, x, z) {                  // 椭圆本地坐标（rx 轴 = (cos a, +sin a)）
  const a = ((w.rot || 0) * Math.PI) / 180, dx = x - w.cx, dz = z - w.cz;
  return [dx * Math.cos(a) + dz * Math.sin(a), -dx * Math.sin(a) + dz * Math.cos(a)];
}
function ellipseDist(w, x, z) {                   // 到真实椭圆的距离：粗扫 + 三分细化
  const [lu, lv] = ellipseLocal(w, x, z);
  if ((lu * lu) / (w.rx * w.rx) + (lv * lv) / (w.rz * w.rz) <= 1) return 0;
  const f = (t) => Math.hypot(w.rx * Math.cos(t) - lu, w.rz * Math.sin(t) - lv);
  const N = 1024; let bt = 0, bv = Infinity;
  for (let i = 0; i < N; i++) { const v = f((i / N) * TAU); if (v < bv) { bv = v; bt = (i / N) * TAU; } }
  let lo = bt - TAU / N, hi = bt + TAU / N;
  for (let i = 0; i < 60; i++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (f(m1) < f(m2)) hi = m2; else lo = m1; }
  return f((lo + hi) / 2);
}
function capSide(w) { const d = w.chordZ - w.cz; const s = d > 0 ? 1 : d < 0 ? -1 : 1; return w.flip ? -s : s; }
function capDist(w, x, z) {                       // 到真实弓形（圆 ∩ 弦的一侧）的距离
  const r = w.r, d = w.chordZ - w.cz, s = capSide(w);
  const inCircle = Math.hypot(x - w.cx, z - w.cz) <= r, inSide = s * (z - w.chordZ) >= 0;
  if (inCircle && inSide) return 0;
  const half = Math.sqrt(Math.max(r * r - d * d, 0));
  const chord = Math.hypot(x - clamp(x, w.cx - half, w.cx + half), z - w.chordZ);
  const h = clamp(d / r, -1, 1), t0 = Math.asin(h);
  const a0 = s > 0 ? t0 : Math.PI - t0, a1 = s > 0 ? Math.PI - t0 : TAU + t0;
  const f = (t) => Math.hypot(w.cx + r * Math.cos(t) - x, w.cz + r * Math.sin(t) - z);
  const N = 1024; let bt = a0, bv = Infinity;
  for (let i = 0; i <= N; i++) { const t = a0 + ((a1 - a0) * i) / N; const v = f(t); if (v < bv) { bv = v; bt = t; } }
  let lo = Math.max(a0, bt - (a1 - a0) / N), hi = Math.min(a1, bt + (a1 - a0) / N);
  for (let i = 0; i < 60; i++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (f(m1) < f(m2)) hi = m2; else lo = m1; }
  return Math.min(chord, f((lo + hi) / 2));
}
function inPolygon(pts, x, z) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
function edgeDist(pts, x, z) {                    // 到多边形边界的最近距离
  let best = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    const ex = xi - xj, ez = zi - zj, ee = ex * ex + ez * ez;
    const t = ee > 0 ? clamp(((x - xj) * ex + (z - zj) * ez) / ee, 0, 1) : 0;
    best = Math.min(best, Math.hypot(x - (xj + ex * t), z - (zj + ez * t)));
  }
  return best;
}
/** 独立复核：半径 r 的圆与所有碰撞体的最大穿透深度（0 = 不相交）；noBoundary = 只算边界以外的碰撞体 */
function indepDepth(x, z, r, skip = null, noBoundary = false) {
  let m = 0;
  for (const c of model.rects) if (c.own !== skip) m = Math.max(m, r - rectDist(c, x, z));
  for (const c of model.circles) if (c.own !== skip) m = Math.max(m, r - circleDist(c, x, z));
  for (const w of model.ellipses) {               // 水域按真实椭圆 / 真实弓形算（比外切多边形更严）
    if (w.id === skip) continue;
    const R = Math.max(w.rx, w.rz) + r + 0.01;
    if (Math.abs(x - w.cx) > R || Math.abs(z - w.cz) > R) continue;
    m = Math.max(m, r - ellipseDist(w, x, z));
  }
  for (const w of model.caps) {
    if (w.id === skip) continue;
    const R = w.r + r + 0.01;
    if (Math.abs(x - w.cx) > R || Math.abs(z - w.cz) > R) continue;
    m = Math.max(m, r - capDist(w, x, z));
  }
  if (noBoundary) return Math.max(m, 0);
  const d = edgeDist(model.boundary, x, z);
  m = Math.max(m, inPolygon(model.boundary, x, z) ? r - d : r + d);
  return Math.max(m, 0);
}

// ───────────────────────── 3. 撞击用例 ─────────────────────────
/** 沿 (dx,dz) 从 (sx,sz) 走：先走到第一次撞上，再继续顶 PRESS 步 */
function ram(sx, sz, dx, dz) {
  let x = sx, z = sz, pre = 0, travelled = 0, hitStep = -1, blocked = 0;
  const maxSteps = Math.ceil(900 / STEP);
  for (let i = 0; i < maxSteps; i++) {
    const nx = x + dx * STEP, nz = z + dz * STEP;
    pre = Math.max(pre, col.penetration(nx, nz, R));     // 不推出的话这一步会陷进碰撞体多深
    const res = col.resolve(nx, nz, R);
    travelled += Math.hypot(res.x - x, res.z - z);
    x = res.x; z = res.z;
    if (hitStep < 0 && res.hit) hitStep = i;
    if (hitStep >= 0 && i - hitStep >= PRESS) break;
    if (Math.hypot(res.x - (nx - dx * STEP), res.z - (nz - dz * STEP)) < 1e-9) { if (++blocked >= 5) break; } else blocked = 0;
  }
  return { x, z, pre, travelled, hit: hitStep >= 0 };
}

/** 从目标内部一点沿 −D 向外走到刚出目标，返回起点（目标外 margin 米） */
function startOutside(origin, contains, dx, dz) {
  let t = 0;
  while (t < 400 && contains(origin[0] - dx * t, origin[1] - dz * t)) t += 0.01;
  for (const m of [0.6, 1, 1.5, 2, 3, 5]) {
    const sx = origin[0] - dx * (t + m), sz = origin[1] - dz * (t + m);
    if (indepDepth(sx, sz, R) === 0 && col.penetration(sx, sz, R) === 0) return { x: sx, z: sz, margin: m };
  }
  return null;
}

const rows = [];
let skippedCases = 0;
const DIRS = [
  ['北', 0, -1], ['东北', 1, -1], ['东', 1, 0], ['东南', 1, 1],
  ['南', 0, 1], ['西南', -1, 1], ['西', -1, 0], ['西北', -1, -1],
].map(([name, dx, dz]) => { const l = Math.hypot(dx, dz); return { name, dx: dx / l, dz: dz / l }; });
function runCase(dir, target, start) {
  const r = ram(start.x, start.z, dir.dx, dir.dz);
  const dMod = col.penetration(r.x, r.z, R);
  const dInd = indepDepth(r.x, r.z, R);
  const ok = r.hit && dMod <= TOL && dInd <= TOL;
  if (!ok) failures++;
  rows.push({
    dir: dir.name, target, sx: start.x, sz: start.z, x: r.x, z: r.z, travelled: r.travelled,
    pre: r.pre, dMod, dInd, hit: r.hit, ok,
  });
  return r;
}

function runTarget(target, origin, contains) {
  for (const dir of DIRS) {
    const start = startOutside(origin, contains, dir.dx, dir.dz);
    if (!start) { skippedCases++; failures++; log(`  ✗ ${target} / ${dir.name}：找不到自由起点`); continue; }
    runCase(dir, target, start);
  }
}

log('═══ T4 撞击测试 ═══');
log(`运行：node tools/test_colliders.mjs    角色半径 r = ${R} m    步长 ${STEP} m    判定阈值 ${TOL}`);
log('');

// —— 3.1 统计 ——
log('── 1. 碰撞体统计（正式场景：layout + 场景额外给的石墙 / 门柱 / 树）──');
const st = colReal.stats();
log(`  建筑 ${st.buildings} 栋 → 碰撞矩形 ${st.buildingRects} 块（enterable 跳过 ${st.enterableSkipped} 栋，门洞切分 ${st.portalSplits} 栋）`);
log(`  水体 ${st.waters} 处 → 矩形 ${st.waterRects} + 椭圆外切多边形 ${st.waterPolys}（每处 ${st.polyEdges / Math.max(1, st.waterPolys)} 边）`);
log(`  额外：矩形 ${st.extraRects}（石墙 / 门柱）、圆 ${st.extraCircles}（树）`);
log(`  合计：矩形 ${st.rects}（≤ 200）、圆 ${st.circles}、多边形 ${st.polys}、边界 ${st.boundaryEdges} 条边`);
const enterable = L.BUILDINGS.filter((b) => b.enterable).map((b) => b.name);
if (st.buildings !== 61) fail(`建筑数应为 61，实际 ${st.buildings}`);
if (st.waters !== 4) fail(`水体数应为 4，实际 ${st.waters}`);
if (st.enterableSkipped !== 1) fail(`enterable 应跳过 1 栋，实际 ${st.enterableSkipped}`);
if (st.buildingRects < st.buildings - st.enterableSkipped) fail('有建筑没进碰撞列表');
if (st.waterRects + st.waterPolys + st.waterCircles !== st.waters) fail('有水体没进碰撞列表');
if (st.rects > 200) fail(`矩形数 ${st.rects} 超过 200`);
if (colReal.rects.some((c) => enterable.includes(c.name))) fail('enterable 的建筑进了碰撞列表');
if (!failures) pass(`61 栋建筑 + 4 处水体全部在碰撞列表（${enterable.join('、')} 按工单不进），矩形 ${st.rects} ≤ 200`);
log('');

// —— 3.2 八个方向 × 目标 ——
log('── 2. 八个方向 × 目标 撞击测试 ──');

// 建筑：自动挑一栋四周最空旷的（没有门洞）
function clearance(b) {
  const a = ((b.rot || 0) * Math.PI) / 180, ux = Math.cos(a), uz = -Math.sin(a), vx = Math.sin(a), vz = Math.cos(a);
  let m = Infinity;
  for (let i = -20; i <= 20; i++) for (const side of [-1, 1]) {
    for (const [lu, lv] of [[(i / 20) * b.w / 2, side * (b.d / 2 + 2)], [side * (b.w / 2 + 2), (i / 20) * b.d / 2]]) {
      const x = b.cx + ux * lu + vx * lv, z = b.cz + uz * lu + vz * lv;
      let d = Infinity;
      for (const c of model.rects) if (c.own !== b.id) d = Math.min(d, rectDist(c, x, z));
      for (const c of model.circles) d = Math.min(d, circleDist(c, x, z));
      for (const w of model.ellipses) d = Math.min(d, ellipseDist(w, x, z));
      for (const w of model.caps) d = Math.min(d, capDist(w, x, z));
      d = Math.min(d, edgeDist(model.boundary, x, z));
      m = Math.min(m, d);
    }
  }
  return m;
}
const bTarget = L.BUILDINGS.filter((b) => !b.enterable && !b.portal)
  .map((b) => ({ b, c: clearance(b) })).sort((p, q) => q.c - p.c)[0].b;
const bContains = (x, z) => rectDist({ cx: bTarget.cx, cz: bTarget.cz, w: bTarget.w, d: bTarget.d, rot: bTarget.rot || 0 }, x, z) === 0;
runTarget(`建筑·${bTarget.name}`, [bTarget.cx, bTarget.cz], bContains);

// 树
const tree = extra.circles[0];
runTarget(`树·${tree.name}`, [tree.x, tree.z], (x, z) => Math.hypot(x - tree.x, z - tree.z) < tree.r);

// 水域：椭圆（鹿鸣湖）、矩形（南大门西池）、弓形（合成）
const lake = L.WATERS.find((w) => !w.shape);
const pool = L.WATERS.find((w) => w.shape === 'rect');
runTarget(`水域·${lake.name}（椭圆）`, [lake.cx, lake.cz], (x, z) => { const [lu, lv] = ellipseLocal(lake, x, z); return (lu * lu) / (lake.rx * lake.rx) + (lv * lv) / (lake.rz * lake.rz) <= 1; });
runTarget(`水域·${pool.name}（矩形）`, [pool.cx, pool.cz], (x, z) => rectDist({ cx: pool.cx, cz: pool.cz, w: pool.w, d: pool.d, rot: 0 }, x, z) === 0);
const capMid = [CAP.cx, (CAP.chordZ + CAP.cz + CAP.r) / 2];
runTarget(`水域·${CAP.name}`, capMid, (x, z) => capDist(CAP, x, z) === 0);
const capFlipMid = [CAP_FLIP.cx, CAP_FLIP.cz - CAP_FLIP.r / 2];
runTarget(`水域·${CAP_FLIP.name}`, capFlipMid, (x, z) => capDist(CAP_FLIP, x, z) === 0);
const capBigMid = [CAP_BIG.cx, CAP_BIG.cz];
runTarget(`水域·${CAP_BIG.name}`, capBigMid, (x, z) => capDist(CAP_BIG, x, z) === 0);

// 校园边界：每个方向找一段外法线大致朝 D 的边，从边界内 1.5 m 处朝 D 走
{
  const B = L.BOUNDARY;
  for (const dir of DIRS) {
    let start = null;
    for (let i = 0, j = B.length - 1; i < B.length && !start; j = i++) {
      const [xi, zi] = B[i], [xj, zj] = B[j];
      const ex = xi - xj, ez = zi - zj, len = Math.hypot(ex, ez);
      let ox = ez / len, oz = -ex / len;                         // 外法线：用"中点外推 0.5 m 是否在多边形内"判定方向
      const mx = (xi + xj) / 2, mz = (zi + zj) / 2;
      if (inPolygon(B, mx + ox * 0.5, mz + oz * 0.5)) { ox = -ox; oz = -oz; }
      if (ox * dir.dx + oz * dir.dz < 0.5) continue;
      for (let t = 0.1; t < 0.9 && !start; t += 0.02) {
        const px = xj + ex * t, pz = zj + ez * t;
        const sx = px - dir.dx * 1.5, sz = pz - dir.dz * 1.5;
        if (!inPolygon(B, sx, sz) || indepDepth(sx, sz, R) !== 0) continue;
        let k = 0, qx = sx, qz = sz, touched = false;
        for (; k <= 80; k++) {                                   // 沿 D 走到第一次碰到东西
          qx = sx + dir.dx * k * STEP; qz = sz + dir.dz * k * STEP;
          if (indepDepth(qx, qz, R) > 0) { touched = true; break; }
          if (!inPolygon(B, qx, qz)) break;
        }
        if (touched && indepDepth(qx, qz, R, null, true) === 0) start = { x: sx, z: sz };   // 第一次碰到的必须是边界
      }
    }
    if (!start) { skippedCases++; failures++; log(`  ✗ 校园边界 / ${dir.name}：找不到干净的起点`); continue; }
    runCase(dir, '校园边界', start);
  }
}

// 附加：旋转矩形与测试圆（独立对拍，覆盖 layout 里 rot 全为 0 测不到的旋转分支）
for (const c of ROT_RECTS) {
  runTarget(`旋转矩形·${c.name}`, [c.cx, c.cz], (x, z) => rectDist(c, x, z) === 0);
}
{
  const c = TEST_CIRCLES[0];
  runTarget(`圆·${c.name}（r = ${c.r}）`, [c.x, c.z], (x, z) => circleDist(c, x, z) === 0);
}

// 附加：石墙与门柱（场景额外给的矩形）
const wallRect = extra.rects[0];
runTarget(`石墙·${wall.name}`, [wallRect.cx, wallRect.cz], (x, z) => rectDist(wallRect, x, z) === 0);

log(pad('方向', 6) + pad('目标', 40) + padL('起点 (x, z)', 20) + padL('最终位置 (x, z)', 20) + padL('行进 m', 8) + padL('撞入(未推出)', 13) + padL('穿透·模块', 11) + padL('穿透·独立', 11) + '  结果');
for (const r of rows) {
  log(pad(r.dir, 6) + pad(r.target, 40) + padL(`(${fmt(r.sx, 2)}, ${fmt(r.sz, 2)})`, 20) + padL(`(${fmt(r.x, 4)}, ${fmt(r.z, 4)})`, 20)
    + padL(fmt(r.travelled, 2), 8) + padL(fmt(r.pre, 4), 13) + padL(f6(r.dMod), 11) + padL(f6(r.dInd), 11) + (r.ok ? '  ✓' : '  ✗'));
}
const worst = rows.reduce((m, r) => Math.max(m, r.dMod, r.dInd), 0);
const nTargets = new Set(rows.map((r) => r.target)).size;
log('');
log(`  用例 ${rows.length} 个（${nTargets} 个目标 × 8 个方向，跳过 ${skippedCases} 个）；穿透深度最大值：模块口径 ${f6(rows.reduce((m, r) => Math.max(m, r.dMod), 0))}，独立复核 ${f6(rows.reduce((m, r) => Math.max(m, r.dInd), 0))}`);
log('  说明：「撞入(未推出)」是不做推出时那一步会陷进碰撞体多深（证明确实撞上了）；「穿透·模块 / 穿透·独立」是最终位置与所有碰撞体的最大穿透深度。');
if (rows.length === 8 * nTargets && skippedCases === 0 && rows.every((r) => r.ok) && worst <= TOL) pass(`8 个方向 × ${nTargets} 个目标（建筑 / 树 / 水域：椭圆、矩形、劣弓形、优弓形 / 校园边界 / 石墙 / 旋转矩形 / 圆）：${rows.length} 个用例穿透深度全部为 0`);
else fail(`撞击用例未全过（${rows.length} 个用例，跳过 ${skippedCases} 个，${rows.filter((r) => !r.ok).length} 个不合格）`);
log('');

// —— 3.3 随机压力测试 ——
log('── 3. 随机压力测试（独立复核每一帧）──');
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
{
  const rnd = rng(20261208);
  const bx = [Math.min(...L.BOUNDARY.map((p) => p[0])), Math.max(...L.BOUNDARY.map((p) => p[0]))];
  const bz = [Math.min(...L.BOUNDARY.map((p) => p[1])), Math.max(...L.BOUNDARY.map((p) => p[1]))];
  let worstP = 0, stuck = 0, n = 0;
  for (let i = 0; i < 4000; i++) {                       // 任意点（含建筑内部、校园外）直接 resolve
    const x = bx[0] + rnd() * (bx[1] - bx[0]), z = bz[0] + rnd() * (bz[1] - bz[0]);
    const res = col.resolve(x, z, R);
    const d = Math.max(res.depth, indepDepth(res.x, res.z, R));
    if (d > worstP) worstP = d;
    if (res.stuck) stuck++;
    n++;
  }
  let worstW = 0, frames = 0, outside = 0;
  for (let w = 0; w < 240; w++) {                        // 随机乱走（跑速 4.2 m/s @ 60 fps），每帧查一次
    let x = 0, z = -48 + rnd() * 40, ang = rnd() * TAU;
    for (let f = 0; f < 600; f++) {
      if (rnd() < 0.03) ang = rnd() * TAU;
      const nx = x + Math.sin(ang) * 0.07, nz = z + Math.cos(ang) * 0.07;
      const res = col.resolve(nx, nz, R);
      x = res.x; z = res.z;
      const d = Math.max(res.depth, indepDepth(x, z, R));
      if (d > worstW) worstW = d;
      if (res.stuck) stuck++;
      if (!inPolygon(L.BOUNDARY, x, z)) outside++;
      frames++;
    }
  }
  log(`  任意点 resolve ${n} 次：最大穿透深度 ${f6(worstP)}；随机行走 ${frames} 帧：最大穿透深度 ${f6(worstW)}，走出边界 ${outside} 次，stuck ${stuck} 次`);
  if (worstP <= TOL && worstW <= TOL && outside === 0 && stuck === 0) pass('随机压力测试：穿透深度恒为 0，没有走出校园边界');
  else fail('随机压力测试出现穿透 / 出界 / stuck');
}
log('');

// —— 3.4 性能 ——
log('── 4. 性能 ──');
{
  const rnd = rng(7);
  const pts = [];
  for (let i = 0; i < 20000; i++) pts.push([-200 + rnd() * 400, -800 + rnd() * 800]);
  let t0 = process.hrtime.bigint();
  for (const [x, z] of pts) col.resolve(x, z, R);
  let us = Number(process.hrtime.bigint() - t0) / 1000 / pts.length;
  const t1 = process.hrtime.bigint();
  for (let i = 0; i < 20000; i++) col.penetration(pts[i % pts.length][0], pts[i % pts.length][1], R);
  const us2 = Number(process.hrtime.bigint() - t1) / 1000 / 20000;
  log(`  ${st.rects} 矩形 + ${st.circles} 圆 + ${st.polys} 多边形（${st.polyEdges} 边）+ ${st.boundaryEdges} 条边界边：`);
  log(`  resolve 平均 ${us.toFixed(2)} µs / 次，penetration 平均 ${us2.toFixed(2)} µs / 次（每帧 1–3 次，占 16.7 ms 帧预算不到 0.1%）`);
  if (us < 200) pass('碰撞计算不拖累帧率'); else fail(`resolve 太慢：${us.toFixed(1)} µs`);
}
log('');
// —— 3.5 推出方向与位移抽查：略微陷进去时，一次 resolve 应该正好推出"差的那一点"，而不是靠兜底搜索搬家 ——
log('── 5. 推出位移抽查（陷进去 0.1 m → 应正好推出 0.1 m）──');
{
  const polyOf = (id) => col.polys.filter((p) => p.id === id);
  const polyDist = (p, x, z) => {                 // 到凸多边形（实心）的距离，独立实现
    let best = Infinity, area = 0, mx = 0, mz = 0;
    for (let i = 0, j = p.n - 1; i < p.n; j = i++) {
      const ax = p.xs[j], az = p.zs[j], ex = p.xs[i] - ax, ez = p.zs[i] - az;
      const t = clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez), 0, 1);
      best = Math.min(best, Math.hypot(x - (ax + ex * t), z - (az + ez * t)));
      area += p.xs[i] * p.zs[j] - p.xs[j] * p.zs[i]; mx += p.xs[i]; mz += p.zs[i];
    }
    const sgn = area > 0 ? 1 : -1; mx /= p.n; mz /= p.n;
    let inside = true;
    for (let i = 0, j = p.n - 1; i < p.n; j = i++) {
      const ax = p.xs[j], az = p.zs[j], ex = p.xs[i] - ax, ez = p.zs[i] - az;
      if (sgn * (ex * (z - az) - ez * (x - ax)) < 0) inside = false;
    }
    return inside ? 0 : best;
  };
  const polyUnionDist = (id, x, z) => Math.min(...polyOf(id).map((p) => polyDist(p, x, z)));
  const cases = [];
  // 建筑：南立面中点往南 r − 0.1
  { const c = { cx: bTarget.cx, cz: bTarget.cz, w: bTarget.w, d: bTarget.d, rot: bTarget.rot || 0 };
    const p = { x: bTarget.cx, z: bTarget.cz + bTarget.d / 2 + R - 0.1 }; cases.push([`建筑·${bTarget.name}（南立面）`, p, R - rectDist(c, p.x, p.z)]); }
  // 旋转矩形：沿短边外法线方向
  for (const c of ROT_RECTS) {
    const a = (c.rot * Math.PI) / 180, vx = Math.sin(a), vz = Math.cos(a);
    const p = { x: c.cx + vx * (c.d / 2 + R - 0.1), z: c.cz + vz * (c.d / 2 + R - 0.1) };
    cases.push([`${c.name}（短边外侧）`, p, R - rectDist(c, p.x, p.z)]);
  }
  // 树与测试圆
  for (const c of [tree, TEST_CIRCLES[0]]) {
    const p = { x: c.x, z: c.z + c.r + R - 0.1 }; cases.push([`圆·${c.name}`, p, R - circleDist(c, p.x, p.z)]);
  }
  // 矩形水池：北沿中点往北
  { const c = { cx: pool.cx, cz: pool.cz, w: pool.w, d: pool.d, rot: 0 };
    const p = { x: pool.cx, z: pool.cz - pool.d / 2 - R + 0.1 }; cases.push([`水域·${pool.name}（北沿）`, p, R - rectDist(c, p.x, p.z)]); }
  // 椭圆：长轴南端往南
  { const a = ((lake.rot || 0) * Math.PI) / 180, vx = -Math.sin(a), vz = Math.cos(a);
    const p = { x: lake.cx + vx * (lake.rz + R - 0.1), z: lake.cz + vz * (lake.rz + R - 0.1) };
    cases.push([`水域·${lake.name}（长轴南端）`, p, R - polyUnionDist(lake.id, p.x, p.z)]); }
  // 劣弓形：弧顶往南
  { const p = { x: CAP.cx, z: CAP.cz + CAP.r + R - 0.1 }; cases.push([`水域·${CAP.name}（弧顶）`, p, R - polyUnionDist(CAP.id, p.x, p.z)]); }
  // 优弓形（拆成半圆 + 带两个凸多边形）：弧顶往南、弦中点往北
  { const p = { x: CAP_BIG.cx, z: CAP_BIG.cz + CAP_BIG.r + R - 0.1 }; cases.push([`水域·${CAP_BIG.name}（弧顶）`, p, R - polyUnionDist(CAP_BIG.id, p.x, p.z)]); }
  { const p = { x: CAP_BIG.cx, z: CAP_BIG.chordZ - R + 0.1 }; cases.push([`水域·${CAP_BIG.name}（弦中点）`, p, R - polyUnionDist(CAP_BIG.id, p.x, p.z)]); }
  let bad = 0;
  for (const [name, p, need] of cases) {
    const res = col.resolve(p.x, p.z, R);
    const moved = Math.hypot(res.x - p.x, res.z - p.z);
    const ok = Math.abs(moved - need) < 1e-4 && res.depth === 0 && res.fallback === 0 && indepDepth(res.x, res.z, R) <= TOL && !res.stuck;
    if (!ok) bad++;
    log(`  ${pad(name, 36)} 起点 (${fmt(p.x, 3)}, ${fmt(p.z, 3)}) → (${fmt(res.x, 4)}, ${fmt(res.z, 4)})  推出 ${fmt(moved, 6)} m（应推出 ${fmt(need, 6)}）  fallback ${res.fallback}  ${ok ? '✓' : '✗'}`);
  }
  if (!bad) pass('推出位移 = 陷进去的深度 + 1 µm（一次迭代到位，没有走兜底搜索）'); else { failures += bad; log(`  ✗ ${bad} 个抽查的推出位移不对`); }
}
log('');

// —— 3.6 校园边界专项 ——
log('── 6. 校园边界专项 ──');
{
  const B = L.BOUNDARY;
  let bad = 0, n = 0;
  // 沿每条边界：找中点，在其内侧 r+0.5 处沿外法线方向略微出界（陷进去 0.1 m），推出后应正好回到界内 r 处
  for (let i = 0, j = B.length - 1; i < B.length; j = i++) {
    const [xi, zi] = B[i], [xj, zj] = B[j];
    const mx = (xi + xj) / 2, mz = (zi + zj) / 2;
    const len = Math.hypot(xi - xj, zi - zj);
    let ox = (zi - zj) / len, oz = -(xi - xj) / len;
    if (inPolygon(B, mx + ox * 0.5, mz + oz * 0.5)) { ox = -ox; oz = -oz; }   // 外法线
    const start = { x: mx - ox * (R - 0.1), z: mz - oz * (R - 0.1) };          // 圆心在边界内，但圆伸出界外 0.1 m
    if (indepDepth(start.x, start.z, R, null, true) > 0) continue;              // 中点附近有建筑 / 水域等干扰就跳过
    const res = col.resolve(start.x, start.z, R);
    const moved = Math.hypot(res.x - start.x, res.z - start.z);
    const dist = edgeDist(B, res.x, res.z);
    const ok = Math.abs(moved - 0.1) < 1e-4 && inPolygon(B, res.x, res.z) && Math.abs(dist - R) < 1e-4 && res.fallback === 0;
    n++;
    if (!ok) { bad++; log(`  ✗ 边界边 ${j}→${i}：起点 (${fmt(start.x, 2)}, ${fmt(start.z, 2)}) → (${fmt(res.x, 4)}, ${fmt(res.z, 4)})，推出 ${fmt(moved, 6)} m，到边界 ${fmt(dist, 6)} m，界内 ${inPolygon(B, res.x, res.z)}`); }
  }
  log(`  逐条边界边抽查 ${n} 条：${n - bad} 条推出后圆心在界内、距边界恰为 r = ${R} m、推出量恰为 0.1 m`);
  // 界外点：应被拉回界内
  let badOut = 0, nOut = 0, fbOut = 0;
  for (let k = 0; k < 400; k++) {
    const i = (k * 7) % B.length, j = (i + 1) % B.length;
    const t = ((k * 37) % 100) / 100;
    const ex = B[i][0] + (B[j][0] - B[i][0]) * t, ez = B[i][1] + (B[j][1] - B[i][1]) * t;
    const len = Math.hypot(B[j][0] - B[i][0], B[j][1] - B[i][1]);
    let ox = (B[j][1] - B[i][1]) / len, oz = -(B[j][0] - B[i][0]) / len;
    if (inPolygon(B, ex + ox * 0.5, ez + oz * 0.5)) { ox = -ox; oz = -oz; }
    for (const out of [0.5, 3, 40]) {
      const res = col.resolve(ex + ox * out, ez + oz * out, R);
      nOut++;
      // 界外点没有别的碰撞体挡路时，应靠迭代一次拉回界内（不该走兜底搜索）
      const clean = indepDepth(ex - ox * R, ez - oz * R, R, null, true) === 0;
      if (res.fallback > 0 && clean) fbOut++;
      if (!inPolygon(B, res.x, res.z) || indepDepth(res.x, res.z, R) > TOL || res.depth !== 0 || (clean && res.fallback > 0)) { badOut++; if (badOut <= 3) log(`  ✗ 界外 ${out} m 的点 (${fmt(ex + ox * out, 2)}, ${fmt(ez + oz * out, 2)}) → (${fmt(res.x, 2)}, ${fmt(res.z, 2)})，界内 ${inPolygon(B, res.x, res.z)}，depth ${f6(res.depth)}，fallback ${res.fallback}`); }
    }
  }
  log(`  界外点抽查 ${nOut} 个（界外 0.5 / 3 / 40 m）：${nOut - badOut} 个被拉回界内且穿透深度 0，其中 ${fbOut} 个本可迭代收敛却走了兜底`);
  if (!bad && !badOut && n > 10) pass('校园边界：界内贴边 → 推出到距边界 r；界外 → 拉回界内；穿透深度 0');
  else { failures++; fail(`校园边界专项有 ${bad + badOut} 项不对`); }
}
log('');

// —— 3.7 夹缝：多轮迭代收敛 / 兜底搜索 ——
log('── 7. 夹缝（V 形两壁夹住角色）──');
{
  let bad = 0;
  for (const W of [WEDGE_A, WEDGE_B]) {
    const t = (W.theta * Math.PI) / 180;
    const s0 = (0.5 * R) / Math.sin(t), sT = R / Math.sin(t);        // 起点（两壁各离 0.5 r）/ 理论相切点
    const p = { x: W.ax, z: W.az + s0 };
    const res = col.resolve(p.x, p.z, R);
    const moved = Math.hypot(res.x - p.x, res.z - p.z);
    const expectFb = W.theta >= 25 ? 0 : 1;                          // 30°：迭代 10 轮收敛；20°：12 轮不够 → 兜底
    const ok = res.depth === 0 && !res.stuck && res.fallback === expectFb && indepDepth(res.x, res.z, R) <= TOL
      && Math.abs(res.x - W.ax) < 0.05 && res.z > W.az + sT - 0.02 && moved < sT - s0 + 0.3;
    if (!ok) bad++;
    log(`  ${pad(W.name, 16)} 起点 (${fmt(p.x, 2)}, ${fmt(p.z, 3)}) → (${fmt(res.x, 4)}, ${fmt(res.z, 4)})  相切点 z = ${fmt(W.az + sT, 4)}  移动 ${fmt(moved, 3)} m  fallback ${res.fallback}（期望 ${expectFb}）  ${ok ? '✓' : '✗'}`);
  }
  if (!bad) pass('30° 夹缝：迭代推出收敛（不靠兜底）；20° 夹缝：迭代 12 轮不够，兜底搜索到最近的自由点；两者穿透深度都是 0');
  else { failures += bad; fail('夹缝用例不对'); }
}
log('');
// —— 3.8 回字形楼（rings 选项）——
log('── 8. 回字形楼（opts.rings / extra.rings）──');
{
  const inner = { x0: WING.cx - WING.w / 2 + WING_BAR, x1: WING.cx + WING.w / 2 - WING_BAR, z0: WING.cz - WING.d / 2 + WING_BAR, z1: WING.cz + WING.d / 2 - WING_BAR };
  let bad = 0;
  // 不传 rings：整块矩形，内院进不去
  if (colReal.penetration(WING.cx, WING.cz, R) <= 0) { bad++; log('  ✗ 不传 rings 时内院中心应该是封住的'); }
  // 传 rings：内院 4 个角 + 中心都空，边梁上还是实心
  const probes = [[WING.cx, WING.cz], [inner.x0 + R + 0.05, inner.z0 + R + 0.05], [inner.x1 - R - 0.05, inner.z1 - R - 0.05], [inner.x0 + R + 0.05, inner.z1 - R - 0.05], [inner.x1 - R - 0.05, inner.z0 + R + 0.05]];
  for (const [x, z] of probes) if (colRing.penetration(x, z, R) !== 0) { bad++; log(`  ✗ 内院 (${fmt(x, 2)}, ${fmt(z, 2)}) 应为空，实际穿透 ${f6(colRing.penetration(x, z, R))}`); }
  const beams = [[WING.cx, WING.cz + WING.d / 2 - WING_BAR / 2], [WING.cx, WING.cz - WING.d / 2 + WING_BAR / 2], [WING.cx - WING.w / 2 + WING_BAR / 2, WING.cz], [WING.cx + WING.w / 2 - WING_BAR / 2, WING.cz]];
  for (const [x, z] of beams) if (colRing.penetration(x, z, R) <= 0) { bad++; log(`  ✗ 边梁 (${fmt(x, 2)}, ${fmt(z, 2)}) 应为实心`); }
  // 内院里走一圈（贴着内院墙），全程穿透深度 0
  let worst = 0, n = 0;
  const pts = [[inner.x0 + R + 0.1, inner.z0 + R + 0.1], [inner.x1 - R - 0.1, inner.z0 + R + 0.1], [inner.x1 - R - 0.1, inner.z1 - R - 0.1], [inner.x0 + R + 0.1, inner.z1 - R - 0.1], [inner.x0 + R + 0.1, inner.z0 + R + 0.1]];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1], len = Math.hypot(bx - ax, bz - az), steps = Math.ceil(len / 0.05);
    for (let k = 0; k <= steps; k++) { const res = colRing.resolve(ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps, R); worst = Math.max(worst, colRing.penetration(res.x, res.z, R)); n++; }
  }
  const sr = colRing.stats();
  // 边梁矩形要带上这栋楼的 id / name / kind（否则调试与统计认不出是哪栋楼）
  const tagged = colRing.rects.filter((c) => c.id === WING.id);
  if (tagged.length !== 4 || tagged.some((c) => c.kind !== 'building' || c.name !== WING.name)) { bad++; log('  ✗ 边梁矩形没带上建筑 id / name / kind'); }
  log(`  ${WING.name}：内院 ${fmt(inner.x1 - inner.x0, 1)} × ${fmt(inner.z1 - inner.z0, 1)} m；传 rings 后碰撞矩形 ${sr.buildingRects} 块（整块矩形时 ${colReal.stats().buildingRects} 块），ringSplits ${sr.ringSplits}`);
  log(`  内院 5 个探测点全部为空 ✓，4 条边梁全部实心 ✓，内院贴墙走一圈 ${n} 步最大穿透深度 ${f6(worst)}`);
  if (!bad && worst <= TOL) pass('rings 选项：边梁实心、内院留空，走得进去也不会穿墙'); else { failures += bad || 1; fail('rings 选项不对'); }
}
log('');
log(failures ? `═══ 撞击测试：${failures} 项未通过 ═══` : '═══ 撞击测试：全部通过 ═══');

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, '撞击测试_T4.txt'), lines.join('\n') + '\n');

// ───────────────────────── 4. controller 自测（Node，输入适配器）─────────────────────────
const ctlLines = [];
const clog = (s = '') => { ctlLines.push(s); console.log(s); };
let cFail = 0;
const cOk = (m) => clog(`  ✓ ${m}`);
const cBad = (m) => { cFail++; clog(`  ✗ ${m}`); };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

function fakeStickman() {
  const calls = [];
  return {
    calls,
    group: { position: { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } }, rotation: { y: 0 } },
    update(dist, run) { calls.push([dist, run]); },
  };
}
function fakeCamera() {
  const c = { pos: [0, 0, 0], look: [0, 0, 0], position: { set(x, y, z) { c.pos = [x, y, z]; } }, lookAt(x, y, z) { c.look = [x, y, z]; } };
  return c;
}
function mk(over = {}) {
  const input = { forward: 0, right: 0, run: false, lookDX: 0, lookDY: 0, zoom: 0 };
  const stickman = fakeStickman(), camera = fakeCamera();
  const ctl = makeController({ THREE: null, camera, dom: null, stickman, colliders: col, spawn: { x: 0, z: -48, yaw: Math.PI }, input, ...over });
  return { ctl, input, stickman, camera };
}
const run = (ctl, input, frames, dt = 1 / 60) => { for (let i = 0; i < frames; i++) ctl.update(dt); };

clog('═══ T4 controller 自测（Node，输入适配器；colliders 为含合成水体的测试场景）═══');
clog('');

// 1) 按住前进 2 秒 → 沿 −Z 前进 3.2 m
{
  const { ctl, input, stickman } = mk();
  const s0 = ctl.state();
  input.forward = 1;
  run(ctl, input, 120);
  const s1 = ctl.state();
  const dz = s1.z - s0.z, dx = s1.x - s0.x;
  clog(`  前进 2 s（120 帧 @ 1/60）：起点 (${fmt(s0.x, 3)}, ${fmt(s0.z, 3)}) → 终点 (${fmt(s1.x, 4)}, ${fmt(s1.z, 4)})，Δx = ${fmt(dx, 6)}，Δz = ${fmt(dz, 6)}（期望 Δz = ${fmt(-WALK_SPEED * 2, 3)}）`);
  if (near(dz, -WALK_SPEED * 2, 1e-6) && near(dx, 0, 1e-9)) cOk(`沿 −Z（北）前进 ${fmt(-dz, 4)} m = 走速 ${WALK_SPEED} m/s × 2 s`); else cBad('前进 2 秒的位移不对');
  const d = stickman.calls[stickman.calls.length - 1][0];
  if (near(d, WALK_SPEED / 60, 1e-9) && stickman.calls.length === 120) cOk(`每帧 stickman.update(dist, run) 都调用，dist = ${fmt(d, 6)} m / 帧，run = false`); else cBad('stickman.update 调用不对');
  if (near(s1.yaw, Math.PI, 1e-9) && near(stickman.group.rotation.y, Math.PI, 1e-9) && near(stickman.group.position.z, s1.z, 1e-12) && stickman.group.position.y === 0) cOk('角色朝向 yaw = π（朝北），group 摆在 (x, 0, z) 并按 yaw 旋转'); else cBad('角色朝向 / 摆位不对');
  if (s1.camDist === CAM_DIST_DEFAULT && near(s1.camYaw, Math.PI) && near(s1.camPitch, CAM_PITCH_DEFAULT)) cOk(`state() = { x, z, yaw, run, camDist: ${s1.camDist}, camYaw, camPitch }，镜头默认 ${CAM_DIST_DEFAULT} m`); else cBad('state() 默认值不对');
}

// 2) 撞到建筑会停住
{
  const { ctl, input } = mk({ spawn: { x: 30, z: -215, yaw: Math.PI } });
  input.forward = 1;
  run(ctl, input, 600);
  const s = ctl.state();
  const face = L.BUILDINGS.find((b) => b.id === 'kejiao');
  const south = face.cz + face.d / 2, expect = south + R;
  clog(`  从 (30, −215) 朝北走 10 s 撞科教中心东段：停在 z = ${fmt(s.z, 6)}（南立面 z = ${fmt(south, 2)}，期望 z = 立面 + r = ${fmt(expect, 2)}）`);
  if (near(s.z, expect, 1e-5) && near(s.x, 30, 1e-9) && indepDepth(s.x, s.z, R) <= TOL) cOk('撞到建筑停住，停在立面外 r 处，穿透深度 0'); else cBad('撞建筑后没有停在立面外');
}

// 3) 门洞可以走通
{
  const { ctl, input } = mk({ spawn: { x: -4.5, z: -215, yaw: Math.PI } });
  input.forward = 1;
  run(ctl, input, 3600);
  const s = ctl.state();
  const face = L.BUILDINGS.find((b) => b.id === 'kejiao');
  clog(`  从门洞中线 (−4.5, −215) 朝北走 60 s：到 z = ${fmt(s.z, 2)}（大楼北立面 z = ${fmt(face.cz - face.d / 2, 2)}）`);
  if (s.z < face.cz - face.d / 2 && near(s.x, -4.5, 1e-9)) cOk('门洞（x −16.5..7.5）整栋进深可走通'); else cBad('门洞走不通');
}

// 4) 跑、斜向、右移、朝向平滑
{
  const { ctl, input } = mk();
  input.forward = 1; input.run = true;
  run(ctl, input, 60);
  const a = ctl.state();
  if (near(a.z + 48, -RUN_SPEED, 1e-6) && a.run === true) cOk(`Shift 跑：1 s 前进 ${fmt(-(a.z + 48), 4)} m = 跑速 ${RUN_SPEED} m/s，state().run = true`); else cBad('跑速不对');

  const b = mk();
  b.input.forward = 1; b.input.right = 1;
  run(b.ctl, b.input, 60);
  const s2 = b.ctl.state();
  const d = WALK_SPEED / Math.SQRT2;
  if (near(s2.x, d, 1e-6) && near(s2.z + 48, -d, 1e-6)) cOk(`斜向（前进 + 右）不加速：1 s 后 (${fmt(s2.x, 4)}, ${fmt(s2.z + 48, 4)})，合位移 ${fmt(Math.hypot(s2.x, s2.z + 48), 4)} m`); else cBad('斜向移动不对');

  const c = mk();
  c.input.right = 1;
  const yaws = [];
  for (let i = 0; i < 60; i++) { c.ctl.update(1 / 60); yaws.push(c.ctl.state().yaw); }
  const s3 = c.ctl.state();
  let mono = true;
  for (let i = 1; i < yaws.length; i++) if (yaws[i] > yaws[i - 1] + 1e-12) mono = false;
  if (near(s3.x, WALK_SPEED, 1e-6) && near(s3.z + 48, 0, 1e-9) && near(s3.yaw, Math.PI / 2, 1e-3) && mono) cOk(`只按右：朝东走 1.6 m；朝向从 π 平滑转到 π/2（60 帧单调，末值 ${fmt(s3.yaw, 5)}）`); else cBad('右移 / 朝向平滑不对');
}

// 5) 鼠标拖动转视角、滚轮调距
{
  const { ctl, input, camera } = mk();
  input.lookDX = 100; input.lookDY = 40; input.zoom = 5;
  ctl.update(1 / 60);
  const s = ctl.state();
  const expectYaw = Math.PI - 100 * LOOK_SENS, expectPitch = CAM_PITCH_DEFAULT + 40 * LOOK_SENS;
  if (near(s.camYaw, expectYaw, 1e-9) && near(s.camPitch, expectPitch, 1e-9) && near(s.camDist, CAM_DIST_DEFAULT + 5 * ZOOM_STEP, 1e-9) && input.lookDX === 0 && input.zoom === 0) cOk(`拖动 100 px → camYaw ${fmt(s.camYaw, 4)}（−0.5 rad）；拖动 40 px → camPitch ${fmt(s.camPitch, 4)}；滚轮 5 格 → camDist ${fmt(s.camDist, 2)}；增量读走即清零`); else cBad('视角 / 滚轮不对');
  const fx = Math.sin(s.camYaw), fz = Math.cos(s.camYaw);
  const back = Math.hypot(camera.pos[0] - s.x, camera.pos[2] - s.z);
  if (near(back, s.camDist * Math.cos(s.camPitch), 1e-6) && near(camera.pos[1], 1.4 + s.camDist * Math.sin(s.camPitch), 1e-6) && near(camera.look[0], s.x, 1e-6)) cOk(`镜头在角色身后 ${fmt(back, 3)} m、高 ${fmt(camera.pos[1], 3)} m，看向角色（跟随）`); else cBad('镜头位置不对');
  input.forward = 1;
  const p0 = ctl.state();
  run(ctl, input, 60);
  const p1 = ctl.state();
  const mv = Math.hypot(p1.x - p0.x, p1.z - p0.z), along = (p1.x - p0.x) * fx + (p1.z - p0.z) * fz;
  if (near(mv, WALK_SPEED, 1e-6) && near(along, WALK_SPEED, 1e-6)) cOk(`转视角后"前进"沿镜头方向 (${fmt(fx, 3)}, ${fmt(fz, 3)}) 走 ${fmt(mv, 4)} m`); else cBad('前进方向没跟着镜头走');
  input.zoom = 100; ctl.update(1 / 60);
  const z1 = ctl.state().camDist;
  input.zoom = -200; ctl.update(1 / 60);
  const z2 = ctl.state().camDist;
  if (z1 === CAM_DIST_MAX && z2 === CAM_DIST_MIN) cOk(`镜头距离夹在 ${CAM_DIST_MIN}–${CAM_DIST_MAX} m`); else cBad('镜头距离没夹住');
}

// 6) setPose
{
  const { ctl, stickman, camera } = mk();
  const s = ctl.setPose({ x: 5, z: -100, yaw: Math.PI / 2 });
  if (near(s.x, 5, 1e-9) && near(s.z, -100, 1e-9) && near(s.yaw, Math.PI / 2, 1e-12) && near(s.camYaw, Math.PI / 2, 1e-12) && near(camera.look[0], 5, 1e-9) && near(camera.look[2], -100, 1e-9) && near(stickman.group.position.z, -100, 1e-9) && near(stickman.group.rotation.y, Math.PI / 2, 1e-12)) cOk('setPose({x, z, yaw})：角色与镜头立即到位（镜头在身后、朝向同 yaw）'); else cBad('setPose 不对');
  const t = ctl.setPose({ x: 30, z: -262.5, yaw: 0 });     // 故意放进科教中心东段内部（离东立面最近）
  if (indepDepth(t.x, t.z, R) <= TOL && t.x >= 50 + R - 1e-6) cOk(`setPose 落在建筑内部 (30, −262.5) → 被推出到 (${fmt(t.x, 2)}, ${fmt(t.z, 2)})（东立面 x = 50 外 r 处），穿透深度 0`); else cBad('setPose 没有做碰撞推出');
}

// 7) 校园边界 + 长跑随机输入
{
  const { ctl, input } = mk({ spawn: { x: 0, z: -10, yaw: 0 } });
  input.forward = 1;
  run(ctl, input, 1500);
  const s = ctl.state();
  if (inPolygon(L.BOUNDARY, s.x, s.z) && indepDepth(s.x, s.z, R) <= TOL && s.z < 17 && s.z > 16) cOk(`从 (0, −10) 朝南走 25 s：被校园边界挡在 z = ${fmt(s.z, 3)}（南边界在 x=0 处约 z = 17.0）`); else cBad('校园边界没挡住');
  const r = rng(99);
  const w = mk();
  let worst = 0, frames = 0;
  for (let i = 0; i < 6000; i++) {
    if (i % 20 === 0) { w.input.forward = r() < 0.8 ? 1 : 0; w.input.right = r() < 0.3 ? (r() < 0.5 ? -1 : 1) : 0; w.input.run = r() < 0.6; w.input.lookDX = (r() - 0.5) * 80; }
    w.ctl.update(1 / 60 + (r() < 0.05 ? 0.08 : 0));       // 偶尔掉帧
    const q = w.ctl.state();
    const d = Math.max(col.penetration(q.x, q.z, R), indepDepth(q.x, q.z, R));
    if (d > worst) worst = d;
    frames++;
  }
  if (worst <= TOL) cOk(`随机输入乱走 ${frames} 帧（含掉帧、跑、转向）：每帧穿透深度最大 ${f6(worst)}`); else cBad('随机行走出现穿透');
  w.ctl.dispose();
}

// 8) 浏览器输入适配器（用假事件目标，不依赖 DOM）
{
  const mkTarget = () => {
    const h = {};
    return {
      h,
      addEventListener: (t, f) => { (h[t] = h[t] || []).push(f); },
      removeEventListener: (t, f) => { h[t] = (h[t] || []).filter((g) => g !== f); },
      fire: (t, e = {}) => { let prevented = false; (h[t] || []).forEach((f) => f({ preventDefault() { prevented = true; }, ...e })); return prevented; },
    };
  };
  const win = mkTarget(), dom = mkTarget();
  dom.ownerDocument = { defaultView: win };
  const { ctl } = mk({ input: makeDomInput(dom) });
  const cur = () => ctl.state();
  // 初始 camYaw = π（朝北）→ 前进 = −Z，右 = +X
  win.fire('keydown', { code: 'KeyW' }); win.fire('keydown', { code: 'ShiftLeft' });
  run(ctl, null, 60);
  if (near(cur().z + 48, -RUN_SPEED, 1e-6) && cur().run === true) cOk('keydown W + Shift → 向前跑 4.2 m/s（沿镜头方向）'); else cBad('W / Shift 映射不对');
  win.fire('keyup', { code: 'ShiftLeft' }); win.fire('keyup', { code: 'KeyW' });
  const p0 = cur();
  run(ctl, null, 10);
  if (near(cur().x, p0.x, 1e-12) && near(cur().z, p0.z, 1e-12) && cur().run === false) cOk('keyup → 停下'); else cBad('keyup 后没停');
  const q0 = cur();
  win.fire('keydown', { code: 'ArrowRight', key: 'ArrowRight' });
  run(ctl, null, 60);
  const q1 = cur();
  if (near(q1.x - q0.x, WALK_SPEED, 1e-6) && near(q1.z, q0.z, 1e-9)) cOk('方向键 → → 朝右走 1.6 m'); else cBad('方向键映射不对');
  win.fire('keyup', { code: 'ArrowRight', key: 'ArrowRight' });
  const r0 = cur();
  win.fire('keydown', { code: 'KeyS' }); win.fire('keydown', { code: 'KeyW' });
  run(ctl, null, 30);
  if (near(cur().x, r0.x, 1e-12) && near(cur().z, r0.z, 1e-12)) cOk('W 与 S 同时按 → 互相抵消'); else cBad('相反方向没抵消');
  win.fire('keyup', { code: 'KeyS' }); win.fire('keyup', { code: 'KeyW' });
  const y0 = cur();
  dom.fire('pointerdown', { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
  dom.fire('pointermove', { clientX: 160, clientY: 130 });
  dom.fire('pointermove', { clientX: 180, clientY: 130 });
  dom.fire('pointerup', {});
  ctl.update(1 / 60);
  const y1 = cur();
  if (near(y1.camYaw, y0.camYaw - 80 * LOOK_SENS, 1e-9) && near(y1.camPitch, y0.camPitch + 30 * LOOK_SENS, 1e-9)) cOk('鼠标左键拖动 (100,100)→(180,130) → camYaw −0.4 rad、camPitch +0.15 rad'); else cBad('鼠标拖动不对');
  dom.fire('pointermove', { clientX: 400, clientY: 400 });      // 松开后移动不再转
  ctl.update(1 / 60);
  if (near(cur().camYaw, y1.camYaw, 1e-12)) cOk('松开后移动鼠标不转视角'); else cBad('松开后还在转');
  const d0 = cur().camDist;
  const prevented = dom.fire('wheel', { deltaY: 200, deltaMode: 0 });
  ctl.update(1 / 60);
  if (near(cur().camDist, d0 + 2 * ZOOM_STEP, 1e-9) && prevented) cOk(`滚轮 +200 px（2 格）→ camDist ${fmt(d0, 2)} → ${fmt(cur().camDist, 2)}，并 preventDefault（页面不滚动）`); else cBad('滚轮不对');
  win.fire('keydown', { code: 'KeyW' });
  win.fire('blur', {});
  const b0 = cur();
  run(ctl, null, 10);
  if (near(cur().x, b0.x, 1e-12) && near(cur().z, b0.z, 1e-12)) cOk('窗口失焦 → 按键清空（不会"卡键"一直走）'); else cBad('失焦没清键');
  ctl.dispose();
  win.fire('keydown', { code: 'KeyW' });
  run(ctl, null, 10);
  if (near(cur().x, b0.x, 1e-12) && near(cur().z, b0.z, 1e-12)) cOk('dispose() → 监听全部移除，之后的按键无效'); else cBad('dispose 没移除监听');
}

clog('');
clog(cFail ? `═══ controller 自测：${cFail} 项未通过 ═══` : '═══ controller 自测：全部通过 ═══');
writeFileSync(join(OUT_DIR, 'controller自测_T4.txt'), ctlLines.join('\n') + '\n');

process.exit(failures || cFail ? 1 : 0);
