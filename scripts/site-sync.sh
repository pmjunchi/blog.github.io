#!/bin/bash
# 每天 08:30 由 LaunchAgent local.wujunchi.site-sync 调用。
# 流程：ff-only 拉取 → 同步 publish:true 文章和 site-export 资讯 → 敏感扫描命中则整篇拦下
# → 有变化才 commit/push。工作日之外没有资讯文件时正常退出。
# 停用：launchctl unload ~/Library/LaunchAgents/local.wujunchi.site-sync.plist
set -euo pipefail
export PATH="/usr/local/bin:/usr/bin:/bin:${PATH:-}"
export GIT_TERMINAL_PROMPT=0
export WJC_SYNC_ALLOW_PUSH=1

REPO="/Users/wujunchi/Projects/wujunchi-blog"
NODE="/usr/local/bin/node"

echo "======== $(date '+%Y-%m-%d %H:%M:%S %Z') site-sync start ========"
cd "$REPO"

if ! git pull --ff-only origin main; then
  echo "site-sync: git pull --ff-only 失败，中止（不强制、不 push）"
  exit 1
fi

set +e
"$NODE" "$REPO/scripts/sync-obsidian.mjs" --apply --push
rc=$?
set -e
echo "site-sync: sync-obsidian exit=$rc"
# 0：成功或无变化；3：有条目被敏感扫描拦住（未发布），其余变化仍可能已提交
if [ "$rc" -eq 0 ] || [ "$rc" -eq 3 ]; then
  echo "======== $(date '+%Y-%m-%d %H:%M:%S %Z') site-sync done ========"
  exit 0
fi
echo "======== $(date '+%Y-%m-%d %H:%M:%S %Z') site-sync failed ========"
exit "$rc"
