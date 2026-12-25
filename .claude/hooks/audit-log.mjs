// Claude Code hook: appends every event it receives to a local JSONL audit log.
// It only observes, so it must never block work: every path ends in exit code 0.
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// CLAUDE_AUDIT_LOG overrides the log path with an absolute path, e.g. so tests use a temp file.
const logPath =
  process.env.CLAUDE_AUDIT_LOG ||
  join(repoRoot, '.claude', 'audit', 'audit.jsonl');

function fail(error) {
  process.stderr.write(
    `audit-log: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(0);
}

process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);

function toRecord(raw) {
  const ts = new Date().toISOString();
  try {
    return { ts, payload: JSON.parse(raw) };
  } catch {
    return { ts, malformed: true, raw };
  }
}

try {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');

  if (raw.trim() !== '') {
    mkdirSync(dirname(logPath), { recursive: true });
    // One append per event: the file is opened with O_APPEND, so concurrent hooks
    // each write their line at the current end of the file.
    appendFileSync(logPath, JSON.stringify(toRecord(raw)) + '\n');
  }
} catch (error) {
  fail(error);
}

process.exit(0);
