// 布局数据校验（高德地图口径，2026-12-08）
// 运行：node tools/check_layout.mjs
// 输出：条目统计、字段与 source、id 唯一、建筑重叠（支持 rot）、越界、宿舍可进、POI 反查、主楼群是否已并入。
// POI 反查需要 .tmp/地图/pois.json（高德 POI，本地专用、不入库）；缺失时跳过该项并说明。
import { readFileSync, existsSync } from 'node:fs';
import { BUILDINGS, WATERS, HILLS, FIELDS, GREENS, PLAZAS, ROADS, BOUNDARY, DORM, ORIGIN } from '../src/data/layout.js';

let failed = 0;
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { failed++; console.log(`  ✗ ${m}`); };

// ---------- 1. 统计 ----------
console.log('=== 1. 条目统计 ===');
const other = [...WATERS, ...HILLS, ...FIELDS, ...GREENS, ...PLAZAS, ...ROADS];
console.log(`条目总数: ${BUILDINGS.length + other.length}`);
console.log(`  建筑: ${BUILDINGS.length}`);
console.log(`  水体: ${WATERS.length}  山: ${HILLS.length}  操场: ${FIELDS.length}  绿地: ${GREENS.length}  广场: ${PLAZAS.length}  道路: ${ROADS.length}`);

// ---------- 2. 字段与 source ----------
console.log('\n=== 2. 字段与 source 检查 ===');
const REQ = ['id', 'name', 'cx', 'cz', 'w', 'd', 'h', 'floors', 'enterable', 'source'];
let bad = 0;
for (const b of BUILDINGS) {
  for (const k of REQ) if (!(k in b)) { bad++; fail(`建筑 ${b.id} 缺字段 ${k}`); }
  for (const k of ['cx', 'cz', 'w', 'd', 'h', 'floors']) {
    if (typeof b[k] !== 'number' || !Number.isFinite(b[k])) { bad++; fail(`建筑 ${b.id} 字段 ${k} 不是有限数`); }
  }
  if (!(b.w > 0 && b.d > 0 && b.h > 0 && b.floors > 0)) { bad++; fail(`建筑 ${b.id} w/d/h/floors 必须为正`); }
  if (typeof b.enterable !== 'boolean') { bad++; fail(`建筑 ${b.id} enterable 不是布尔值`); }
  if (b.rot !== undefined && (typeof b.rot !== 'number' || !Number.isFinite(b.rot))) { bad++; fail(`建筑 ${b.id} rot 不是有限数`); }
  if (typeof b.source !== 'string' || b.source.trim() === '') { bad++; fail(`建筑 ${b.id} source 为空`); }
  if (!['read', 'poi', 'inferred'].includes(b.conf)) { bad++; fail(`建筑 ${b.id} conf 值非法：${b.conf}`); }
}
for (const it of other) {
  if (typeof it.source !== 'string' || it.source.trim() === '') { bad++; fail(`条目 ${it.id} source 为空`); }
}
if (!bad) ok(`建筑 ${BUILDINGS.length} 条字段齐全、source 全部非空；其余 ${other.length} 条 source 全部非空`);

// id 唯一
const seen = new Set(); let dup = 0;
for (const it of [...BUILDINGS, ...other]) { if (seen.has(it.id)) { dup++; fail(`id 重复: ${it.id}`); } seen.add(it.id); }
if (!dup) ok('id 全局唯一');

