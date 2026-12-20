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

const securityFiles = [
  '/server/src/routes/auth.ts',
  '/server/src/routes/videos.ts',
  '/server/src/routes/playlists.ts',
  '/server/src/routes/youtube.ts',
  '/server/src/middleware/auth.ts'
];

if (securityFiles.some((item) => normalized.endsWith(item))) {
  reminders.push('Security-sensitive file: keep JWT protection, ownership scoping, input validation, and public/private route boundaries intact.');
}

if (normalized.endsWith('/readme.md')) {
  reminders.push('Documentation file: keep behavior, env vars, and API descriptions aligned with the implementation.');
}

if (
  normalized.endsWith('/client/src/app.css') ||
  normalized.endsWith('.css') ||
  normalized.includes('/client/src/components/')
) {
  reminders.push('UI reminder: prefer the simplest usable layout, avoid adding visual complexity before improving clarity and flow.');
}

if (reminders.length > 0) {
  process.stdout.write(JSON.stringify({
    suppressOutput: true,
    additionalContext: reminders.join('\n')
  }));
}
