// 小条广西科大3D校园 · 页面入口（T8）
// 渲染器 / 主循环 / 状态 / 地点跳转 / 调试参数。非官方个人作品，与广西科技大学无关。
import * as THREE from 'three';
import * as layout from './data/layout.js';
import * as tex from './textures.js';
import { makeStickman } from './stickman3d.js';
import { makeColliders } from './colliders.js';
import { makeController } from './controller.js';
import { buildMainAxis, buildRest } from './campus.js';
import { makeDorm } from './dorm.js';

const params = new URLSearchParams(location.search);
const num = (k, d) => (params.has(k) && params.get(k) !== '' && Number.isFinite(+params.get(k)) ? +params.get(k) : d);
if (params.get('ui') === '0') document.body.classList.add('ui-off');

const stage = document.getElementById('stage');
const loading = document.getElementById('loading');

// ── 渲染器 ────────────────────────────────────────────────────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(stage.clientWidth, stage.clientHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.appendChild(renderer.domElement);
tex.setAnisotropy(Math.min(renderer.capabilities.getMaxAnisotropy(), 16));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbcd9f0);
scene.fog = new THREE.Fog(0xbcd9f0, 420, 1500);

const camera = new THREE.PerspectiveCamera(55, stage.clientWidth / stage.clientHeight, 0.3, 2600);

// ── 天光：半球光 + 一盏带阴影的平行光（太阳在南偏东，阴影朝北）──────────────
const hemi = new THREE.HemisphereLight(0xdcecff, 0x8f9a7a, 0.95);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff4e0, 2.3);
const SUN_DIR = new THREE.Vector3(0.38, 0.78, 0.5).normalize();   // 指向太阳：东偏南
sun.position.copy(SUN_DIR).multiplyScalar(420);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.6;
scene.add(sun);
scene.add(sun.target);

// ── 场景 ──────────────────────────────────────────────────────────────────
const main = buildMainAxis({ THREE, layout, tex });
scene.add(main.group);
const rest = buildRest({ THREE, layout, tex });
scene.add(rest.group);

// 南区四栋（尚理园 4 栋）：外观 + 室内。T6 给它建的普通体量要隐藏，换成 dorm.js 的版本
const dorm = makeDorm({ THREE, layout, tex });
if (dorm.group) scene.add(dorm.group);
for (const o of scene.getObjectByName('rest')?.children || []) if (o.name === 'bld-' + layout.DORM.id) o.visible = false;

const extra = {
  rects: [...(main.colliders?.rects || []), ...(rest.colliders?.rects || [])],
  circles: [...(main.colliders?.circles || []), ...(rest.colliders?.circles || [])],
};
// enterable 的建筑不进 layout 碰撞列表：楼体与室内的碰撞由 dorm 的区域逻辑（enter / resolve）负责，不再补临时墙
const rings = { ...(main.colliders?.rings || {}), ...(rest.colliders?.rings || {}) };
const colliders = makeColliders(layout, extra, Object.keys(rings).length ? { rings } : undefined);
// 地面高度：螺蛳山等起伏地形由 buildRest 给（山顶 35 m），主轴一带恒为 0。交给控制器统一处理（角色与镜头一起抬升）。
const heightAt = rest.heightAt || (() => 0);

// ── 角色 ──────────────────────────────────────────────────────────────────
const stickman = makeStickman();
scene.add(stickman.group);

// 朝向口径（与 T3 / T4 一致）：stickman 正前方是本地 +Z，rotation.y = yaw → yaw=0 朝南、Math.PI 朝北
const NORTH = Math.PI;
const spawn = main.spawn || { x: 0, z: -40, yaw: NORTH };
const controller = makeController({
  THREE, camera, dom: renderer.domElement, stickman, colliders,
  spawn: { x: num('x', spawn.x), y: num('y', 0), z: num('z', spawn.z), yaw: num('yaw', spawn.yaw ?? NORTH) },   // ?yaw= 弧度，0=朝南、π=朝北；?y= 起始高度（进楼内用）
});
// 先接室内区域（它会按 spawn 的 y 落到所在楼层），再接地形高度——反过来会把室内的 y 压回地面
controller.setZone({ enter: dorm.enter, floorAt: dorm.floorAt, resolve: dorm.resolve, camDist: 3.2 });   // 进楼后用室内碰撞与楼板高度，镜头拉近
controller.setGround((x, z) => heightAt(x, z) || 0);
// 调试：?pitch= 俯角（弧度，默认 0.3）。取建筑立面用的低俯角
if (params.has('pitch')) controller.setPose({ camPitch: num('pitch', 0.3) });

// ── 阴影相机跟着角色走（覆盖 160 m 见方）──────────────────────────────────
const SHADOW_HALF = 80;
Object.assign(sun.shadow.camera, { left: -SHADOW_HALF, right: SHADOW_HALF, top: SHADOW_HALF, bottom: -SHADOW_HALF, near: 1, far: 900 });
sun.shadow.camera.updateProjectionMatrix();
function followShadow(x, z) {
  sun.target.position.set(x, 0, z);
  sun.position.set(x + SUN_DIR.x * 420, SUN_DIR.y * 420, z + SUN_DIR.z * 420);
}

