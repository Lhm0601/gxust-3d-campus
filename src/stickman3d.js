// 小条（L2 line_bean）的 3D 定稿：几何、步态与配色。
//
// 造型来源：matt-stickman（用户自有 MIT 项目）LINE.md 的 L2 line_bean —— 实心竖椭圆头、
// 长腿、绿色围巾 #4BD48A、无五官、头身比约 1:5.6、圆头手脚、L 形脚。
// 这里只借鉴造型特征与步态相位（着地 → 支撑 → 蹬伸 → 腾空），不复制其 2D 渲染代码或素材。
//
// 坐标约定：group 原点在两脚之间的地面，+Y 向上，+Z 为角色正前方。
//
// 骨骼：四肢全部是定长骨骼，网格按真实骨长建模，运行时不做任何缩放（scale 恒为 1），
//       所以大腿 / 小腿 / 上臂 / 前臂在渲染结果里是恒定长度，不会被步态拉伸。
// 步态：支撑相脚底最低点恒等于地面（y = 0），摆动相抬起前送；
//       支撑相落点随行进距离线性后移，后移速度等于身体前进速度（不滑步）。
//
// 接口：makeStickman() → { group, update(dist, run), setLook(key), looks, look }，并导出 LOOKS。
//       update(dist, run)：dist 为本帧前进距离（米），run 为是否奔跑。
//       步频由距离决定（一个完整步态周期 = 支撑相位移 / 支撑占比），
//       建议速度：走 1.2–1.8 m/s，跑 3.5–5 m/s；速度更快只会让步频更快，不会拉长步幅。
//       另附 debugState()，仅供验收脚本读取步态相位与关节位置，不参与渲染。

import * as THREE from 'three';

const CREAM = 0xF4F1E8;   // 身体米白
const ACCENT = 0x4BD48A;  // 围巾绿
const INK = 0x1E2A33;     // 描边色

export const LOOKS = {
  A: { name: '米白线条', body: CREAM, limb: CREAM, accent: ACCENT, outline: false },
  B: { name: '米白 + 深色描边', body: CREAM, limb: CREAM, accent: ACCENT, outline: true },
  C: { name: '彩色实体', body: 0x2E6B57, limb: 0xE8E3D6, accent: ACCENT, outline: false },
};

// ---- 尺寸（米）----
export const DIM = {
  height: 1.75,
  headHeight: 1.75 / 5.6,  // 0.3125：头身比 1:5.6
  radius: 0.2,             // 建议的碰撞半径（身体最宽处约 0.13）
};

const HEAD_RY = DIM.headHeight / 2;
const HEAD_RX = HEAD_RY * 30 / 37;   // 竖椭圆，宽高比取 line_bean 的 headRx:headRy
const NECK_Y = 1.42;                 // 围巾中心
const SHOULDER_Y = 1.36;
const HIP_Y = 0.895;                 // 站立时髋关节高度（腿近乎伸直）
const HIP_HALF = 0.055;              // 髋关节左右半宽
const SHOULDER_HALF = 0.10;
const THIGH = 0.43, SHIN = 0.42;     // 腿骨（定长）
const UPPER = 0.27, FORE = 0.26;     // 臂骨（定长）
const LEG_R = 0.036, ARM_R = 0.034;  // 肢体半径（线条粗细基本统一）
const FOOT_W = 0.075, FOOT_H = 0.05; // 脚掌：宽、高
const FOOT_BACK = 0.05, FOOT_FRONT = 0.11;  // 脚踝为原点，脚跟在 -0.05、脚尖在 +0.11
const OUTLINE = 0.012;               // 描边外扩量（背面外扩壳）
const REACH_LIMIT = 0.995;           // 腿最大伸展比例（骨盆按此压低，保证脚踝目标一定够得到）

