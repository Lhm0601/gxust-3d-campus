#!/usr/bin/env bash
# 把当前工作区同步到私仓（gxust-3d-campus-dev）的 main 分支。
#
# 两个仓库的分工：
#   公仓 origin → gxust-3d-campus      只有产品文件（.tmp/ 与 参考/ 被 .gitignore 排除）
#   私仓 private → gxust-3d-campus-dev  全部内容（含 .tmp 工作产物与 参考 版权素材），用于换设备继续开发
#
# 为什么用临时索引：私仓要跟踪 .tmp/ 和 参考/，但工作区的 .gitignore 排除它们。
# 直接切分支会把这两个目录从磁盘删掉。所以用 GIT_INDEX_FILE 在临时索引里构建，
# 工作区始终停在 main（产品分支），不切分支、不动磁盘。
#
# 用法：
#   tools/sync-dev.sh                 同步并推送
#   tools/sync-dev.sh "自定义提交信息"  同步并推送，带自定义信息
#
# 换设备开发：
#   git clone https://github.com/Lhm0601/gxust-3d-campus-dev.git
#   cd gxust-3d-campus-dev        # main 分支就是完整开发快照
#   python3 -m http.server 8765   # 打开 http://127.0.0.1:8765/

set -euo pipefail
cd "$(dirname "$0")/.."

MSG="${1:-dev: 开发同步快照（$(date '+%Y-%m-%d %H:%M')）}"
TMPDIR_SYNC="$(mktemp -d -t gxust-dev.XXXXXX)"
INDEX="$TMPDIR_SYNC/index"
IGNORE_DEV="$TMPDIR_SYNC/gitignore.dev"
IGNORE_BAK="$TMPDIR_SYNC/gitignore.product"

cleanup() {
  # 无论成功失败，都把产品版 .gitignore 放回去
  [ -f "$IGNORE_BAK" ] && cp "$IGNORE_BAK" .gitignore
  rm -rf "$TMPDIR_SYNC"
}
trap cleanup EXIT

cp .gitignore "$IGNORE_BAK"

# 私仓用的 .gitignore：只排系统文件，不排 .tmp / 参考
cat > "$IGNORE_DEV" <<'EOF'
# 开发同步仓库：.tmp 工作产物与 参考 版权素材都入库（仅私仓，不对外）
.DS_Store
Thumbs.db
.vscode/
.idea/
*.swp
EOF

echo "→ 用临时索引构建完整树（不动工作区）"
export GIT_INDEX_FILE="$INDEX"
git read-tree --empty
cp "$IGNORE_DEV" .gitignore
git add -A -f .
FILES=$(git -c core.quotePath=false ls-files | wc -l | tr -d ' ')
# du 遇到个别无法读取的路径会返回非零，pipefail 下会中断脚本；这里只做统计，容错
SIZE=$(git ls-files -z | xargs -0 du -k 2>/dev/null | awk '{s+=$1} END {printf "%.1f", s/1024}' || echo '?')
echo "  $FILES 个文件，约 ${SIZE} MB"

echo "→ 提交"
TREE=$(git write-tree)
# 父节点接在私仓分支 dev 上（不是产品分支 main），否则推送会非快进被拒
PARENT=$(git rev-parse dev 2>/dev/null || git rev-parse main)
COMMIT=$(git -c user.name="Lhm0601" -c user.email="Lhm0601@users.noreply.github.com" commit-tree "$TREE" -p "$PARENT" -m "$MSG

文件 $FILES 个，约 $SIZE MB（含 .tmp 工作产物与 参考 版权素材）。")

unset GIT_INDEX_FILE
git branch -f dev "$COMMIT"

echo "→ 推送 dev → 私仓 main"
git -c http.version=HTTP/1.1 push private dev:main

echo
echo "✓ 完成：https://github.com/Lhm0601/gxust-3d-campus-dev"
echo "  工作区仍在 main 分支（未切分支、未动 .tmp / 参考）"
