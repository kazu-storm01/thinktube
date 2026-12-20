# 実装計画：AI応答キャッシュ（汎用 ai_cache で quiz＋radio）

> AI利用料の削減＋回答の高速化が目的。Codex 引き継ぎ用・自己完結ドキュメント。
> 既存コードの接続点を file:line で明記している。

---

## 0. 目的と背景

Gemini の `fileData`（＝動画をAIが視聴する）が高コストの本体。現状：

| 機能 | キャッシュ | 状態 |
|---|---|---|
| 要約 summary | ✅ 済み | `videos` 列に保存（`server/src/routes/summary.ts:56` 取得 / `:152` 書込み）。**1長さ分のみ**。今回は触らない |
| クイズ quiz | ❌ なし | `server/src/routes/quiz.ts:131` で毎回 `fileData` 視聴＝**コスト最大の垂れ流し** |
| ラジオ台本 radio | ❌ なし | `server/src/routes/radio.ts:121`。テキストのみだが ask枠を消費。再起動で毎回再生成 |
| 質問 ask | ❌ なし | 文脈・会話依存。今回は対象外 |

**本計画：汎用 `ai_cache` テーブルを新設し、quiz と radio をキャッシュする。** 動画/キューの中身は変わらないので**実質永続キャッシュ**でよく、再オープン/再起動は**無料＋即時**になる。要約は既存方式が動いているので当面そのまま（壊さない）。

---

## 1. 設計方針

- **汎用1テーブル** `ai_cache(user_id, youtube_id, kind, variant, content, created_at)`。`kind`='quiz'|'radio'。
- **キー**：`UNIQUE(user_id, youtube_id, kind, variant)`。
  - quiz：`youtube_id=<動画ID>`, `variant='<難易度>:<問数>'`（必要なら quality も含める）。
  - radio：`youtube_id=''`（単一動画ではないため）, `variant=<キュー署名>`（順序付き youtubeId 群＋番組名のハッシュ）。
- **永続**（TTLなし）。動画AI内容は不変。新しい結果が欲しい時は `refresh` フラグで再生成（quiz の「作り直す」）。
- **user別**（既存 summary と同方針。個人アプリなので十分・安全）。
- **キャッシュ確認は課金より前**：`incrementUsage('ask')` の前にヒットしたら即返し、**枠を消費しない**（summary.ts:56 の順序に合わせる）。
- **キャッシュ書込み失敗で本処理を壊さない**：`setAiCache` は try/catch で握り（ログのみ）、応答は必ず返す。読み取り失敗はミス扱い。

---

## 2. マイグレーション（`server/src/migrations.ts`）

既存 `video_notes`（`:65`）／`idx_video_notes_unique`（`:89`）と同じ `tryExec` の作法で追記する（**末尾に勝手な別ブロックを作らず、既存のテーブル作成群に並べる**）。

```ts
tryExec(`
  CREATE TABLE IF NOT EXISTS ai_cache (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL,
    youtube_id  TEXT    NOT NULL DEFAULT '',
    kind        TEXT    NOT NULL,
    variant     TEXT    NOT NULL,
    content     TEXT    NOT NULL,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
  )
`);
tryExec("CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_cache_unique ON ai_cache(user_id, youtube_id, kind, variant)");
```

---

## 3. サーバ共通ヘルパ（新規 `server/src/utils/aiCache.ts`）

quiz.ts と radio.ts で DRY に使う。

```ts
import db from '../db';

export function getAiCache(userId: number, youtubeId: string, kind: string, variant: string): string | null {
  try {
    const row = db.prepare(
      `SELECT content FROM ai_cache WHERE user_id = ? AND youtube_id = ? AND kind = ? AND variant = ?`,
    ).get(userId, youtubeId, kind, variant) as { content: string } | undefined;
    return row?.content ?? null;
  } catch {
    return null; // 読み取り失敗はミス扱い（再生成に倒す）
  }
}

export function setAiCache(userId: number, youtubeId: string, kind: string, variant: string, content: string): void {
  try {
    db.prepare(
      `INSERT INTO ai_cache (user_id, youtube_id, kind, variant, content)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, youtube_id, kind, variant)
       DO UPDATE SET content = excluded.content, created_at = datetime('now','localtime')`,
    ).run(userId, youtubeId, kind, variant, content);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('ai_cache write failed:', e); // 書込み失敗は本処理を止めない
  }
}
```

---

## 4. quiz.ts の配線（`server/src/routes/quiz.ts`）

### 4-1. リクエストに `refresh` を追加
`quizRequestSchema` に `refresh: z.boolean().optional()` を足す（summary の `force` 相当）。

### 4-2. キャッシュ確認（**`incrementUsage` より前**＝`:100` の手前、`:84` の認証直後あたり）
```ts
const variant = `${difficulty}:${count}`; // 必要なら `:${quality}` も付与
if (!refresh) {
  const cached = getAiCache(userId, youtubeId, 'quiz', variant);
  if (cached) {
    return res.json(JSON.parse(cached)); // 課金・レート消費なしで即返し
  }
}
```
- バースト制限（`tryConsumeAskBurst`）・日次枠（`incrementUsage`）はキャッシュミス時のみ通る順序にする（現状コードの上に上記を差し込む）。

### 4-3. キャッシュ書込み（検証通過後・`res.json(payload)` の直前）
クイズ生成→ zod 再検証で正しい `{ items }` ができた後：
```ts
setAiCache(userId, youtubeId, 'quiz', variant, JSON.stringify(payload));
return res.json(payload);
```
- `payload` はクライアントへ返す最終オブジェクト（`{ items: QuizItem[] }`）。

---

## 5. radio.ts の配線（`server/src/routes/radio.ts`）

