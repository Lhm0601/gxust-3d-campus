# 小条广西科大3D校园

广西科技大学文昌校区（柳州）的可走入 3D 校园，纯前端、零后端，打开浏览器就能操纵角色"小条"在校园里走。

**这是个人作品，非官方，与广西科技大学无关。** 建筑体量与位置为估算，仅供认路。

## 运行

ES 模块不能从 `file://` 加载，需要本地 HTTP 服务：

```bash
python3 -m http.server 8765
```

然后打开 <http://127.0.0.1:8765/>。

## 操作

| 操作 | 按键 |
|---|---|
| 行走 | `W` `A` `S` `D` / 方向键 |
| 跑 | `Shift` |
| 转视角 | 鼠标拖动 |
| 镜头远近 | 滚轮（3–14 m） |
| 地点跳转 | 右侧地点列表 |

调试参数：`?x=&z=&y=&yaw=&cam=&ui=0`（坐标单位米，`yaw` 弧度，`ui=0` 隐藏界面）。

## Unity 网页版（/unity/）

除了上面的 Three.js 版，仓库里还带一个 Unity 6 构建的互动版，入口在 <https://lhm0601.github.io/gxust-3d-campus/unity/>，首页左上角有链接。

| 操作 | 按键 |
|---|---|
| 行走 | `W` `A` `S` `D` |
| 跑 | `Shift` |
| 跳跃 | `空格` |
| 切换第一 / 第三人称 | `V` |
| 转视角 | 按住右键拖动 |
| 隐藏界面 | `H` |

- 网页包约 30 MB，首次打开要先下载（之后走浏览器缓存）。
- GitHub Pages 不能给 `.unityweb` 发 `Content-Encoding` 响应头，所以构建时打开了 Unity 的
  Decompression Fallback，由加载器在浏览器里解压；`Build/WebPreview.worker.js.unityweb`
  是 Unity 6.0.40 回退加载器要求、但单线程构建不产出的空 worker，构建脚本会自动补上。
- `unity/` 里的 `Build/`、`StreamingAssets/`、`TemplateData/` 来自 Unity 工程的
  `Builds/WebPreview`，发布时整目录拷过来即可；页面外壳是 `unity/index.html`。

## 内容

- **全校区**：61 栋建筑、4 处水体（鹿鸣湖、积微湖、南大门景观水体两池）、1 座山（螺蛳山，高差 35 m）、田径场、6 片绿地、3 处广场、26 条道路、5 个校门构件。
- **主轴**（做得最细）：南大门（校名石墙 + 两侧电动门）→ 门内广场 → 景观水体 → 圆形花坛 → 升旗台 → 科教中心大楼（11 层、中部通高门洞、楼顶校名）+ 两翼回字形内院楼。
- **南区四栋（尚理园 4 栋）可进入**：门厅、折返楼梯间（每层 3.3 m）、6 楼走廊、601 室（八人间上下铺、独立卫生间 + 阳台）。室内为示意，非实测。
- **角色**：真 3D 小条，米白身体 + 深色描边 + 绿围巾，按行走距离驱动步态，脚底贴地。

## 技术

- Three.js r160（本地化在 `vendor/`，MIT 许可）
- ES Modules + importmap，无构建步骤
- 所有几何与贴图程序化生成（canvas），不引用任何外部图片或模型
- 坐标系：右手系，单位米；**+X 向东、+Z 向南（北为 −Z）**；原点在南大门校名石墙以南约 36 m

## 布局数据来源

`src/data/layout.js` 里每条地物都有 `source` 字段写明依据：

- **高德地图**：Web 服务 POI 坐标（定位锚点）+ 静态地图读数（建筑轮廓、道路走向）
- **ArcGIS World Imagery**：卫星影像读数（主楼群、北区；高德矢量图的建筑图层在这些区域不可靠）
- **官网照片**：校门形制、主楼体量、湖面

地图与影像只用于目视读数，不入库、不作贴图。

## 建筑外观

