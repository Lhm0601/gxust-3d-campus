// 尚理园 4 栋（南区四栋）—— 外观 + 室内：门厅 / 折返式楼梯间 / 各层走廊 / 601 室（八人间上下铺）。
// （非官方个人作品，与广西科技大学无关。室内为示意：没有公开资料，按典型八人间布局做。）
//
// ── 接口（固定，lead 按此接 controller / main.js）──────────────────────────
//   makeDorm({ THREE, layout, tex }) → {
//     group,                    // THREE.Group，外观 + 室内全部网格，name = 'dorm'
//     door: { x, z, yaw },      // 室外门口落点（角色面向门）
//     footprint: { x0, x1, z0, z1 },
//     enter(x, z) → boolean,    // 该点是否属于本楼范围（楼体 + 外扩 1 m 的护边，含门洞通道）
//     floorAt(x, z, y) → number | null,   // 脚下可行走面高度（最近且 ≤ y + 0.6）
//     resolve(x, z, y, r) → { x, z, hit, depth, stuck, fallback },   // 墙体推出（r = 角色半径 0.4）
//     penetration(x, z, y, r) → number,   // 复核用：与所有墙体的最大穿透深度（0 = 不相交）
//     anchors: { lobby, stair, floor6, room601 },   // 室内落点（各带 x, z, y, yaw）
//     stats: { meshes, triangles },
//     plan,                     // 平面数据（纯数据，给测试 / 报告用）
//   }
//   另导出 makeDormPlan(layout)：只要平面与三个函数（纯逻辑，不依赖 DOM / Three）。
//   makeDorm({ THREE: null, layout, tex: null }) 也能返回（group 为 null），Node 里可直接单测。
//
// ── 坐标 ──────────────────────────────────────────────────────────────────
//   与 layout.js 一致：X 向东为正、Z 向南为正（北为 −Z）、Y 向上，单位米。
//   楼体局部坐标：原点 = 楼中心，局部 +X = 长边方向（rot = 0 时为正东），局部 +Z = 南（门脸一侧）。
//   世界 = 中心 + u·lx + v·lz，u = (cos a, −sin a)、v = (sin a, cos a)，a = rot·π/180（与 colliders.js 同口径）。
//   yaw：0 = 朝南（+Z）、π = 朝北、π/2 = 朝东（与 T3 / T4 一致）。
//
// ── 平面（局部坐标，米；w = 50.3、d = 12.9、6 层 × 3.3 m）──────────────────
//   走廊居中偏北：净宽 2.0（z −3.0..−1.0），两侧是房间门（门洞可进；只有 6 楼的 601 室做了陈设）。
//   南侧带（z −0.8..6.15）：门厅 x −3..3；楼梯间 x −5.8..−3.2（门厅西侧）；601 室在东端第一间。
//   楼梯间：北平台 z −1.0..0.6（与走廊相接）→ 西跑向南升 1.65 → 南休息平台 z 4.6..6.15 → 东跑向北升 1.65
//           → 上一层北平台。梯井 0.2 m（x −4.6..−4.4）是一道通高墙，两跑之间不能横穿。
//
// ── 与工单的出入（原因）──────────────────────────────────────────────────
//   1. 室内地坪比室外高 6 cm（门槛）。T6 按数据画的「尚理园北支路」压进本楼南墙 0.3–2.75 m，
//      路面贴图在 y = 0.02–0.04；地坪抬到 0.06 才盖得住。6 楼地面仍在 y = 16.5。
//   2. 门厅实际 6 × 6.95 m（工单写「约 6×5」）：南侧带进深 6.95 m，门厅直通走廊，不再另砌隔墙。
//   3. enter() 覆盖楼体 + 外扩 1 m：enterable 的楼不进全局碰撞列表，室外撞墙也由 resolve 负责，
//      否则角色能从外面穿过外墙。
//   4. 房间门洞宽 1.1 m（不是 0.9）：角色半径 0.4 m，门洞太窄时只剩 0.1 m 余量，容易卡住。

// ───────────────────────────── 常量 ─────────────────────────────

const FLOORS = 6;              // 层数
const FLOOR_H = 3.3;           // 层高（楼板面到楼板面）
const SLAB = 0.3;              // 楼板厚
const CLEAR_H = FLOOR_H - SLAB; // 净高 3.0
const GROUND_Y = 0.06;         // 室内地坪比室外高 6 cm（门槛，见文件头说明 1）
const STEP_UP = 0.6;           // 上台阶容差（与 controller 一致）
const T_EXT = 0.3;             // 外墙厚
const T_INT = 0.2;             // 内墙厚
const DOOR_W = 3.0;            // 底层门洞宽
const DOOR_H = 2.6;            // 底层门洞高
const ROOM_DOOR_W = 1.1;       // 房间门洞宽
const ROOM_DOOR_H = 2.1;       // 房间门洞高
const MARGIN = 1.0;            // enter() 在楼体外扩的护边
const DOORSTEP = { hx: 2.2, d: 0.95 };   // 门前台阶（半宽 / 进深）
const SKIN = 1e-6;             // 推出时多推 1 µm，保证推出后严格不相交
const MAX_ITER = 12;           // 迭代推出上限
const RING_STEP = 0.05;        // 兜底环形搜索环距
const RING_MAX = 200;          // 兜底搜索最大环数（10 m）
const TAU = Math.PI * 2;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const levelY = (k) => (k <= 0 ? GROUND_Y : k * FLOOR_H);   // 第 k 层楼面高度（k = 0..5；6 楼 = 16.5）

const P = { x: 0, z: 0 };      // 推出结果的暂存

/** 从 [a, b] 里挖掉若干区间（gaps = [[g0, g1], …]），返回剩下的区间 */
function segments(a, b, gaps) {
  const out = [];
  let cur = a;
  for (const [g0, g1] of gaps.slice().sort((p, q) => p[0] - q[0])) {
    if (g1 <= cur) continue;
    if (g0 > cur) out.push([cur, Math.min(g0, b)]);
    cur = Math.max(cur, g1);
  }
  if (cur < b) out.push([cur, b]);
  return out;
}

// ───────────────────────────── 平面数据 ─────────────────────────────

/**
 * 由 layout 生成平面数据（纯数据 + 纯逻辑，不依赖 DOM / Three）。
 * @param layout  src/data/layout.js 的导出（只读 BUILDINGS / DORM）
 */
