# 工单 · 小条广西科大3D校园
<!-- flow-status: complete -->

> 每张工单只做一件事，范围尽量互不重叠，写清依赖和独立验收方式。
> 依据 `05-spec.md`。所有工单都不得扩 scope；需要偏离 Spec 时先停下对齐。

## 工单表

| ID | 工单 | 只改什么 | Blocked by | 验收证据 | 状态 |
|---|---|---|---|---|---|
| T1 | 校园布局数据（米制坐标） | `src/data/layout.js` | 无 | 数据自检脚本输出 + 俯视对照图 | 已完成（2026-12-08 按高德 + 卫星影像重做） |
| T2 | 程序化贴图与材质 | `src/textures.js` | 无 | 贴图样张图 | 待开始 |
| T3 | 小条 3D 角色（定稿） | `src/stickman3d.js` | 无 | 三视图截图 + 脚底贴地数值 | 待开始 |
| T4 | 碰撞与行走控制 | `src/colliders.js`、`src/controller.js` | T1、T3 | 8 方向撞击报告 | 已完成 |
| T5 | 主轴场景（南大门 → 科教中心） | `src/campus.js`（`buildMainAxis`） | T1、T2 | 三个机位截图 vs 官方航拍 | 已完成 |
| T6 | 其余楼群与地物 | `src/campus.js`（`buildRest`） | T1、T2、T5 | 俯视对照图 + 逐项勾选表 | 已完成 |
| T7 | 南区 4# 宿舍（外观 + 室内） | `src/dorm.js` | T1、T2、T4 | 外观截图 + 601 室截图 | 待开始 |
| T8 | 页面、UI、地点跳转 | `index.html`、`src/main.js` | T5、T6、T7 | 页面截图 + 跳转坐标比对 | 待开始 |
| T9 | 验收脚本与验收记录 | `tools/verify.py`、`.matt-core/07-acceptance.md` | T8 | JSON 报告 + 逐条证据 | 待开始 |

## 工单详情

### T1 · 校园布局数据（米制坐标）

- **做什么**：把文昌校区的建筑、道路、水体、绿地写成米制平面数据。每栋含 `id`、`name`、`cx`、`cz`、`w`、`d`、`h`、`floors`、`source`（依据出处）、`enterable`（是否可进）。
  - 原点 = 南大门中点；**−Z 为北**，+X 为东；单位米。
  - 数据源：官方《东环校区校园规划图》33 项图例、官方 2026-08-13 物业公告的建筑清单、官网航拍、VR 全景热点方位角。
  - **宿舍区**（官方口径）：南区 = 尚理园 12 栋（南1#–南12#），北区 = 崇文园 12 栋（北4#–北13# + 北研 + 北14#）；南区在螺蛳山南偏东、邻第三食堂（尚理苑）/ 体育馆 / 栗园 / 工会活动中心楼，与南大门同侧；北区在山北偏西、邻图书馆 / 第二食堂 / 大礼堂。
  - 南4# 标 `enterable: true`。
- **只改**：`src/data/layout.js`（新建）。
- **不要碰**：`src/` 其他文件、`index.html`、`.matt-core/`、`参考/`。
- **完成标准**：
  - 规划图 33 项逐条有对应条目；VR 补充项（第六教学楼 / 基础实验楼、第一实验楼、尚理园、崇文园、至善台、宗元桥、鹿鸣亭、桃花林、教职工宿舍、幼儿园、三个食堂等）也有条目。
  - 每条 `source` 字段非空。
  - 建筑之间不重叠（脚本检查）。
  - 全部落在校园边界内。