一栋一条，全在 `src/data/look.js`。**细化建筑只改这张表，不用碰几何代码。**

| 字段 | 作用 |
|---|---|
| `style` | `'grid'` 窗格立面 / `'band'` 横向带窗（玻璃带 + 壁柱） |
| `wall` | 墙面主色（HEX） |
| `roof` | 屋顶色块 `brown` / `blue` / `grey` / `red` |
| `glass` | 玻璃色（可选，默认 `PALETTE.glass`） |
| `pier` | 竖向壁柱道数（仅 `band` 有效，可选） |
| `ring` | 回字形内院的边梁宽度（米；填了才挖内院，可选） |
| `bay` | 柱距（米；留空 = 全局 `BAY` 3.4 m，可选） |

改完记得跑一遍页面确认没报错；`campus.js` 的 `buildingLook()` 只做查表，查不到走 `DEFAULT_LOOK`。

参考素材：`.tmp/VR/ground/cards/`（720yun 免费场景的建筑参考卡）、`参考/官网_文昌校区/`（官网 21 张）。这两处都只作目视参考，**不入库、不作贴图**。

## 目录

```
index.html          页面入口
src/
  main.js           渲染器 / 主循环 / 地点跳转 / 调试参数
  campus.js         场景装配（buildMainAxis / buildRest）
  dorm.js           南区四栋（外观 + 室内 + 可行走面逻辑）
  colliders.js      碰撞体与推出
  controller.js     角色移动与第三人称镜头
  stickman3d.js     小条 3D 角色
  textures.js       程序化贴图
  data/layout.js    校园米制平面数据
  data/look.js      建筑外观表（立面 / 屋顶 / 柱距）
tools/
  check_layout.mjs    布局数据校验（含高德 POI 反查）
  test_colliders.mjs  碰撞与控制器测试
  verify.py           验收脚本（Spec 11 条 AC，输出 JSON 报告）
  sync-dev.sh         同步到私仓
docs/
  开发交接.md         接手开发必读
vendor/             Three.js r160（MIT）
.matt-core/         项目流程记录（需求、Spec、工单、验收、复盘）
```

## 校验

```bash
node tools/check_layout.mjs     # 数据：字段、重叠、越界、POI 反查
node tools/test_colliders.mjs   # 碰撞：96 个撞击用例 + 控制器自测
python3 tools/verify.py         # 验收：Spec 11 条 AC，自动 9 条 + 需人工 2 条
```

## 接手开发先看这个

**[docs/开发交接.md](docs/开发交接.md)** —— 项目当前状态、代码地图、必须遵守的约定（坐标系 / yaw 口径 / 分层 / 材质缓存 / 碰撞分工）、常见改动怎么做、调试参数、已知问题、下一步。

## 仓库与开发同步

这个项目有两个仓库，用途不同：

| 仓库 | 内容 | 用途 |
|---|---|---|
| [gxust-3d-campus](https://github.com/Lhm0601/gxust-3d-campus)（公开） | 只有产品文件 | 发布，GitHub Pages 演示 |
| gxust-3d-campus-dev（私有） | 全部内容（含 `.tmp/` 工作产物与 `参考/` 版权素材） | 换设备继续开发 |

**换设备开发**：

```bash
git clone https://github.com/Lhm0601/gxust-3d-campus-dev.git
cd gxust-3d-campus-dev
python3 -m http.server 8765
```

**改完同步回私仓**：

```bash
tools/sync-dev.sh                    # 同步并推送
tools/sync-dev.sh "改了什么"          # 带自定义提交信息
```

脚本用临时索引构建完整树，**不切分支、不动磁盘上的 `.tmp/` 和 `参考/`**（这两个目录在发布仓库里被 `.gitignore` 排除，直接切分支会被删掉）。

## 许可

代码 MIT（见 `LICENSE`）。Three.js 为 MIT（见 `vendor/THREE-LICENSE.txt`）。

建筑名称、校名等为描述校园之用；本作品非官方，不代表广西科技大学。