export function makeDormPlan(layout = {}) {
  const dormId = (layout.DORM && layout.DORM.id) || 'shangli-n4';
  const b = (layout.BUILDINGS || []).find((x) => x.id === dormId);
  if (!b) throw new Error(`makeDorm: layout.BUILDINGS 里找不到 "${dormId}"`);
  const rotDeg = Number.isFinite(b.rot) ? b.rot : 0;
  const rot = (rotDeg * Math.PI) / 180, cos = Math.cos(rot), sin = Math.sin(rot);
  const W = b.w, D = b.d, H = b.h;

  // 局部坐标下的楼体范围
  const X0 = -W / 2, X1 = W / 2, Z0 = -D / 2, Z1 = D / 2;      // 外皮
  const XI0 = X0 + T_EXT, XI1 = X1 - T_EXT, ZI0 = Z0 + T_EXT, ZI1 = Z1 - T_EXT;   // 室内净范围

  // 走廊（居中偏北）与南北两条房间带
  const CZ0 = -3.0, CZ1 = -1.0;          // 走廊净宽 2.0
  const NZ1 = CZ0 - T_INT;               // 北侧房间内表面 z = −3.2
  const SZ0 = CZ1 + T_INT;               // 南侧房间内表面 z = −0.8

  // 门厅（底层门洞内）
  const LB_X0 = -3.0, LB_X1 = 3.0;

  // 楼梯间（门厅西侧，南侧带内）
  const ST_X0 = -5.8, ST_X1 = -3.2;      // 净宽 2.6
  const WELL_X0 = -4.6, WELL_X1 = -4.4;  // 梯井 0.2（通高墙）
  const FL_Z0 = 0.6, FL_Z1 = 4.6;        // 梯段 z 范围（长 4.0 m，12 级）
  const STEPS = 12;

  // 601 室（6 楼走廊东端第一间，南侧带）
  const R601_W = 5.4;
  const R601_X0 = XI1 - R601_W;          // 19.45
  const STRIP_Z0 = 4.2, STRIP_Z1 = 4.4;  // 卧室与「阳台 / 卫生间」之间的隔墙
  const BALC_X1 = 21.9;                  // 阳台与卫生间之间的隔墙（x 21.9..22.1）

  // ── 房间表 ──
  const mkRooms = (a, bEnd, n) => {
    const w = (bEnd - a - (n - 1) * T_INT) / n, out = [];
    for (let i = 0; i < n; i++) { const x0 = a + i * (w + T_INT); out.push({ x0, x1: x0 + w, door: { x0: x0 + 0.5, x1: x0 + 0.5 + ROOM_DOOR_W } }); }
    return out;
  };
  const roomsN = mkRooms(XI0, XI1, 11);                                   // 北侧 11 间
  const SE_X0 = LB_X1 + T_INT;                                            // 3.2
  const roomsSE = mkRooms(SE_X0, R601_X0 - T_INT, 4);                     // 门厅东侧 4 间
  const roomsSW = mkRooms(XI0, ST_X0 - T_INT, 4);                         // 楼梯间西侧 4 间
  const room601 = { x0: R601_X0, x1: XI1, door: { x0: R601_X0 + 0.4, x1: R601_X0 + 0.4 + ROOM_DOOR_W } };
  const lobbyRoom = { x0: LB_X0, x1: LB_X1, door: { x0: -ROOM_DOOR_W / 2, x1: ROOM_DOOR_W / 2 } };   // 2–6 楼门厅上方的房间

  // ── 墙体 ──
  const walls = [];     // 碰撞墙 { x0, x1, z0, z1, level（−1 = 全楼层）, y0, y1, kind }
  const boxes = [];     // 可见墙体 { kind, x0, x1, y0, y1, z0, z1 }
  const lintels = [];   // 门楣（只渲染，不参与碰撞：角色到不了 2.1 m 以上）
  const addWall = (level, kind, x0, x1, z0, z1) => {
    walls.push({ x0, x1, z0, z1, level, y0: -Infinity, y1: Infinity, kind });
    const fy = levelY(level);
    boxes.push({ kind, x0, x1, y0: fy, y1: fy + CLEAR_H, z0, z1 });
  };
  const addLintel = (level, kind, x0, x1, z0, z1) => {
    const fy = levelY(level);
    lintels.push({ kind, x0, x1, y0: fy + ROOM_DOOR_H, y1: fy + CLEAR_H, z0, z1 });
  };

  for (let k = 0; k < FLOORS; k++) {
    // 走廊北墙（北侧房间门洞）
    for (const [a, e] of segments(XI0, XI1, roomsN.map((r) => [r.door.x0, r.door.x1]))) addWall(k, 'corr', a, e, NZ1, CZ0);
    for (const r of roomsN) addLintel(k, 'corr', r.door.x0, r.door.x1, NZ1, CZ0);
    // 走廊南墙（南侧房间门洞 + 楼梯间口 + 门厅口）
    const south = [...roomsSW, ...roomsSE, room601];
    const gaps = south.map((r) => [r.door.x0, r.door.x1]);
    gaps.push([ST_X0, ST_X1]);
    if (k === 0) gaps.push([LB_X0, LB_X1]); else gaps.push([lobbyRoom.door.x0, lobbyRoom.door.x1]);
    for (const [a, e] of segments(XI0, XI1, gaps)) addWall(k, 'corr', a, e, CZ1, SZ0);
    for (const r of south) addLintel(k, 'corr', r.door.x0, r.door.x1, CZ1, SZ0);
    if (k > 0) addLintel(k, 'corr', lobbyRoom.door.x0, lobbyRoom.door.x1, CZ1, SZ0);
    // 房间之间的横墙
    for (let i = 1; i < roomsN.length; i++) addWall(k, 'room', roomsN[i].x0 - T_INT, roomsN[i].x0, ZI0, NZ1);
    for (let i = 1; i < roomsSE.length; i++) addWall(k, 'room', roomsSE[i].x0 - T_INT, roomsSE[i].x0, SZ0, ZI1);
    addWall(k, 'room', R601_X0 - T_INT, R601_X0, SZ0, ZI1);
    addWall(k, 'room', LB_X1, LB_X1 + T_INT, SZ0, ZI1);                   // 门厅 / 门厅上方房间的东墙
    for (let i = 1; i < roomsSW.length; i++) addWall(k, 'room', roomsSW[i].x0 - T_INT, roomsSW[i].x0, SZ0, ZI1);
    // 楼梯间：西墙、东墙（= 门厅西墙）、梯井通高墙
    addWall(k, 'stair', ST_X0 - T_INT, ST_X0, SZ0, ZI1);
    addWall(k, 'stair', ST_X1, ST_X1 + T_INT, SZ0, ZI1);
    addWall(k, 'well', WELL_X0, WELL_X1, FL_Z0, FL_Z1);
  }
  // 1 楼：东跑梯段下面的空间封死（梯段从 1.71 m 起升，净高不够）
  walls.push({ x0: WELL_X1, x1: ST_X1, z0: FL_Z0, z1: FL_Z0 + T_INT, level: 0, y0: -Infinity, y1: 1.5, kind: 'closure' });
  boxes.push({ kind: 'closure', x0: WELL_X1, x1: ST_X1, y0: levelY(0), y1: levelY(0) + CLEAR_H, z0: FL_Z0, z1: FL_Z0 + T_INT });
  // 6 楼：西跑梯段不再往上（没有通往屋面的楼梯），平台边加一道栏杆
  walls.push({ x0: ST_X0, x1: WELL_X0, z0: FL_Z0, z1: FL_Z0 + T_INT, level: FLOORS - 1, y0: levelY(FLOORS - 1) - 0.3, y1: Infinity, kind: 'rail' });
  boxes.push({ kind: 'rail', x0: ST_X0, x1: WELL_X0, y0: levelY(FLOORS - 1), y1: levelY(FLOORS - 1) + 1.1, z0: FL_Z0, z1: FL_Z0 + T_INT });

  // 601 室内部隔墙（卧室 | 阳台 + 卫生间）
  const r6 = room601, D6 = r6.door;
  const BALC_DOOR = { x0: 20.2, x1: 21.3 }, BATH_DOOR = { x0: 22.8, x1: 23.9 };
  addWall(5, 'r601', r6.x0, BALC_DOOR.x0, STRIP_Z0, STRIP_Z1);
  addWall(5, 'r601', BALC_DOOR.x1, BATH_DOOR.x0, STRIP_Z0, STRIP_Z1);
  addWall(5, 'r601', BATH_DOOR.x1, r6.x1, STRIP_Z0, STRIP_Z1);
  addLintel(5, 'r601', BALC_DOOR.x0, BALC_DOOR.x1, STRIP_Z0, STRIP_Z1);
  addLintel(5, 'r601', BATH_DOOR.x0, BATH_DOOR.x1, STRIP_Z0, STRIP_Z1);
  addWall(5, 'r601', BALC_X1, BALC_X1 + T_INT, STRIP_Z1, ZI1);

  // ── 601 室陈设（局部坐标；h = 离地高度）──
  const F = [];
  const furn = (kind, name, x0, x1, z0, z1, h, o = {}) => F.push({ kind, name, x0, x1, z0, z1, h, ...o });
  const bunkZ = [[0.3, 2.25], [2.25, 4.2]];
  furn('bunk', '上下铺 W1（西墙南段）', r6.x0, r6.x0 + 0.9, bunkZ[0][0], bunkZ[0][1], 1.75, { aisle: 1, quilt: 'quiltA' });
  furn('bunk', '上下铺 W2（西墙北段）', r6.x0, r6.x0 + 0.9, bunkZ[1][0], bunkZ[1][1], 1.75, { aisle: 1, quilt: 'quiltB' });
  furn('bunk', '上下铺 E1（东墙南段）', r6.x1 - 0.9, r6.x1, bunkZ[0][0], bunkZ[0][1], 1.75, { aisle: -1, quilt: 'quiltC' });
  furn('bunk', '上下铺 E2（东墙北段）', r6.x1 - 0.9, r6.x1, bunkZ[1][0], bunkZ[1][1], 1.75, { aisle: -1, quilt: 'quiltD' });
  const deskZ = [[0.35, 1.25], [1.3, 2.2], [2.25, 3.15], [3.2, 4.1]];
  deskZ.forEach(([z0, z1], i) => {
    furn('desk', `书桌 W${i + 1}（西列）`, r6.x0 + 0.9, r6.x0 + 1.5, z0, z1, 0.75, { side: -1 });
    furn('desk', `书桌 E${i + 1}（东列）`, r6.x1 - 1.5, r6.x1 - 0.9, z0, z1, 0.75, { side: 1 });
  });
  deskZ.forEach(([z0, z1], i) => {
    furn('stool', `凳子 W${i + 1}`, r6.x0 + 1.1, r6.x0 + 1.45, (z0 + z1) / 2 - 0.175, (z0 + z1) / 2 + 0.175, 0.45, { collide: false });
    furn('stool', `凳子 E${i + 1}`, r6.x1 - 1.45, r6.x1 - 1.1, (z0 + z1) / 2 - 0.175, (z0 + z1) / 2 + 0.175, 0.45, { collide: false });
  });
  for (let i = 0; i < 4; i++) furn('locker', `储物柜 ${i + 1}`, 21.9 + i * 0.6, 22.5 + i * 0.6, SZ0, SZ0 + 0.5, 1.9, { collide: false });
  furn('lockerBank', '储物柜组（4 个）', 21.9, 24.3, SZ0, SZ0 + 0.5, 1.9, { collide: true });
  furn('shower', '淋浴间 A（东）', r6.x1 - 0.9, r6.x1, ZI1 - 0.9, ZI1, 1.9, { collide: false });
  furn('shower', '淋浴间 B（西）', r6.x1 - 1.8, r6.x1 - 0.9, ZI1 - 0.9, ZI1, 1.9, { collide: false });
  furn('partition', '淋浴间隔板 A|B', r6.x1 - 0.92, r6.x1 - 0.88, ZI1 - 0.9, ZI1, 1.9, { collide: true });
  furn('partition', '淋浴间 B 西侧隔板', r6.x1 - 1.84, r6.x1 - 1.8, ZI1 - 0.9, ZI1, 1.9, { collide: true });
  furn('toilet', '坐便器', 22.2, 22.6, ZI1 - 0.6, ZI1, 0.8, { collide: true });
  furn('sink', '洗手台', 22.15, 22.75, STRIP_Z1, STRIP_Z1 + 0.45, 0.85, { collide: true });
  furn('rail', '晾衣杆', r6.x0 + 0.2, BALC_X1 - 0.2, 5.2, 5.26, 2.0, { collide: false });
  for (const f of F) if (f.collide) walls.push({ x0: f.x0, x1: f.x1, z0: f.z0, z1: f.z1, level: 5, y0: -Infinity, y1: Infinity, kind: 'furn' });

  // ── 外墙（全部楼层；室外也由它挡）──
  const shell = (x0, x1, z0, z1, y0 = -Infinity) => walls.push({ x0, x1, z0, z1, level: -1, y0, y1: Infinity, kind: 'shell' });
  shell(X0, X1, Z0, ZI0);
  shell(X0, XI0, ZI0, ZI1);
  shell(XI1, X1, ZI0, ZI1);
  shell(X0, -DOOR_W / 2, ZI1, Z1);
  shell(DOOR_W / 2, X1, ZI1, Z1);
  shell(-DOOR_W / 2, DOOR_W / 2, ZI1, Z1, 2.4);     // 门洞上方的墙：只挡 2.4 m 以上（2 楼起）

  // ── 楼梯 ──
  const flights = [], landings = [];
  for (let k = 0; k < FLOORS - 1; k++) {
    const rise = (levelY(k + 1) - levelY(k)) / 2;
    flights.push({ level: k, x0: ST_X0, x1: WELL_X0, zA: FL_Z0, zB: FL_Z1, yA: levelY(k), yB: levelY(k) + rise, steps: STEPS });
    flights.push({ level: k, x0: WELL_X1, x1: ST_X1, zA: FL_Z1, zB: FL_Z0, yA: levelY(k) + rise, yB: levelY(k + 1), steps: STEPS });
    landings.push({ level: k, x0: ST_X0, x1: ST_X1, z0: FL_Z1, z1: ZI1, y: levelY(k) + rise });
  }

  // ── 坐标变换 ──
  const toWorld = (lx, lz) => ({ x: b.cx + lx * cos + lz * sin, z: b.cz - lx * sin + lz * cos });
  const toLocal = (x, z) => { const dx = x - b.cx, dz = z - b.cz; return { x: dx * cos - dz * sin, z: dx * sin + dz * cos }; };

  // ── 落点 ──
  const anchor = (lx, lz, k, yaw) => ({ ...toWorld(lx, lz), y: levelY(k), yaw });
  const door = { ...toWorld(0, Z1 + 3), yaw: Math.PI };           // 门前 3 m，面向北（朝门）
  const anchors = {
    lobby: anchor(0, 3.6, 0, Math.PI),                             // 门厅内，面向北
    stair: anchor((ST_X0 + WELL_X0) / 2, -0.3, 0, 0),              // 1 楼梯段起点前，面向南（上楼方向）
    floor6: anchor(0, (CZ0 + CZ1) / 2, FLOORS - 1, Math.PI / 2),   // 6 楼走廊中段，面向东（601 方向）
    room601: anchor((D6.x0 + D6.x1) / 2, SZ0 + 0.5, FLOORS - 1, 0), // 601 室进门处，面向南
  };
  const f0 = toWorld(X0, Z0), f1 = toWorld(X1, Z1);
  const footprint = { x0: Math.min(f0.x, f1.x), x1: Math.max(f0.x, f1.x), z0: Math.min(f0.z, f1.z), z1: Math.max(f0.z, f1.z) };

  return {
    id: b.id, name: b.name, cx: b.cx, cz: b.cz, rot, rotDeg, W, D, H,
    X0, X1, Z0, Z1, XI0, XI1, ZI0, ZI1, CZ0, CZ1, NZ1, SZ0, LB_X0, LB_X1,
    ST_X0, ST_X1, WELL_X0, WELL_X1, FL_Z0, FL_Z1, STEPS,
    R601_X0, STRIP_Z0, STRIP_Z1, BALC_X1, BALC_DOOR, BATH_DOOR,
    rooms: { north: roomsN, southWest: roomsSW, southEast: roomsSE, room601, lobbyRoom },
    walls, boxes, lintels, furniture: F, flights, landings,
    door, anchors, footprint, toWorld, toLocal,
  };
}

