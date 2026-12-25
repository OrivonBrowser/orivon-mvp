// Bundled against the shim by ./e2e-wasix-newer-members.test.ts into the page of its fixture app: it starts programs the
// way ported Node code does and hands out what they print while they run.

import { spawn } from 'child_process'

const running = new Map<number, { text: string, ended: boolean }>()

/** Starts a program; the number names it in `printed`. */
function start (program: string, args: readonly string[]): number {
  const id = running.size
  const state = { text: '', ended: false }
  running.set(id, state)
  const child = spawn(program, [...args], { stdio: ['ignore', 'pipe', 'pipe'] })
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text: string) => { state.text += text })
  child.on('error', (error: Error) => { state.text += `not started: ${error.message}\n`; state.ended = true })
  child.on('close', () => { state.ended = true })
  return id
}

const printed = (id: number): { text: string, ended: boolean } => running.get(id) ?? { text: '', ended: true }

const api = { start, printed }
export type NewerMembersApi = typeof api
;(globalThis as unknown as { newerMembers: NewerMembersApi }).newerMembers = api
