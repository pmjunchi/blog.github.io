#!/bin/bash
# 既有 LaunchAgent 每天 08:30 调用本入口。每次拉取后从磁盘加载同步流程。
set -euo pipefail
export PATH="/usr/local/bin:/usr/bin:/bin:${PATH:-}"
export GIT_TERMINAL_PROMPT=0
export WJC_SYNC_ALLOW_PUSH=1
cd "$(dirname "$0")/.."
echo "======== $(date '+%Y-%m-%d %H:%M:%S %Z') site-sync start ========"
if [[ "$(git branch --show-current)" != main ]]; then
  echo 'site-sync: 定时任务只能在 main 上运行' >&2
  exit 1
fi
git pull --ff-only origin main
# 上次断网可能留有尚未推送的同步提交。不要将无关的个人提交一起发布。
if git log --format=%s origin/main..HEAD | grep -qv '^sync: '; then
  echo 'site-sync: 本地有未发布的其他提交，停止自动推送' >&2
  exit 1
fi
if git diff --name-only origin/main HEAD | grep -qvE '^(src/content/(news|writing)|public/images/writing)/'; then
  echo 'site-sync: 本地有超出内容目录的提交，停止自动推送' >&2
  exit 1
fi
rc=0
/bin/bash scripts/sync-website.sh --apply || rc=$?
if [[ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]]; then
  git push origin HEAD:main
fi
echo "======== $(date '+%Y-%m-%d %H:%M:%S %Z') site-sync exit=$rc ========"
exit "$rc"