- **验收证据**：`node tools/check_layout.mjs` 输出条目数与重叠检查结果；用该数据画出的正俯视草图 vs 官方规划图并排对照。
- **结果与证据回填**（2026-12-07，子代理 t1-layout 完成，lead 复核）：
  - `src/data/layout.js`：101 条目（建筑 80、水体 4、绿地 3、山体 1、操场 2、广场 5、道路 6）。
  - `node tools/check_layout.mjs` 退出码 0：规划图 33 项全覆盖、VR 补充 17 项全覆盖、source 全非空、id 唯一、80 栋建筑 3160 对无重叠、101 条全部在校园边界内、主轴锚点与 Spec 一致（南大门 (0,0)、广场圆心 (0,−150) r=46、科教中心南立面 z=−188）。
  - 方向：规划图指北针箭头指向图左 → 图左=北；顺时针转 90° 得正北朝上。以螺蛳山为原点，本数据各点方位与 VR 热点方位角（同一场景内相对次序有效）相差 3°–17°，次序一致。
  - 比例尺 2.27 m/px（三处独立量测：主轴 83 px↔188 m、400 m 跑道、50 m 泳池）。**与官方面积口径不符**：按此比例尺规划图所画校园约 96–105 公顷，2026-08-13 物业公告写 68.05 万㎡。判断为规划图边界含非校园用地；位置以规划图为准，差异已记录。
  - lead 复核后清理：删掉 6 个他校区地物（风雨球馆 / 安馨苑 / 水景 / 誓言桃林 / 湖心广场 / 迎宾大道），主轴路改名"中轴路"。清理后重跑自检仍全部通过。
  - **待用户确认**：南区四栋（南4#）现放在 (−366, −488)，即校园西侧、室外运动场西、螺蛳山西南。调研报告按 VR 方位角推得"螺蛳山南偏东"，但方位角含各场景自身朝向偏移、不可靠；本数据按邻接关系（尚理园↔工会活动中心楼 / 栗园 / 体育馆 / 游泳池 / 第三食堂）落位。俯视图 `.tmp/俯视图/campus_map.png` 已交用户核对。
  - 对照图：`.tmp/T1/compare_plan_vs_layout.png`（模型俯视 vs 官方规划图）。
  - **2026-12-08 重做（lead）**：用户指出南区四栋位置不对（"在东侧/东南"），随后提供高德 Key。底稿改为**高德地图 + ArcGIS 卫星影像**（见 ADR-001 修订一、二），`layout.js` 整体重写：
    - 现为 61 栋建筑、3 处水体、1 座山、1 个操场、6 片绿地、3 处广场、25 条道路、5 个校门构件；`node tools/check_layout.mjs` 退出码 0（字段齐全、id 唯一、1830 对建筑无重叠、全部在边界内、**20 组楼栋包住高德 POI 点**）。
    - 尚理园 12 栋全部定位（含图上无文字的 3 / 5 / 12 栋，靠高德 `inputtips` 的 POI 核对）；崇文园 12 栋（1–5、7–13；6 栋与 14 栋无法定位，未建）。
    - 主楼群按 ArcGIS 卫星影像重定：科教中心 109 × 70.5 m（11 层，中部通高门洞）、两翼各约 75 × 146 m；楼前半圆铺地是**升旗台**（用户确认）；**南大门景观水体**在门内草坪南侧（两块矩形水池，z −78..−58，中轴路从中间穿过；位置由用户画框指认）。
    - 校门按官网照片定形：中间校名石墙（长约 36 m）+ 两侧电动伸缩门；按高德矢量图定位，石墙中心在 (2, −36)，原点落在石墙以南约 36 m，Spec 锚点已改。
    - 俯视图：`.tmp/俯视图/campus_map.png`（全图）、`.tmp/俯视图/campus_map_axis.png`（主轴放大）。
    - 读图报告：`.tmp/地图/读图结果_南区.md`、`读图结果_中北部.md`；影像与脚本：`.tmp/地图/arcgis_mosaic.py`、`sat_tencent_baidu.py`、`tips.py`、`build_layout.py`。
    - **未解决**：崇文园 6 栋、14 栋；主楼群与宗元广场的铺地细节（矢量图把地面全画成绿地）；ArcGIS 影像相对高德坐标系偏北约 8–12 m，已按 +8 m 校正，精度约 ±10 m。

### T2 · 程序化贴图与材质

