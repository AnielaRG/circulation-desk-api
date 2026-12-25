import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const scriptPath = join(import.meta.dirname, 'audit-log.mjs');

const payload = {
  session_id: 'session-1',
  transcript_path: '/tmp/transcript.jsonl',
  cwd: '/repo',
  hook_event_name: 'PreToolUse',
  tool_name: 'Bash',
  tool_input: { command: 'git status', nested: { list: [1, 'two', null] } },
  tool_use_id: 'toolu_1',
  agent_id: 'agent-1',
  agent_type: 'implementer',
};

let dir: string;
let logPath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'audit-'));
  logPath = join(dir, 'audit.jsonl');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// The timeout keeps a hanging script from blocking the worker, where Vitest's own
// timeout cannot fire.
function spawnHook(script: string, input: string, env: NodeJS.ProcessEnv) {
  const result = spawnSync(process.execPath, [script], {
    input,
    env,
    encoding: 'utf8',
    timeout: 5000,
  });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`hook was killed by ${result.signal}`);
  return result;
}

function runHook(input: string, log = logPath) {
  return spawnHook(scriptPath, input, {
    ...process.env,
    CLAUDE_AUDIT_LOG: log,
  });
}

function readRecords(log = logPath) {
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line));
}

describe('audit-log hook', () => {
  it('appends a record for a valid payload', () => {
    runHook(JSON.stringify(payload));

    expect(readRecords()).toHaveLength(1);
  });

  it('stores the parsed payload under payload', () => {
    runHook(JSON.stringify(payload));

    expect(readRecords()[0].payload).toEqual(payload);
  });

  it('adds an ISO timestamp to each record', () => {
    runHook(JSON.stringify(payload));

    const { ts } = readRecords()[0];
    expect(new Date(ts).toISOString()).toBe(ts);
  });

  it('records malformed JSON as raw text without failing', () => {
    const result = runHook('{"tool_name": ');

    expect(result.status).toBe(0);
    expect(readRecords()[0]).toMatchObject({
      malformed: true,
      raw: '{"tool_name": ',
    });
  });

  it('writes nothing for empty stdin', () => {
    const result = runHook('');

    expect(result.status).toBe(0);
    expect(existsSync(logPath)).toBe(false);
  });

  it('exits 0 when the log location is unwritable', () => {
    const blocker = join(dir, 'file');
    writeFileSync(blocker, '');

    const result = runHook(
      JSON.stringify(payload),
      join(blocker, 'audit.jsonl'),
    );

    expect(result.status).toBe(0);
    expect(result.stderr).toContain('audit-log:');
  });

  it.each([
    ['valid', JSON.stringify(payload)],
    ['malformed', 'not json'],
    ['empty', ''],
  ])('exits 0 for %s input', (_label, input) => {
    expect(runHook(input).status).toBe(0);
  });

  it('creates the log directory when it does not exist', () => {
    const nestedLog = join(dir, 'a', 'b', 'audit.jsonl');

    runHook(JSON.stringify(payload), nestedLog);

    expect(readRecords(nestedLog)).toHaveLength(1);
  });

  it('writes one line per invocation across multiple appends', () => {
    for (let i = 0; i < 5; i++) {
      runHook(JSON.stringify({ ...payload, tool_use_id: `toolu_${i}` }));
    }

    const records = readRecords();
    expect(records.map((record) => record.payload.tool_use_id)).toEqual([
      'toolu_0',
      'toolu_1',
      'toolu_2',
      'toolu_3',
      'toolu_4',
    ]);
  });

  it('writes to .claude/audit/audit.jsonl under the repo root by default', () => {
    const hooksDir = join(dir, '.claude', 'hooks');
    mkdirSync(hooksDir, { recursive: true });
    const copiedScript = join(hooksDir, 'audit-log.mjs');
    copyFileSync(scriptPath, copiedScript);
    const env = { ...process.env };
    delete env.CLAUDE_AUDIT_LOG;

    spawnHook(copiedScript, JSON.stringify(payload), env);

    expect(
      readRecords(join(dir, '.claude', 'audit', 'audit.jsonl')),
    ).toHaveLength(1);
  });
});
