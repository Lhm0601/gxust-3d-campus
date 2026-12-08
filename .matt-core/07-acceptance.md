# 验收记录 · 3D建模校园
<!-- flow-status: complete -->

> 对照 `05-spec.md` 逐条验收。证据来自 `tools/verify.py`（2026-12-08 19:32:48）与各测试脚本。
> 自动项 9 条全部通过；2 条需人眼（建筑外观、性能），不伪造结论。

## 验收清单

| # | 验收项 | 标准 | Evidence | 结论 |
|---|---|---|---|---|
| 1 | 无报错 | console error / pageerror 均为 0 | `python3 tools/verify.py` → 通过；console_errors=0、pageerrors=0、网格 274；截图 `.tmp/t9/ac1_首页.png` | 通过 |
| 2 | 零外部依赖 | 请求域名 ⊆ 本机 | 通过；请求主机 ['127.0.0.1']、外站 0 个、非代码资产 0 个 | 通过 |
| 3 | 设施对应 | check_layout.mjs 退出码 0 | `node tools/check_layout.mjs` 退出码 0；末行：全部检查通过 | 通过 |
| 4 | 建筑外观 | 逐处对照官网照片 | 需人眼核对体量/层数/主色。对照图：`.tmp/t5/对照_南大门.jpg`、`对照_全景图.jpg`、`对照_宗元广场.jpg`、`.tmp/color/对比_配色.jpg`（私仓） | **待人工** |
| 5 | 行走 | 按键驱动前进、脚底贴地 ≤2 cm | 通过；向北位移 6.1 m（无头帧率低，真机 1.6 m/s）、脚底 y 波动 [0, 0]；精确走速见 AC6 的 Node 自测（Δz=−3.2 m/2 s）；截图 `.tmp/t9/ac5_走到北端.png` | 通过 |
| 6 | 碰撞 | 8 方向撞击穿透深度 = 0 | `node tools/test_colliders.mjs` 退出码 0；末行：═══ controller 自测：全部通过 ═══ | 通过 |
| 7 | 宿舍 | 进楼→6 楼→601，标注"示意" | 通过；四栋门厅（示意） y=0.06；四栋楼梯间（示意） y=0.06；四栋 6 楼走廊（示意） y=9.9；601 室（示意） y=16.5；标注可见 True；截图 `.tmp/t9/ac7_601室.png` | 通过 |
| 8 | 地点跳转 | 点击后 2 s 内到位 | 通过；点「图书馆」后角色移到 (-437, -1025)；镜头位移 438 m；实测飞行动画 1.5 s（无头）；截图 `.tmp/t9/ac8_跳转到图书馆.png` | 通过 |
| 9 | 性能 | 本机 Chrome ≥30 fps | 需用户本机实测（无头 SwiftShader 不作判据） | **待人工** |
| 10 | 声明 | 页面可见处写明非官方 | 通过；文字「非官方个人作品，与广西科技大学无关。建筑体量与位置为估算，仅供认路。」；visible=True；截图 `.tmp/t9/ac10_声明.png` | 通过 |
| 11 | 可上线 | 复制产品文件到空目录起服务能跑 | 通过；只带 ['index.html', 'src', 'vendor'] → ready=True、pageerrors=[]（已验证 GitHub Pages 线上版 <https://lhm0601.github.io/gxust-3d-campus/> HTTP 200） | 通过 |

## 回归与补充检查

- [x] 文件存在且能打开，路径已记录
- [x] 与本次变更相关的测试已运行：`tools/check_layout.mjs`、`tools/test_colliders.mjs`、`tools/verify.py`
- [x] 关键数字、命名和术语与 Spec 一致（坐标、yaw 口径、分层、碰撞体分工见 `docs/开发交接.md`）
- [x] 不只验证局部改动：`verify.py` 的 AC11 把 `index.html + src + vendor` 复制到空目录重新起服务验证
- [x] 未泄露账密、未脱敏名单、客户秘密或未授权素材（高德 Key 只在 `/tmp/amap_key`；`参考/` 与 `.tmp/` 不进公仓）
- [ ] `flow.py check <project-dir>` —— 待跑

## 本次验收发现并修掉的缺陷

1. **地点跳转飞行动画用时过长**：动画累加的是物理步长 `dt`（被封顶在 0.05 s），设备帧率低时 1.6 s 的动画会拖成数十秒，违反 Spec「2 s 内到位」。改为累加真实经过时间 `raw`（封顶 0.25 s）。修后实测 1.5 s 到位。
2. **AC5/AC7 测试脚本自身的错误**（非产品缺陷）：AC5 按无头环境的墙钟距离判 50 m（无头只有 0.3 m/s，实际达不到）；AC7 用 `inZone` 作等待条件，但角色一进楼就 `inZone=true`，导致飞行动画未完成就判定。已改为按锚点坐标判断。

## 证据路径

| 内容 | 路径 |
|---|---|
| JSON 报告 | `.tmp/t9/report.json` |
| 截图 | `.tmp/t9/ac1_首页.png`、`ac5_走到北端.png`、`ac7_601室.png`、`ac8_跳转到图书馆.png`、`ac10_声明.png` |
| 布局校验 | `tools/check_layout.mjs` |
| 碰撞与控制器 | `tools/test_colliders.mjs`、`.tmp/t4/撞击测试_T4.txt`、`.tmp/t4/controller自测_T4.txt` |
| 主轴对照 | `.tmp/t5/对照_南大门.jpg`、`对照_全景图.jpg`、`对照_宗元广场.jpg` |
| 配色对照 | `.tmp/color/对比_配色.jpg` |
| 细节特写 | `.tmp/detail/细节特写.jpg` |