// ───────────────────────────── 纯逻辑：enter / floorAt / resolve ─────────────────────────────

function makeLogic(plan) {
  const { toLocal, toWorld } = plan;
  const { X0, X1, Z0, Z1, XI0, XI1, ZI0, ZI1, ST_X0, ST_X1, WELL_X0, WELL_X1, FL_Z0, FL_Z1 } = plan;

  // 按楼层分桶（level = −1 的外墙进每一桶）
  const levelLists = [];
  for (let k = 0; k < FLOORS; k++) levelLists.push(plan.walls.filter((w) => w.level === k || w.level === -1));

  const levelOf = (y) => clamp(Math.floor(((Number.isFinite(y) ? y : 0) + 0.05) / FLOOR_H), 0, FLOORS - 1);
  const inInterior = (lx, lz) => lx >= XI0 && lx <= XI1 && lz >= ZI0 && lz <= ZI1;
  const inPassage = (lx, lz) => Math.abs(lx) <= DOOR_W / 2 && lz >= ZI1 && lz <= Z1;
  const inDoorstep = (lx, lz) => Math.abs(lx) <= DOORSTEP.hx && lz > Z1 && lz <= Z1 + DOORSTEP.d;

  /** 该点是否属于本楼范围：楼体外扩 MARGIN 的矩形（含门洞通道与门前台阶）。 */
  function enter(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
    const p = toLocal(x, z);
    return p.x >= X0 - MARGIN && p.x <= X1 + MARGIN && p.z >= Z0 - MARGIN && p.z <= Z1 + MARGIN;
  }

  // (lx, lz) 处所有可行走面的高度（升序无所谓，取「≤ y + 0.6 里最高的那个」）
  const S = [];
  function surfacesAt(lx, lz) {
    S.length = 0;
    if (inInterior(lx, lz)) {
      const inStairX = lx >= ST_X0 && lx <= ST_X1;
      if (inStairX && lz > FL_Z0 && lz < FL_Z1) {
        const t = (lz - FL_Z0) / (FL_Z1 - FL_Z0);
        for (let k = 0; k < FLOORS - 1; k++) {
          const rise = (levelY(k + 1) - levelY(k)) / 2;
          if (lx < WELL_X0) S.push(levelY(k) + rise * t);                 // 西跑：向北低、向南高
          else if (lx > WELL_X1) S.push(levelY(k) + rise + rise * (1 - t)); // 东跑：向南低、向北高
        }
        S.push(GROUND_Y);                                                  // 梯段下面的地坪
      } else if (inStairX && lz >= FL_Z1) {
        for (let k = 0; k < FLOORS - 1; k++) S.push(levelY(k) + (levelY(k + 1) - levelY(k)) / 2);   // 休息平台
        S.push(GROUND_Y);
      } else {
        for (let k = 0; k < FLOORS; k++) S.push(levelY(k));               // 各层楼板 / 地坪
      }
    } else if (inPassage(lx, lz) || inDoorstep(lx, lz)) S.push(GROUND_Y);
    else S.push(0);                                                        // 室外地面
    return S;
  }

  /** 脚下可行走面的高度：最近且 ≤ y + 0.6 的那个；不在本楼范围返回 null。 */
  function floorAt(x, z, y) {
    if (!enter(x, z)) return null;
    const p = toLocal(x, z);
    const list = surfacesAt(p.x, p.z);
    const lim = (Number.isFinite(y) ? y : 0) + STEP_UP;
    let best = null;
    for (let i = 0; i < list.length; i++) { const c = list[i]; if (c <= lim && (best === null || c > best)) best = c; }
    return best;
  }

  function pushRect(w, x, z, r, y) {
    if (y < w.y0 || y >= w.y1) return 0;
    if (x < w.x0 - r || x > w.x1 + r || z < w.z0 - r || z > w.z1 + r) return 0;
    const qx = x < w.x0 ? w.x0 : x > w.x1 ? w.x1 : x;
    const qz = z < w.z0 ? w.z0 : z > w.z1 ? w.z1 : z;
    const dx = x - qx, dz = z - qz, d2 = dx * dx + dz * dz;
    if (d2 > 0) {                                     // 圆心在墙外：沿最近点方向推
      const d = Math.sqrt(d2);
      if (d >= r) return 0;
      const k = (r - d + SKIN) / d;
      P.x = x + dx * k; P.z = z + dz * k;
      return r - d;
    }
    const px = Math.min(x - w.x0, w.x1 - x), pz = Math.min(z - w.z0, w.z1 - z);
    if (px < pz) {                                    // 圆心在墙里：沿最近的边推出去
      const k = (x - w.x0 < w.x1 - x ? -1 : 1) * (px + r + SKIN);
      P.x = x + k; P.z = z;
      return px + r;
    }
    const k = (z - w.z0 < w.z1 - z ? -1 : 1) * (pz + r + SKIN);
    P.x = x; P.z = z + k;
    return pz + r;
  }

  function penetrationLocal(x, z, list, r, y) {
    let m = 0, d;
    for (let i = 0; i < list.length; i++) { d = pushRect(list[i], x, z, r, y); if (d > m) m = d; }
    return m;
  }

  /** 与该高度所在楼层的所有墙体的最大穿透深度（0 = 不相交）。复核用。 */
  function penetration(x, z, y, r = 0.4) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
    const p = toLocal(x, z);
    return penetrationLocal(p.x, p.z, levelLists[levelOf(y)], Math.max(0, r), y);
  }

  function searchFree(x, z, list, r, y) {
    for (let ring = 1; ring <= RING_MAX; ring++) {
      const rho = ring * RING_STEP, m = Math.min(64, 8 * ring), off = ring * 0.37;
      for (let k = 0; k < m; k++) {
        const a = (k / m) * TAU + off;
        const px = x + Math.cos(a) * rho, pz = z + Math.sin(a) * rho;
        if (penetrationLocal(px, pz, list, r, y) === 0) return { x: px, z: pz };
      }
    }
    return null;
  }

  /** 室内墙体推出：按 y 所在楼层取该层的墙，r = 角色碰撞半径。 */
  function resolve(x, z, y, r = 0.4) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return { x, z, hit: false, depth: 0, stuck: false, fallback: 0 };
    if (!(r > 0)) r = 0;
    const yy = Number.isFinite(y) ? y : 0;
    const list = levelLists[levelOf(yy)];
    const p = toLocal(x, z);
    let lx = p.x, lz = p.z;
    const ox = lx, oz = lz;
    let hit = false;
    for (let it = 0; it < MAX_ITER; it++) {
      let moved = false;
      for (let i = 0; i < list.length; i++) if (pushRect(list[i], lx, lz, r, yy) > 0) { lx = P.x; lz = P.z; moved = true; }
      if (!moved) break;
      hit = true;
    }
    let depth = penetrationLocal(lx, lz, list, r, yy), fallback = 0;
    if (depth > 0) {                                  // 夹缝 / 尖角没收敛：环形搜索最近的自由点
      const f = searchFree(lx, lz, list, r, yy);
      fallback = 1;
      if (f) { lx = f.x; lz = f.z; depth = 0; }
    }
    const w = toWorld(lx, lz);
    return { x: w.x, z: w.z, hit: hit || Math.hypot(lx - ox, lz - oz) > 0, depth, stuck: depth > 0, fallback };
  }

  return { enter, floorAt, resolve, penetration, levelOf };
}

