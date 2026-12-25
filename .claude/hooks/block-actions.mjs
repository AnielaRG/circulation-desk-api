// Claude Code PreToolUse hook: denies actions reserved for the maintainer.
//
// Copied from the circulation-desk web app. Changes in this copy: migrations and entity files
// ask instead of src/app/, and the lockfile is npm's.
//
// It guards against accidental actions by a cooperating agent, not against a determined
// bypass: everything under "Not seen" below is a way through.
//
// Bash commands are split into simple commands (on ; && || | & newlines and parentheses,
// inside $( ), backticks, <( ), bash -c / sh -c strings, env -S, eval and find -exec) and
// each one is checked. Syntax the parser does not follow is denied rather than guessed at:
// $'…', ${…} holding a substitution or quote, $((…)) holding a substitution, ((…)),
// function definitions, a -c, -S or eval argument built by substitution, and a shell with
// neither -c nor a script file. Edit, Write and NotebookEdit are checked by the path they
// write to; paths are compared ignoring case.
//
// Fail closed: a deny or ask is printed as JSON with exit code 0; any error exits 2, which
// Claude Code treats as "block the tool call and show stderr to the model". Failures before
// this file can handle them (a syntax error exits 1, missing node exits 127) are mapped to
// exit 2 by `|| exit 2` in the settings command. A hook timeout is not an exit code, so a
// call whose hook times out still goes through.
//
// Not seen — the hook allows these:
// - package scripts and tools that write files: npm run <script>, npx, npm exec, make,
//   prettier --write, oxlint --fix (formatters are allowed on purpose)
// - code run by an interpreter: node -e, python -c, ruby -e, awk, sed's w command, script
//   files, source, and shells other than bash, sh, zsh and dash
// - aliases and functions defined before the call (the Bash tool loads the user's profile),
//   git aliases and config overrides (git -c alias.ci=commit ci, -c clean.requireForce=false),
//   and commands built from variables ($g push, bash -c "$x", eval "$x")
// - runners the hook does not unwrap: caffeinate, stdbuf, script, coproc, and xargs long
//   options with a separate value (xargs --max-args 1 git push)
// - other file-changing commands: cp, mv, touch, ln, mkdir, install, dd of=, patch,
//   git apply, curl -o, wget -O, tar -x, unzip, find -fprint/-fprintf/-fls
//   (plain rm, cp, mv and touch are allowed on purpose)
// - other ways to commit, discard or publish: git commit-tree with update-ref,
//   git checkout <file> without --, git checkout -f, git switch --discard-changes,
//   git stash drop/clear, gh api, gh pr create with options before pr
// - other ways to delete volumes: docker volume rm, docker options before compose
//   (docker --context x compose down -v)
// - redirections after cd ..: targets resolve against the session cwd
// - symlinks into src/database/migrations/, .claude/ or the project
// - schema changes that never touch a file, such as SQL sent through psql or docker compose exec
// - MCP tools and any tool other than Bash, Edit, Write and NotebookEdit
//
// False denies — ordinary commands the hook blocks:
// - [[ a > b ]], read as a redirection, and case … ) patterns, read as unbalanced parentheses
// - cd /tmp && echo > x, because the target resolves against the session cwd
// - ${…} holding quotes, such as "${X:-'a b'}", and $'…' such as $'it\'s'
// - (( n > 0 )) and other arithmetic commands
// - a shell with no -c and no file even when it only gets arguments, as in ls *.sh | xargs bash
import { writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

process.exitCode = 2;

function failClosed(error) {
  try {
    writeSync(
      2,
      `block-actions: ${error instanceof Error ? error.message : String(error)}\n`,
    );
  } finally {
    process.exit(2);
  }
}

process.on('uncaughtException', failClosed);
process.on('unhandledRejection', failClosed);

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const PREFIX = 'Blocked by .claude/hooks/block-actions.mjs: ';
const EDIT_ONLY = 'Change files only with Edit and Write.';
const RECURSIVE_DELETE =
  'recursive deletes are reserved for the maintainer. Name the files and ask.';
const DISCARDS =
  'discards uncommitted changes and is reserved for the maintainer.';

const GIT_DENIED = {
  commit:
    'committing is reserved for the maintainer. Leave the change in the working tree for review.',
  push: 'pushing is reserved for the maintainer.',
  pull: 'git pull merges or rebases, which is reserved for the maintainer.',
  restore: `git restore ${DISCARDS}`,
};
const GIT_REWRITES = new Set([
  'merge',
  'rebase',
  'cherry-pick',
  'revert',
  'am',
]);
const GIT_VALUE_OPTIONS = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--config-env',
  '--attr-source',
]);