ラジオ台本は**キュー（順序付き動画群）＋番組名**で一意。`refresh` は不要（同じキューは同じ台本でよい）。

### 5-1. 署名を計算（`:60` のユーザー取得後）
```ts
import { createHash } from 'node:crypto';
const signature = createHash('sha1')
  .update(`${parsedBody.programName ?? ''}\n${parsedBody.items.map(i => i.youtubeId).join(',')}`)
  .digest('hex');
```

### 5-2. キャッシュ確認（**`incrementUsage`＝`:74` より前**、`tryConsumeAskBurst` の手前）
```ts
const cached = getAiCache(userId, '', 'radio', signature);
if (cached) {
  return res.json(JSON.parse(cached)); // 枠消費なしで即返し
}
```

### 5-3. キャッシュ書込み（`parseRadioScript` 成功後・`return res.json(script)`＝`:141` の直前）
```ts
setAiCache(userId, '', 'radio', signature, JSON.stringify(script));
return res.json(script);
```

---

## 6. クライアント（`client/src/api.ts` と AiStudyModal）

### 6-1. `generateQuiz` に `refresh` を追加
`generateQuiz(params)` の `params` に `refresh?: boolean` を足し、POST body に含める。

### 6-2. AiStudyModal のクイズパネル
- **初回「クイズを生成」** → `refresh: false`（＝キャッシュ優先。再訪時は無料・即時）。
- **「クイズを作り直す」/「もう一度」** → `refresh: true`（＝新しい問題を生成）。
- 現状 `QuizPanel` の `generate` は同一関数なので、`generate(force: boolean)` に引数化して呼び分ける（`client/src/components/AiStudyModal.tsx` のクイズ生成/作り直しボタン）。

### 6-3. ラジオ
クライアント変更不要（サーバ側キャッシュで透過的に高速化）。`generateRadioScript` はそのまま。

---

## 7. エッジケース

- **refresh の意味**：quiz のみ。`refresh=true` は必ず生成し、結果でキャッシュを**上書き**（upsert）。
- **並行リクエスト**：同一キーが同時にミスすると二重生成し得る（稀）。upsert で最終的に1件に収束。許容。
- **永続性**：動画/キューのAI内容は不変なのでTTLなし。容量も小さい（quiz数KB・radio約1KB）。肥大が気になれば将来 `created_at` で古いものを掃除（今回は不要）。
- **user別**：個人アプリ前提。全員共有にすると他ユーザーのキャッシュを返す設計判断が必要になるため、まずは user別で安全側。
- **quality 影響**：quiz の `quality`（fast/…）で出力傾向が変わるなら variant に含める。固定運用なら省略可。
- **キャッシュ失敗**：読み取り失敗＝ミス扱いで生成へ、書込み失敗＝ログのみで応答は返す（再生は止めない＝CLAUDE.md）。

---

## 8. 検証手順

1. `cd server && npx tsc --noEmit && npx vitest run`。
   - 追加テスト：(a) 2回目の同一クイズ要求が `incrementUsage` を呼ばず即返る、(b) `refresh:true` でキャッシュをバイパスして再生成、(c) radio が同一署名で2回目即返る、(d) 書込み失敗時も応答が返る。
2. `cd client && npx tsc --noEmit && npx eslint src/... && npm run build && npx vitest run`。
3. 手動：
   - 同じ動画で同じ難易度のクイズを2回開く → 2回目が即時かつ AI利用残枠が減らないこと（`fetchAiAskDailyUsage` の残数で確認）。
   - 「作り直す」で新しい問題＋枠が減ること。
   - 同じキューで教育ラジオを2回起動 → 2回目の台本取得が即時・無料。
4. マイグレーションが既存DBに `IF NOT EXISTS` で安全に当たること（破壊なし）。

---

## 9. CLAUDE.md 遵守チェックリスト

- [ ] とにかくシンプル：既存 summary キャッシュの作法を踏襲、1テーブルで quiz/radio を兼ねる。
- [ ] 似た処理の再利用：`db.prepare().run()`・`tryExec` の既存パターンに合わせる。
- [ ] API失敗を握りつぶさない：キャッシュ読み書き失敗は再生成/ログに倒し、ユーザー操作の結果（クイズ・台本）を失わない。
- [ ] 破壊的変更なし：マイグレーションは `IF NOT EXISTS`。要約の既存キャッシュは温存。
- [ ] UI追加は最小（クイズ「作り直す」が force になるだけ。新規ボタンなし）。
- [ ] 日本語のエラーメッセージ・コメント。

---

## 10. 参考：接続点（file:line）

- 既存キャッシュの雛形：要約取得 `server/src/routes/summary.ts:56`／書込み `:152`（`db.prepare("UPDATE videos SET summary=...").run(...)`、`datetime('now','localtime')`）。
- クイズ：生成 `server/src/routes/quiz.ts:131`（`fileData`）、枠消費 `:100`、認証 `:81-84`、返却は zod 再検証後。型 `QuizItem` は `client/src/api.ts:570`、レスポンスは `{ items: QuizItem[] }`。
- ラジオ：`server/src/routes/radio.ts`（リクエスト `:21`、枠消費 `:74`、返却 `:141` `res.json(script)`、`parseRadioScript` で検証）。
- マイグレーション作法：`server/src/migrations.ts:65`（`CREATE TABLE IF NOT EXISTS video_notes`）、`:89`（`CREATE UNIQUE INDEX IF NOT EXISTS`）、`tryExec` ヘルパ。
- レート/枠ヘルパ：`server/src/utils/rateLimit.ts`（`incrementUsage` / `decrementUsage` / `tryConsumeAskBurst`）。
- DB接続：`server/src/db.ts`（`import db from '../db'`）。
