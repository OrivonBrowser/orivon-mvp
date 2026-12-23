// The browser's `native` as the tests stand it in: it runs the fixture program as a real process, with the declared command after the fixture's own file, and gives
// the lines it prints. Only the declared program and commands are taken, as the browser takes them.
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { NativeConnection, OrivonNative } from '../../../contracts/index.js'
import { PROGRAM } from '../integration/declaration.js'

const FIXTURE = fileURLToPath(new URL('./fixture.mjs', import.meta.url))

export interface FakeNative {
  readonly native: OrivonNative
  /** Rewrites what the program is. */
  be: (config: Record<string, unknown>) => void
  /** What each session or question recorded of its start. */
  records: () => Array<Record<string, any>>
  /** The user turns the sessions read. */
  turns: () => Array<Record<string, any>>
  /** The commands connected, in order. */
  readonly connects: string[]
  /** The processes started that have not ended. */
  running: () => number
  /** Makes `connect` reject as the browser does. */
  refuse: (error: { code: string, platformCode?: string } | undefined) => void
  /** Makes each `connect` wait, as a program that is slow to start does, until `letGo`. */
  hold: () => void
  letGo: () => void
  dispose: () => Promise<void>
}

export function fakeNative (config: Record<string, unknown> = {}): FakeNative {
  const dir = mkdtempSync(join(tmpdir(), 'claude-code-'))
  const file = join(dir, 'config.json')
  const record = join(dir, 'records.jsonl')
  const turns = join(dir, 'turns.jsonl')
  const connects: string[] = []
  const children = new Set<ChildProcess>()
  let held: Promise<void> | undefined
  let release: () => void = () => {}
  let refused: { code: string, platformCode?: string } | undefined
  const be = (next: Record<string, unknown>): void => { writeFileSync(file, JSON.stringify({ record, turns, asks: record, ...next })) }
  be(config)
  const readLines = (path: string): Array<Record<string, any>> => {
    try { return readFileSync(path, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, any>) } catch { return [] }
  }

  const connect: OrivonNative['connect'] = async ({ program, command }) => {
    await held
    if (refused !== undefined) throw Object.assign(new Error('refused'), refused)
    const args = PROGRAM.commands[command]
    if (program !== PROGRAM.name || args === undefined) throw Object.assign(new Error('not declared'), { code: 'invalid' })
    connects.push(command)
    const child = spawn(process.execPath, [FIXTURE, '--fixture-config', file, ...args], { stdio: ['pipe', 'pipe', 'pipe'] })
    children.add(child)
    let errors = ''
    child.stderr.on('data', (chunk: Buffer) => { errors += chunk.toString() })
    child.stdin.on('error', () => undefined)
    const closed = new Promise<{ code: number | null, errors: string }>((resolve) => {
      child.once('close', (code) => { children.delete(child); resolve({ code, errors: errors.slice(-4096) }) })
    })
    const reading = createInterface({ input: child.stdout })
    const lines = new ReadableStream<string>({
      start (controller) {
        reading.on('line', (line) => { controller.enqueue(line) })
        reading.on('close', () => { controller.close() })
      }
    })
    const connection: NativeConnection = {
      lines,
      send: async (line) => { if (child.stdin.writable) child.stdin.write(`${line}\n`) },
      closed,
      close: async () => { child.stdin.end(); child.kill('SIGKILL'); await closed }
    }
    return connection
  }

  return {
    native: { connect },
    be,
    records: () => readLines(record),
    turns: () => readLines(turns),
    connects,
    running: () => children.size,
    refuse: (error) => { refused = error },
    hold: () => { held = new Promise((resolve) => { release = resolve }) },
    letGo: () => { held = undefined; release() },
    async dispose () {
      for (const child of children) child.kill('SIGKILL')
      rmSync(dir, { recursive: true, force: true })
    }
  }
}
