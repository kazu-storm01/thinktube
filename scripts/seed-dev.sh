#!/usr/bin/env bash
# 検証用ユーザーとサンプルデータを API 経由で投入する（冪等）。
# dev-stack.sh 起動後に実行する。
# 検証用ユーザーの名前とパスワードは環境変数で渡す（リポジトリには書かない）:
#   SEED_USER=uicheck SEED_PASSWORD='任意の文字列' bash scripts/seed-dev.sh
set -eu
API="${API_URL:-http://localhost:3003/api}"
export SEED_USER="${SEED_USER:-uicheck}"
: "${SEED_PASSWORD:?SEED_PASSWORD を設定してください（検証用ユーザーのパスワード）}"
export SEED_PASSWORD
CREDS=$(python3 -c "import json,os;print(json.dumps({'username':os.environ['SEED_USER'],'password':os.environ['SEED_PASSWORD']}))")

# 既存ユーザーならログイン、いなければ登録
TOKEN=$(curl -s -X POST "$API/auth/login" -H 'Content-Type: application/json' \
  -d "$CREDS" \
  | python3 -c "import sys,json;print(json.load(sys.stdin).get('token',''))")
if [ -z "$TOKEN" ]; then
  TOKEN=$(curl -s -X POST "$API/auth/register" -H 'Content-Type: application/json' \
    -d "$CREDS" \
    | python3 -c "import sys,json;print(json.load(sys.stdin)['token'])")
fi
AUTH="Authorization: Bearer $TOKEN"

# 動画が無ければサンプルを投入
COUNT=$(curl -s "$API/videos/dashboard" -H "$AUTH" | python3 -c "import sys,json;print(len(json.load(sys.stdin)['videos']))")
if [ "$COUNT" -eq 0 ]; then
  for i in 1 2 3 4 5; do
    curl -s -X POST "$API/videos" -H "$AUTH" -H 'Content-Type: application/json' \
      -d "{\"youtube_id\":\"dQw4w9WgXc$i\",\"title\":\"ビジネス動画サンプル$i: 交渉術の基本と実践テクニック\",\"thumbnail\":\"\",\"category\":\"交渉\",\"tags\":\"交渉, 営業\",\"status\":\"unwatched\",\"memo\":\"\",\"channel_name\":\"ビジネス大学チャンネル\"}" \
      -o /dev/null -w "video$i:%{http_code} "
  done
  echo
  # 栞3種（メモ・要約・カード）と今日のキュー、実践リスト
  curl -s -X POST "$API/videos/1/notes" -H "$AUTH" -H 'Content-Type: application/json' \
    -d '{"timestamp_seconds":95,"content":"BATNAを先に決めるのが肝心"}' -o /dev/null -w "note:%{http_code} "
  curl -s -X POST "$API/videos/1/notes" -H "$AUTH" -H 'Content-Type: application/json' \
    -d '{"timestamp_seconds":0,"content":"# AI要約\n\n- 交渉は準備が8割\n- **BATNA** を先に決める"}' -o /dev/null -w "summary:%{http_code} "
  curl -s -X POST "$API/videos/1/notes" -H "$AUTH" -H 'Content-Type: application/json' \
    -d '{"timestamp_seconds":0,"content":"# フラッシュカード\n\n## 1. BATNAとは？\n\n交渉決裂時の最善の代替案"}' -o /dev/null -w "cards:%{http_code} "
  curl -s -X PUT "$API/videos/2/today" -H "$AUTH" -H 'Content-Type: application/json' \
    -d '{"enabled":true}' -o /dev/null -w "today:%{http_code} "
  curl -s -X PUT "$API/actions/video/1" -H "$AUTH" -H 'Content-Type: application/json' \
    -d '{"texts":["次の商談の前に、決裂時の代替案を1つ書き出す","提案書に相手の利害を1行で明記する"]}' -o /dev/null -w "actions:%{http_code}\n"
fi
echo "[seed-dev] ready (videos: $COUNT → $(curl -s "$API/videos/dashboard" -H "$AUTH" | python3 -c "import sys,json;print(len(json.load(sys.stdin)['videos']))"))"
