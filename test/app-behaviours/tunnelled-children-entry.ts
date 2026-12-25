// Bundled against the shim by ./e2e-tunnelled-website-children.test.ts as the website's page script: starts a child process and
// hands back what the child says it did.

import { fork } from 'child_process'

/** `site` is the website's own origin: a child has no address of its own to read it from. */
export interface ChildAsk { readonly site: string, readonly host: string, readonly port: number, readonly third: string, readonly ungranted: string }
export type ChildTold = Record<string, string>

async function run (ask: ChildAsk): Promise<ChildTold> {
  const child = fork('/child.js', [], { silent: true })
  return await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (status: number | null) => { reject(new Error(`the child ended with ${String(status)}`)) })
    child.on('message', (told: ChildTold | 'ready') => {
      if (told === 'ready') child.send(ask)
      else resolve(told)
    })
  })
}

;(globalThis as unknown as { child: { run: typeof run } }).child = { run }