// ---- 步态参数：走 / 跑两档，按 runK 线性混合 ----
// duty   支撑相占比（走 0.58 有双支撑，跑 0.36 有腾空）
// travel 支撑相内脚底后移距离；zFront 落地时脚踝基准点（相对髋）
// lift   摆动相脚底抬起高度；liftSkew 抬脚曲线前倾（跑时脚跟先甩起）
// pStrike 落地瞬间脚尖上翘（弧度，脚跟先着地）；pOff 蹬离瞬间脚跟抬起（弧度，脚尖着地）
// bobPhase 骨盆起伏相位（走：单支撑中点最高；跑：腾空中点最高）
const GAIT = {
  walk: {
    duty: 0.58, travel: 0.60, zFront: 0.26, lift: 0.09, liftSkew: 1.0,
    pStrike: 0.30, pOff: 0.55, hipBase: 0.885, bobAmp: 0.016, bobPhase: 0.30,
    lean: 0.045, armSwing: 0.36, elbowBase: 0.22, elbowAmp: 0.12,
  },
  run: {
    duty: 0.36, travel: 0.62, zFront: 0.24, lift: 0.26, liftSkew: 0.75,
    pStrike: 0.12, pOff: 0.75, hipBase: 0.875, bobAmp: 0.030, bobPhase: 0.43,
    lean: 0.14, armSwing: 0.72, elbowBase: 1.40, elbowAmp: 0.20,
  },
};
const STRIKE_END = 0.18;   // 支撑相前 18%：脚尖上翘逐渐放平
const PUSH_START = 0.52;   // 支撑相后 48%：脚跟逐渐抬起

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

const mix = (a, b, k) => a + (b - a) * k;
const clamp01 = (t) => Math.min(1, Math.max(0, t));
const smooth = (t) => { const u = clamp01(t); return u * u * (3 - 2 * u); };
const approach = (v, target, step) => v + Math.max(-step, Math.min(step, target - v));

function blendGait(k) {
  const a = GAIT.walk, b = GAIT.run, g = {};
  for (const key in a) g[key] = mix(a[key], b[key], k);
  return g;
}

// 脚掌绕脚踝俯仰 pitch（弧度，>0 脚尖向下）时：
//   ankleOffsetZ —— 脚踝相对"脚掌放平时的脚踝基准点"的前后偏移
//   lowestOffset —— 脚底最低点相对脚踝的高度（负值）
// 支撑相以脚跟（pitch<0）或脚尖（pitch>0）为支点贴地，两式由此而来。
function ankleOffsetZ(p) {
  const s = Math.sin(p), c = Math.cos(p);
  return p <= 0
    ? -FOOT_BACK + FOOT_H * s + FOOT_BACK * c
    : FOOT_FRONT + FOOT_H * s - FOOT_FRONT * c;
}
function lowestOffset(p) {
  const s = Math.sin(p), c = Math.cos(p);
  return p <= 0
    ? -FOOT_H * c + FOOT_BACK * s
    : -FOOT_H * c - FOOT_FRONT * s;
}

// 单脚在步态相位 theta 处的目标：{ stance, anchor, bottom, pitch }
//   anchor 脚掌放平时的脚踝基准点 z；bottom 脚底最低点高度（支撑相恒为 0）
function footPose(theta, g, zBack) {
  const stanceEnd = TAU * g.duty;
  if (theta < stanceEnd) {
    const u = theta / stanceEnd;
    let pitch = 0;
    if (u < STRIKE_END) pitch = -g.pStrike * (1 - smooth(u / STRIKE_END));
    else if (u > PUSH_START) pitch = g.pOff * smooth((u - PUSH_START) / (1 - PUSH_START));
    return { stance: true, anchor: g.zFront - g.travel * u, bottom: 0, pitch };
  }
  const u = (theta - stanceEnd) / (TAU - stanceEnd);
  const pitch = mix(g.pOff, -g.pStrike, smooth(u));
  const z = mix(zBack + ankleOffsetZ(g.pOff), g.zFront + ankleOffsetZ(-g.pStrike), smooth(u));
  return {
    stance: false,
    anchor: z - ankleOffsetZ(pitch),
    bottom: g.lift * Math.sin(Math.PI * Math.pow(u, g.liftSkew)),
    pitch,
  };
}

// 两连杆 IK（矢状面 z-y，膝盖向前弯）
function solveLeg(hipY, hipZ, ankleY, ankleZ) {
  const dz = ankleZ - hipZ, dy = ankleY - hipY;
  const raw = Math.hypot(dz, dy) || 1e-6;
  const d = Math.min(Math.max(raw, Math.abs(THIGH - SHIN) + 1e-3), (THIGH + SHIN) * 0.999);
  const a = (THIGH * THIGH - SHIN * SHIN + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, THIGH * THIGH - a * a));
  const uz = dz / raw, uy = dy / raw;
  return {
    kneeY: hipY + uy * a + uz * h,
    kneeZ: hipZ + uz * a - uy * h,
    endY: hipY + uy * d,
    endZ: hipZ + uz * d,
    raw,
  };
}

