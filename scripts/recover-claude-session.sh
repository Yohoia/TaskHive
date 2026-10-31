#!/bin/sh
set -eu

# A fresh, normal Claude Code session avoids replaying incompatible signed history.
# The original session and the user's Claude/provider settings are untouched.
script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
product_root=$(CDPATH= cd -- "$script_dir/.." && pwd)
workspace_root=$(CDPATH= cd -- "$product_root/.." && pwd)
checkpoint="$product_root/docs/CLAUDE-SESSION-RECOVERY.md"

if ! command -v claude >/dev/null 2>&1; then
  printf '%s\n' '找不到 Claude Code，请先确认 claude 命令可用。' >&2
  exit 1
fi
if [ ! -r "$checkpoint" ]; then
  printf '%s\n' '找不到会话续接资料。' >&2
  exit 1
fi
if [ "${1-}" = '--check' ]; then
  printf '%s\n' '检查通过：Claude Code 和续接资料均可用。启动时会创建新会话，原记录和配置保持不变。'
  exit 0
fi

cd "$workspace_root"
new_session_id=$(uuidgen | tr '[:upper:]' '[:lower:]')
recovery_context=$(cat "$checkpoint")
printf '将创建独立续接会话：%s\n' "$new_session_id"
printf '%s\n' '保留原会话，沿用当前模型与转发配置。'
exec claude --session-id "$new_session_id" "$recovery_context"
