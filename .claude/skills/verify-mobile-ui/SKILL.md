---
name: verify-mobile-ui
description: UI変更を390pxの実画面で検証してから完了と報告する。レイアウト・CSS・コンポーネント・画面構成・マスコットを変更したときに必ず使う。
paths:
  - client/src/**/*.tsx
  - client/src/**/*.css
---

# Verify Mobile UI

編集が成功しただけで UI 変更を「完了」と報告しない。人間のレビュアーと
同じように実画面で確認する（CLAUDE.md の「390px で実際にスクリーンショット
を撮って確認してから完了とする」ルールの実行手順）。

## 手順

1. クライアントをビルドする（dist が古いと検証にならない）:
   `cd client && npm run build`
2. 検証スタックを**バックグラウンドタスク**として起動する:
   `bash scripts/dev-stack.sh`
   （API=3003 / Web=5173。`[dev-stack] ready` が出るまで待つ）
3. テストデータを投入する（冪等・既存データがあれば何もしない）:
   `bash scripts/seed-dev.sh`
4. 390px 検証を実行する:
   `node scripts/dev-verify.mjs`
   （playwright が解決できない環境では `NODE_PATH=$(npm root -g)` を付ける。
   　クラウド環境では `CHROMIUM_PATH=/opt/pw-browsers/chromium`）
5. `.dev-shots/` のスクリーンショットを**必ず目で見る**。今回変更した画面は
   拡大やタップ後の状態も追加で撮る（dev-verify.mjs を一時的に書き足してよい）
6. FAIL またはコンソールエラーがあれば、直して手順1からやり直す。
   部分的に検証した状態で完了報告をしない

## 判定基準

- dev-verify.mjs が `PASS`（全導線が操作可能・コンソールエラー0）
- 変更した画面のスクリーンショットで、詰まり・はみ出し・押しにくい
  ボタン・想定と違う表示がない
- ダーク/ライトや状態違い（空・エラー・ロード中）が関わる変更なら、
  その状態も再現して確認する

## 備考

- テストユーザー: 環境変数 `SEED_USER`（既定 uicheck）と `SEED_PASSWORD` で指定し、seed-dev.sh と dev-verify.mjs に同じ値を渡す。パスワードはリポジトリに書かない
- DB は既定で /tmp/thinktube-dev/videos.db（DEV_DB_PATH で変更可）。
  本番や開発中の実 DB には触れない
- YouTube のサムネイル・iframe は外部通信を遮断した環境では黒くなるが、
  レイアウト検証には支障ない