function placeSegment(mesh, from, to) {
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  const dir = to.clone().sub(from).normalize();
  mesh.quaternion.setFromUnitVectors(UP, dir);
}

export function makeStickman() {
  const group = new THREE.Group();
  group.name = 'stickman';
  const upper = new THREE.Group();   // 躯干 + 头 + 围巾 + 手臂，绕骨盆前倾
  upper.name = 'upper';
  group.add(upper);

  const matBody = new THREE.MeshStandardMaterial({ color: CREAM, roughness: 0.72 });
  const matLimb = new THREE.MeshStandardMaterial({ color: CREAM, roughness: 0.78 });
  const matAccent = new THREE.MeshStandardMaterial({ color: ACCENT, roughness: 0.68 });
  // 描边：背面外扩壳，不受光照与色调映射影响，颜色恒为 #1E2A33
  const matInk = new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide, toneMapped: false });

  const outlines = [];
  function addPart(parent, name, geo, mat, outlineGeo) {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = true;
    parent.add(mesh);
    if (outlineGeo) {
      const shell = new THREE.Mesh(outlineGeo, matInk);
      shell.name = name + 'Outline';
      shell.userData.outline = true;
      mesh.add(shell);
      outlines.push(shell);
    }
    return mesh;
  }

  // 头：实心竖椭圆，无五官
  const headGeo = new THREE.SphereGeometry(1, 28, 20);
  headGeo.scale(HEAD_RX, HEAD_RY, HEAD_RX);
  const headOutlineGeo = new THREE.SphereGeometry(1, 28, 20);
  headOutlineGeo.scale(HEAD_RX + OUTLINE, HEAD_RY + OUTLINE, HEAD_RX + OUTLINE);
  const head = addPart(upper, 'head', headGeo, matBody, headOutlineGeo);
  head.position.set(0, DIM.height - HEAD_RY - HIP_Y, 0);

  // 躯干：细长，上窄下宽
  const torsoH = (SHOULDER_Y + 0.03) - (HIP_Y - 0.02);
  const torsoGeo = new THREE.CylinderGeometry(0.058, 0.066, torsoH, 18);
  const torsoOutlineGeo = new THREE.CylinderGeometry(0.058 + OUTLINE, 0.066 + OUTLINE, torsoH + OUTLINE * 2, 18);
  const torso = addPart(upper, 'torso', torsoGeo, matBody, torsoOutlineGeo);
  torso.position.set(0, (SHOULDER_Y + 0.03 + HIP_Y - 0.02) / 2 - HIP_Y, 0);

  // 骨盆：躯干与双腿的交接
  const pelvisGeo = new THREE.SphereGeometry(1, 20, 14);
  pelvisGeo.scale(0.082, 0.068, 0.074);
  const pelvisOutlineGeo = new THREE.SphereGeometry(1, 20, 14);
  pelvisOutlineGeo.scale(0.082 + OUTLINE, 0.068 + OUTLINE, 0.074 + OUTLINE);
  const pelvis = addPart(group, 'pelvis', pelvisGeo, matBody, pelvisOutlineGeo);

  // 围巾：一圈颈带 + 一条垂下的短尾（line_bean 的点缀特征）
  const scarfGeo = new THREE.TorusGeometry(0.072, 0.028, 12, 24);
  const scarfOutlineGeo = new THREE.TorusGeometry(0.072, 0.028 + OUTLINE * 0.8, 12, 24);
  const scarf = addPart(upper, 'scarf', scarfGeo, matAccent, scarfOutlineGeo);
  scarf.rotation.x = Math.PI / 2;
  scarf.position.set(0, NECK_Y - HIP_Y, 0);

  const tailFrom = new THREE.Vector3(0.052, NECK_Y - HIP_Y - 0.005, 0.050);
  const tailTo = new THREE.Vector3(0.074, NECK_Y - HIP_Y - 0.150, 0.066);
  const tailLen = tailFrom.distanceTo(tailTo);
  const tail = addPart(upper, 'scarfTail',
    new THREE.CapsuleGeometry(0.022, tailLen, 6, 12), matAccent,
    new THREE.CapsuleGeometry(0.022 + OUTLINE * 0.8, tailLen, 6, 12));
  placeSegment(tail, tailFrom, tailTo);

  // 四肢：定长胶囊体（两端半球即圆头手脚 / 关节），不缩放
  function makeBone(parent, name, radius, length) {
    return addPart(parent, name,
      new THREE.CapsuleGeometry(radius, length, 8, 14), matLimb,
      new THREE.CapsuleGeometry(radius + OUTLINE, length, 8, 14));
  }
  const bones = {
    thighL: makeBone(group, 'thighL', LEG_R, THIGH), shinL: makeBone(group, 'shinL', LEG_R, SHIN),
    thighR: makeBone(group, 'thighR', LEG_R, THIGH), shinR: makeBone(group, 'shinR', LEG_R, SHIN),
    upperArmL: makeBone(upper, 'upperArmL', ARM_R, UPPER), foreArmL: makeBone(upper, 'foreArmL', ARM_R, FORE),
    upperArmR: makeBone(upper, 'upperArmR', ARM_R, UPPER), foreArmR: makeBone(upper, 'foreArmR', ARM_R, FORE),
  };

  // 脚掌：L 形脚的水平段，脚踝在原点；描边壳底面与脚底齐平（不向地面以下外扩）
  const footLen = FOOT_BACK + FOOT_FRONT;
  const footGeo = new THREE.BoxGeometry(FOOT_W, FOOT_H, footLen);
  footGeo.translate(0, -FOOT_H / 2, (FOOT_FRONT - FOOT_BACK) / 2);
  // 描边壳只向侧 / 上 / 后外扩，底面与脚底严格齐平（不向地面以下外扩）
  const footOutlineGeo = new THREE.BoxGeometry(FOOT_W + OUTLINE * 2, FOOT_H + OUTLINE, footLen + OUTLINE);
  footOutlineGeo.translate(0, -FOOT_H / 2 + OUTLINE, (FOOT_FRONT - FOOT_BACK) / 2);
  const footL = addPart(group, 'footL', footGeo, matBody, footOutlineGeo);
  const footR = addPart(group, 'footR', footGeo, matBody, footOutlineGeo);

  let phase = 0;         // 步态相位（弧度，0..2π）
  let gaitW = 0;         // 0 = 站立，1 = 行进
  let runK = 0;          // 0 = 走，1 = 跑
  let currentLook = 'B';
  const state = { hipY: HIP_Y, lean: 0, legs: [], arms: [] };

  function setLook(key) {
    const L = LOOKS[key];
    if (!L) return false;
    currentLook = key;
    matBody.color.setHex(L.body);
    matLimb.color.setHex(L.limb);
    matAccent.color.setHex(L.accent);
    for (const o of outlines) o.visible = !!L.outline;
    return true;
  }

  function update(dist = 0, run = false) {
    const d = Math.abs(dist) || 0;
    const moving = d > 1e-6;
    gaitW = approach(gaitW, moving ? 1 : 0, 0.2);
    runK = approach(runK, moving && run ? 1 : 0, 0.15);
    const g = blendGait(runK);
    const zBack = g.zFront - g.travel;
    phase = (phase + (d / (g.travel / g.duty)) * TAU) % TAU;

    // 1) 两脚目标（与站立姿态混合）
    const legs = [
      { side: 1, theta: phase, thigh: bones.thighL, shin: bones.shinL, foot: footL },
      { side: -1, theta: (phase + Math.PI) % TAU, thigh: bones.thighR, shin: bones.shinR, foot: footR },
    ];
    for (const L of legs) {
      const fp = footPose(L.theta, g, zBack);
      L.stance = fp.stance;
      L.bottom = mix(0, fp.bottom, gaitW);
      L.pitch = mix(0, fp.pitch, gaitW);
      L.anchor = mix(0, fp.anchor, gaitW);
      L.ankleY = L.bottom - lowestOffset(L.pitch);   // 脚底最低点 = L.bottom
      L.ankleZ = L.anchor + ankleOffsetZ(L.pitch);
    }

    // 2) 骨盆高度：设计起伏 + 按两腿可达范围压低（保证脚踝目标一定够得到）
    let hipY = mix(HIP_Y, g.hipBase + g.bobAmp * Math.cos(2 * (phase - TAU * g.bobPhase)), gaitW);
    const maxReach = (THIGH + SHIN) * REACH_LIMIT;
    for (const L of legs) {
      const dz = L.ankleZ;
      if (Math.abs(dz) < maxReach) hipY = Math.min(hipY, Math.sqrt(maxReach * maxReach - dz * dz) + L.ankleY);
    }
    hipY = Math.max(hipY, 0.6);

    // 3) 腿：IK 求膝，摆放定长骨骼与脚掌
    for (const L of legs) {
      const hip = new THREE.Vector3(L.side * HIP_HALF, hipY, 0);
      const sol = solveLeg(hipY, 0, L.ankleY, L.ankleZ);
      const knee = new THREE.Vector3(L.side * HIP_HALF, sol.kneeY, sol.kneeZ);
      const ankle = new THREE.Vector3(L.side * HIP_HALF, sol.endY, sol.endZ);
      placeSegment(L.thigh, hip, knee);
      placeSegment(L.shin, knee, ankle);
      L.foot.position.copy(ankle);
      L.foot.rotation.set(L.pitch, 0, 0);
      L.reach = sol.raw / (THIGH + SHIN);
      L.hip = hip; L.knee = knee; L.ankle = ankle;
    }

    // 4) 上身：绕骨盆前倾；手臂与同侧腿反相（定长 FK）
    const lean = mix(0, g.lean, gaitW);
    upper.position.set(0, hipY, 0);
    upper.rotation.x = lean;
    pelvis.position.set(0, hipY, 0);
    const arms = [
      { side: 1, theta: (phase + Math.PI) % TAU, upper: bones.upperArmL, fore: bones.foreArmL },
      { side: -1, theta: phase, upper: bones.upperArmR, fore: bones.foreArmR },
    ];
    for (const A of arms) {
      const sw = Math.cos(A.theta);
      const a = mix(0, g.armSwing * sw, gaitW);                    // 上臂前后摆角
      const e = mix(0.12, g.elbowBase + g.elbowAmp * sw, gaitW);    // 肘屈曲
      const sh = new THREE.Vector3(A.side * SHOULDER_HALF, SHOULDER_Y - HIP_Y, 0);
      const elbow = new THREE.Vector3(sh.x, sh.y - UPPER * Math.cos(a), UPPER * Math.sin(a));
      const hand = new THREE.Vector3(sh.x,
        elbow.y - FORE * Math.cos(a + e), elbow.z + FORE * Math.sin(a + e));
      placeSegment(A.upper, sh, elbow);
      placeSegment(A.fore, elbow, hand);
      A.shoulder = sh; A.elbow = elbow; A.hand = hand;
    }

    state.hipY = hipY; state.lean = lean; state.legs = legs; state.arms = arms;
    state.duty = g.duty; state.cycleLen = g.travel / g.duty;
  }

  // 验收用：当前步态相位、支撑/摆动标记与关节位置（不影响渲染）
  function debugState() {
    const r = (v) => +v.toFixed(6);
    return {
      phase: r(phase), gaitW: r(gaitW), runK: r(runK),
      duty: r(state.duty), cycleLen: r(state.cycleLen),
      hipY: r(state.hipY), lean: r(state.lean),
      legs: state.legs.map((L) => ({
        side: L.side > 0 ? 'L' : 'R', theta: r(L.theta), stance: !!L.stance,
        bottom: r(L.bottom), pitch: r(L.pitch), anchor: r(L.anchor),
        ankle: [r(L.ankle.x), r(L.ankle.y), r(L.ankle.z)],
        knee: [r(L.knee.x), r(L.knee.y), r(L.knee.z)],
        hip: [r(L.hip.x), r(L.hip.y), r(L.hip.z)],
        reach: r(L.reach),
      })),
      arms: state.arms.map((A) => ({
        side: A.side > 0 ? 'L' : 'R',
        shoulder: [r(A.shoulder.x), r(A.shoulder.y), r(A.shoulder.z)],
        elbow: [r(A.elbow.x), r(A.elbow.y), r(A.elbow.z)],
        hand: [r(A.hand.x), r(A.hand.y), r(A.hand.z)],
      })),
    };
  }

  setLook('B');
  update(0, false);

  return {
    group, update, setLook, looks: LOOKS, debugState,
    get look() { return LOOKS[currentLook]; },
  };
}
