// Bundled against the shim by ./e2e-wasix-grants.test.ts into the page of its fixture app: it starts a program that answers
// commands on stdin, and sends it one at a time.

import { spawn, type ChildProcess } from 'child_process'

interface Running { readonly child: ChildProcess, lines: string[], stderr: string, ended?: string, wake: () => void, rest: string }
const running: Running[] = []

function start (program: string): number {
  const child = spawn(program, [], { stdio: ['pipe', 'pipe', 'pipe'] }) as ChildProcess
  const one: Running = { child, lines: [], stderr: '', wake: () => {}, rest: '' }
  running.push(one)
  child.stdout?.setEncoding('utf8').on('data', (text: string) => {
    const parts = (one.rest + text).split('\n')
    one.rest = parts.pop() as string
    one.lines.push(...parts)
    one.wake()
  })
  child.stderr?.setEncoding('utf8').on('data', (text: string) => { one.stderr += text })
  child.on('error', (error: Error) => { one.ended = `not started: ${error.message}`; one.wake() })
  child.on('close', (code: number | null, signal: string | null) => { one.ended = `ended ${String(code)} ${String(signal)}`; one.wake() })
  return running.length - 1
}

/** The next line the program printed, or how it ended, or HUNG. */
async function line (id: number, ms: number): Promise<string> {
  const one = running[id] as Running
  const until = Date.now() + ms
  while (one.lines.length === 0 && one.ended === undefined) {
    if (Date.now() > until) return 'HUNG'
    await new Promise<void>((resolve) => { one.wake = resolve; setTimeout(resolve, 100) })
  }
  return one.lines.shift() ?? `${one.ended as string} ${one.stderr}`
}

async function send (id: number, command: string, ms = 15_000): Promise<string> {
  ;(running[id] as Running).child.stdin?.write(`${command}\n`)
  return await line(id, ms)
}

const api = {
  start, line, send,
  stderr: (id: number): string => (running[id] as Running).stderr,
  end: (id: number): void => { (running[id] as Running).child.kill('SIGKILL') }
}
export type GrantsApi = typeof api
;(globalThis as unknown as { grants: GrantsApi }).grants = api
