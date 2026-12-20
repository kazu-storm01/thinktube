# ThinkTube

YouTube の学習動画を「見て終わり」にしないための Web アプリです。動画を登録して続きから再生し、生成 AI（Gemini）で要約・クイズ・質問応答を作り、気づきをメモとして残せます。ユーザー認証付きで、複数ユーザーがそれぞれの動画ライブラリ・プレイリスト・メモを分けて使えます。

個人開発（2026年3月〜）。フロントエンド・バックエンド・DB・認証・CI まで一人で設計・実装しています。

## スクリーンショット

<!-- 画像は docs/screenshots/ に置き、下の行のコメントを外して差し替える -->
<!-- ![学習画面](docs/screenshots/study.png) -->
<!-- ![AI学習（要約・クイズ）](docs/screenshots/ai-study.png) -->
<!-- ![メモ一覧](docs/screenshots/notes.png) -->

## 主な機能

- **学習**: 続きから再生、今日のキュー、動画一覧、URL からの動画追加
- **AI学習**: 動画を Gemini に渡して要約・クイズ・質問応答（ストリーミング表示）。生成した要約はメモに追加できる
- **メモ**: 動画の再生位置に紐づくメモ、メモ一覧と検索
- **認証**: ユーザー名とパスワード、または Google アカウントでログイン。ユーザーごとにデータを分離
- **PWA**: スマートフォンのホーム画面に追加して使える

## 構成

```mermaid
flowchart LR
  B[ブラウザ / PWA<br>React + TypeScript + Vite] -->|REST API + JWT| S[Express + TypeScript]
  S --> D[(SQLite<br>better-sqlite3)]
  S --> G[Gemini API]
  S --> Y[YouTube Data API / oEmbed]
  S --> O[Google OAuth]
```

## 設計で工夫した点

- **認証**: アクセストークン（JWT、有効期限1日）とリフレッシュトークンを分け、リフレッシュトークンはハッシュ化して DB に保存。本番で `JWT_SECRET` が短い・未設定・サンプル値のままだと起動を止める
- **AI の利用量の制御**: ユーザーごとの日次上限（DB に永続）と短時間の連続呼び出し上限を併用し、API の使いすぎを防ぐ。動画登録時に要約などを裏で先に作り、待ち時間を減らす
- **秘密情報の扱い**: API キーや秘密鍵はすべて環境変数で渡し、リポジトリには置かない（`.env.example` がテンプレート）。CI で gitleaks による秘密情報スキャンを実行
- **品質**: GitHub Actions でクライアント・サーバーそれぞれに型チェック、ESLint、ユニットテスト、依存パッケージの脆弱性チェック、ビルドを実行。Docker のマルチステージビルドで本番イメージを作成

## すぐに動かす

```bash
cp .env.example server/.env   # JWT_SECRET などを設定（AI を使うなら GEMINI_API_KEY も）
cd server && npm install && npm run dev    # http://localhost:3003
cd client && npm install && npm run dev    # 別ターミナルで。http://localhost:5173
```

詳しい手順と環境変数は下の「セットアップ」を参照してください。

## 現在のUI方針

画面上の主導線はシンプル版として **学習 / メモ** に絞っています。学習画面では、続きから再生、今日のキュー、動画一覧、動画追加、AI学習を中心に使います。AI学習では要約・クイズ・質問を1つの入口にまとめ、生成したAI要約はメモへ追加できます。プレイリスト、流し聴き、チャンネル一括取り込みなどの実装やAPIは残っていますが、通常の画面入口からは外しています。

## 技術スタック

- **フロントエンド**: React 19 + TypeScript + Vite（開発時ポート 5173）
- **PWA**: `vite-plugin-pwa`（オフライン用アセットキャッシュ、マニフェスト）
- **バックエンド**: Express 5 + TypeScript（既定ポート 3003）
- **DB**: SQLite（`better-sqlite3`、WAL モード）
- **認証**: JWT（`jsonwebtoken`）+ パスワードハッシュ（`bcryptjs`）+ リフレッシュトークン（DB ハッシュ保存）+ Google OAuth（認可コードフロー／ポップアップ）
- **AI**: Google Gemini API（`@google/generative-ai`、動画 URI を渡してストリーミング解答）
- **外部 API**: YouTube Data API v3（検索・チャンネル・プレイリスト取得。`oEmbed` はキー不要）
- **ドラッグ&ドロップ**: `@dnd-kit`（アプリ内プレイリストの並び替え）
- **その他**: `axios`（API）、`react-markdown`（AI 応答表示）。`package.json` に `@react-oauth/google` が含まれますが、現行の Google ログインはポップアップ + `GET /api/auth/google/callback` + `POST /api/auth/oauth/exchange` で実装されています

