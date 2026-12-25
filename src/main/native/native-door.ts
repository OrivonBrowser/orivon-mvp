// What one integration host may do with the programs its declaration names: start one, read its lines, write to it, end it. Everything is checked
// here, in the browser's process: that the integration runs, that the declaration (read at each call) names the program and command, that the
// person granted `native.run` for it, that nothing the declaration says refuses it stands, and that the file passes the checks of `find-program.ts`.
// Every program started here ends with the door, and with a grant or a declaration that no longer covers it (`recheck`).
import { rmSync } from 'node:fs'
import { fail } from '../../broker/errors.js'
import type { NativeProgram, OrivonErrorCode } from '../../contracts/index.js'
import { childEnvironment } from './child-env.js'
import { readCommandLine } from './command-line.js'
import type { CommandLine } from './command-line.js'
import { findProgram } from './find-program.js'
import type { FinderDeps, ProgramRefusalCode } from './find-program.js'
import { MAX_RUNNING } from './limits.js'
import { connectionOf } from './native-connection.js'
import type { NativeConnectionHandle, NativeEnd, NativeRead } from './native-connection.js'
import { refusedHere } from './refuse-while.js'
import { noteRefused, noteStarted } from './report.js'
import { startProgram } from './start-program.js'
import { workFolderIn } from './work-folders.js'

export interface NativeDoorDeps {
  /** The integration this door is for, for the log only. */
  readonly label: string
  /** The programs its installed declaration names now; none when it names none or has no installed row. */
  readonly programs: () => readonly NativeProgram[]
  /** The program names the person's grant of `native.run` covers now. */
  readonly granted: () => Promise<readonly string[]>
  /** Whether the integration is on and may run here. */
  readonly runs: () => boolean
  readonly finder: FinderDeps
  /** The folder each program gets a private, empty one of to work in, removed once it is gone. */
  readonly workRoot: string
  readonly log: (line: string) => void
}

const REFUSAL_WORDS: Readonly<Record<ProgramRefusalCode, string>> = {
  'not-found': 'the program was not found on this computer',
  'not-native': 'the program on this computer is a script or a launcher, not the program itself',
  'not-runnable': 'the program on this computer cannot be started',
  'not-yours': 'the program, or a folder it is in, belongs to another user of this computer',
  'writable-by-others': 'the program can be changed by other users of this computer',
  'web-folder': 'the program is in a folder that websites can put files into',
  'refused-here': 'something on this computer refuses this program'
}

interface Open {
  readonly program: NativeProgram
  readonly connection: NativeConnectionHandle
}

export interface NativeDoor {
  connect: (payload: unknown) => Promise<{ readonly id: string }>
  read: (id: unknown) => Promise<NativeRead>
  send: (id: unknown, line: unknown) => Promise<void>
  close: (id: unknown) => Promise<void>
  /** Resolves when the program is gone, whether or not its lines are read. */
  wait: (id: unknown) => Promise<NativeEnd>
  /** Ends each program the grant, the declaration or the integration's state no longer allows. */
  recheck: () => Promise<void>
  /** Ends every program, each within `graceMs` of the polite signal (`KILL_GRACE_MS` when not given), and takes no other. */
  closeAll: (graceMs?: number) => Promise<void>
}

