// 390px の実画面検証: ログイン→全タブ+主要導線をスクリーンショットし、
// コンソールエラーを収集する。dev-stack.sh + seed-dev.sh の後に実行する。
//   SEED_USER=uicheck SEED_PASSWORD='seed-dev.sh と同じ値' node scripts/dev-verify.mjs
// playwright が見つからない環境では NODE_PATH でグローバルを指す:
//   NODE_PATH=$(npm root -g) node scripts/dev-verify.mjs
// スクリーンショットは .dev-shots/ に出力（gitignore 済み）。
// 失敗（コンソールエラー or 導線の破綻）は exit 1。

import { createRequire } from 'module';
import { mkdirSync } from 'fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.WEB_URL ?? 'http://localhost:5173';
const SEED_USER = process.env.SEED_USER ?? 'uicheck';
const SEED_PASSWORD = process.env.SEED_PASSWORD;
if (!SEED_PASSWORD) {
  console.error('SEED_PASSWORD を設定してください（seed-dev.sh と同じ値）');
  process.exit(1);
}
const OUT = new URL('../.dev-shots/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const consoleErrors = [];
const httpErrors = [];
const failures = [];

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.on('console', m => {
  if (m.type() !== 'error') return;
  const text = m.text();
  // リソース読み込み失敗は response 側で URL 付きで追跡するのでここでは無視。
  // ERR_TUNNEL/NAME_NOT_RESOLVED は外部リソース（YouTubeサムネ等）を遮断した
  // 検証環境のノイズ
  if (text.startsWith('Failed to load resource')) return;
  if (/ERR_TUNNEL_CONNECTION_FAILED|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED/.test(text)) return;
  consoleErrors.push(text);
});
page.on('response', r => {
  const status = r.status();
  if (status < 400) return;
  const url = r.url();
  if (status === 401) return; // 認証前のチェックは仕様どおり
  // AIキャッシュ未生成の404は仕様どおり（/summary/:id と /*/cached/:id）
  if (status === 404 && (url.includes('/cached/') || url.includes('/api/summary/'))) return;
  // YouTube API キーが無い検証環境では /api/youtube/* の失敗は想定内
  // （UI側はエラー表示+再試行で受け止める設計。本物のキー環境でだけ通る経路）
  if (url.includes('/api/youtube/')) return;
  httpErrors.push(`${status} ${url}`);
});

const shot = (name) => page.screenshot({ path: `${OUT}${name}.png` });
const step = async (name, fn) => {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failures.push(`${name}: ${String(e).split('\n')[0]}`);
    console.log(`FAIL ${name}`);
  }
};

await step('login', async () => {
  await page.goto(BASE);
  await page.waitForTimeout(800);
  await page.fill('input[type="text"], input[autocomplete="username"]', SEED_USER);
  await page.fill('input[type="password"]', SEED_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForTimeout(2500);
  try { await page.click('button:has-text("スキップ")', { timeout: 2000 }); } catch { /* ツアーなし */ }
  await shot('01-gakushu');
});

await step('calendar-open', async () => {
  await page.locator('.learning-cal-toggle').scrollIntoViewIfNeeded();
  await page.click('.learning-cal-toggle');
  await page.waitForTimeout(400);
  await shot('02-calendar-open');
  await page.click('.learning-cal-toggle');
});

const nav = (label) => page.click(`.bottom-nav-item:has-text("${label}")`);

await step('channels', async () => {
  await nav('チャンネル');
  await page.waitForTimeout(1000);
  await shot('03-channels');
});

await step('shiori', async () => {
  await nav('栞');
  await page.waitForTimeout(1000);
  await shot('04-shiori');
  await page.click('.notes-group-head', { timeout: 3000 });
  await page.waitForTimeout(400);
  await shot('05-shiori-group-open');
  await page.click('.notes-filter-chip:has-text("実践")');
  await page.waitForTimeout(500);
  await shot('06-shiori-jissen');
});

await step('ai-modal', async () => {
  await nav('学習');
  await page.waitForTimeout(800);
  // AI学習はカードの「…」メニュー内
  await page.locator('.video-menu-btn').first().click({ timeout: 4000 });
  await page.waitForTimeout(300);
  await page.locator('[role="menuitem"]:has-text("AI学習")').first().click({ timeout: 4000 });
  await page.waitForTimeout(800);
  await shot('07-ai-modal');
  await page.click('.ai-study-tab:has-text("試す")');
  await page.waitForTimeout(400);
  await shot('08-ai-tamesu');
  await page.click('.ai-ask-bar');
  await page.waitForTimeout(600);
  await shot('09-ai-ask-drawer');
});

await browser.close();

console.log(`\nscreenshots: ${OUT}`);
if (consoleErrors.length > 0) {
  console.log(`console errors (${consoleErrors.length}):`);
  consoleErrors.slice(0, 10).forEach(e => console.log('  -', e));
}
if (httpErrors.length > 0) {
  console.log(`http errors (${httpErrors.length}):`);
  httpErrors.slice(0, 10).forEach(e => console.log('  -', e));
}
if (failures.length > 0) {
  console.log(`failed steps (${failures.length}):`);
  failures.forEach(f => console.log('  -', f));
}
if (consoleErrors.length > 0 || httpErrors.length > 0 || failures.length > 0) {
  process.exit(1);
}
console.log('PASS: 全導線OK・コンソール/HTTPエラーなし');