// ───────────────────────────── 几何批处理 ─────────────────────────────

function makeBatch(THREE) {
  const groups = new Map();
  const get = (key) => { let g = groups.get(key); if (!g) { g = { pos: [], nor: [], uv: [] }; groups.set(key, g); } return g; };
  const UVC = [[0.5, 0.5], [0.5, 0.5], [0.5, 0.5], [0.5, 0.5]];      // 纯色材质：UV 固定成一个点
  const UVF = [[0, 0], [1, 0], [1, 1], [0, 1]];                       // 立面贴图：恰好铺满一面墙
  const uvWorld = (axis, pts) => pts.map((p) => (axis === 'y' ? [p[0], p[2]] : axis === 'x' ? [p[2], p[1]] : [p[0], p[1]]));

  /** 四边形（两个三角形）；按给定法线自动修正绕向。 */
  function quad(key, p0, p1, p2, p3, n, uv = UVC) {
    const g = get(key);
    const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
    const bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
    const flip = (ay * bz - az * by) * n[0] + (az * bx - ax * bz) * n[1] + (ax * by - ay * bx) * n[2] < 0;
    const Ps = flip ? [p0, p2, p1, p0, p3, p2] : [p0, p1, p2, p0, p2, p3];
    const Us = flip ? [uv[0], uv[2], uv[1], uv[0], uv[3], uv[2]] : [uv[0], uv[1], uv[2], uv[0], uv[2], uv[3]];
    for (let i = 0; i < 6; i++) { g.pos.push(Ps[i][0], Ps[i][1], Ps[i][2]); g.nor.push(n[0], n[1], n[2]); g.uv.push(Us[i][0], Us[i][1]); }
  }

  /**
   * 盒体。faces = { px | nx | py | ny | pz | nz: [材质键, 'const' | 'world' | 'facade'] }，没列出的面不生成。
   */
  function box(faces, x0, x1, y0, y1, z0, z1) {
    const put = (f, a, b, c, d, n, axis) => {
      if (!f) return;
      const mode = f[1];
      quad(f[0], a, b, c, d, n, mode === 'facade' ? UVF : mode === 'world' ? uvWorld(axis, [a, b, c, d]) : UVC);
    };
    put(faces.px, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], 'x');
    put(faces.nx, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], 'x');
    put(faces.py, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], 'y');
    put(faces.ny, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], 'y');
    put(faces.pz, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], 'z');
    put(faces.nz, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], 'z');
  }

  /** 六个面都要的纯色盒体 */
  const all = (key, mode = 'const') => ({ px: [key, mode], nx: [key, mode], py: [key, mode], ny: [key, mode], pz: [key, mode], nz: [key, mode] });
  /** 四个侧面（墙：顶 / 底面被楼板挡住，不生成） */
  const sides = (key, mode = 'const') => ({ px: [key, mode], nx: [key, mode], pz: [key, mode], nz: [key, mode] });

  /**
   * 一跑楼梯：从 (zA, yA) 走到 (zB, yB)，steps 级；踏面高度取梯段中线（floorAt 的斜面穿过每级踏面中点）。
   */
  function flight(key, sideKey, x0, x1, zA, zB, yA, yB, steps, thick) {
    const dz = zB - zA, dir = dz > 0 ? 1 : -1, len = Math.abs(dz), dy = yB - yA;
    const yBot = (z) => yA + (dy * (z - zA)) / dz - thick;
    for (let i = 0; i < steps; i++) {
      const za = zA + (dz * i) / steps, zb = zA + (dz * (i + 1)) / steps;
      const yt = yA + (dy * (i + 0.5)) / steps, yp = i === 0 ? yA : yA + (dy * (i - 0.5)) / steps;
      quad(key, [x0, yt, za], [x1, yt, za], [x1, yt, zb], [x0, yt, zb], [0, 1, 0]);          // 踏面
      quad(sideKey, [x0, yp, za], [x1, yp, za], [x1, yt, za], [x0, yt, za], [0, 0, -dir]);   // 踢面
      quad(sideKey, [x0, yt, za], [x0, yt, zb], [x0, yBot(zb), zb], [x0, yBot(za), za], [-1, 0, 0]);
      quad(sideKey, [x1, yt, za], [x1, yt, zb], [x1, yBot(zb), zb], [x1, yBot(za), za], [1, 0, 0]);
    }
    const n = [0, -len / Math.hypot(len, dy), (dy * dir) / Math.hypot(len, dy)];
    quad(sideKey, [x0, yBot(zA), zA], [x1, yBot(zA), zA], [x1, yBot(zB), zB], [x0, yBot(zB), zB], n);   // 斜底面
  }

  function geometries() {
    const out = [];
    for (const [key, g] of groups) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.nor, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
      out.push({ key, geo, triangles: g.pos.length / 9 });
    }
    return out;
  }

  return { quad, box, all, sides, flight, geometries, uvWorld };
}