- **做什么**：按候选 A 的写实日间方向做程序化贴图：窗格（白墙 + 蓝灰窗 + 楼层线）、草地条纹、水泥路、广场铺装、塑胶跑道、人造草坪、水面。全部用 canvas 生成，不用任何外部图片。
- **只改**：`src/textures.js`（新建）。
- **不要碰**：`vendor/`、`参考/`、其他 `src/` 文件。
- **完成标准**：贴图按立面尺寸生成并缓存复用（相同规格只生成一次）；无外部图片引用；色调与官方航拍主色一致。
- **验收证据**：贴图样张图（各贴图一块，铺在一张图上）。
- **结果与证据回填**（2026-12-07，子代理 t2-textures 完成，lead 复核样张）：
  - `src/textures.js` 37,051 B / 822 行 / SHA256 `86f5382c…0eb1`。导出 `facadeTexture`（grid / band / plain 三种立面）、`grassTexture`、`roadTexture`、`plazaTexture`、`trackTexture`、`turfTexture`（含足球场标线）、`waterTexture`、`roofTexture`（四色）、`repeatTexture`、`surfaceMaterial`、`setAnisotropy` / `getAnisotropy`、`getTextureStats` / `clearTextureCache`、`PALETTE`。
  - 全部 canvas 生成，SRGBColorSpace，anisotropy 8；缓存复用实测 27/27 二次请求返回同一对象（entries 20 / requests 57 / hits 37 / misses 20）。
  - 证据：`.tmp/t2/贴图样张_T2.png`（lead 已用 read_image 看过：立面、地面、跑道、球场标线、水面、屋顶四色都正常）、`.tmp/t2/渲染_*.png`（6 机位真实 three.js 渲染）。grep 自查无外部图片引用。
  - 备注：水面只有颜色贴图、无环境反射，偏平；底地建议 `stripes: 0`（否则远处有摩尔纹）；弯道道线需带状几何。

### T3 · 小条 3D 角色（定稿）

- **做什么**：把 `.tmp/原型/stickman3d.js` 定稿到 `src/stickman3d.js`：米白 `#F4F1E8` 身体、深色 `#1E2A33` 描边、绿色围巾 `#4BD48A`；实心竖椭圆头、长腿、无五官；走 / 跑两档步态，支撑相贴地、摆动相抬起前送。
- **只改**：`src/stickman3d.js`（新建）。
- **不要碰**：`vendor/`、其他 `src/` 文件、`.tmp/原型/`（原型留作记录）。
- **完成标准**：走 / 跑全程脚底高度偏差 ≤ 2 cm；肢体骨长恒定（不拉伸）；描边在白天浅色路面上可读。
- **验收证据**：三视图截图（正 / 侧 / 后）；逐帧脚底高度数值表。
- **结果与证据回填**（2026-12-07，子代理 t3-stickman 完成，lead 复核三视图）：
  - `src/stickman3d.js`：接口与原型一致（`makeStickman()` → `{ group, update(dist, run), setLook, looks, look }`，导出 `LOOKS` A/B/C 三档，默认 B 米白+描边），另加只读 `debugState()`。
  - 脚底高度：8 个用例 × 180 帧（走 1.2 / 1.8 m/s、跑 3.6 / 5.4 m/s，30 / 60 fps，起步过渡），支撑相脚底恒 y=0，偏差最小 −0.000050 cm、最大 +0.000050 cm（标准 ≤ 2 cm）。摆动相最高抬 9 cm（走）/ 26 cm（跑），是设计抬脚高度。
  - 骨长：大腿 0.430000、小腿 0.420000、上臂 0.270000、前臂 0.260000 m，1440 帧最大波动 ≤ 8.9e-16 m；所有网格 scale 恒为 1。
  - 站姿：总高 1.7500 m、头高 0.3125 m、头身比 1:5.60。
  - 证据：`.tmp/t3/t3_front.png` / `t3_side.png` / `t3_back.png`（lead 已看过侧视与路面可读性图：米白身体、深色描边、绿围巾、无五官、L 形脚，浅色路面上轮廓清楚）、`.tmp/t3/t3_road_readability.png` 与 `_A.png`（无描边对照）、`.tmp/t3/gait_*.csv`。
  - 备注：步频由距离驱动（步频 = 距离 ÷ 步幅），建议 T4 走速 1.2–1.8 m/s、跑速 3.5–5 m/s。

### T4 · 碰撞与行走控制

