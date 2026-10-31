// Bundled against the shim by ./e2e-use-child.test.ts as the app's page script: forks a child that asks `orivon.use` when told to,
// by a file the page writes, and reads back what the child's ask came to. The page itself never asks.
import { promises as fs } from 'fs'
import { fork } from 'child_process'

let child: ReturnType<typeof fork> | undefined

async function start (): Promise<boolean> {
  child = fork('/ask-child.js', [], { silent: true })
  await new Promise<void>((resolve, reject) => {
    child?.once('spawn', () => { resolve() })
    child?.once('error', reject)
  })
  return true
}

async function go (): Promise<void> {
  await fs.writeFile('go.txt', 'go')
}

/** Whether the child has begun its ask: it writes asking.txt just before calling `orivon.use`. */
async function asking (): Promise<boolean> {
  try {
    await fs.stat('asking.txt')
    return true
  } catch {
    return false
  }
}

/** What the child's ask came to, or the empty string while it has not settled. */
async function outcome (): Promise<string> {
  try {
    return new TextDecoder().decode(await fs.readFile('outcome.txt'))
  } catch {
    return ''
  }
}

;(globalThis as unknown as { childUse: { start: typeof start, go: typeof go, asking: typeof asking, outcome: typeof outcome } }).childUse = { start, go, asking, outcome }
