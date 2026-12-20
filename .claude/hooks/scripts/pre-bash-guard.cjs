const fs = require('fs');
const { execSync } = require('child_process');

function readInput() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function deny(reason) {
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason
    }
  }));
}

function getStagedFiles() {
  // 削除ステージ（D）は除外する。追跡解除やクリーンアップは安全な操作のため。
  try {
    return execSync('git diff --cached --name-status', { encoding: 'utf8' })
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((line) => !line.startsWith('D'))
      .map((line) => line.replace(/^[A-Z]\s+/, ''))
      .map((item) => item.replace(/\\/g, '/').toLowerCase());
  } catch {
    return [];
  }
}

const input = readInput();
const command = String(input.tool_input && input.tool_input.command || '');
const normalized = command.toLowerCase();

if (
  normalized.includes('git reset --hard') ||
  normalized.includes('git push --force') ||
  normalized.includes('git push -f')
) {
  deny('Dangerous git command blocked. Avoid force-push and hard reset in this project.');
  process.exit(0);
}

if (!normalized.includes('git add') && !normalized.includes('git commit') && !normalized.includes('git push')) {
  process.exit(0);
}

const forbidden = [
  '.env',
  '.claude/settings.local.json',
  'videos.db',
  'videos.db-shm',
  'videos.db-wal'
];

const staged = getStagedFiles();
const forbiddenMatches = staged.filter((file) =>
  forbidden.includes(file) ||
  file.startsWith('server/dist/') ||
  file.startsWith('client/dist/')
);

if (forbiddenMatches.length > 0) {
  deny(`Commit/push blocked because staged files look unsafe or generated: ${forbiddenMatches.join(', ')}`);
  process.exit(0);
}

if (normalized.includes('git add')) {
  const directUnsafeTargets = ['.env', 'videos.db', '.claude/settings.local.json', 'server/dist', 'client/dist'];
  const matched = directUnsafeTargets.find((item) => normalized.includes(item));
  if (matched) {
    deny(`Staging blocked for unsafe or generated path: ${matched}`);
  }
}