// ── 地点列表 ──────────────────────────────────────────────────────────────
const anchors = { ...(main.anchors || {}), ...(rest.anchors || {}) };
const placeList = document.getElementById('place-list');
const places = [];
function addPlace(name, p) { if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) places.push({ name, ...p }); }
// 主轴的 anchors 由场景给（已按 yaw=π 朝北的口径，含各自的朝向）；兜底才用朝北
const withYaw = (a, d) => ({ ...(a || d), yaw: a?.yaw ?? NORTH });
addPlace('南大门', withYaw(anchors.gate, { x: 2, z: -44 }));
addPlace('景观水体', withYaw(anchors.water, { x: -3, z: -90 }));
addPlace('圆形花坛', withYaw(anchors.flowerBed, { x: -5, z: -100 }));
addPlace('升旗台', withYaw(anchors.flagPlatform, { x: -2, z: -150 }));
addPlace('科教中心大楼', withYaw(anchors.kejiao, { x: -4, z: -205 }));
// buildRest 给的落点（螺蛳山顶、鹿鸣湖南岸、积微湖南端、田径场南、崇文园、尚理园）优先
const REST_NAMES = { luoshishan: '螺蛳山顶', luming: '鹿鸣湖畔', jiwei: '积微湖畔', track: '田径场南', shangli: '尚理园（南区宿舍）', chongwen: '崇文园（北区宿舍）' };
for (const [k, p] of Object.entries(rest.anchors || {})) if (REST_NAMES[k]) addPlace(REST_NAMES[k], { x: p.x, z: p.z, yaw: p.yaw ?? NORTH });
for (const b of layout.BUILDINGS) {
  if (['kejiao', 'kejiao-west', 'east-wing'].includes(b.id)) continue;
  const d = Math.max(b.w, b.d) / 2 + 8;
  addPlace(b.name, { x: b.cx, z: b.cz + d, yaw: NORTH });   // 站到建筑南侧，面向北（yaw=π）
}
if (layout.DORM) {
  const d = layout.BUILDINGS.find((b) => b.id === layout.DORM.id);
  if (d) addPlace('南区四栋（' + layout.DORM.name + '）', { x: d.cx, z: d.cz + d.d / 2 + 8, yaw: NORTH });
  const A = dorm.anchors || {}, N = NORTH;
  if (A.lobby) addPlace('四栋门厅（示意）', { x: A.lobby.x, y: A.lobby.y, z: A.lobby.z, yaw: A.lobby.yaw ?? N });
  if (A.stair) addPlace('四栋楼梯间（示意）', { x: A.stair.x, y: A.stair.y, z: A.stair.z, yaw: A.stair.yaw ?? N });
  if (A.floor6) addPlace('四栋 6 楼走廊（示意）', { x: A.floor6.x, y: A.floor6.y, z: A.floor6.z, yaw: A.floor6.yaw ?? N });
  if (A.room601) addPlace('601 室（示意）', { x: A.room601.x, y: A.room601.y, z: A.room601.z, yaw: A.room601.yaw ?? N });
}

let fly = null;   // 镜头平移：{ t, dur, from, to }
function goTo(p, btn) {
  const s = controller.state();
  fly = { t: 0, dur: 1.6, from: { x: s.x, y: s.y, z: s.z, yaw: s.yaw }, to: { x: p.x, y: p.y ?? 0, z: p.z, yaw: p.yaw ?? s.yaw } };
  for (const b of placeList.querySelectorAll('button')) b.removeAttribute('aria-current');
  if (btn) btn.setAttribute('aria-current', 'true');
}
for (const p of places) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = p.name;
  b.addEventListener('click', () => goTo(p, b));
  placeList.appendChild(b);
}

// ── 主循环 ────────────────────────────────────────────────────────────────
const schematic = document.getElementById('schematic');
const clock = new THREE.Clock();
function tick() {
  const raw = clock.getDelta();
  const dt = Math.min(raw, 0.05);        // 物理步长（碰撞、重力）要封顶，避免掉帧时穿过薄墙
  if (fly) {
    // 镜头平移用**真实经过时间**，不用封顶后的 dt：否则设备慢时 1.6 s 的动画会拖成 8 s，
    // 违反 Spec「点击地点后 2 s 内镜头到位」。
    fly.t += Math.min(raw, 0.25);
    const k = Math.min(fly.t / fly.dur, 1), e = k * k * (3 - 2 * k);
    controller.setPose({
      x: fly.from.x + (fly.to.x - fly.from.x) * e,
      y: fly.from.y + (fly.to.y - fly.from.y) * e,
      z: fly.from.z + (fly.to.z - fly.from.z) * e,
      yaw: fly.from.yaw + (fly.to.yaw - fly.from.yaw) * e,
    });
    if (k >= 1) fly = null;
  }
  controller.update(dt);                             // 控制器内部已按 groundAt / 室内区域处理高度
  const s = controller.state();
  followShadow(s.x, s.z);
  schematic.hidden = !s.inZone;                      // 进楼后显示"室内为示意"标注
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

window.addEventListener('resize', () => {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
});

// 调试：window.__campus 暴露只读状态，供 tools/verify.py 读取
window.__campus = {
  layout, controller, colliders, scene, camera, renderer, dorm,
  state: () => ({ ...controller.state(), places: places.length, meshes: (() => { let n = 0; scene.traverse((o) => { if (o.isMesh) n++; }); return n; })() }),
  goTo: (name) => { const p = places.find((q) => q.name === name); if (p) goTo(p, null); return !!p; },
};

loading.remove();
tick();
