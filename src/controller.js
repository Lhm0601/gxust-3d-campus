// 角色移动与镜头（第三人称跟随）。
//
// 坐标与朝向约定（与 src/stickman3d.js、src/data/layout.js 一致）：
//   · X 向东为正、Z 向南为正（北为 −Z）、Y 向上，单位米；角色站在 y = 0 的地面上。
//   · yaw / camYaw 是 Three.js 的 rotation.y 口径（弧度）：朝向 = (sin yaw, cos yaw)（x, z），
//     即 0 = 朝 +Z（南）、π = 朝 −Z（北）、π/2 = 朝 +X（东）。stickman.group.rotation.y = yaw。
//   · camYaw 是镜头**看的方向**（水平投影），角色身后为 −(sin camYaw, cos camYaw)。
//     "前" = 镜头看的方向，"右" = (−cos camYaw, sin camYaw)。
//
// 移动逻辑与输入解耦：makeController 接受一个输入适配器，
//   · 有 read() 方法：每次 update 调一次，返回 { forward, right, run, lookDX, lookDY, zoom }；
//   · 或是普通对象 { forward, right, run, lookDX, lookDY, zoom }（Node 测试用），lookDX/lookDY/zoom
//     被 update 读走后清零。单位：forward/right ∈ [−1, 1]；lookDX/lookDY 为拖动像素；zoom 为滚轮格数。
// 浏览器里用 makeDomInput(dom)（WASD / 方向键 / Shift / 鼠标拖动 / 滚轮）；Node 里直接传普通对象。
//
// 用法：
//   const ctl = makeController({ THREE, camera, dom, stickman, colliders, spawn });
//   每帧 ctl.update(dt)；ctl.state() → { x, z, yaw, run, camDist, camYaw, camPitch }
//   ctl.setPose({ x, z, yaw })  调试参数 / 地点跳转（会做一次碰撞推出，并把镜头摆到角色身后）

export const WALK_SPEED = 1.6;          // 米 / 秒
export const RUN_SPEED = 4.2;           // 米 / 秒
export const CAM_DIST_MIN = 3;
export const CAM_DIST_MAX = 14;
export const CAM_DIST_DEFAULT = 6.5;
export const CAM_PITCH_DEFAULT = 0.30;  // 镜头俯角（弧度）：镜头在目标点上方多高
export const CAM_PITCH_MIN = 0.05;      // 不让镜头钻到地面以下
export const CAM_PITCH_MAX = 1.20;
export const LOOK_SENS = 0.005;         // 弧度 / 像素（鼠标拖动）
export const ZOOM_STEP = 0.8;           // 米 / 滚轮格
export const GRAVITY = 9.8;                        // m/s²，室内楼梯下行 / 悬空下落用
export const RADIUS = 0.4;       // 角色碰撞半径：T3 的 DIM.radius = 0.2 是身体最宽处，
                                        // 这里取 0.4，让迈步时前脚（脚尖在身前约 0.37 m）不插进墙里
export const MAX_DT = 0.1;              // 单帧 dt 上限（卡顿 / 切后台回来不至于一步跨过薄墙）
export const DEFAULT_SPAWN = { x: 0, z: -48, yaw: Math.PI };   // 南大门内广场（石墙以北）

const TARGET_Y = 1.4;                   // 镜头注视点高度（胸口）
const TURN_RATE = 12;                   // 角色朝向的平滑速率（1/秒）
const CAM_FOLLOW = 12;                  // 镜头注视点的平滑速率（1/秒）
const TAU = Math.PI * 2;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrapPi = (a) => { a %= TAU; if (a > Math.PI) a -= TAU; else if (a <= -Math.PI) a += TAU; return a; };
const turnToward = (yaw, target, k) => {
  let d = (target - yaw) % TAU;
  if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU;
  return yaw + d * k;
};
const num = (v) => (Number.isFinite(v) ? v : 0);

// ───────────────────────── 浏览器输入适配器 ─────────────────────────

/**
 * WASD / 方向键移动、Shift 跑、鼠标左键拖动转视角、滚轮调镜头距离。
 * @returns {{ read(): object, dispose(): void }}
 */
