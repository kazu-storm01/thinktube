#!/usr/bin/env bash
# 開発検証スタックを起動する: API (localhost:3003) + クライアント配信 (localhost:5173)。
# 5173 はサーバーの開発CORS許可リストに入っているポート。
# バックグラウンドタスクとして起動し、両方のヘルスを確認してから待機する。
# 終了時（タスクkill時）は子プロセスも道連れにする。
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB_PATH="${DEV_DB_PATH:-/tmp/thinktube-dev/videos.db}"
mkdir -p "$(dirname "$DB_PATH")"

cleanup() { kill 0 2>/dev/null; }
trap cleanup EXIT

# 既に何かがポートを掴んでいる場合は起動しない。
# 古いプロセスの応答をヘルスチェックが拾い「起動成功」と誤認した事故があった
for port in 3003 5173; do
  if curl -s -o /dev/null --max-time 1 "http://localhost:$port/" 2>/dev/null; then
    echo "[dev-stack] port $port は使用中です。既存のスタックを止めてから実行してください" >&2
    exit 1
  fi
done

cd "$ROOT/server"
JWT_SECRET="${JWT_SECRET:-dev-secret-dev-secret-dev-secret-1234}" \
DB_PATH="$DB_PATH" \
GEMINI_API_KEY="${GEMINI_API_KEY:-dummy}" \
npx ts-node src/index.ts &

cd "$ROOT/client"
if [ ! -d dist ]; then
  echo "[dev-stack] client/dist がありません。先に npm run build してください" >&2
  exit 1
fi
npx vite preview --port 5173 --strictPort &

# ヘルスチェック（最大30秒）
for _ in $(seq 1 30); do
  api=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3003/health 2>/dev/null || echo 000)
  web=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:5173/ 2>/dev/null || echo 000)
  if [ "$api" = "200" ] && [ "$web" = "200" ]; then
    echo "[dev-stack] ready: api=3003 web=5173 db=$DB_PATH"
    wait
    exit 0
  fi
  sleep 1
done
echo "[dev-stack] 起動に失敗しました (api=$api web=$web)" >&2
exit 1
