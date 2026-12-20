/**
 * update-readme.mjs
 *
 * Anthropic SDK でコードベースを読み取り、README.md を自動更新するスクリプト。
 * GitHub Actions から呼び出される。
 *
 * 必要環境: ANTHROPIC_API_KEY 環境変数
 */

import Anthropic from '@anthropic-ai/sdk';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const client = new Anthropic();

// ── ファイル読み取りユーティリティ ─────────────────────────────────

function safeRead(filePath) {
  try { return readFileSync(filePath, 'utf-8'); } catch { return null; }
}

/** ディレクトリを再帰的に探索して特定拡張子のファイル一覧を返す */
function findFiles(dir, extensions, maxDepth = 4, depth = 0) {
  if (depth > maxDepth) return [];
  const results = [];
  try {
    for (const entry of readdirSync(dir)) {
      const fullPath = join(dir, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory() && !entry.startsWith('.') && entry !== 'node_modules') {
        results.push(...findFiles(fullPath, extensions, maxDepth, depth + 1));
      } else if (stat.isFile() && extensions.some(ext => entry.endsWith(ext))) {
        results.push(fullPath);
      }
    }
  } catch { /* 読み取り不可ディレクトリは無視 */ }
  return results;
}

/** ファイルの先頭 N 行を返す（コンテキスト節約のため） */
function readHead(filePath, lines = 60) {
  const content = safeRead(filePath);
  if (!content) return null;
  return content.split('\n').slice(0, lines).join('\n');
}

// ── コードベース情報を収集 ────────────────────────────────────────

const cwd = process.cwd();

// 現在の README
const currentReadme = safeRead('README.md') ?? '(README.md が存在しません)';

// package.json からライブラリ情報を取得
const clientPkg  = safeRead('client/package.json')  ?? '{}';
const serverPkg  = safeRead('server/package.json')   ?? '{}';

// コンポーネント一覧
const componentFiles = findFiles('client/src', ['.tsx', '.ts'])
  .filter(f => !f.includes('.d.ts'))
  .slice(0, 20); // 多すぎる場合は上位 20 件に絞る

// 各コンポーネントの冒頭を読み取る
const componentSummaries = componentFiles
  .map(f => {
    const rel = relative(cwd, f);
    const head = readHead(f, 50);
    return head ? `### ${rel}\n\`\`\`tsx\n${head}\n\`\`\`` : null;
  })
  .filter(Boolean)
  .join('\n\n');

// API ルートの概要
const apiFiles = findFiles('server/src', ['.ts']).slice(0, 10);
const apiSummaries = apiFiles
  .map(f => {
    const rel = relative(cwd, f);
    const head = readHead(f, 40);
    return head ? `### ${rel}\n\`\`\`ts\n${head}\n\`\`\`` : null;
  })
  .filter(Boolean)
  .join('\n\n');

// ── プロンプト構築 ─────────────────────────────────────────────────

const userMessage = `
# タスク
以下のコードベース情報をもとに README.md を更新してください。

## 制約
- **Markdownのみ**を出力してください。説明文やコードブロックの外側のテキストは不要です。
- 存在しない機能は記載しないこと
- 日本語で記載（技術用語・コマンドは英語のまま）
- 開発者がすぐ把握できる簡潔な構成にすること

## 現在の README.md
\`\`\`markdown
${currentReadme}
\`\`\`

## client/package.json
\`\`\`json
${clientPkg}
\`\`\`

## server/package.json
\`\`\`json
${serverPkg}
\`\`\`

## フロントエンド コンポーネント（先頭50行）
${componentSummaries}

## バックエンド サーバーコード（先頭40行）
${apiSummaries}
`.trim();

// ── Claude API 呼び出し ────────────────────────────────────────────

console.log('Claude API に接続中...');
console.log(`コンポーネント数: ${componentFiles.length}, APIファイル数: ${apiFiles.length}`);

const response = await client.messages.create({
  model: 'claude-opus-4-6',
  max_tokens: 4096,
  system: 'あなたはソフトウェアプロジェクトのドキュメント担当者です。コードベースを分析して、正確で読みやすい README.md を Markdown 形式のみで出力してください。前置き・後書き・説明は一切不要です。',
  messages: [{ role: 'user', content: userMessage }],
});

// ── 結果を書き出し ───────────────────────────────────────────────

const newReadme = response.content
  .filter(b => b.type === 'text')
  .map(b => b.text)
  .join('');

if (!newReadme.trim()) {
  console.error('Claude から空のレスポンスが返されました。');
  process.exit(1);
}

writeFileSync('README.md', newReadme, 'utf-8');

console.log('README.md を更新しました。');
console.log(`入力トークン: ${response.usage.input_tokens}, 出力トークン: ${response.usage.output_tokens}`);
