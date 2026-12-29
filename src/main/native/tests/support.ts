// A copy of this computer's shell, a native program, in a folder of its own, and the declaration and door a test runs it through.
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { statSync } from 'node:fs'
import type { NativeProgram } from '../../../contracts/index.js'
import type { FinderDeps } from '../find-program.js'
import { createNativeDoor } from '../native-door.js'
import type { NativeDoor } from '../native-door.js'

export const FILE = 'orivon-fixture-sh'

export interface Fixture {
  readonly dir: string
  readonly bin: string
  readonly workRoot: string
  readonly finder: FinderDeps
  remove (): void
}

export function fixture (env: NodeJS.ProcessEnv = {}): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-native-'))
  const bin = join(dir, FILE)
  copyFileSync('/bin/sh', bin)
  chmodSync(bin, 0o700)
  const finder: FinderDeps = {
    platform: process.platform,
    env: { PATH: '/usr/bin:/bin', ...env },
    home: userInfo().homedir,
    // A test run in a user namespace sees root's files as owned by an id that namespace does not map.
    rootUids: [0, statSync('/').uid]
  }
  return { dir, bin, workRoot: join(dir, 'work'), finder, remove: () => { rmSync(dir, { recursive: true, force: true }) } }
}

export const programIn = (dir: string, more: Partial<NativeProgram> = {}): NativeProgram => ({
  name: 'fixture',
  title: 'Fixture shell',
  file: FILE,
  places: [dir],
  commands: {
    echo: ['-c', 'cat'],
    show: ['-c', 'printf "%s\\n" "$1"; printf "%s|%s\\n" "$ORIVON_KEPT" "$ORIVON_DROPPED"', 'sh', 'a;b $(echo no) {word}'],
    where: ['-c', 'pwd; ls -A | wc -l'],
    tree: ['-c', 'sleep 300 & echo $!; wait'],
    leave: ['-c', 'sleep 300 >/dev/null 2>&1 & echo $!'],
    // It and its child ignore the polite signal, and neither minds that its input closes.
    deaf: ['-c', 'trap "" TERM; sleep 300 & echo $!; wait; sleep 300'],
    fail: ['-c', 'echo bad 1>&2; exit 3']
  },
  env: ['ORIVON_KEPT'],
  ...more
})

export interface Held {
  readonly door: NativeDoor
  readonly logs: string[]
  state: { programs: NativeProgram[], granted: string[], runs: boolean, /** Waited for before the grant is answered. */ grantWait?: Promise<void> }
}

export function doorOf (fx: Fixture, more: Partial<NativeProgram> = {}): Held {
  const state: Held['state'] = { programs: [programIn(fx.dir, more)], granted: ['fixture'], runs: true }
  const logs: string[] = []
  const door = createNativeDoor({
    label: 'test',
    programs: () => state.programs,
    granted: async () => {
      const { granted, grantWait } = state
      await grantWait
      return granted
    },
    runs: () => state.runs,
    finder: fx.finder,
    workRoot: fx.workRoot,
    log: (line) => { logs.push(line) }
  })
  return { door, logs, state }
}

/** Whether the process still runs. One that has ended and waits for its parent to collect it takes a signal 0 like a running one, so its state is read where the system says it. */
export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    return stat[stat.lastIndexOf(')') + 2] !== 'Z'
  } catch {
    return true // No /proc: the signal is all there is.
  }
}

export async function eventually (predicate: () => boolean, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return predicate()
}

/** Every line until the program is gone, and how it ended. */
export async function readAll (door: NativeDoor, id: string): Promise<{ lines: string[], code: number | null, errors: string }> {
  const lines: string[] = []
  for (;;) {
    const read = await door.read(id)
    if ('end' in read) return { lines, ...read.end }
    lines.push(...read.lines)
  }
}
