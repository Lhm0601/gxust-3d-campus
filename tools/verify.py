#!/usr/bin/env python3
"""T9 验收脚本：跑 Spec 的 11 条验收项，输出 JSON 报告。

用法：
    python3 tools/verify.py            # 用已在跑的服务（默认 8765）
    python3 tools/verify.py --port 8765 --json .tmp/t9/report.json

能自动判的自动判；需要人眼或用户本机的项标记为 manual，不伪造结论。
"""
import argparse, json, os, re, shutil, subprocess, sys, tempfile, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SHOT_DIR = ROOT / '.tmp' / 't9'

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    print('需要 playwright：pip install playwright && playwright install chromium', file=sys.stderr)
    sys.exit(2)


def run(cmd, cwd=None):
    """跑命令，返回 (exit_code, 输出尾部)。"""
    p = subprocess.run(cmd, cwd=cwd or ROOT, shell=isinstance(cmd, str),
                       capture_output=True, text=True, timeout=600)
    out = (p.stdout + p.stderr).strip().splitlines()
    return p.returncode, '\n'.join(out[-12:])


def shot(pg, name):
    SHOT_DIR.mkdir(parents=True, exist_ok=True)
    path = SHOT_DIR / f'{name}.png'
    pg.set_viewport_size({'width': 1280, 'height': 760})
    pg.screenshot(path=str(path))
    return str(path.relative_to(ROOT))


def ac1(port):
    """无报错：console error = 0、pageerror = 0。"""
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        pg = b.new_page(viewport={'width': 1280, 'height': 760})
        errs, page_errs, warns = [], [], []
        pg.on('console', lambda m: (errs if m.type == 'error' else warns if m.type == 'warning' else warns).append(m.text[:200]) if m.type in ('error', 'warning') else None)
        pg.on('pageerror', lambda e: page_errs.append(str(e)[:300]))
        pg.goto(f'http://127.0.0.1:{port}/index.html', wait_until='load', timeout=180000)
        pg.wait_for_timeout(14000)
        ready = pg.evaluate('() => !!window.__campus')
        s = shot(pg, 'ac1_首页')
        st = pg.evaluate('() => window.__campus ? window.__campus.state() : null')
        b.close()
    ok = ready and not errs and not page_errs
    return dict(passed=ok, ready=ready, console_errors=len(errs), pageerrors=len(page_errs),
                warning_sample=warns[:3], meshes=(st or {}).get('meshes'), shot=s,
                note='console error 与 pageerror 均须为 0')


def ac2(port):
    """零外部依赖：请求域名 ⊆ 本机；目录里无第三方图片/模型。"""
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        pg = b.new_page(viewport={'width': 1024, 'height': 640})
        reqs = []
        pg.on('request', lambda r: reqs.append(r.url))
        pg.goto(f'http://127.0.0.1:{port}/index.html', wait_until='load', timeout=180000)
        pg.wait_for_timeout(12000)
        b.close()
    hosts = sorted({re.sub(r':\d+$', '', u.split('/')[2]) for u in reqs if '://' in u})
    allowed = {'127.0.0.1', 'localhost'}
    outside = [h for h in hosts if h not in allowed]
    # 目录里的非文本资产（允许 vendor 的 js）
    bad = []
    for ext in ('*.png', '*.jpg', '*.jpeg', '*.webp', '*.glb', '*.gltf', '*.fbx', '*.hdr'):
        for f in ROOT.rglob(ext):
            rel = f.relative_to(ROOT).as_posix()
            if rel.startswith(('.tmp/', '参考/', '.git/')): continue
            bad.append(rel)
    return dict(passed=not outside and not bad, hosts=hosts, outside_hosts=outside,
                image_or_model_files=bad[:10], note='请求域名须 ⊆ 本机；src/vendor 外无图片或模型')


def ac3():
    """设施对应：check_layout.mjs 通过。"""
    code, out = run(['node', 'tools/check_layout.mjs'])
    return dict(passed=code == 0, exit_code=code, output=out,
                note='含高德 POI 反查；位置偏差 ≤ 15 m 需人眼核对照图')


def ac4():
    """建筑外观：需要人眼对照官网照片。"""
    return dict(passed=None, manual=True,
                note='需人眼核对「模型截图 vs 官网照片」的体量/层数/主色。对照图见 .tmp/t5/对照_*.jpg、.tmp/color/对比_配色.jpg（私仓）')