// ───────────────────────────── 文本贴图（楼牌 / 门牌）─────────────────────────────

function textTexture(THREE, o) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = o.w; c.height = o.h;
  const g = c.getContext('2d');
  g.fillStyle = o.bg; g.fillRect(0, 0, o.w, o.h);
  if (o.border) { g.strokeStyle = o.border; g.lineWidth = o.borderW || 6; g.strokeRect(g.lineWidth / 2, g.lineWidth / 2, o.w - g.lineWidth, o.h - g.lineWidth); }
  g.font = `bold ${o.px}px "PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC","Source Han Sans SC",sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = o.color;
  g.fillText(o.text, o.w / 2, o.h / 2 + (o.dy || 0));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** 一块带文字的薄牌（朝 +Z 或 −Z）。 */
function addSign(THREE, group, tex, w, h, x, y, z, faceSouth) {
  if (!tex) return null;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, metalness: 0 });
  const geo = new THREE.PlaneGeometry(w, h);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (!faceSouth) m.rotation.y = Math.PI;
  m.name = 'dorm-sign';
  group.add(m);
  return m;
}

// ───────────────────────────── 网格装配 ─────────────────────────────

function buildMeshes(THREE, plan, tex, withLights) {
  const group = new THREE.Group();
  group.name = 'dorm';
  group.position.set(plan.cx, 0, plan.cz);
  group.rotation.y = plan.rot;

  const B = makeBatch(THREE);
  const PAL = tex.PALETTE;
  const plain = (c) => tex.surfaceMaterial('facade', { cols: 1, rows: 1, style: 'plain', wall: c, plinth: false, cellW: 128, cellH: 128 });
  const fac = (cols, plinth, seed) => tex.surfaceMaterial('facade', { cols, rows: 1, style: 'grid', wall: PAL.wallWarm, plinth, seed, cellW: 80, cellH: 78 });
  const M = {
    // 外立面（每层一条；底层带勒脚）
    facN0: fac(15, true, 11), facN1: fac(15, false, 12),
    facSW0: fac(7, true, 21), facSW1: fac(7, false, 22),
    facSM0: fac(1, true, 31), facSM1: fac(1, false, 32),
    facSE0: fac(7, true, 41), facSE1: fac(7, false, 42),
    facW0: fac(4, true, 51), facW1: fac(4, false, 52),
    facE0: fac(4, true, 61), facE1: fac(4, false, 62),
    parapet: plain('#f1f0ea'),
    // 室内
    wallCorr: plain('#f4f2ec'), wallRoom: plain('#eceae4'), wallStair: plain('#e9e7e0'), ceil: plain('#f7f6f2'),
    stair: plain('#d6d3cb'), stairSide: plain('#c6c3bb'), rail: plain('#8d949a'),
    floorCorr: tex.surfaceMaterial('plaza', { tile: 2.4, paver: 0.6, repeat: [1 / 2.4, 1 / 2.4] }),
    floorRoom: tex.surfaceMaterial('road', { tile: 3, joint: 3, wear: false, repeat: [1 / 3, 1 / 3] }),
    roof: tex.surfaceMaterial('roof', { tone: 'brown', repeat: [1 / 6, 1 / 6] }),
    // 家具
    frame: plain('#5d6873'), mattress: plain('#f3f1ea'), pillow: plain('#ffffff'),
    quiltA: plain('#7fa3c4'), quiltB: plain('#c98f7a'), quiltC: plain('#8fb996'), quiltD: plain('#d6b56b'),
    desk: plain('#c9a47a'), deskDark: plain('#a98458'), stool: plain('#8b6f4e'),
    locker: plain('#9fb0bd'), lockerDoor: plain('#b9c6cf'),
    tile: plain('#dfe6e8'), fixture: plain('#f6f7f7'), partition: plain('#c9d3d8'), metal: plain('#b8bec2'),
    clothA: plain('#e8e2d4'), clothB: plain('#6f8ea8'), clothC: plain('#b4553f'),
  };

  const { X0, X1, Z0, Z1, XI0, XI1, ZI0, ZI1, CZ0, CZ1, NZ1, SZ0, ST_X0, ST_X1, FL_Z0, FL_Z1 } = plan;

  // ── 外墙：每层一圈，内表面也贴立面（从房间里看是「窗」）──
  for (let k = 0; k < FLOORS; k++) {
    const y0 = k * FLOOR_H, y1 = (k + 1) * FLOOR_H, s = k === 0 ? '0' : '1';
    B.box({ nz: [`facN${s}`, 'facade'], pz: [`facN${s}`, 'facade'] }, X0, X1, y0, y1, Z0, ZI0);
    B.box({ pz: [`facSW${s}`, 'facade'], nz: [`facSW${s}`, 'facade'], ...(k === 0 ? { px: ['parapet', 'const'] } : {}) }, X0, -DOOR_W / 2, y0, y1, ZI1, Z1);
    B.box({ pz: [`facSE${s}`, 'facade'], nz: [`facSE${s}`, 'facade'], ...(k === 0 ? { nx: ['parapet', 'const'] } : {}) }, DOOR_W / 2, X1, y0, y1, ZI1, Z1);
    B.box({ pz: [`facSM${s}`, 'facade'], nz: [`facSM${s}`, 'facade'], ...(k === 0 ? { ny: ['parapet', 'const'] } : {}) }, -DOOR_W / 2, DOOR_W / 2, k === 0 ? DOOR_H : y0, y1, ZI1, Z1);
    B.box({ nx: [`facW${s}`, 'facade'], px: [`facW${s}`, 'facade'] }, X0, XI0, y0, y1, ZI0, ZI1);
    B.box({ nx: [`facE${s}`, 'facade'], px: [`facE${s}`, 'facade'] }, XI1, X1, y0, y1, ZI0, ZI1);
  }
  // 女儿墙 + 屋面
  const ry0 = FLOORS * FLOOR_H, ry1 = plan.H;
  const par = { py: ['roof', 'world'] };
  B.box({ nz: ['parapet', 'const'], pz: ['parapet', 'const'], ...par }, X0, X1, ry0, ry1, Z0, ZI0);
  B.box({ nz: ['parapet', 'const'], pz: ['parapet', 'const'], ...par }, X0, X1, ry0, ry1, ZI1, Z1);
  B.box({ nx: ['parapet', 'const'], px: ['parapet', 'const'], ...par }, X0, XI0, ry0, ry1, ZI0, ZI1);
  B.box({ nx: ['parapet', 'const'], px: ['parapet', 'const'], ...par }, XI1, X1, ry0, ry1, ZI0, ZI1);
  B.quad('roof', [XI0, ry0, ZI1], [XI1, ry0, ZI1], [XI1, ry0, ZI0], [XI0, ry0, ZI0], [0, 1, 0], B.uvWorld('y', [[XI0, 0, ZI1], [XI1, 0, ZI1], [XI1, 0, ZI0], [XI0, 0, ZI0]]));

  // ── 楼板：k = 0 地坪，1..5 各层楼板，6 屋面板（顶面由屋面面片负责）──
  for (let k = 0; k <= FLOORS; k++) {
    const top = levelY(k), bot = k === 0 ? -0.3 : top - SLAB;
    const hasTop = k < FLOORS, under = k > 0 ? { ny: ['ceil', 'const'] } : {};
    B.box({ ...(hasTop ? { py: ['floorRoom', 'world'] } : {}), ...under }, XI0, XI1, bot, top, ZI0, NZ1);       // 北侧房间
    B.box({ ...(hasTop ? { py: ['floorCorr', 'world'] } : {}), ...under }, XI0, XI1, bot, top, NZ1, SZ0);       // 走廊
    B.box({ ...(hasTop ? { py: ['floorRoom', 'world'] } : {}), ...under }, XI0, ST_X0, bot, top, SZ0, ZI1);     // 南侧西段
    B.box({ ...(hasTop ? { py: ['floorRoom', 'world'] } : {}), ...under }, ST_X1, XI1, bot, top, SZ0, ZI1);     // 南侧东段
    B.box({ ...(hasTop ? { py: ['floorCorr', 'world'] } : {}), ...under, ...(k > 0 ? { pz: ['ceil', 'const'] } : {}) }, ST_X0, ST_X1, bot, top, SZ0, FL_Z0);   // 楼梯间北平台
    if (k === 0) B.box({ py: ['floorRoom', 'world'] }, ST_X0, ST_X1, bot, top, FL_Z0, ZI1);                    // 梯段下面的地坪
  }
  // 门洞门槛 + 门前台阶
  B.box({ py: ['floorCorr', 'world'] }, -DOOR_W / 2, DOOR_W / 2, -0.3, GROUND_Y, ZI1, Z1);
  B.box({ py: ['floorCorr', 'world'], pz: ['stairSide', 'const'], px: ['stairSide', 'const'], nx: ['stairSide', 'const'] }, -DOORSTEP.hx, DOORSTEP.hx, -0.3, GROUND_Y, Z1, Z1 + DOORSTEP.d);

  // ── 楼梯 ──
  for (const f of plan.flights) B.flight('stair', 'stairSide', f.x0, f.x1, f.zA, f.zB, f.yA, f.yB, f.steps, SLAB);
  for (const l of plan.landings) B.box({ py: ['floorCorr', 'world'], ny: ['ceil', 'const'] }, l.x0, l.x1, l.y - SLAB, l.y, l.z0, l.z1);

  // ── 内墙与门楣 ──
  for (const w of plan.boxes) {
    const mat = w.kind === 'corr' ? 'wallCorr' : (w.kind === 'stair' || w.kind === 'well') ? 'wallStair' : w.kind === 'rail' ? 'rail' : 'wallRoom';
    B.box({ ...B.sides(mat), ...(w.kind === 'rail' || w.kind === 'closure' ? { py: [mat, 'const'] } : {}) }, w.x0, w.x1, w.y0, w.y1, w.z0, w.z1);
  }
  for (const l of plan.lintels) {
    const mat = l.kind === 'corr' ? 'wallCorr' : 'wallRoom';
    B.box({ ...B.sides(mat), ny: [mat, 'const'] }, l.x0, l.x1, l.y0, l.y1, l.z0, l.z1);
  }

  // ── 601 室陈设 ──
  const Y = levelY(FLOORS - 1);
  for (const f of plan.furniture) {
    const { x0, x1, z0, z1 } = f;
    if (f.kind === 'bunk') {
      for (const [px, pz] of [[x0, z0], [x1 - 0.05, z0], [x0, z1 - 0.05], [x1 - 0.05, z1 - 0.05]]) B.box(B.all('frame'), px, px + 0.05, Y, Y + 1.75, pz, pz + 0.05);
      for (const h of [0.38, 1.28]) {
        B.box(B.all('frame'), x0, x1, Y + h, Y + h + 0.05, z0, z1);                                     // 床板
        B.box(B.all('mattress'), x0 + 0.03, x1 - 0.03, Y + h + 0.05, Y + h + 0.14, z0 + 0.03, z1 - 0.03); // 床垫
        B.box(B.all(f.quilt), x0 + 0.06, x1 - 0.06, Y + h + 0.14, Y + h + 0.21, z0 + 0.55, z1 - 0.05);   // 被子
        B.box(B.all('pillow'), x0 + 0.15, x1 - 0.15, Y + h + 0.14, Y + h + 0.23, z0 + 0.08, z0 + 0.45);  // 枕头
      }
      const gx = f.aisle > 0 ? x1 - 0.03 : x0;                                                           // 上铺护栏（过道侧）
      B.box(B.all('frame'), gx, gx + 0.03, Y + 1.33, Y + 1.55, z0 + 0.05, z1 - 0.55);
      const lx = f.aisle > 0 ? x1 : x0 - 0.04;                                                           // 梯子（过道侧靠北端）
      B.box(B.all('frame'), lx, lx + 0.04, Y, Y + 1.4, z1 - 0.45, z1 - 0.41);
      B.box(B.all('frame'), lx, lx + 0.04, Y, Y + 1.4, z1 - 0.09, z1 - 0.05);
      for (const h of [0.3, 0.6, 0.9, 1.2]) B.box(B.all('frame'), lx, lx + 0.04, Y + h, Y + h + 0.03, z1 - 0.45, z1 - 0.05);
    } else if (f.kind === 'desk') {
      B.box(B.all('desk'), x0, x1, Y + 0.71, Y + 0.75, z0, z1);
      B.box(B.all('deskDark'), x0, x1, Y, Y + 0.71, z0, z0 + 0.03);
      B.box(B.all('deskDark'), x0, x1, Y, Y + 0.71, z1 - 0.03, z1);
      const bx = f.side < 0 ? x0 : x1 - 0.03;                                                            // 靠床一侧的背板
      B.box(B.all('deskDark'), bx, bx + 0.03, Y, Y + 0.71, z0, z1);
      B.box(B.all('deskDark'), x0, x1, Y + 0.35, Y + 0.38, z0, z1);
    } else if (f.kind === 'stool') {
      B.box(B.all('stool'), x0, x1, Y, Y + f.h, z0, z1);
    } else if (f.kind === 'locker') {
      B.box(B.all('locker'), x0 + 0.01, x1 - 0.01, Y, Y + f.h, z0, z1 - 0.02);
      B.box(B.all('lockerDoor'), x0 + 0.04, x1 - 0.04, Y + 0.05, Y + f.h - 0.05, z1 - 0.02, z1);        // 柜门（朝南）
      B.box(B.all('metal'), x1 - 0.12, x1 - 0.08, Y + 0.95, Y + 1.05, z1, z1 + 0.015);                   // 把手
    } else if (f.kind === 'shower') {
      B.box(B.all('tile'), x0, x1, Y, Y + 0.05, z0, z1);                                                 // 底盘
      B.box(B.all('metal'), (x0 + x1) / 2 - 0.02, (x0 + x1) / 2 + 0.02, Y + 1.95, Y + 2.0, z1 - 0.3, z1 - 0.05);   // 花洒
    } else if (f.kind === 'partition') {
      B.box(B.all('partition'), x0, x1, Y + 0.05, Y + f.h, z0, z1);
    } else if (f.kind === 'toilet') {
      B.box(B.all('fixture'), x0, x1, Y, Y + 0.42, z0, z1);
      B.box(B.all('fixture'), x0, x1, Y + 0.42, Y + f.h, z1 - 0.2, z1);
    } else if (f.kind === 'sink') {
      B.box(B.all('fixture'), x0, x1, Y + 0.7, Y + 0.82, z0, z1);
      B.box(B.all('fixture'), (x0 + x1) / 2 - 0.08, (x0 + x1) / 2 + 0.08, Y, Y + 0.7, z0 + 0.1, z1 - 0.1);
      B.box(B.all('metal'), x0 + 0.1, x1 - 0.1, Y + 1.1, Y + 1.7, z0, z0 + 0.02);                        // 镜子
    } else if (f.kind === 'rail') {
      B.box(B.all('metal'), x0, x1, Y + f.h, Y + f.h + 0.03, z0, z1);
      const n = 3, w = (x1 - x0) / n;
      for (let i = 0; i < n; i++) B.box(B.all(['clothA', 'clothB', 'clothC'][i]), x0 + i * w + 0.12, x0 + (i + 1) * w - 0.12, Y + f.h - 0.75, Y + f.h, z0 + 0.005, z1 - 0.005);
    }
  }

  // ── 出网格（按材质合并）──
  let triangles = 0, meshes = 0;
  for (const { key, geo, triangles: t } of B.geometries()) {
    const mat = M[key];
    if (!mat) throw new Error(`dorm: 缺少材质 "${key}"`);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `dorm-${key}`;
    mesh.castShadow = true; mesh.receiveShadow = true;
    group.add(mesh);
    meshes++; triangles += t;
  }

  // ── 楼牌（门楣上）与 601 门牌 ──
  const signTex = textTexture(THREE, { text: plan.name || '尚理园 4 栋', w: 1024, h: 200, px: 130, color: '#1f5fa8', bg: '#f4f6f8', border: '#9fb6cf', borderW: 8 });
  addSign(THREE, group, signTex, 2.6, 0.5, 0, (DOOR_H + FLOOR_H) / 2 + 0.02, Z1 + 0.02, true);
  const plateTex = textTexture(THREE, { text: '601', w: 256, h: 128, px: 96, color: '#1e2a33', bg: '#f4f6f8', border: '#9fb6cf', borderW: 6 });
  const d6 = plan.rooms.room601.door;
  addSign(THREE, group, plateTex, 0.42, 0.21, d6.x1 + 0.35, Y + 1.65, CZ1 - 0.012, false);
  const lobbyTex = textTexture(THREE, { text: '1F', w: 128, h: 128, px: 80, color: '#1e2a33', bg: '#f4f6f8', border: '#9fb6cf', borderW: 6 });
  addSign(THREE, group, lobbyTex, 0.3, 0.3, ST_X0 - 0.45, levelY(0) + 1.65, CZ1 - 0.012, false);
  for (const m of group.children) if (m.name === 'dorm-sign') { meshes++; triangles += 2; }

  // ── 室内灯（无阴影点光；main.js 的天光被楼板挡住，室内只靠半球光会偏暗）──
  if (withLights && THREE.PointLight) {
    const pl = (x, y, z, intensity, dist) => {
      const l = new THREE.PointLight(0xfff1dc, intensity, dist, 2);
      l.position.set(x, y, z);
      l.name = 'dorm-light';
      group.add(l);
    };
    pl(0, 2.7, 2.6, 14, 12);                              // 门厅
    pl((ST_X0 + ST_X1) / 2, 2.7, 2.6, 9, 10);             // 楼梯间（1 / 3 / 5 层）
    pl((ST_X0 + ST_X1) / 2, 9.3, 2.6, 9, 10);
    pl((ST_X0 + ST_X1) / 2, 15.9, 2.6, 9, 10);
    pl(-10, levelY(5) + 2.6, (CZ0 + CZ1) / 2, 12, 14);    // 6 楼走廊
    pl(12, levelY(5) + 2.6, (CZ0 + CZ1) / 2, 12, 14);
    pl((plan.R601_X0 + XI1) / 2, levelY(5) + 2.6, 1.6, 14, 12);   // 601 室
  }

  return { group, meshes, triangles };
}

// ───────────────────────────── 对外接口 ─────────────────────────────

/**
 * @param {object} o
 * @param {object} [o.THREE]   Three.js（不传则只返回纯逻辑，group 为 null）
 * @param {object} o.layout    src/data/layout.js 的导出
 * @param {object} [o.tex]     src/textures.js 的导出
 * @param {boolean} [o.lights=true]  是否带室内点光
 */
export function makeDorm({ THREE = null, layout = {}, tex = null, lights = true } = {}) {
  const plan = makeDormPlan(layout);
  const logic = makeLogic(plan);
  let group = null, stats = { meshes: 0, triangles: 0 };
  if (THREE && tex) {
    const built = buildMeshes(THREE, plan, tex, lights);
    group = built.group;
    stats = { meshes: built.meshes, triangles: Math.round(built.triangles) };
  }
  return {
    group,
    door: plan.door,
    footprint: plan.footprint,
    enter: logic.enter,
    floorAt: logic.floorAt,
    resolve: logic.resolve,
    penetration: logic.penetration,
    anchors: plan.anchors,
    stats,
    plan,
  };
}