// Changing dependencies asks. A plain install, with no package named, only restores them.
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn']);
const INSTALLS = new Set(['install', 'i', 'in', 'ci']);
const DEPENDENCY_CHANGES = new Set([
  'add',
  'remove',
  'rm',
  'r',
  'uninstall',
  'un',
  'unlink',
  'update',
  'up',
  'upgrade',
]);
const PACKAGE_VALUE_OPTIONS = new Set([
  '-C',
  '--dir',
  '--prefix',
  '-F',
  '--filter',
  '--workspace',
  '--registry',
]);

const WRAPPERS = {
  builtin: {},
  command: {},
  exec: { valueOptions: ['-a'] },
  nohup: {},
  time: {},
  env: { valueOptions: ['-u', '-C', '--unset', '--chdir'] },
  nice: { valueOptions: ['-n', '--adjustment'] },
  timeout: {
    valueOptions: ['-s', '-k', '--signal', '--kill-after'],
    positional: 1,
  },
  sudo: {
    valueOptions: ['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-U'],
  },
  xargs: { valueOptions: ['-I', '-L', '-n', '-P', '-s', '-E', '-d', '-a'] },
};
const RESERVED_WORDS = new Set([
  '!',
  '{',
  '}',
  'if',
  'then',
  'else',
  'elif',
  'do',
  'while',
  'until',
]);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash']);
// The stand-in word for a command substitution, whose output the hook cannot know.
const SUBSTITUTION = '$(…)';
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const REDIRECT_OPERATORS = [
  '&>>',
  '&>',
  '>>',
  '>|',
  '>&',
  '<<<',
  '<<-',
  '<<',
  '<>',
  '<&',
  '>',
  '<',
];
const WRITE_OPERATORS = new Set(['&>>', '&>', '>>', '>|', '>&', '<>', '>']);

const deny = (reason) => ({ decision: 'deny', reason });
const ask = (reason) => ({ decision: 'ask', reason });

class ParseError extends Error {}

// Ignores case, as the default macOS file system does.
function isInside(path, dir) {
  const [lowerPath, lowerDir] = [path.toLowerCase(), dir.toLowerCase()];
  return lowerPath === lowerDir || lowerPath.startsWith(lowerDir + sep);
}

