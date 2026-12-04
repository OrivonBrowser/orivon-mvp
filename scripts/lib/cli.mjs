// Scaffolding the check:* guards and the build, CI, QA and agent scripts share: whether a module is the entry
// point, repository-relative paths, git, and spawning a command from PATH (docs/development/code-guidelines.md Rule 3).

import { execFileSync, spawnSync } from 'node:child_process'
import { relative, sep } from 'node:path'

/**
 * True when this module was the process's entry point (`node script.mjs`),
 * false when it was only imported -- by its own test, or by another script.
 * Guards the side-effecting `if (isInvokedDirectly(...)) { ...process.exit }`
 * block every check:* script ends with, so importing one for its exported
 * function does not also run its CLI reporting and exit code.
 */
export function isInvokedDirectly (moduleUrl) {
  return process.argv[1] !== undefined &&
    moduleUrl === new URL(`file://${process.argv[1]}`).href
}

/**
 * A path relative to `root`, with forward slashes on every platform.
 * `node:path`'s `relative` uses the platform separator, and a report or an
 * error message naming a backslash path on Windows would be the one place
 * these guard scripts' output stopped being platform-neutral.
 */
export function relativeToRoot (root, full) {
  return relative(root, full).split(sep).join('/')
}

/** Room for the longest answer a caller reads: the file list or the blob ids of a whole checkout. */
const GIT_MAX_OUTPUT = 1024 * 1024 * 1024

/**
 * What `git <args>` writes on stdout, untrimmed. Throws when git fails, with git's exit code as `status` and its
 * stderr on the error: stderr is piped, so a failure a caller expects leaves no fatal line on the console.
 * @param {string[]} args
 * @param {{ cwd?: string, input?: string }} [options] `cwd` is this process's directory when absent; `input` is stdin.
 * @returns {string}
 */
export function git (args, { cwd, input } = {}) {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    maxBuffer: GIT_MAX_OUTPUT,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe']
  })
}

/**
 * The text of `path` at `ref`, or undefined when git cannot show it: no such file there, or no such ref.
 * @param {string} ref
 * @param {string} path Root-relative, forward-slashed.
 * @param {{ cwd?: string }} [options]
 * @returns {string | undefined}
 */
export function gitShow (ref, path, options) {
  try {
    return git(['show', `${ref}:${path}`], options)
  } catch {
    return undefined
  }
}

/**
 * The commit where `head` left `base`. Throws when the two share none, or one of them names no commit.
 * @param {string} base
 * @param {string} [head]
 * @param {{ cwd?: string }} [options]
 * @returns {string}
 */
export function mergeBaseOf (base, head = 'HEAD', options) {
  return git(['merge-base', base, head], options).trim()
}

/**
 * Every path git tracks under `root`, forward-slashed and root-relative.
 *
 * Tracked files are the right scope for a guard whose subject is what reaches
 * GitHub or a reviewer: untracked scratch files and gitignored build output
 * cannot, and scanning them produces false alarms that get the guard switched
 * off.
 *
 * THROWS when `root` is not a git working tree, or `git` itself fails: a
 * swallowed failure would be an empty list, which a caller cannot tell from
 * "nothing is tracked" and reads as a clean scan.
 */
export function trackedFiles (root) {
  return git(['ls-files', '-z'], { cwd: root }).split('\0').filter(Boolean)
}

/** An argument cmd.exe passes through unchanged, so it needs no quotes. */
const CMD_PLAIN = /^[\w./\\:=@,+-]+$/

/**
 * How to spawn `command` from PATH with `args`, decided without spawning.
 *
 * On Windows, npm's shims (`npx`, `electron-vite`) are `.cmd` files, and
 * Node refuses to spawn a `.cmd` without a shell: the spawn fails with
 * EINVAL. So there the command runs through cmd.exe, as one quoted string
 * rather than a command plus an args array, which Node deprecates together
 * with `shell` (DEP0190). Elsewhere it is spawned directly, with no shell.
 * @param {string} command
 * @param {string[]} args
 * @param {string} [platform]
 * @returns {{ file: string, args: string[], shell: boolean }}
 */
export function commandLine (command, args, platform = process.platform) {
  if (platform !== 'win32') return { file: command, args, shell: false }
  const quoted = [command, ...args].map((arg) => CMD_PLAIN.test(arg) ? arg : `"${arg.replaceAll('"', '""')}"`)
  return { file: quoted.join(' '), args: [], shell: true }
}

/**
 * `spawnSync` for a command on PATH, through `commandLine`, with stdio
 * inherited. A failure to start the command at all is printed, so a launch
 * script never exits 1 with nothing on screen.
 * @param {string} command
 * @param {string[]} args
 * @param {import('node:child_process').SpawnSyncOptions} [options]
 */
export function spawnCommandSync (command, args, options = {}) {
  const line = commandLine(command, args)
  const result = spawnSync(line.file, line.args, { stdio: 'inherit', ...options, shell: line.shell })
  if (result.error !== undefined) console.error(`failed to launch ${command}:`, result.error)
  return result
}