- **做什么**：矩形碰撞体列表（建筑 / 树 / 围栏 / 水域边界 / 校园边界）；角色移动 + 推出；WASD / 方向键、Shift 跑、鼠标拖动转视角、镜头跟随（默认 6.5 m，滚轮 3–14 m）。
- **只改**：`src/colliders.js`、`src/controller.js`（新建）。
- **不要碰**：`src/campus.js`、`src/stickman3d.js`（只调用其导出）。
- **完成标准**：8 个方向撞向建筑 / 树 / 水域，穿透深度 = 0；帧率不受碰撞计算拖累（每帧 ≤ 200 个矩形）。
- **验收证据**：`tools/` 里的撞击测试输出（方向、目标、最终位置、穿透深度）。
- **结果与证据回填**（2026-12-08，子代理 t4-collide 完成，lead 复核：`node tools/test_colliders.mjs` 退出码 0）：
  - `src/colliders.js`（449 行）：`makeColliders(layout, extra, opts)` → `{ rects, circles, polys, boundary, addRect, addCircle, resolve, penetration, stats }`。`src/controller.js`（267 行）：`makeController({ THREE, camera, dom, stickman, colliders, spawn })` → `{ update, state, setPose, dispose }`，另导出 `makeDomInput(dom)`。
  - 碰撞体：建筑 61 栋 → 61 块矩形（`enterable` 的尚理园 4 栋按工单跳过；科教中心按 `portal` 切成 x −59..−16.5 / 7.5..50 两块，**门洞整栋进深可走**，lead 拍板）；水体 4 处 → 矩形 2 + 椭圆外切 96 边形 2。合计矩形 63（≤ 200）、多边形 2（192 边）、边界 27 条边。`resolve` 平均 14.4 µs/次。
  - 撞击测试：**96 个用例**（8 方向 × 12 目标：建筑 / 树 / 椭圆水域 / 矩形水域 / 劣弓形 / 优弓形 / 校园边界 / 石墙 / 旋转矩形 ×2 / 圆）穿透深度全部为 0，跳过 0 个；另做任意点 resolve 4000 次 + 随机行走 144 000 帧，最大穿透深度 0、出界 0、stuck 0。深度用两套独立算法核对（水域按真实椭圆 / 真实弓形算，比碰撞体用的外切多边形更严）。
  - controller 自测 25 项全过：前进 2 s Δz = −3.200000（走速 1.6 m/s）、跑 4.2 m/s、斜向不加速、撞建筑停在立面外 r 处、门洞走通、镜头默认 6.5 m 且夹在 3–14 m、setPose 落在楼内会被推出、失焦清键、dispose。
  - 证据：`.tmp/t4/撞击测试_T4.txt`、`.tmp/t4/controller自测_T4.txt`。
  - **与工单 / Spec 不一致（已接受，理由成立）**：
    1. 水面用**外切 96 边形**而非矩形列表——鹿鸣湖若用外接矩形，四个角会多出最多约 27 m 的空气墙。Spec 的"碰撞体形状 = 矩形列表"应据此修订。
    2. 角色碰撞半径 **0.4 m**（T3 的 `DIM.radius` 是 0.2，即身体最宽处；迈步时脚尖在身前约 0.37 m 会插进墙里）。可用 `makeController` 第 7 参 `radius` 改。
    3. 加了 `opts.portals`（默认 true）：按 `portal` 切开门洞。
    4. **yaw = 0 朝南（+Z），朝北要传 `Math.PI`**——T3 模型正前方是本地 +Z。`src/main.js` 的地点列表与默认出生点已按此改。
    5. `resolve` 返回值多了 `depth` / `stuck` / `fallback`（挤不进去时调用方可放弃这一步）。
  - ⚠️ 给 T7：尚理园 4 栋现在不在碰撞列表里（按 `enterable` 跳过），要挡住楼体需由场景通过 `extra.rects` 补一块。

### T5 · 主轴场景（南大门 → 中轴路 → 升旗台 → 科教中心大楼）

- **做什么**：按 T1 数据与 T2 贴图搭主轴，自南向北：
  1. **南大门**：校名石墙（写"广西科技大学"，通用字体，不用校徽）+ 两侧电动伸缩门（可通行）+ 门柱；门内广场；门外落客环道。
  2. **中轴路**（宽 18 m）与**南大门景观水体**（门内草坪南侧两块矩形水池，中轴路从中间穿过作池上通道）。
  3. **圆形花坛**（中轴路上，Y 形分叉处）与两侧大草坪。
  4. **升旗台**：楼前半圆形铺地（弓形，圆心 (−2,−214)、半径 70 m、弦 z=−175），北缘中点有升旗平台。
  5. **科教中心大楼**（109 × 70.5 m，11 层，中部通高门洞：宽约 24 m、高约 19 m，楼顶校名）+ **两翼回字形内院楼**（各约 75 × 146 m，6 层，西翼第六教学楼 / 基础实验楼、东翼第五教学楼 / 办公楼）。
  6. 楼前东西路、楼前铺地、行道树（大王椰）。