function writesIntoProject(target, base) {
  if (/[$`]/.test(target)) return true;
  const expanded =
    target === '~' || target.startsWith('~/')
      ? homedir() + target.slice(1)
      : target;
  return isInside(resolve(base, expanded), repoRoot);
}

// True if a short-option word like -rf or -pi.bak sets one of `letters`; stops at an option
// that takes a value, so -Mstrict or -efoo do not count.
function hasShortFlag(word, letters, valueLetters = '') {
  if (!/^-[^-]/.test(word)) return false;
  for (const char of word.slice(1)) {
    if (letters.includes(char)) return true;
    if (valueLetters.includes(char) || !/[a-zA-Z]/.test(char)) return false;
  }
  return false;
}

// A small shell lexer: returns the simple commands in `src` as { words, redirects }, including
// those nested in substitutions. Words are unquoted; expansions keep a `$` so they stay visible.
function parseCommand(src) {
  const state = { src, i: 0 };
  const out = [];
  parseList(state, null, out);
  return out;
}

function parseList(state, closer, out) {
  const { src } = state;
  let words = [];
  let redirects = [];
  let word = null;
  let redirect = null;
  let heredocs = [];
  let depth = 0;

  const append = (text) => {
    word = (word ?? '') + text;
  };
  const endWord = () => {
    if (word === null) return;
    if (redirect === '<<' || redirect === '<<-') {
      heredocs.push({ delimiter: word, stripTabs: redirect === '<<-' });
    } else if (redirect) {
      redirects.push({ operator: redirect, target: word });
    } else {
      words.push(word);
    }
    word = null;
    redirect = null;
  };
  const endCommand = () => {
    endWord();
    if (redirect) throw new ParseError('redirection without a target');
    if (words.length > 0 || redirects.length > 0)
      out.push({ words, redirects });
    words = [];
    redirects = [];
  };

  while (state.i < src.length) {
    const char = src[state.i];
    const next = src[state.i + 1];

    if (char === ' ' || char === '\t') {
      endWord();
      state.i++;
    } else if (char === '\n') {
      endCommand();
      state.i++;
      skipHeredocBodies(state, heredocs);
      heredocs = [];
    } else if (char === '#' && word === null) {
      const end = src.indexOf('\n', state.i);
      state.i = end === -1 ? src.length : end;
    } else if (char === '\\') {
      if (next === undefined) throw new ParseError('trailing backslash');
      if (next !== '\n') append(next);
      state.i += 2;
    } else if (char === "'") {
      const end = src.indexOf("'", state.i + 1);
      if (end === -1) throw new ParseError('unterminated single quote');
      append(src.slice(state.i + 1, end));
      state.i = end + 1;
    } else if (char === '"') {
      append(readDoubleQuoted(state, out));
    } else if (char === '`') {
      append(readBackticks(state, out));
    } else if (char === '$') {
      if (next === "'") throw new ParseError("$'…' quoting");
      append(readDollar(state, out));
    } else if (
      (char === '<' || char === '>') &&
      next === '(' &&
      word === null
    ) {
      state.i += 2;
      parseList(state, ')', out);
      append(SUBSTITUTION);
    } else if (char === '<' || char === '>' || (char === '&' && next === '>')) {
      // A word of digits right before the operator is a file descriptor, as in 2>.
      if (word !== null && /^\d+$/.test(word) && char !== '&') word = null;
      else endWord();
      if (redirect) throw new ParseError('redirection without a target');
      redirect = REDIRECT_OPERATORS.find((operator) =>
        src.startsWith(operator, state.i),
      );
      state.i += redirect.length;
    } else if (char === ';' || char === '|' || char === '&') {
      endCommand();
      state.i += next === char || (char === '|' && next === '&') ? 2 : 1;
    } else if (char === '(') {
      if (next === '(') throw new ParseError('((…)) arithmetic');
      // name() or name (): a function definition. word=() is an empty array, so allowed.
      if (/^\(\s*\)/.test(src.slice(state.i)) && !word?.endsWith('=')) {
        throw new ParseError('a function definition');
      }
      endCommand();
      depth++;
      state.i++;
    } else if (char === ')') {
      endCommand();
      state.i++;
      if (depth > 0) depth--;
      else if (closer === ')') return;
      else throw new ParseError('unbalanced )');
    } else {
      append(char);
      state.i++;
    }
  }

  if (closer) throw new ParseError('unterminated substitution');
  if (depth > 0) throw new ParseError('unbalanced (');
  endCommand();
}

function skipHeredocBodies(state, heredocs) {
  const { src } = state;
  for (const { delimiter, stripTabs } of heredocs) {
    while (state.i < src.length) {
      const newline = src.indexOf('\n', state.i);
      const end = newline === -1 ? src.length : newline;
      const line = src.slice(state.i, end);
      state.i = end + 1;
      if ((stripTabs ? line.replace(/^\t+/, '') : line) === delimiter) break;
    }
  }
}

function readDoubleQuoted(state, out) {
  const { src } = state;
  let text = '';
  state.i++;
  for (;;) {
    const char = src[state.i];
    const next = src[state.i + 1];
    if (char === undefined) throw new ParseError('unterminated double quote');
    if (char === '"') {
      state.i++;
      return text;
    }
    if (char === '\\' && next !== undefined && '$`"\\\n'.includes(next)) {
      if (next !== '\n') text += next;
      state.i += 2;
    } else if (char === '`') {
      text += readBackticks(state, out);
    } else if (char === '$') {
      text += readDollar(state, out);
    } else {
      text += char;
      state.i++;
    }
  }
}

