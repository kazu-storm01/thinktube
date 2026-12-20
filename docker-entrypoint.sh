#!/bin/sh
set -e

# /data はホストのバインドマウント（docker-compose の ./data:/data）で
# root 所有になりがち。root で起動した場合のみ所有権を node へ移譲してから、
# 非root（node）で本体プロセスを実行する。これでコンテナ脱出時の被害を抑えつつ
# SQLite の書き込み権限も確保する。
if [ "$(id -u)" = "0" ]; then
  chown -R node:node /data 2>/dev/null || true
  exec su-exec node "$@"
fi

exec "$@"