export function makeDomInput(dom) {
  const win = (dom && dom.ownerDocument && dom.ownerDocument.defaultView) || (typeof window !== 'undefined' ? window : null);
  const keys = new Set();
  const s = { forward: 0, right: 0, run: false, lookDX: 0, lookDY: 0, zoom: 0 };
  let drag = false, lastX = 0, lastY = 0;

  const FWD = { KeyW: 1, ArrowUp: 1 }, BACK = { KeyS: -1, ArrowDown: -1 };
  const LEFT = { KeyA: -1, ArrowLeft: -1 }, RIGHT = { KeyD: 1, ArrowRight: 1 };
  const SHIFT = { ShiftLeft: 1, ShiftRight: 1 };
  const KEYMAP = { w: 'KeyW', a: 'KeyA', s: 'KeyS', d: 'KeyD', arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight', shift: 'ShiftLeft' };
  const codeOf = (e) => e.code || KEYMAP[String(e.key || '').toLowerCase()] || '';
  const known = (c) => c in FWD || c in BACK || c in LEFT || c in RIGHT || c in SHIFT;
  const typing = (e) => {
    const t = e.target, tag = t && t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable);
  };

  function sync() {
    let f = 0, r = 0, run = false;
    for (const k of keys) {
      if (k in FWD) f += FWD[k]; else if (k in BACK) f += BACK[k];
      else if (k in LEFT) r += LEFT[k]; else if (k in RIGHT) r += RIGHT[k];
      else if (k in SHIFT) run = true;
    }
    s.forward = clamp(f, -1, 1); s.right = clamp(r, -1, 1); s.run = run;
  }
  function onKeyDown(e) {
    if (typing(e)) return;
    const c = codeOf(e);
    if (!known(c)) return;
    keys.add(c); sync();
    if (c.startsWith('Arrow')) e.preventDefault();          // 方向键不滚动页面
  }
  function onKeyUp(e) { keys.delete(codeOf(e)); sync(); }
  function onBlur() { keys.clear(); drag = false; sync(); }
  function onPointerDown(e) {
    if (e.button !== 0) return;
    drag = true; lastX = e.clientX; lastY = e.clientY;
    if (dom.setPointerCapture && e.pointerId !== undefined) { try { dom.setPointerCapture(e.pointerId); } catch { /* 忽略 */ } }
  }
  function onPointerMove(e) {
    if (!drag) return;
    s.lookDX += e.clientX - lastX; s.lookDY += e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
  }
  function onPointerUp() { drag = false; }
  function onWheel(e) {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;   // 行 / 页 → 像素
    s.zoom += (e.deltaY * unit) / 100;                                   // 100 像素 = 1 格
  }
  function onContext(e) { if (drag) e.preventDefault(); }

  const target = win || dom;
  if (target && target.addEventListener) {
    target.addEventListener('keydown', onKeyDown);
    target.addEventListener('keyup', onKeyUp);
    target.addEventListener('blur', onBlur);
  }
  if (dom && dom.addEventListener) {
    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('contextmenu', onContext);
  }

  return {
    read() {
      const v = { forward: s.forward, right: s.right, run: s.run, lookDX: s.lookDX, lookDY: s.lookDY, zoom: s.zoom };
      s.lookDX = 0; s.lookDY = 0; s.zoom = 0;
      return v;
    },
    dispose() {
      if (target && target.removeEventListener) {
        target.removeEventListener('keydown', onKeyDown);
        target.removeEventListener('keyup', onKeyUp);
        target.removeEventListener('blur', onBlur);
      }
      if (dom && dom.removeEventListener) {
        dom.removeEventListener('pointerdown', onPointerDown);
        dom.removeEventListener('pointermove', onPointerMove);
        dom.removeEventListener('pointerup', onPointerUp);
        dom.removeEventListener('pointercancel', onPointerUp);
        dom.removeEventListener('wheel', onWheel);
        dom.removeEventListener('contextmenu', onContext);
      }
      keys.clear(); drag = false; sync();
    },
  };
}

// ───────────────────────── 控制器 ─────────────────────────

/**
 * @param {object} o
 * @param {object} [o.THREE]     仅为接口兼容保留；本模块只用 camera.position / camera.lookAt
 * @param {object} [o.camera]    Three.js 相机（Node 测试传 null）
 * @param {Element} [o.dom]      画布；不给 input 时用它建浏览器输入适配器
 * @param {object} [o.stickman]  makeStickman() 的返回值
 * @param {object} [o.colliders] makeColliders() 的返回值
 * @param {{x:number,z:number,yaw:number}} [o.spawn]
 * @param {object} [o.input]     输入适配器（见文件头）
 * @param {number} [o.radius]    角色碰撞半径（默认 0.4）
 */