function readBackticks(state, out) {
  const { src } = state;
  let end = state.i + 1;
  while (src[end] !== '`') {
    if (end >= src.length) throw new ParseError('unterminated backtick');
    end += src[end] === '\\' ? 2 : 1;
  }
  const inner = src.slice(state.i + 1, end).replace(/\\([`$\\])/g, '$1');
  out.push(...parseCommand(inner));
  state.i = end + 1;
  return SUBSTITUTION;
}

// The bodies of $((…)) and ${…} are skipped, not parsed, so a body that could run a command
// or hide the closing brace is denied.
function readDollar(state, out) {
  const { src } = state;
  if (src.startsWith('$((', state.i)) {
    let parens = 0;
    for (let end = state.i + 1; end < src.length; end++) {
      if (src[end] === '(') parens++;
      if (src[end] === ')' && --parens === 0) {
        if (/\$[({]|`/.test(src.slice(state.i + 3, end))) {
          throw new ParseError('$((…)) holding a substitution');
        }
        state.i = end + 1;
        return '$((…))';
      }
    }
    throw new ParseError('unterminated arithmetic');
  }
  if (src[state.i + 1] === '(') {
    state.i += 2;
    parseList(state, ')', out);
    return SUBSTITUTION;
  }
  if (src[state.i + 1] === '{') {
    const end = src.indexOf('}', state.i);
    if (end === -1) throw new ParseError('unterminated ${');
    if (/\$[({]|[`'"]/.test(src.slice(state.i + 2, end))) {
      throw new ParseError('${…} holding a substitution or quote');
    }
    state.i = end + 1;
    return '${…}';
  }
  state.i++;
  return '$';
}

// Strips assignments, reserved words and wrappers such as env or xargs from the front.
function unwrap(words) {
  let i = 0;
  while (i < words.length) {
    const word = words[i];
    if (RESERVED_WORDS.has(word) || ASSIGNMENT.test(word)) {
      i++;
      continue;
    }
    const wrapper = WRAPPERS[basename(word)];
    if (!wrapper) return words.slice(i);
    i++;
    while (i < words.length && words[i].startsWith('-')) {
      // env -S splits its value into a command, so it is checked like eval.
      const split =
        wrapper === WRAPPERS.env &&
        /^(-S|--split-string=?)(.*)$/s.exec(words[i]);
      if (split) {
        const inline = split[2] !== '' || split[1].endsWith('=');
        const value = inline ? split[2] : (words[i + 1] ?? '');
        return ['eval', value, ...words.slice(i + (inline ? 1 : 2))];
      }
      if (wrapper.valueOptions?.includes(words[i])) i++;
      i++;
    }
    i += wrapper.positional ?? 0;
  }
  return [];
}

// What a shell runs, from its arguments: { command } with -c, { file } for a script file,
// or {} when it reads its script from stdin. Options taking a value (-o, -O, a cluster
// ending in o such as -euo, --rcfile, --init-file) skip that value.
function shellScript(args) {
  let commandMode = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--' || arg === '-' || !/^[-+]/.test(arg)) {
      const operand = arg === '--' ? args[i + 1] : arg;
      if (operand === undefined) return {};
      return commandMode ? { command: operand } : { file: operand };
    }
    if (hasShortFlag(arg, 's')) return {};
    if (hasShortFlag(arg, 'c')) commandMode = true;
    if (
      /^[-+][a-zA-Z]*[oO]$/.test(arg) ||
      arg === '--rcfile' ||
      arg === '--init-file'
    )
      i++;
  }
  return {};
}

// The commands that find runs itself: the words after -exec and its variants, up to ; or {} +.
function findExecCommands(args) {
  const commands = [];
  for (let i = 0; i < args.length; i++) {
    if (!FIND_EXEC.has(args[i])) continue;
    const words = [];
    for (i++; i < args.length; i++) {
      if (args[i] === ';' || (args[i] === '+' && args[i - 1] === '{}')) break;
      words.push(args[i]);
    }
    commands.push(words);
  }
  return commands;
}

function checkCommand(command, base) {
  for (const simple of parseCommand(command)) {
    const decision = checkSimpleCommand(simple, base);
    if (decision) return decision;
  }
  return null;
}

// Checks a script passed as a string (bash -c, eval, env -S). One built by command
// substitution cannot be read, so it is denied.
function checkScript(script, base) {
  if (script.includes(SUBSTITUTION)) {
    throw new ParseError('a -c, -S or eval argument built from a substitution');
  }
  return checkCommand(script, base);
}

function checkSimpleCommand({ words, redirects }, base) {
  for (const { operator, target } of redirects) {
    if (!WRITE_OPERATORS.has(operator)) continue;
    if (operator === '>&' && /^(\d+|-)$/.test(target)) continue;
    if (writesIntoProject(target, base)) {
      return deny(
        `redirection into ${target} modifies a file. Change files only with Edit and Write; use /dev/null to discard output.`,
      );
    }
  }

  const [first, ...args] = unwrap(words);
  if (first === undefined) return null;
  if (first === 'function') throw new ParseError('a function definition');
  const name = basename(first);

  if (SHELLS.has(name)) {
    if (args.includes('--version') || args.includes('--help')) return null;
    const { command, file } = shellScript(args);
    if (command !== undefined) return checkScript(command, base);
    // A script file is allowed unless it is stdin in disguise or the output of <(…).
    const fromStdin =
      file === undefined ||
      /^(-|\/dev\/stdin|\/dev\/fd\/.*)$/.test(file) ||
      file.includes(SUBSTITUTION);
    return fromStdin
      ? deny('run shell scripts through the Bash tool directly, not via stdin')
      : null;
  }

  if (PACKAGE_MANAGERS.has(name)) return checkPackages(name, args);

  switch (name) {
    case 'eval':
      return checkScript(args.join(' '), base);
    case 'git':
      return checkGit(args);
    case 'gh':
      return args[0] === 'pr' && ['create', 'new', 'merge'].includes(args[1])
        ? deny(
            'opening and merging pull requests is reserved for the maintainer.',
          )
        : null;
    case 'rm':
      return args.some(
        (arg) => arg.startsWith('--r') || hasShortFlag(arg, 'rR'),
      )
        ? deny(RECURSIVE_DELETE)
        : null;
    case 'find':
      if (args.includes('-delete')) return deny(RECURSIVE_DELETE);
      for (const exec of findExecCommands(args)) {
        const decision = checkSimpleCommand(
          { words: exec, redirects: [] },
          base,
        );
        if (decision) return decision;
      }
      return null;
    case 'docker':
      return args[0] === 'compose' ? checkComposeDown(args.slice(1)) : null;
    case 'docker-compose':
      return checkComposeDown(args);
    case 'sed':
      // -I is the in-place flag of macOS sed.
      return args.some(
        (arg) => arg.startsWith('--i') || hasShortFlag(arg, 'iI', 'efl'),
      )
        ? deny(`sed -i modifies files through the shell. ${EDIT_ONLY}`)
        : null;
    case 'perl':
      return args.some((arg) => hasShortFlag(arg, 'i', 'MmIeExdDCF'))
        ? deny(`perl -i modifies files through the shell. ${EDIT_ONLY}`)
        : null;
    case 'truncate':
      return deny(`truncate modifies files through the shell. ${EDIT_ONLY}`);
    case 'tee': {
      const target = args.find(
        (arg) => !arg.startsWith('-') && writesIntoProject(arg, base),
      );
      return target === undefined
        ? null
        : deny(`tee into ${target} modifies a file. ${EDIT_ONLY}`);
    }
    default:
      return null;
  }
}

function checkPackages(manager, args) {
  const operands = [];
  for (let i = 0; i < args.length; i++) {
    if (PACKAGE_VALUE_OPTIONS.has(args[i])) i++;
    else if (!args[i].startsWith('-')) operands.push(args[i]);
  }
  const [subcommand, ...packages] = operands;
  return DEPENDENCY_CHANGES.has(subcommand) ||
    (INSTALLS.has(subcommand) && packages.length > 0)
    ? ask(
        `${manager} ${subcommand} changes the project's dependencies, which needs the maintainer's approval.`,
      )
    : null;
}

function checkGit(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) {
    if (GIT_VALUE_OPTIONS.has(args[i])) i++;
    i++;
  }
  const subcommand = args[i];
  const rest = args.slice(i + 1);

  if (Object.hasOwn(GIT_DENIED, subcommand))
    return deny(GIT_DENIED[subcommand]);
  if (GIT_REWRITES.has(subcommand)) {
    return deny(
      `git ${subcommand} creates or rewrites commits, which is reserved for the maintainer.`,
    );
  }
  if (subcommand === 'checkout' && rest.includes('--')) {
    return deny(`git checkout -- <file> ${DISCARDS}`);
  }
  if (
    subcommand === 'clean' &&
    rest.some((arg) => arg === '--force' || hasShortFlag(arg, 'f', 'e'))
  ) {
    return deny(
      'git clean deletes untracked files and is reserved for the maintainer.',
    );
  }
  if (subcommand === 'reset' && rest.includes('--hard')) {
    return deny(
      'git reset --hard discards uncommitted work and is reserved for the maintainer.',
    );
  }
  return null;
}

function checkComposeDown(args) {
  const down = args.indexOf('down');
  if (down === -1) return null;
  const removesVolumes = args
    .slice(down + 1)
    .some((arg) => arg === '--volumes' || hasShortFlag(arg, 'v', 't'));
  return removesVolumes
    ? deny(
        'docker compose down -v deletes the database volumes and is reserved for the maintainer.',
      )
    : null;
}

function checkPath(filePath, base) {
  const path = resolve(base, filePath);
  // Lower case, so .ENV.local cannot get past on a case-insensitive file system.
  const name = basename(path).toLowerCase();
  const settingsLocal = join(repoRoot, '.claude', 'settings.local.json');
  if (
    name === '.env' ||
    name.startsWith('.env.') ||
    path.toLowerCase() === settingsLocal.toLowerCase()
  ) {
    return deny('secret files are edited only by the maintainer.');
  }
  if (
    path.toLowerCase() === join(repoRoot, 'package-lock.json').toLowerCase()
  ) {
    return deny(
      'package-lock.json is generated by npm. Never edit it by hand.',
    );
  }
  if (path.toLowerCase() === join(repoRoot, 'package.json').toLowerCase()) {
    return ask(
      "edits to package.json (dependencies, scripts) need the maintainer's approval.",
    );
  }
  if (
    isInside(path, join(repoRoot, 'src', 'database', 'migrations')) ||
    name.endsWith('.entity.ts')
  ) {
    return ask(
      "edits to migrations and entity files change the database schema, which needs the maintainer's approval.",
    );
  }
  if (isInside(path, join(repoRoot, '.claude'))) {
    return ask(
      "edits under .claude/ (agents, hooks, settings) need the maintainer's approval.",
    );
  }
  return null;
}

function decide({ tool_name: tool, tool_input: toolInput, cwd }) {
  const base = typeof cwd === 'string' ? cwd : repoRoot;
  if (tool === 'Edit' || tool === 'Write')
    return checkPath(toolInput.file_path, base);
  if (tool === 'NotebookEdit') return checkPath(toolInput.notebook_path, base);
  if (tool !== 'Bash') return null;
  if (typeof toolInput.command !== 'string')
    throw new TypeError('command is not a string');
  try {
    return checkCommand(toolInput.command, base);
  } catch (error) {
    if (!(error instanceof ParseError)) throw error;
    return deny(
      `this command could not be parsed safely (${error.message}). Split it into simpler commands.`,
    );
  }
}

try {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const result = decide(JSON.parse(Buffer.concat(chunks).toString('utf8')));

  if (result) {
    const output = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: result.decision,
        permissionDecisionReason: PREFIX + result.reason,
      },
    };
    writeSync(1, JSON.stringify(output) + '\n');
  }
  process.exit(0);
} catch (error) {
  failClosed(error);
}