※ `react-router-dom` は依存に含まれますが、メイン画面の切り替えは `App.tsx` のタブ状態で行っています。

## セットアップ

### 推奨 Node.js

- `22.x` を推奨します（CI・Docker・`.nvmrc` と合わせています）

### 環境変数（サーバー `.env`）

`dotenv` は実行時のカレントディレクトリから `.env` を読みます。通常は **`server` ディレクトリ**（`cd server` してから `npm run dev` / `npm start` する想定）に `.env` を置きます。リポジトリ直下の [`.env.example`](.env.example) は **server / client 両方の参照テンプレート**です。

```
JWT_SECRET=your_jwt_secret
```

本番環境の `JWT_SECRET` は 32 文字以上のランダム値にしてください。未設定、短い値、サンプル値のままでは `NODE_ENV=production` の起動時に停止します。

| 変数 | 必須 | 説明 |
|------|------|------|
| `JWT_SECRET` | ✅ | アクセス用 JWT の署名鍵 |
| `YOUTUBE_API_KEY` | △ | YouTube Data API v3。未設定だと `/api/youtube/search`、チャンネル、プレイリスト取得が失敗（URL からの単体追加はサーバー側 `oEmbed` で取得） |
| `GEMINI_API_KEY` | △ | `/api/ask`（AI 質問）利用時に必須 |
| `GOOGLE_CLIENT_ID` | △ | Google OAuth（`GET /api/auth/google/callback` でコード交換） |
| `GOOGLE_CLIENT_SECRET` | △ | 上記とセット |
| `FRONTEND_URL` | - | OAuth 完了後のリダイレクト先（既定: `http://localhost:5173`） |
| `BACKEND_URL` | - | OAuth `redirect_uri` のベース（既定: `http://localhost:3003`） |
| `PORT` | - | サーバーポート（既定: `3003`） |
| `NODE_ENV` | - | `production` のとき、ビルド済みクライアントを同一サーバーから静的配信 |
| `DB_PATH` | - | 本番での SQLite ファイルパス（既定: `/data/videos.db`）。開発時はリポジトリ直下の `videos.db` が使われます |
| `CORS_ORIGIN` | - | 本番で API とフロントのオリジンが分かれる場合、許可オリジンをカンマ区切りで指定 |
| `GEMINI_FAST_MODEL` | - | 通常のAI処理に使う低遅延モデル（既定: `gemini-3.1-flash-lite`） |
| `GEMINI_HIGH_QUALITY_MODEL` | - | AI学習で「高品質」を選んだ場合のモデル（既定: `gemini-3.5-flash`） |
| `GEMINI_MODEL` | - | 旧設定との互換用。`GEMINI_FAST_MODEL`が未設定の場合のみ使用 |
| `DAILY_ASK_LIMIT` | - | **日次**の AI 質問上限（1 ユーザー・DB 永続、既定: `50`）。短時間制限と併用推奨 |
| `DAILY_PRECOMPUTE_LIMIT` | - | **日次**の AI 先読み生成上限（動画登録時に裏で要約/クイズ等を温める。1 ユーザー・DB 永続、既定: `24`＝動画6本ぶん）。ask 枠とは別勘定 |
| `ASK_BURST_MAX` | - | **短時間**ウィンドウ内の AI 質問上限（インメモリ・プロセス単位、既定: `15`）。`0` で無効 |
| `ASK_BURST_WINDOW_MS` | - | 上記ウィンドウの幅（ミリ秒、既定: `60000`＝1 分） |
| `ASK_MAX_QUESTION_CHARS` | - | 質問本文の最大文字数（既定: `12000`、上限キャップあり） |
| `DAILY_TTS_LIMIT` | - | DB の日次カウンタ用。現行コードでは TTS API ルート未実装のため効果なし（既定: `30`） |

### 環境変数（クライアント）

Vite のため `VITE_` 接頭辞のみブラウザに公開されます。通常は **`client/.env.local`** に置きます。

