const fs = require('fs');

function readInput() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function normalize(filePath) {
  return String(filePath || '').replace(/\\/g, '/').toLowerCase();
}

const input = readInput();
const filePath = input.tool_input && input.tool_input.file_path;
const normalized = normalize(filePath);
const reminders = [];

if (normalized.includes('/server/src/')) {
  reminders.push('Server file edited: consider `cd server && npm run lint`, and run `npm run test` if auth, route, or validation behavior changed.');
}

if (normalized.includes('/client/src/')) {
  reminders.push('Client file edited: consider `cd client && npm run lint`, and re-check UI for simplicity before adding more controls or styling.');
}

if (
  normalized.includes('/server/src/routes/') ||
  normalized.endsWith('/server/src/index.ts') ||
  normalized.endsWith('/client/src/api.ts')
) {
  reminders.push('Behavior may be documented in README. Confirm API auth, env vars, and user-visible flows still match `README.md`.');
}

if (reminders.length > 0) {
  process.stdout.write(JSON.stringify({
    suppressOutput: true,
    additionalContext: reminders.join('\n')
  }));
}