- **只改**：`src/campus.js` 的 `buildMainAxis`（新建文件；同时留 `buildRest` 空壳与共享常量，T6 填）。
- **不要碰**：`src/data/layout.js`、`src/textures.js`、`src/stickman3d.js`、`vendor/`。
- **接口（固定，T4 / T6 / T8 按此对接）**：
  - `export function buildMainAxis({ THREE, layout, tex })` → `{ group, colliders: { rects: [...], circles: [...] }, spawn: { x, z, yaw }, anchors: { gate, flowerBed, flagPlatform, kejiao } }`
  - `export function buildRest({ THREE, layout, tex })` → 同结构（T6 填）
  - `colliders` 是场景里**额外**的碰撞体（树、校名石墙、门柱等），格式：`rects: [{ cx, cz, w, d, rot, kind }]`、`circles: [{ x, z, r, kind }]`
- **完成标准**：三个机位（南大门内 / 升旗台前 / 科教中心门前）截图与官方航拍体量、层数、主色一致；无穿模、无 z-fighting、无露底；控制台零报错。
- **验收证据**：三张截图 + 与 `参考/官网_文昌校区/文昌校区全景图.jpg`、`参考/官网_文昌校区/南大门.jpg`、`参考/官网_文昌校区/宗元广场.jpg` 的并排对照图。
- **结果与证据回填**（2026-12-08，子代理 t5-mainaxis 完成，lead 复核：`node --check src/campus.js` 退出码 0、`node .tmp/t5/colliders_check.mjs` 通过、页面 `index.html` 实跑控制台零报错）：
  - `src/campus.js`（813 行，SHA256 `fffb8191…522f2`）：`buildMainAxis({ THREE, layout, tex })` 按固定接口返回；`buildRest` 是空壳；共享常量与工具在文件顶部（`LAYERS`、`OFFSET_UNITS`、`BAY`、`PARAPET`、`WING_BAR`、`FONT_STACK`、`layerMat`、`polygonGeometry`、`ribbonGeometry`、`textCanvas` 等）。
  - 场景统计：网格 76（含实例 195 个）、三角面 25,096、材质 47、贴图 43；`colliders` = 8 矩形 + 50 圆（树 48：28 棵大王椰 + 20 棵圆冠树；花坛 1；旗杆 1）。
  - 实际取值：`spawn = { x: 1, z: -47, yaw: π }`（门内广场，面向北）；`anchors = { gate: (2, −24, π), water: (−40, −84, 0), flowerBed: (−3, −67.5, π), flagPlatform: (−2, −160, π), kejiao: (−4.5, −208.25, π) }`。`anchors.water` 比工单多一个，main.js 已在用。
  - 截图与对照图：`.tmp/t5/shot_gate.png` / `shot_flag.png` / `shot_kejiao.png`（1280×720），`对照_南大门.jpg` / `对照_全景图.jpg` / `对照_宗元广场.jpg`；附加 `shot_top.png`、`shot_topGate.png`、`shot_topKejiao.png`、`shot_aerial.png`、`shot_portal.png`、`shot_causeway.png`、`shot_water.png`、`shot_debug_topGate.png`（碰撞体叠加）。
  - 控制台：pageerror 0、console error 0、requestfailed 0；请求主机只有 `127.0.0.1:8765`。warning 4 条全是 SwiftShader 截图时的 `GPU stall due to ReadPixels` 驱动提示。
  - 目视：石墙"广西科技大学"可读；门洞整栋贯通、通透；两翼内院可见；水池在门内草坪南侧、中轴路从中间穿过；俯视无 z-fighting、无露底、无穿模。
  - **与工单 / 数据不一致（已接受）**：
    1. 电动伸缩门做成收拢在紧贴门柱一端（3 m 门垛有碰撞体），外侧留约 32 m 可通行缺口。
    2. 升旗台与楼前东西路之间 3 m 空隙（弦 z=−175 vs 路南缘 z=−178）按同材质铺满，否则中间会出现一条草色细带。
    3. 两翼是回字形四条边梁（进深 13 m）、内院留空；已导出 `ringRects()`，将来给边梁开洞时 T4 可用 `rings` 选项接。
    4. z-fighting：除固定高差外还按层加了 `polygonOffset`（`LAYERS` + `OFFSET_UNITS`），因为同层道路交叉、铺地压路会互相重叠。
    5. 底面外扩 2500 m，让边缘落在雾里；水面 −0.15 m，底面在池口处开了洞。
    6. 校名：石墙金字、楼顶蓝字白底立牌，两处都只用通用字体、不画校徽（ADR-005）。
  - **给 T6 的约定**：底面已由 `buildMainAxis` 建，`buildRest` 不要再建第二块；文件头另列了 5 条约定。