| 変数 | 必須 | 説明 |
|------|------|------|
| `VITE_API_URL` | - | API のベース URL（既定: `http://localhost:3003/api`） |
| `VITE_GOOGLE_CLIENT_ID` | △ | Google ログイン・連携ポップアップ用のクライアント ID |

### インストール

```bash
# Node 22 を使う場合
nvm use

cd server && npm install
cd ../client && npm install
```

## 起動方法

ターミナルを 2 つ開き、それぞれ実行します。

### サーバー

```bash
cd server
npm run dev
```

### クライアント

```bash
cd client
npm run dev
```

ブラウザで http://localhost:5173 を開きます。

### 本番ビルド

```bash
cd client && npm run build
cd ../server && npm run build
```

Vite の既定では成果物は **`client/dist`** に出力されます。サーバーは **`server/public`** を静的配信する実装のため、そのディレクトリにフロントのビルドを置いてから起動します（例: `client/dist` の中身を `server/public` にコピー。または `vite.config.ts` の `build.outDir` で `../server/public` を指定）。

```bash
# 例: client/dist を server/public に反映してから起動
rm -rf server/public/* && cp -r client/dist/. server/public/
cd server && NODE_ENV=production npm start
```

Windows の場合は `client/dist` の内容を `server/public` にコピーしたうえで、`set NODE_ENV=production`（cmd）または `$env:NODE_ENV="production"`（PowerShell）で `npm start` してください。

`NODE_ENV=production` では、サーバーが `server/public` を配信し、SPA フォールバックを行います。

Docker ビルドではクライアント・サーバーの両方を **Node 22** ベースでまとめてビルドし、最終イメージに `public` を同梱します。

### CI/CD（ローカル確認）

- **サーバー**: `cd server && npm run test`（Vitest）。GitHub Actions のサーバージョブでも同じコマンドが走ります。
- **型/ESLint/ビルド**: CI は client / server ともに **Node 22** で `npm ci` → TypeScript → ESLint → build / test を実行します。
- **デプロイ（現在停止中）**: VPS 停止に伴い、自動デプロイは無効化しています（`deploy.yml` の `on:` を `workflow_run` に戻すと再開）。以下は稼働時の仕様です。CI 成功時の検証済み SHA が最新 `origin/main` と一致する場合のみ VPS に反映します。反映前に `data/backups/` へ SQLite DB をバックアップし、`docker compose up` 後に `http://127.0.0.1:3003/health` でアプリと DB を確認します。
- **日次バックアップ**: デプロイ時に加えて、VPS の cron（毎日 03:30 JST）が `scripts/db-backup.sh` で `data/backups/` にバックアップを取り、14日分を保持します。cron の設置は Actions の `Setup DB Backup Cron` を手動実行します。

---

## 機能一覧

### 認証

- ユーザー登録・ログイン（パスワード）。レスポンスにアクセストークン（JWT）とリフレッシュトークンを返却
- Google ログイン: ポップアップで認可コードフロー → `GET /api/auth/google/callback` が短命の一回限りコードを返し、フロントが `POST /api/auth/oauth/exchange` で `token` / `refreshToken` を取得
- 既存ユーザーと Google の紐付け: `POST /api/auth/link-nonce` で nonce 取得後、連携用 OAuth 状態でコールバック
- `POST /api/auth/google`（ボディに `access_token`）は従来型の検証用。Google のメール一致による既存ユーザー紐付けは `email_verified` が true の場合のみ
- `POST /api/auth/refresh` でリフレッシュトークンをローテーション
- `POST /api/auth/logout` で現在のリフレッシュトークンを失効
- リフレッシュトークンはクライアントにのみ生値を返し、DB には SHA-256 ハッシュを保存
- 401 時、クライアント（`api.ts`）がリフレッシュを試み、失敗時はログアウト扱い

**トークン寿命（実装値）**

- アクセス JWT: 有効期限 **1 日**（`expiresIn: '1d'`）
- リフレッシュトークン: 約 **30 日**（DB の `expires_at`）

### 動画管理