// ---------- 3. 建筑重叠（旋转矩形 SAT）----------
console.log('\n=== 3. 建筑重叠检查 ===');
function corners(b) {
  const a = ((b.rot || 0) * Math.PI) / 180;      // 长边相对正东的旋转角，正 = 北端向东偏
  // 本地轴：u = 长边方向（东偏北为正），v = 短边方向
  const ux = Math.cos(a), uz = -Math.sin(a);       // 屏幕上 Z 向南为正，北端向东偏 ⇒ u 的 Z 分量为负
  const vx = Math.sin(a), vz = Math.cos(a);
  const hw = b.w / 2, hd = b.d / 2;
  return [[b.cx + ux * hw + vx * hd, b.cz + uz * hw + vz * hd], [b.cx + ux * hw - vx * hd, b.cz + uz * hw - vz * hd],
          [b.cx - ux * hw - vx * hd, b.cz - uz * hw - vz * hd], [b.cx - ux * hw + vx * hd, b.cz - uz * hw + vz * hd]];
}
function overlap(A, B, tol = 0.5) {
  for (const P of [A, B]) {
    for (let i = 0; i < 4; i++) {
      const [x1, z1] = P[i], [x2, z2] = P[(i + 1) % 4];
      const nx = z2 - z1, nz = -(x2 - x1); const len = Math.hypot(nx, nz) || 1;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const [x, z] of A) { const d = (x * nx + z * nz) / len; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
      for (const [x, z] of B) { const d = (x * nx + z * nz) / len; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
      if (a1 <= b0 + tol || b1 <= a0 + tol) return false;
    }
  }
  return true;
}
const C = BUILDINGS.map(corners);
let ov = 0, pairs = 0;
for (let i = 0; i < BUILDINGS.length; i++) for (let j = i + 1; j < BUILDINGS.length; j++) {
  pairs++;
  if (overlap(C[i], C[j])) { ov++; fail(`重叠: ${BUILDINGS[i].name} × ${BUILDINGS[j].name}`); }
}
if (!ov) ok(`建筑之间无重叠（检查 ${pairs} 对）`);

// ---------- 4. 越界 ----------
console.log('\n=== 4. 越界检查 ===');
function inside(x, z) {
  let c = false;
  for (let i = 0, j = BOUNDARY.length - 1; i < BOUNDARY.length; j = i++) {
    const [xi, zi] = BOUNDARY[i], [xj, zj] = BOUNDARY[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
let outb = 0;
BUILDINGS.forEach((b, i) => { for (const [x, z] of C[i]) if (!inside(x, z)) { outb++; fail(`建筑 ${b.name} 角点 (${x.toFixed(0)},${z.toFixed(0)}) 在校园边界外`); break; } });
for (const it of [...WATERS, ...HILLS, ...FIELDS, ...GREENS, ...PLAZAS]) {
  if (it.shape && !['rect', 'segment', 'circle'].includes(it.shape)) { fail(`条目 ${it.name} 的 shape 非法：${it.shape}`); }
  if (it.shape === 'rect' && !(it.w > 0 && it.d > 0)) { fail(`条目 ${it.name} 是矩形但缺 w/d`); }
  if (!inside(it.cx, it.cz)) { outb++; fail(`条目 ${it.name} 中心 (${it.cx},${it.cz}) 在校园边界外`); }
}
if (!outb) ok(`全部条目落在校园边界内（边界 ${BOUNDARY.length} 顶点）`);

// ---------- 5. 宿舍 ----------
console.log('\n=== 5. 南区四栋检查 ===');
const dorm = BUILDINGS.find((b) => b.id === DORM.id);
if (!dorm) fail(`找不到 ${DORM.id}`);
else {
  if (!dorm.enterable) fail(`${dorm.name} 应标 enterable: true`); else ok(`${dorm.name} 可进入，位置 (${dorm.cx}, ${dorm.cz})`);
  const south = BUILDINGS.filter((b) => b.id.startsWith('shangli-n'));
  if (south.length !== 12) fail(`尚理园应为 12 栋，实际 ${south.length}`); else ok('尚理园 12 栋齐全');
  // 尚理园应在螺蛳山东南：X 大于山体中心、Z 大于山体中心（南为正）
  const hill = HILLS[0];
  if (!(dorm.cx > hill.cx && dorm.cz > hill.cz)) fail('尚理园不在螺蛳山东南侧'); else ok(`尚理园在螺蛳山东南侧（山心 (${hill.cx},${hill.cz})）`);
}

// ---------- 6. POI 反查 ----------
console.log('\n=== 6. POI 反查（建筑轮廓是否包住高德 POI 点）===');
const poiFile = new URL('../.tmp/地图/pois.json', import.meta.url);
if (!existsSync(poiFile)) { console.log('  · 未找到 .tmp/地图/pois.json，跳过（该项为可选）'); }
else {
  const pois = JSON.parse(readFileSync(poiFile, 'utf8'));
  // 与 build_layout.py 相同的换算（高德 GCJ-02 → 本地米）
  const Z = 17, WORLD = 256 * 2 ** Z, MPP = 0.5406, OX = 2207, OY = 2867;
  const meta = JSON.parse(readFileSync(new URL('../.tmp/地图/mosaic_meta.json', import.meta.url), 'utf8'));
  const toLocal = (lng, lat) => {
    const x = ((lng + 180) / 360) * WORLD, y = ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * WORLD;
    return [((x - meta.x0) * meta.scale - OX) * MPP, ((y - meta.y0) * meta.scale - OY) * MPP];
  };
  const inRect = (b, X, Zc, tol) => {
    const a = ((b.rot || 0) * Math.PI) / 180;
    const dx = X - b.cx, dz = Zc - b.cz;
    const u = dx * Math.cos(a) - dz * Math.sin(a), v = dx * Math.sin(a) + dz * Math.cos(a);
    return Math.abs(u) <= b.w / 2 + tol && Math.abs(v) <= b.d / 2 + tol;
  };
  // 按"楼名主干"分组：一栋楼拆成多块（如食堂分块）时，任一块包住 POI 即算通过
  const stem = (n) => n.replace(/\s|（.*?）/g, '').replace(/(北块西|北块中|北块东|北块|中块|南块)$/, '');
  const groups = new Map();
  for (const b of BUILDINGS) { const k = stem(b.name); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(b); }
  let hit = 0, miss = 0, noPoi = 0;
  for (const [key, list] of groups) {
    // 「主楼东翼」这类合并名只匹配带"东翼"的 POI，避免误配到西区的"办公楼"
    // 合并名（如"第五教学楼 / 办公楼（主楼东翼）"）拆成各段分别匹配，避免漏配
    const parts = key.split('/').map((t) => t.trim()).filter(Boolean);
    const cand = pois.filter((p) => { const n = (p.name || '').replace(/\s|（.*?）/g, ''); return parts.some((k) => n.includes(k) || k.includes(n.replace('广西科技大学', ''))); });
    // 只认落在本组建筑 150 m 内的 POI：合并名里的某一段可能与别处的同名建筑重名（如西区的"办公楼"）
    const near = cand.filter((p) => { const [X, Zc] = toLocal(p.lng, p.lat); return list.some((b) => Math.hypot(X - b.cx, Zc - b.cz) < 150); });
    if (!near.length) { noPoi++; continue; }
    let best = null, bd = Infinity;
    for (const p of near) for (const b of list) { const [X, Zc] = toLocal(p.lng, p.lat); const d = Math.hypot(X - b.cx, Zc - b.cz); if (d < bd) { bd = d; best = [X, Zc, p.name]; } }
    if (list.some((b) => inRect(b, best[0], best[1], 8))) hit++;
    else { miss++; fail(`${key} 未包住 POI「${best[2]}」(${best[0].toFixed(0)},${best[1].toFixed(0)})，距最近块中心 ${bd.toFixed(0)} m`); }
  }
  ok(`POI 反查：${hit} 组包住 POI 点，${miss} 组未包住，${noPoi} 组无对应 POI`);
}

// ---------- 7. 主楼群是否已并入 ----------
console.log('\n=== 7. 主楼群与宗元广场 ===');
const hasMain = BUILDINGS.some((b) => /科教中心|教学楼|办公楼|基础实验楼/.test(b.name)) && PLAZAS.length > 0;
if (hasMain) ok(`主楼群与广场已并入（广场 ${PLAZAS.length} 处）`);
else console.log('  · 主楼群 / 宗元广场尚未并入（待读图报告）——本项暂不判失败');

console.log('\n=== 汇总 ===');
if (failed) { console.log(`有 ${failed} 项问题`); process.exit(1); }
console.log('全部检查通过');