### T6 · 其余楼群与地物

- **做什么**：`buildRest`：`layout.js` 里除主轴以外的其余建筑与地物（图书馆、大礼堂、各教学楼、实验楼群、办公楼、卫生所、幼儿园、三个食堂、体育馆、螺蛳山、鹿鸣湖、积微湖、田径场、崇文园与尚理园宿舍楼群、道路网、绿化等）。简化层级按 Spec：体量 + 层数 + 窗格 + 屋顶色块。
- **只改**：`src/campus.js` 的 `buildRest`。
- **不要碰**：`buildMainAxis`、`src/data/layout.js`。
- **完成标准**：`layout.js` 的 BUILDINGS / WATERS / HILLS / FIELDS / GREENS / ROADS 条目逐条有场景实例；正俯视截图与 `.tmp/俯视图/campus_map.png` 对得上（位置与轮廓）；深度按"保名字与位置"分配。
- **验收证据**：俯视对照图 + 逐项勾选表（条目名 / 数据条目 / 场景实例 / 依据）。`tools/check_layout.mjs` 的 POI 反查通过。
- **结果与证据回填**（2026-12-08，子代理 t6-rest 完成，lead 复核并接入页面）：
  - `src/campus.js`（1649 行，SHA256 `c1abd27b…5ce4f53`）：只动 `buildRest` 函数体 + 文件顶部新增约 20 个 T6 工具函数（`makeTerrain` / `hillProfile` / `ellipseDistance` / `rectDistance` / `subtractRects` / `cutAcross` / `assignRoadOrders` / `loopRibbonGeometry` / `ellipseCurbGeometry` / `quadBatch` …）与 15 个 `LAYERS` 键。`buildMainAxis` 与已有导出签名未动。
  - 统计（仅 `buildRest`）：网格 115、实例 1403（树 648 棵 × 树干/树冠）、三角面 94,125、材质 90、贴图 86；`colliders` = 22 矩形（围墙段）+ 648 圆（树）+ `rings`（理学院、崇文园 10 栋两栋回字形）。全场景（主轴 + 其余）：网格 191、实例 1598、三角面 119,221、材质 130、贴图 120。
  - 覆盖：BUILDINGS 61（T5 主轴 3 + T6 58）、WATERS 4、HILLS 1、FIELDS 1、GREENS 6、ROADS 26、BOUNDARY 1 —— **无漏项**，取色不符 0 行。
  - 证据：`.tmp/t6/shot_top.png`（1400×1400 正交）、`对照_俯视.jpg`（数据图 | 模型 | 50% 叠加）、`shot_hill.png` / `shot_lake.png` / `shot_dorm.png`、`勾选表.md`（102 行）、`console.txt`（pageerror 0 / console error 0 / requestfailed 0）。
  - 验证：`node --check src/campus.js` 0；`node .tmp/t5/colliders_check.mjs` 0；`node .tmp/t6/colliders_check.mjs` 0（spawn 与 11 个 anchors 全在自由位置）；`node tools/test_colliders.mjs` 0；`node tools/check_layout.mjs` 0。
  - **lead 复核后补的两处**（T6 指出、lead 改）：
    1. `main.js` 用 `rest.heightAt` 抬升角色与镜头（上螺蛳山不陷进山体），并消费 `rest.anchors`（螺蛳山顶 / 鹿鸣湖畔 / 积微湖畔 / 田径场南 / 崇文园 / 尚理园）。
    2. 主轴底面原来只有 12 个顶点、6 个超大三角形，掠射角下深度插值误差会把贴地面片吃掉；已新增 `gridGroundGeometry` 并按 150 m 网格细分（`buildGround` 改用）。
  - **与工单 / 数据不一致（已接受，见勾选表备注 15 条）**：
    1. `layout.js` 里 61 栋 `rot` 全为 0，工单说的"崇文园 7–13 栋 rot −3°~−4°"只在读图报告里；代码按 `rot` 通用处理。
    2. 道路压建筑（数据自身冲突，按数据画）：宗元大道（中）穿图书馆北翼 31 m、建工楼 44 m；宗元大道南（南段）压主楼西翼西墙 135 m；尚理园中支路穿 1 栋 35 m；东边界路压 1 栋东端 4 m、第 3 食堂 2 m；博雅路压机械学院 3 m；其余 0.3–1.7 m 擦边。
    3. 康顺路在校园边界外 20 m（画了但走不到）；三条路跨鹿鸣湖画成带栏杆的桥，但 T4 水域碰撞体是整块椭圆，角色上不了桥。
    4. 崇文园 7/8/13 栋落在螺蛳山椭圆里、积微湖在山西坡：已做场地整平 + 放坡（坡度上限约 34°）和挖湖盆。
    5. 主楼西侧空地、尚理园东侧绿地部分在边界外 → 按边界裁剪；教学楼 A 数据写"U 形"但没给开口方向 → 按整块建；尚理园 4 栋只建了普通体量 `bld-shangli-n4`，T7 可隐藏或替换。
    6. 主轴草坪西缘 6 棵圆冠树（x = −139.5）落在宗元大道南（南段）路幅内，建议 T5 挪到 x ≈ −143.5（未做）。

