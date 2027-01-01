// Bundled against the shim by ./e2e-wasix-shell.test.ts into the page of its fixture app: it runs scripts in the shell a
// site is given, the way ported Node code does, and hands out what they print while they run.

import { spawn } from 'child_process'

const running: Array<{ child: ReturnType<typeof spawn>, text: string, ended: boolean }> = []

/**
 * Starts `script` in the shell the site serves as a program; the number names it below. With `inPage`, the SHA-256 of that
 * program, it runs in this page and ends with it; without, in the app's child host, which outlives the page. `named` is the
 * name the page gives the shell (`argv0`) and the files it brings to a run in the page.
 */
function start (script: string, inPage?: string, named: { argv0?: string, files?: readonly object[] } = {}): number {
  const { argv0, files } = named
  const child = spawn('/bin/dash.wasm', ['-c', script], { stdio: ['pipe', 'pipe', 'pipe'], detached: true, ...(argv0 === undefined ? {} : { argv0 }), ...(inPage === undefined ? {} : { inPage: { sha256: inPage, ...(files === undefined ? {} : { files }) } }) } as Parameters<typeof spawn>[2])
  const state = { child, text: '', ended: false }
  for (const stream of [child.stdout, child.stderr]) stream?.setEncoding('utf8').on('data', (text: string) => { state.text += text })
  child.on('error', (error: Error) => { state.text += `not started: ${error.message}\n`; state.ended = true })
  child.on('close', () => { state.ended = true })
  return running.push(state) - 1
}

const printed = (id: number): { text: string, ended: boolean } => ({ text: running[id]?.text ?? '', ended: running[id]?.ended ?? true })
const write = (id: number, text: string): void => { running[id]?.child.stdin?.write(text) }
/** Ends the script and every program it started. */
const killAll = (id: number): void => { process.kill(-(running[id]?.child.pid as number), 'SIGKILL') }

const api = { start, printed, write, killAll }
export type ShellApi = typeof api
;(globalThis as unknown as { wasixShell: ShellApi }).wasixShell = api