- 動画追加モーダルで YouTube URL から登録（サーバー側 `oEmbed` でタイトル等を取得）
- 動画追加モーダルでキーワード検索 → 最大10件の検索結果から登録（2文字以上、要 `YOUTUBE_API_KEY`、再生時間も表示、短時間キャッシュあり）
- チャンネルからの一括インポート（`ChannelImportModal`）
- ステータス（未視聴 / 視聴中 / 視聴済）、カテゴリ、タグ、メモ
- タイトル・タグ・メモ・AI要約による検索、ステータス・カテゴリ・タグチップによる絞り込み
- ソート: 新着順 / 再生回数順（`GET /api/videos/dashboard` の `sort`）
- **`GET /api/videos/dashboard`**: 動画一覧・今日のキュー・続きから・タグ一覧などを 1 回で取得（ホーム用）
- **「続きから」**: `last_position_seconds > 0` の動画を **`updated_at` が新しい順で最大 10 件**（一覧の横スクロールに表示）
- 再生回数（`POST /api/videos/:id/play`）と「続きから再生」（`last_position_seconds`）
- 再生位置の保存（`PATCH /api/videos/:id/position`）

### 今日のキュー

- 動画カードの ☀ 操作で当日付を `today_date` に設定。日付が変わるとその日のキュー対象外になる（再トグルで再度当日に追加）。動画追加モーダルの「今日のキューへ」ボタンで追加と同時にキュー投入も可能
- 表示順は **キューに入れた順**（`today_position`。トグル時に末尾の連番を採番）。DnD 並び替えはない
- ホームのレーンは未視聴を先頭に表示し、視聴済みは ✓ チップ付きで末尾に回る
- 「まとめて再生」で `UnifiedPlayer` の今日モード。**最初の未視聴から開始**し、動画終了または「✓ 見た & 次へ」でその動画を視聴済（再生位置リセット）にして次へ。全件視聴で完了ダイアログを表示
- サイドバーの一覧から任意の動画へジャンプ（視聴済みは ✓ 表示）
- 前日までの未消化分はホーム上部のバナーから「今日に繰り越す」（`POST /api/videos/today/carry-over`）か「破棄」（`POST /api/videos/today/clear-old`）を選べる

### プレイリスト（アプリ内）

- 作成・削除。名前・説明の **変更 API（`PUT`）はあるが、UI からは編集していない**
- 動画カードからプレイリストへ追加、一覧での DnD 並び替え、連続再生（逆順チェックあり）
- YouTube 上のプレイリストを **DB に永続保存する専用 API はない**

### 流し聴き（YouTube プレイリスト）

- ヘッダー「流し聴き」→ `StreamModal` でチャンネル・プレイリストを選び、**未登録動画**を `UnifiedPlayer` の `youtube` モードで再生
- 直近利用したプレイリストは **ブラウザの `localStorage`** に履歴保存
- プレーヤー一覧から 1 本ずつライブラリへ追加可能

### プレーヤー共通（`UnifiedPlayer` / `FloatingPlayer`）

- **セッション文脈（1行）**: ヘッダー直上にモード表示（単体再生 / 今日のキュー / プレイリスト名 / 流し聴き＋タイトル）。リスト再生時は **`現在 / 合計`** を右側にタブラー表示（`aria-live` でスクリーンリーダーにも通知）
- **AI パネルと動画幅（769px 以上）**: AI を開いても **動画列の横幅は維持**し、パネルは右から **オーバーレイ**（背後に半透明の閉じる領域。クリックで AI を閉じられる）。**768px 以下**は従来どおりサイドバー幅変化＋AI 時は下からシート
- **タイムスタンプメモ**: DB 登録済み動画で、再生位置に紐づけて保存。クリックでシーク（今日モードでは「＋ メモを追加」から追加可能）
- **AI 質問**: Gemini に動画 URI と質問を送信し、SSE でストリーミング。日次上限あり。AI 回答をメモに保存可
- **ミニプレーヤー**: 小窓再生。DB 動画は拡大時に詳細取得して本プレーヤーへ移行可能
- **連続再生のレジューム**: プレイリスト／今日のキューでも、各動画の **`last_position_seconds` から再開**（`useYTPlayer` の `startTime` と必要時の `seekTo`）
- **リスト終端**: 最後の動画まで再生すると **「一覧に戻る」「最初から再生」**のダイアログ
- **キーボード**: `usePlayerKeyboard` により `Space` / `K`、`J` / `L` / 矢印、`M`、`N` / `P`、`0`〜`9`、`Esc` など。**YouTube iframe にフォーカスがある間**は親 document に keydown が届かず **YouTube 標準ショートカット**になる（制約はヘッダーの **⌨** または **`?` キー**のヘルプ内に記載）
- **操作ヒント**: ショートカット実行時、動画枠付近に**短いオーバーレイ表示**（`aria-live="polite"`）。`prefers-reduced-motion: reduce` ではヒントの入場アニメを無効化