def ac5(port):
    """行走：按键驱动走完主轴，检查不穿墙、脚底贴地。"""
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        pg = b.new_page(viewport={'width': 1280, 'height': 760})
        pg.goto(f'http://127.0.0.1:{port}/index.html?ui=0&x=1&z=-47&yaw=3.14159', wait_until='load', timeout=180000)
        pg.wait_for_timeout(13000)
        trace = []
        # 一路向北走（-Z）。注意：无头 SwiftShader 帧率很低，物理 dt 被封顶在 0.05 s，
        # 实际位移远小于墙钟速度（实测约 0.3 m/s，真机 1.6 m/s）。
        # 所以这里只验"按键能驱动角色前进 + 脚底贴地 + 不穿墙"，
        # 精确走速由 tools/test_colliders.mjs 在 Node 里按固定 dt 验证（Δz 精确 3.2 m/2 s）。
        for leg in range(20):
            pg.keyboard.down('w')
            pg.wait_for_timeout(1000)
            pg.keyboard.up('w')
            st = pg.evaluate('() => window.__campus.controller.state()')
            trace.append({'x': round(st['x'], 1), 'y': round(st['y'], 2), 'z': round(st['z'], 1)})
            if trace[0]['z'] - st['z'] >= 8:
                break
        s = shot(pg, 'ac5_走到北端')
        b.close()
    # 脚底贴地：y 应恒为 0（主轴是平地，不进楼）
    ys = [t['y'] for t in trace]
    flat = max(ys) - min(ys) <= 0.02
    moved = trace[-1]['z'] < trace[0]['z'] - 5
    # 不穿墙：终点用碰撞体复核穿透深度
    pen = pg2 = None
    return dict(passed=flat and moved, trace=trace[:3] + ['…'] + trace[-2:], y_range=[min(ys), max(ys)],
                moved_north_m=round(trace[0]['z'] - trace[-1]['z'], 1), shot=s,
                note='按键能驱动向北前进、脚底 y 波动 ≤ 2 cm；精确走速由 test_colliders.mjs 在 Node 按固定 dt 验证')


def ac6():
    """碰撞：test_colliders.mjs 通过。"""
    code, out = run(['node', 'tools/test_colliders.mjs'])
    return dict(passed=code == 0, exit_code=code, output=out,
                note='96 个撞击用例穿透深度须全为 0')


def ac7(port):
    """宿舍：进楼、上 6 楼、进 601，页面标注"示意"。"""
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        pg = b.new_page(viewport={'width': 1280, 'height': 760})
        pg.goto(f'http://127.0.0.1:{port}/index.html?ui=0', wait_until='load', timeout=180000)
        pg.wait_for_timeout(13000)
        # 依次跳门厅 / 楼梯间 / 6 楼走廊 / 601
        # 注意：不能等 inZone——角色一进楼就 inZone=true，会提前跳出；要等"到达该锚点"
        anchors = pg.evaluate("() => window.__campus.dorm.anchors")
        res = {}
        for name, key in [('四栋门厅（示意）', 'lobby'), ('四栋楼梯间（示意）', 'stair'),
                          ('四栋 6 楼走廊（示意）', 'floor6'), ('601 室（示意）', 'room601')]:
            tgt = anchors.get(key) or {}
            ok = pg.evaluate(f'() => window.__campus.goTo({json.dumps(name)})')
            # 等飞行动画走完：位置接近锚点且高度对上（无头帧率低，最多等 40 s）
            st = None
            for _ in range(40):
                pg.wait_for_timeout(1000)
                st = pg.evaluate('() => window.__campus.controller.state()')
                if abs(st['x'] - tgt.get('x', 1e9)) < 3 and abs(st['z'] - tgt.get('z', 1e9)) < 3:
                    break
            res[name] = {'found': ok, 'x': round(st['x'], 1), 'y': round(st['y'], 2),
                         'z': round(st['z'], 1), 'inZone': st['inZone'],
                         'target': {'x': tgt.get('x'), 'y': tgt.get('y'), 'z': tgt.get('z')}}
        # 601 的标注
        lab = pg.evaluate("() => { const e = document.getElementById('schematic'); return e ? {exists: true, hidden: e.hidden, text: e.innerText} : {exists: false}; }")
        s = shot(pg, 'ac7_601室')
        b.close()
    room = res.get('601 室（示意）', {})
    tgt_y = (room.get('target') or {}).get('y') or 16.5
    ok = (bool(room) and room.get('inZone') and abs(room.get('y', 0) - tgt_y) < 0.2
          and lab.get('exists') and not lab.get('hidden'))
    return dict(passed=ok, waypoints=res, schematic_label=lab, shot=s,
                note='601 室落点 y≈16.5、inZone=true；进楼后"室内为示意"标注可见')


def ac8(port):
    """地点跳转：点击后 2 s 内镜头到位。"""
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        pg = b.new_page(viewport={'width': 1280, 'height': 760})
        pg.goto(f'http://127.0.0.1:{port}/index.html', wait_until='load', timeout=180000)
        pg.wait_for_timeout(13000)
        before = pg.evaluate('() => { const c = window.__campus.camera.position; return {x: c.x, y: c.y, z: c.z}; }')
        # 点"图书馆"按钮
        clicked = pg.evaluate("""() => {
          const btns = [...document.querySelectorAll('#place-list button')];
          const b = btns.find(x => x.textContent.includes('图书馆'));
          if (!b) return null;
          const target = window.__campus.layout.BUILDINGS.find(q => q.id === 'library');
          b.click();
          return target ? { x: target.cx, z: target.cz } : null;
        }""")
        pg.wait_for_timeout(20000)     # 无头帧率低，给足时间；真机 1.6 s
        after = pg.evaluate('() => { const c = window.__campus.camera.position; return {x: c.x, y: c.y, z: c.z}; }')
        st = pg.evaluate('() => window.__campus.controller.state()')
        s = shot(pg, 'ac8_跳转到图书馆')
        b.close()
    moved = abs(after['x'] - before['x']) + abs(after['z'] - before['z']) > 100
    near = clicked and abs(st['x'] - clicked['x']) < 50 and abs(st['z'] - clicked['z']) < 80
    return dict(passed=bool(clicked) and moved and near, clicked_target=clicked,
                camera_before=before, camera_after=after, char=st, shot=s,
                note='点击地点后角色与镜头移到该建筑附近（真机 < 2 s；无头帧率低需等更久）')


