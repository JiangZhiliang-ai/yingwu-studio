#!/bin/zsh
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"
# Keep this entry point private to this Mac, regardless of inherited settings.
unset YINGWU_PAID YINGWU_TEAM_HOME YINGWU_TLS_CERT YINGWU_TLS_KEY
export STUDIO_OFFLINE=1 YINGWU_HOST=127.0.0.1 YINGWU_PORT=7196
echo '请保留此窗口，结束时按 Control + C。'
exec node src/server.mjs --team
