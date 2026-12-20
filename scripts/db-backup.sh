#!/usr/bin/env bash
# MyPowerApp: SQLite の日次バックアップ（VPS の cron から実行）。
# デプロイ時バックアップ（deploy.yml）と同じ方式で、稼働中なら exec、
# 停止中なら run で better-sqlite3 の backup API を使う。
set -u
cd /home/rocky/mypowerapp || exit 1

BACKUP_DIR="/home/rocky/mypowerapp/data/backups"
BACKUP_NAME="videos-$(date -u +%Y%m%dT%H%M%SZ).db"
mkdir -p "$BACKUP_DIR"

if [ ! -f "/home/rocky/mypowerapp/data/videos.db" ]; then
  echo "$(date -u +%FT%TZ) skip: videos.db がまだ存在しません"
  exit 0
fi

BACKUP_JS="const Database=require('better-sqlite3'); const db=new Database('/data/videos.db'); (async()=>{try{await db.backup('/data/backups/'+process.argv[1]);}finally{db.close();}})().catch(e=>{console.error(e); process.exit(1);});"

if sudo docker compose ps --services --status running | grep -qx app; then
  sudo docker compose exec -T app node -e "$BACKUP_JS" "$BACKUP_NAME"
else
  sudo docker compose run --rm --no-deps app node -e "$BACKUP_JS" "$BACKUP_NAME"
fi

if [ -f "$BACKUP_DIR/$BACKUP_NAME" ]; then
  echo "$(date -u +%FT%TZ) ok: $BACKUP_NAME"
else
  echo "$(date -u +%FT%TZ) FAILED: $BACKUP_NAME が作成されませんでした"
  exit 1
fi

# 14日より古いバックアップを削除（デプロイ時バックアップと同じ保持期間）
find "$BACKUP_DIR" -name 'videos-*.db' -type f -mtime +14 -delete