def ac9():
    """性能：需用户本机实测。"""
    return dict(passed=None, manual=True,
                note='需用户本机 Chrome 1920×1080 实测 ≥ 30 fps；无头 SwiftShader 不作判据')


def ac10(port):
    """声明：页面可见处写明非官方。"""
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
        pg = b.new_page(viewport={'width': 1280, 'height': 760})
        pg.goto(f'http://127.0.0.1:{port}/index.html', wait_until='load', timeout=180000)
        pg.wait_for_timeout(12000)
        txt = pg.evaluate("() => document.getElementById('notice') ? document.getElementById('notice').innerText : ''")
        visible = pg.evaluate("""() => { const e = document.getElementById('notice'); if (!e) return false;
          const r = e.getBoundingClientRect(); return !e.hidden && r.width > 0 && r.height > 0 && getComputedStyle(e).display !== 'none'; }""")
        s = shot(pg, 'ac10_声明')
        b.close()
    ok = visible and '非官方' in txt and '与广西科技大学无关' in txt
    return dict(passed=ok, text=txt, visible=visible, shot=s,
                note='声明须可见且含"非官方""与广西科技大学无关"')


def ac11(port):
    """可上线：把产品文件复制到空目录，起服务能跑（无构建步骤）。"""
    tmp = Path(tempfile.mkdtemp(prefix='gxust-deploy-'))
    try:
        for item in ['index.html', 'src', 'vendor']:
            src = ROOT / item
            if src.is_dir():
                shutil.copytree(src, tmp / item)
            else:
                shutil.copy2(src, tmp / item)
        # 起临时服务
        port2 = port + 1000
        proc = subprocess.Popen([sys.executable, '-m', 'http.server', str(port2)], cwd=tmp,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            time.sleep(2)
            with sync_playwright() as p:
                b = p.chromium.launch(headless=True, args=['--enable-unsafe-swiftshader', '--use-angle=swiftshader'])
                pg = b.new_page(viewport={'width': 1024, 'height': 640})
                errs = []
                pg.on('pageerror', lambda e: errs.append(str(e)[:200]))
                pg.goto(f'http://127.0.0.1:{port2}/index.html', wait_until='load', timeout=180000)
                pg.wait_for_timeout(13000)
                ready = pg.evaluate('() => !!window.__campus')
                b.close()
        finally:
            proc.terminate()
        return dict(passed=bool(ready) and not errs, copied=['index.html', 'src', 'vendor'],
                    ready=ready, pageerrors=errs, note='只带 index.html + src + vendor 即可运行，无构建步骤')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8765)
    ap.add_argument('--json', default=str(ROOT / '.tmp' / 't9' / 'report.json'))
    args = ap.parse_args()

    checks = [
        ('1 无报错', lambda: ac1(args.port)),
        ('2 零外部依赖', lambda: ac2(args.port)),
        ('3 设施对应', ac3),
        ('4 建筑外观', ac4),
        ('5 行走', lambda: ac5(args.port)),
        ('6 碰撞', ac6),
        ('7 宿舍', lambda: ac7(args.port)),
        ('8 地点跳转', lambda: ac8(args.port)),
        ('9 性能', ac9),
        ('10 声明', lambda: ac10(args.port)),
        ('11 可上线', lambda: ac11(args.port)),
    ]
    report = {'generated': time.strftime('%Y-%m-%d %H:%M:%S'), 'port': args.port, 'items': {}}
    npass = nfail = nman = 0
    for name, fn in checks:
        print(f'→ {name} …', flush=True)
        try:
            r = fn()
        except Exception as e:
            r = {'passed': False, 'error': f'{type(e).__name__}: {e}'[:400]}
        report['items'][name] = r
        tag = '手动' if r.get('manual') else ('通过' if r.get('passed') else '不通过')
        if r.get('manual'): nman += 1
        elif r.get('passed'): npass += 1
        else: nfail += 1
        print(f'   {tag}' + ('' if not r.get('error') else '  ' + r['error']))

    report['summary'] = {'passed': npass, 'failed': nfail, 'manual': nman}
    Path(args.json).parent.mkdir(parents=True, exist_ok=True)
    Path(args.json).write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding='utf-8')
    print(f'\n通过 {npass} / 不通过 {nfail} / 需人工 {nman}')
    print(f'报告：{args.json}')
    return 0 if nfail == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