export function createNativeDoor (deps: NativeDoorDeps): NativeDoor {
  const open = new Map<string, Open>()
  let next = 0
  /** Starts that were let through and are not in `open` yet, so that several asked for at once are held to the bound together. */
  let starting = 0
  let shut = false
  /** The wait `closeAll` was given, for a program whose start it came in the middle of. */
  let shutGraceMs: number | undefined
  const same = (a: NativeProgram, b: NativeProgram): boolean => JSON.stringify(a) === JSON.stringify(b)

  /** The grant is waited for first, so what is asked beside it is as it stands when the answer is used: a door shut meanwhile allows nothing. */
  const allowed = async (program: NativeProgram): Promise<boolean> => {
    const granted = await deps.granted()
    return !shut && deps.runs() && deps.programs().some((each) => same(each, program)) && granted.includes(program.name)
  }

  const denied = (name: string): never => {
    noteRefused(name, 'denied')
    throw fail('denied', 'the integration holds no permission to run this program')
  }

  const refuse = (program: NativeProgram, code: ProgramRefusalCode, kind: OrivonErrorCode = 'unavailable'): never => {
    noteRefused(program.name, code)
    deps.log(`[native] ${deps.label}: ${program.name} was not started: ${code}`)
    throw fail(kind, REFUSAL_WORDS[code], undefined, code)
  }

  const running = (): number => [...open.values()].filter(({ connection }) => connection.running()).length

  /** The program of `line`, started, in a folder of its own that is removed once it is gone. */
  const launch = async (line: CommandLine): Promise<{ readonly connection: NativeConnectionHandle, readonly clean: () => void }> => {
    const { program } = line
    if (await refusedHere(program.refuseWhile ?? [], deps.finder)) refuse(program, 'refused-here')
    const found = findProgram(program.file, program.places ?? [], deps.finder)
    if (!found.ok) return refuse(program, found.code)
    // Asked again after the waits: a grant taken back meanwhile starts nothing.
    if (!await allowed(program)) denied(program.name)
    const dir = workFolderIn(deps.workRoot)
    const clean = (): void => { rmSync(dir, { recursive: true, force: true }) }
    try {
      const env = childEnvironment(deps.finder.env, deps.finder.platform, program.env)
      const child = startProgram(found.program.real, line.args, { env, cwd: dir })
      const connection = connectionOf(child)
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', () => { resolve() })
        child.once('error', reject)
      })
      return { connection, clean }
    } catch (error) {
      clean()
      deps.log(`[native] ${deps.label}: ${program.name} could not be started: ${String((error as NodeJS.ErrnoException).code ?? 'unknown')}`)
      return refuse(program, 'not-runnable')
    }
  }

  const start = async (line: CommandLine): Promise<{ readonly id: string }> => {
    const { program } = line
    if (!await allowed(program)) denied(program.name)
    if (running() + starting >= MAX_RUNNING) {
      noteRefused(program.name, 'limit')
      throw fail('limit', `this integration already runs ${String(MAX_RUNNING)} programs at once; end one first`)
    }
    const id = `native-${String(next += 1)}`
    starting += 1
    let launched: Awaited<ReturnType<typeof launch>>
    try {
      launched = await launch(line)
      open.set(id, { program, connection: launched.connection })
    } finally {
      starting -= 1
    }
    const { connection, clean } = launched
    const stopped = noteStarted(program.name)
    deps.log(`[native] ${deps.label}: ${program.name} started`)
    void connection.ended.then((end) => { // orivon:floating-ok -- ended never rejects
      stopped()
      clean()
      deps.log(`[native] ${deps.label}: ${program.name} ended (${end.code === null ? 'by Orivon' : `code ${String(end.code)}`})`)
    })
    // A door shut, or a grant taken back, while the program started ends it here.
    if (!await allowed(program)) {
      await connection.close(shutGraceMs)
      open.delete(id)
      denied(program.name)
    }
    return { id }
  }

  const held = (id: unknown): Open => {
    const found = typeof id === 'string' ? open.get(id) : undefined
    if (found === undefined) throw fail('closed', 'no such program is running')
    return found
  }

  return {
    connect: async (payload) => {
      const programs = deps.programs()
      if (!deps.runs() || programs.length === 0) throw fail('denied', 'this integration runs no program')
      return await start(readCommandLine(programs, payload))
    },
    read: async (id) => {
      const { connection } = held(id)
      const read = await connection.read()
      if ('end' in read) open.delete(id as string)
      return read
    },
    send: async (id, line) => { await held(id).connection.send(line) },
    wait: async (id) => await held(id).connection.ended,
    close: async (id) => {
      const found = typeof id === 'string' ? open.get(id) : undefined
      if (found === undefined) return
      await found.connection.close()
      open.delete(id as string)
    },
    recheck: async () => {
      for (const [, { program, connection }] of open) {
        if (connection.running() && !await allowed(program)) {
          deps.log(`[native] ${deps.label}: ${program.name} is ended: it is no longer allowed`)
          await connection.close()
        }
      }
    },
    closeAll: async (graceMs) => {
      shut = true
      shutGraceMs = graceMs ?? shutGraceMs
      await Promise.all([...open.values()].map(async ({ connection }) => { await connection.close(graceMs) }))
      open.clear()
    }
  }
}