### メモ一覧

- 全動画のメモを新着順で一覧、`?search=` による検索（入力 300ms デバウンス）
- クリックで該当時刻から再生
- 一覧からメモのみ削除可
- Markdown エクスポート（`.md` ダウンロード）

---

## API エンドポイント

### 認証の要否

- **`/api/youtube/*`**: **JWT 必須**（未認証の YouTube Data API プロキシ濫用を防ぐため）
- **上記以外の `/api/*`（`/api/auth/register`・`/api/auth/login`・`/api/auth/refresh`・`/api/auth/logout`・`/api/auth/google`・`/api/auth/google/callback`・`/api/auth/oauth/exchange` を除く）**: `Authorization: Bearer <JWT>` が必要なルートが多いです

### 認証 `/api/auth`

| メソッド | パス | 概要 |
|----------|------|------|
| POST | `/api/auth/register` | 登録（`username`, `password`）→ `token`, `refreshToken`, `username` |
| POST | `/api/auth/login` | ログイン → 同上 |
| POST | `/api/auth/google` | ボディ `access_token`（Google）でログイン → `token`, `refreshToken`, `username` |
| GET | `/api/auth/google/callback` | Google 認可コード交換・リダイレクト（ログイン時は `oauth_code`、連携時は `google_linked`） |
| POST | `/api/auth/oauth/exchange` | ボディ `code`（短命・一回限り）→ `token`, `refreshToken`, `username` |
| POST | `/api/auth/link-nonce` | 連携用 nonce 発行（要 JWT） |
| GET | `/api/auth/me` | 現在ユーザー（要 JWT） |
| POST | `/api/auth/refresh` | ボディ `refreshToken` → 新しい `token` / `refreshToken` |
| POST | `/api/auth/logout` | ボディ `refreshToken` → 現在のリフレッシュトークンを失効 |

### 動画・ノート（同一ルーター）`/api/videos`

全メソッド **JWT 必須**（`router.use(authenticateJWT)`）。

| メソッド | パス | 概要 |
|----------|------|------|
| GET | `/api/videos/youtube-ids` | 自分の登録済み YouTube 動画 ID 一覧 |
| GET | `/api/videos/tags` | タグ一覧（集約） |
| GET | `/api/videos/dashboard` | 一覧・今日・続きから（最新 10 件）・タグ・前日繰り越し件数（`leftoverCount`）等の一括取得。クエリ: `status`, `category`, `search`, `sort` |
| GET | `/api/videos` | 動画一覧。クエリ: `status`, `category`, `search`, `today=true`, `sort` |
| GET | `/api/videos/:id` | 1 件 |
| POST | `/api/videos` | 登録 |
| PUT | `/api/videos/:id` | 更新（タイトル・カテゴリ・タグ・ステータス・メモ）。所有外は 404 |
| PATCH | `/api/videos/:id/position` | 再生位置 `seconds` |
| DELETE | `/api/videos/:id` | 削除 |
| POST | `/api/videos/:id/play` | 再生回数 +1 |
| POST | `/api/videos/:id/today` | 今日のキュー用 `today_date` のトグル（追加時は `today_position` を末尾採番） |
| POST | `/api/videos/today/carry-over` | 前日までの未視聴キューを今日へ繰り越し（キュー末尾に追加） |
| POST | `/api/videos/today/clear-old` | 前日までのキュー指定を破棄（`today_date` を解除） |
| GET | `/api/videos/:id/notes` | その動画のメモ一覧 |
| POST | `/api/videos/:id/notes` | メモ追加（`timestamp_seconds`, `content`） |
| DELETE | `/api/videos/:id/notes/:noteId` | メモ削除 |

### プレイリスト `/api/playlists`

全メソッド **JWT 必須**。

