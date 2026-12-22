// Bundled against the shim by ./e2e-wasix-programs.test.ts into the fixture
// apps' page script: it spawns WASIX programs the way ported Node code does,
// and gives the spec a handle on each one by a name.

import { spawn } from 'child_process'
import { connect } from 'net'

export interface ProgramResult {
  readonly code: number | null
  readonly signal: string | null
  readonly stdout: string
  readonly stderr: string
  readonly events: string[]
  readonly ms?: number
  /** The 'error' event's message, when the child could not start. */
  readonly error?: string
}

export interface ProgramOptions {
  readonly stdin?: string
  /** Leave stdin open for later writes. */
  readonly open?: boolean
  readonly terminal?: { columns: number, rows: number }
  readonly env?: Record<string, string>
}

interface Running {
  readonly child: ReturnType<typeof spawn>
  stdout: string
  stderr: string
  readonly events: string[]
  error?: string
  readonly done: Promise<void>
  /** Milliseconds from spawn to close, once it has closed. */
  readonly ms: () => number | undefined
}

const running = new Map<string, Running>()

function start (name: string, program: string, args: string[], options: ProgramOptions = {}): void {
  const startedAt = performance.now()
  const child = spawn(program, args, { ...(options.terminal === undefined ? {} : { terminal: options.terminal }), ...(options.env === undefined ? {} : { env: options.env }) } as object)
  const events: string[] = []
  let ms: number | undefined
  const done = new Promise<void>((resolve) => { child.on('close', () => { ms = performance.now() - startedAt; resolve() }) })
  const entry: Running = { child, stdout: '', stderr: '', events, done, ms: () => ms }
  running.set(name, entry)
  child.on('spawn', () => events.push('spawn'))
  child.on('exit', (code: number | null, signal: string | null) => events.push(`exit ${String(code)} ${String(signal)}`))
  child.on('error', (error: Error) => { entry.error = error.message })
  child.stdout?.on('data', (chunk: { toString: () => string }) => { entry.stdout += chunk.toString() })
  child.stderr?.on('data', (chunk: { toString: () => string }) => { entry.stderr += chunk.toString() })
  if (options.stdin !== undefined) child.stdin?.write(options.stdin)
  if (options.open !== true) child.stdin?.end()
}

function need (name: string): Running {
  const entry = running.get(name)
  if (entry === undefined) throw new Error(`no program named ${name}`)
  return entry
}

function snapshot (entry: Running): ProgramResult {
  return { code: entry.child.exitCode, signal: entry.child.signalCode, stdout: entry.stdout, stderr: entry.stderr, events: [...entry.events], ...(entry.ms() === undefined ? {} : { ms: Math.round(entry.ms() as number) }), ...(entry.error === undefined ? {} : { error: entry.error }) }
}

async function result (name: string, timeoutMs = 20_000): Promise<ProgramResult> {
  const entry = need(name)
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([entry.done, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`${name} did not end: ${JSON.stringify(snapshot(entry))}`)), timeoutMs) })])
  clearTimeout(timer)
  return snapshot(entry)
}

/** Sends `text` to 127.0.0.1:`port` and resolves with what comes back before the other end closes. */
async function dial (port: number, text: string): Promise<string> {
  return await new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => { socket.write(text) })
    let got = ''
    socket.on('data', (chunk: { toString: () => string }) => { got += chunk.toString() })
    socket.on('error', reject)
    socket.on('close', () => resolve(got))
  })
}

interface Files {
  readFile: (path: string) => Promise<Uint8Array>
  writeFile: (path: string, data: Uint8Array) => Promise<void>
}
const files = (): Files => (window as unknown as { orivon: { fs: Files } }).orivon.fs

const api = {
  start,
  result,
  run: async (program: string, args: string[], options?: ProgramOptions): Promise<ProgramResult> => {
    start('run', program, args, options)
    return await result('run')
  },
  output: (name: string): string => need(name).stdout,
  pid: (name: string): number | undefined => need(name).child.pid,
  write: (name: string, text: string): void => { need(name).child.stdin?.write(text) },
  end: (name: string): void => { need(name).child.stdin?.end() },
  kill: (name: string, signal: string): boolean => need(name).child.kill(signal as 'SIGTERM'),
  dial,
  writeFile: async (path: string, text: string): Promise<void> => { await files().writeFile(path, new TextEncoder().encode(text)) },
  readFile: async (path: string): Promise<string> => new TextDecoder().decode(await files().readFile(path))
}

export type WasixE2eApi = typeof api
;(globalThis as unknown as { wasixE2e: WasixE2eApi }).wasixE2e = api