export function makeController({ THREE = null, camera = null, dom = null, stickman = null, colliders = null, spawn = null, input = null, radius = RADIUS } = {}) {
  const adapter = input || (dom ? makeDomInput(dom) : null);
  const sp = spawn || DEFAULT_SPAWN;
  const st = {
    x: num(sp.x), z: num(sp.z), yaw: wrapPi(num(sp.yaw)),
    run: false,
    camDist: CAM_DIST_DEFAULT, camYaw: wrapPi(num(sp.yaw)), camPitch: CAM_PITCH_DEFAULT,
  };
  st.y = Number.isFinite(sp.y) ? num(sp.y) : 0; st.vy = 0; st.inZone = false;  // 高度（室内 / 地形）、竖向速度、是否在室内区域
  let tx = st.x, tz = st.z;                 // 镜头注视点（平滑跟随）
  let groundAt = null;                      // 地形高度：(x, z) → 地面高度（螺蛳山等），默认 0
  let zone = null;                          // 室内区域：{ enter(x,z), floorAt(x,z,y), resolve(x,z,y,r), camDist? }
  const idle = { forward: 0, right: 0, run: false, lookDX: 0, lookDY: 0, zoom: 0 };

  function readInput() {
    if (!adapter) return idle;
    if (typeof adapter.read === 'function') return adapter.read() || idle;
    const v = { forward: num(adapter.forward), right: num(adapter.right), run: !!adapter.run, lookDX: num(adapter.lookDX), lookDY: num(adapter.lookDY), zoom: num(adapter.zoom) };
    adapter.lookDX = 0; adapter.lookDY = 0; adapter.zoom = 0;   // 增量量读走即清
    return v;
  }

  /** 脚下可行走面的高度：室内区域优先，其次地形，默认 0。 */
  function surfaceAt(x, z, y) {
    if (zone && zone.enter(x, z)) {
      const f = zone.floorAt(x, z, y);
      if (f !== null && f !== undefined && Number.isFinite(f)) return f;
    }
    return groundAt ? (groundAt(x, z) || 0) : 0;
  }

  function place() {
    if (!stickman || !stickman.group) return;
    stickman.group.position.set(st.x, st.y, st.z);
    stickman.group.rotation.y = st.yaw;
  }

  let ty0 = 0;                                // 镜头注视点高度（平滑跟随角色高度）
  function applyCamera(dt, snap) {
    if (!camera) return;
    if (snap) ty0 = st.y; else {
      const ky = 1 - Math.exp(-Math.min(dt, MAX_DT) * CAM_FOLLOW);
      ty0 += (st.y - ty0) * ky;
    }
    if (snap) { tx = st.x; tz = st.z; } else {
      const k = 1 - Math.exp(-Math.min(dt, MAX_DT) * CAM_FOLLOW);
      tx += (st.x - tx) * k; tz += (st.z - tz) * k;
    }
    const cp = Math.cos(st.camPitch), sp2 = Math.sin(st.camPitch);
    const fx = Math.sin(st.camYaw), fz = Math.cos(st.camYaw);
    const dist = st.inZone ? Math.min(st.camDist, zone.camDist ?? 3.2) : st.camDist;   // 室内把镜头拉近，免得穿墙
    const ty = st.inZone ? st.y : ty0;                                                  // 注视点高度跟随
    camera.position.set(tx - fx * cp * dist, ty + TARGET_Y + sp2 * dist, tz - fz * cp * dist);
    camera.lookAt(tx, ty + TARGET_Y, tz);
  }

  function update(dt) {
    const inp = readInput();
    // 视角：向右拖 → 镜头右转（camYaw 减小）；向下拖 → 镜头升高（俯角增大）
    st.camYaw = wrapPi(st.camYaw - num(inp.lookDX) * LOOK_SENS);
    st.camPitch = clamp(st.camPitch + num(inp.lookDY) * LOOK_SENS, CAM_PITCH_MIN, CAM_PITCH_MAX);
    st.camDist = clamp(st.camDist + num(inp.zoom) * ZOOM_STEP, CAM_DIST_MIN, CAM_DIST_MAX);

    const step = clamp(num(dt), 0, MAX_DT);
    const fx = Math.sin(st.camYaw), fz = Math.cos(st.camYaw);
    let mx = fx * num(inp.forward) - fz * num(inp.right);   // 前 f = (fx, fz)，右 r = (−fz, fx)
    let mz = fz * num(inp.forward) + fx * num(inp.right);
    const ml = Math.hypot(mx, mz);
    const moving = ml > 1e-6;
    st.run = moving && !!inp.run;

    let moved = 0;
    if (moving) {
      const k = (step * (st.run ? RUN_SPEED : WALK_SPEED)) / Math.max(ml, 1);   // 斜向不加速
      mx *= k; mz *= k;
      const sx = st.x, sz = st.z;
      const n = Math.max(1, Math.ceil(Math.hypot(mx, mz) / (radius * 0.5)));     // 细分步长，防止穿过薄墙
      for (let i = 0; i < n; i++) {
        let nx = st.x + mx / n, nz = st.z + mz / n;
        const inZone = zone && zone.enter(nx, nz);
        const res = inZone ? zone.resolve(nx, nz, st.y, radius) : (colliders ? colliders.resolve(nx, nz, radius) : null);
        if (res && res.stuck) break;                                             // 挤不进去：这一步作废
        if (res) { nx = res.x; nz = res.z; }
        st.x = nx; st.z = nz;
      }
      moved = Math.hypot(st.x - sx, st.z - sz);
      st.yaw = wrapPi(turnToward(st.yaw, Math.atan2(mx, mz), 1 - Math.exp(-step * TURN_RATE)));
    }

    // 高度：站在面上或上台阶（≤ 0.6 m）直接贴上；悬空则受重力下落
    st.inZone = !!(zone && zone.enter(st.x, st.z));
    const f = surfaceAt(st.x, st.z, st.y);
    if (st.y > f + 0.02) {
      st.vy -= GRAVITY * step; st.y += st.vy * step;
      if (st.y <= f) { st.y = f; st.vy = 0; }
    } else { st.y = f; st.vy = 0; }

    if (stickman) { stickman.update(moved, st.run); place(); }
    applyCamera(dt, false);
  }

  function state() {
    return { x: st.x, y: st.y, z: st.z, yaw: st.yaw, run: st.run, inZone: st.inZone, camDist: st.camDist, camYaw: st.camYaw, camPitch: st.camPitch };
  }

  /** 地形高度钩子（螺蛳山等）；传 null 取消。 */
  function setGround(fn) {
    groundAt = typeof fn === 'function' ? fn : null;
    if (!st.inZone) { st.y = surfaceAt(st.x, st.z, st.y); ty0 = st.y; }   // 室内楼层高度由区域逻辑决定，不被地形覆盖
    return state();
  }

  /** 室内区域钩子：{ enter(x,z), floorAt(x,z,y), resolve(x,z,y,r), camDist? }；传 null 取消。 */
  function setZone(z) {
    zone = z && typeof z.enter === 'function' ? z : null;
    st.inZone = !!(zone && zone.enter(st.x, st.z));
    if (st.inZone) st.y = surfaceAt(st.x, st.z, st.y);   // 按当前高度落到所在楼层（保留 spawn / setPose 传入的 y）
    return state();
  }

  /** 调试参数 / 地点跳转：设位置与朝向（做一次碰撞推出），镜头摆到角色身后并立即对齐。 */
  function setPose(p = {}) {
    if (Number.isFinite(p.x)) st.x = p.x;
    if (Number.isFinite(p.z)) st.z = p.z;
    if (Number.isFinite(p.y)) st.y = p.y;
    st.inZone = !!(zone && zone.enter(st.x, st.z));
    const res0 = st.inZone ? zone.resolve(st.x, st.z, st.y, radius) : (colliders ? colliders.resolve(st.x, st.z, radius) : null);
    if (res0) { st.x = res0.x; st.z = res0.z; }
    st.y = surfaceAt(st.x, st.z, st.y); st.vy = 0;      // 室内按传入 y 取所在楼层；室外落在地面
    if (Number.isFinite(p.yaw)) st.yaw = wrapPi(p.yaw);
    st.camYaw = Number.isFinite(p.camYaw) ? wrapPi(p.camYaw) : st.yaw;
    if (Number.isFinite(p.camPitch)) st.camPitch = clamp(p.camPitch, CAM_PITCH_MIN, CAM_PITCH_MAX);
    if (Number.isFinite(p.camDist)) st.camDist = clamp(p.camDist, CAM_DIST_MIN, CAM_DIST_MAX);
    st.run = false;
    if (stickman) { stickman.update(0, false); place(); }
    applyCamera(0, true);
    return state();
  }

  function dispose() {
    if (adapter && typeof adapter.dispose === 'function') adapter.dispose();
  }

  // 初始摆位
  if (colliders) { const res = colliders.resolve(st.x, st.z, radius); st.x = res.x; st.z = res.z; }
  if (zone) st.y = surfaceAt(st.x, st.z, st.y);   // 室外保持 spawn 的 y（接上区域 / 地形后由 setZone / setGround / update 的重力修正）
  tx = st.x; tz = st.z;
  place();
  applyCamera(0, true);

  return { update, state, setPose, setGround, setZone, dispose };
}