| メソッド | パス | 概要 |
|----------|------|------|
| GET | `/api/playlists` | 一覧（動画数付き） |
| GET | `/api/playlists/:id` | 詳細 + 動画行（`position` 順） |
| POST | `/api/playlists` | 作成（`name`, `description`） |
| PUT | `/api/playlists/:id` | 更新（**UI 未接続**） |
| DELETE | `/api/playlists/:id` | 削除 |
| POST | `/api/playlists/:id/videos` | 追加（`video_id`）。自分の動画のみ。不一致は 404 |
| DELETE | `/api/playlists/:id/videos/:videoId` | 削除 |
| PUT | `/api/playlists/:id/videos/reorder` | 並び替え（`video_ids` 配列） |

### メモ横断 `/api/notes`

全メソッド **JWT 必須**。

| メソッド | パス | 概要 |
|----------|------|------|
| GET | `/api/notes` | 全メモ（動画情報 JOIN）。クエリ `search` |
| DELETE | `/api/notes/:noteId` | メモ削除（所有動画に限る） |

### YouTube プロキシ `/api/youtube`

全エンドポイント **JWT 必須**（ルータ先頭で `authenticateJWT`）。`YOUTUBE_API_KEY` が必要なルートはキー未設定時 500。

| メソッド | パス | 概要 |
|----------|------|------|
| GET | `/api/youtube/info?url=` | URL から `oEmbed` でタイトル等 |
| GET | `/api/youtube/search?q=` | 動画検索（2〜80文字、最大10件、再生時間付き、短時間キャッシュあり） |
| GET | `/api/youtube/channels?q=` | チャンネル検索 |
| GET | `/api/youtube/channels/:channelId/playlists` | チャンネルのプレイリスト一覧（アップロード一覧を先頭に含む） |
| GET | `/api/youtube/playlists/:playlistId/videos` | プレイリスト内動画（`pageToken` でページング） |

### AI `/api/ask`

| メソッド | パス | 概要 |
|----------|------|------|
| POST | `/api/ask` | 要 JWT。ボディ `youtubeId`, `question`, `currentTime`。`text/event-stream`（SSE）でチャンク返却。日次上限は **成功したリクエスト時のみ** 消費 |

### その他

| メソッド | パス | 概要 |
|----------|------|------|
| GET | `/health` | アプリと DB の疎通確認。正常時は `{"status":"ok","db":"ok"}` |

---

## プロジェクト構成

```
├── client/                      # フロントエンド (Vite + React)
│   ├── vite.config.ts           # PWA プラグイン含む
│   └── src/
│       ├── main.tsx             # ルート描画・Google OAuth ポップアップ戻り処理
│       ├── App.tsx              # タブ・ヘッダー・モーダル・ミニプレーヤー
│       ├── api.ts               # Axios + リフレッシュインターセプター、API 関数
│       ├── types.ts
│       ├── context/
│       │   └── AuthContext.tsx
│       ├── hooks/
│       │   ├── useVideoList.ts  # ダッシュボード取得・フィルタ状態
│       │   ├── useYTPlayer.ts
│       │   ├── usePlayerKeyboard.ts
│       │   ├── useNotes.ts
│       │   └── useModal.ts
│       ├── utils/
│       │   ├── format.ts
│       │   └── youtube.ts
│       ├── styles/
│       │   ├── global.css
│       │   ├── reset.css
│       │   └── tokens.css
│       └── components/
│           ├── LoginPage.tsx
│           ├── VideoList.tsx
│           ├── VideoCard.tsx
│           ├── AddVideoModal.tsx
│           ├── EditVideoModal.tsx
│           ├── ChannelImportModal.tsx
│           ├── StreamModal.tsx      # 流し聴き（YouTube プレイリスト）
│           ├── PlaylistView.tsx
│           ├── NotesView.tsx
│           ├── AiChat.tsx
│           ├── TagInput.tsx
│           ├── FloatingPlayer.tsx
│           ├── Toast.tsx
│           └── player/
│               └── UnifiedPlayer.tsx
├── server/
│   └── src/
│       ├── index.ts             # ルートマウント・本番静的配信
│       ├── db.ts
│       ├── migrations.ts
│       ├── middleware/
│       │   └── auth.ts
│       ├── utils/
│       │   ├── errors.ts
│       │   └── rateLimit.ts     # AI 日次上限（TTS 用カラム予約含む）
│       └── routes/
│           ├── auth.ts
│           ├── videos.ts
│           ├── playlists.ts
│           ├── notes.ts
│           ├── youtube.ts
│           └── ask.ts
├── videos.db                    # 開発時 SQLite（生成される）
└── README.md
```
