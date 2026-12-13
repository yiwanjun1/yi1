#!/bin/sh
set -eu

board_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if command -v node >/dev/null 2>&1; then
  exec node "$board_dir/server.mjs"
fi

for node_path in /Applications/ChatGPT.app/Contents/Resources/node "$HOME/Applications/ChatGPT.app/Contents/Resources/node"; do
  if [ -x "$node_path" ]; then
    exec "$node_path" "$board_dir/server.mjs"
  fi
done

printf '%s\n' '找不到 Node.js。请使用已安装 ChatGPT 桌面版或 Node.js 的终端启动看板。' >&2
exit 1