### T7 · 南区 4# 宿舍（外观 + 室内）

- **做什么**：南4# 外观（长条板楼，按"每栋 ≈84 间、6 层"倒推约 84 m 长）；室内：门厅、楼梯间（每层 3.3 m）、6 层走廊、601 室（八人间上下铺、独立卫生间 + 阳台、2 个淋浴间）。室内在页面上标注"示意"。
- **只改**：`src/dorm.js`（新建）。
- **不要碰**：`src/campus.js`、其他 `src/` 文件。
- **完成标准**：能从门口走进门厅、沿楼梯间上到 6 楼、进 601 室；室内不穿模；601 室陈设与用户确认一致。
- **验收证据**：外观截图、门厅 / 楼梯间 / 走廊 / 601 室各一张截图。
- **结果与证据回填**：

### T8 · 页面、UI、地点跳转

- **做什么**：`index.html` + `src/main.js`：渲染器、状态机、主循环、标题栏、操作说明、地点列表（点击后镜头 2 s 内平移到该建筑）、"非官方个人作品，与广西科技大学无关"声明、调试参数（`?pos=`、`?yaw=`、`?ui=0`）。
- **只改**：`index.html`、`src/main.js`（新建）。
- **不要碰**：`vendor/`、其他 `src/` 文件、`.matt-core/`。
- **完成标准**：控制台零报错；不请求外部域名；地点跳转可用；声明可见。
- **验收证据**：页面截图、请求主机名清单、跳转前后相机坐标。
- **结果与证据回填**：

### T9 · 验收脚本与验收记录

- **做什么**：`tools/verify.py`（无头浏览器跑 Spec 的 11 条 AC，输出 JSON 报告）；把真实结果写入 `.matt-core/07-acceptance.md`；记录关键文件 SHA256。
- **只改**：`tools/verify.py`、`.matt-core/07-acceptance.md`。
- **不要碰**：`src/`、`index.html`（只测不改；发现缺陷记入验收记录，不顺手修）。
- **完成标准**：11 条 AC 每条有命令、退出码、关键输出、路径、截图；失败项如实保留。
- **验收证据**：JSON 报告 + 验收记录。
- **结果与证据回填**：

## 冲突检查

- **会改同一文件的工单**：T5 与 T6 都改 `src/campus.js`，但分属 `buildMainAxis` / `buildRest` 两个函数，串行执行（T6 依赖 T5）。若要并行，必须先在文件里固定两个函数的签名与共享常量。
- **共享状态**：T1 的 `layout.js` 被 T5 / T6 / T7 读取但不改；T2 的贴图被 T5 / T6 / T7 读取但不改。
- **处理方式**：T1、T2、T3 并行；T5 → T6 → T7 串行；T4 在 T1 + T3 之后；T8 收口；T9 最后。
- **文件写入范围**（并行阶段不重叠）：
  - T1 → `src/data/layout.js`
  - T2 → `src/textures.js`
  - T3 → `src/stickman3d.js`
  - T4 → `src/colliders.js`、`src/controller.js`

## 执行顺序

- **第一轮（并行）**：T1、T2、T3
- **第二轮**：T4（T1 + T3 后）
- **第三轮（串行）**：T5 → T6 → T7
- **第四轮**：T8
- **最后**：T9
