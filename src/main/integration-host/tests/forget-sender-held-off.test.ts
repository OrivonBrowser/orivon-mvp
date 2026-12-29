// A Delete or a Clear made while an integration's host does not run (the person holds it Off, or a follower of a row keeps its node page from running) is owed to it until its page received it, and
// reaches it "when it next runs": the host the pool starts is sent it before it can answer a call, so the page has dropped the space by then. The page here is the real preload runtime.
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Principal } from '../../../broker/policy/principal.js'
import { createHostRuntime } from '../../../preload/integration-host-surface.js'
import type { ChannelEnd } from '../../../preload/integration-host-surface.js'
import { fileLedger } from '../forget-ledger.js'
import { createForgetSender } from '../forget-sender.js'
import type { ForgetSend } from '../forget-sender.js'

const SWARM = 'integration:orivon.swarm' as Principal
/** Spaces as the browser stamps them: 43 characters, the only ones a ledger reads back. */
const ONE = 'o'.repeat(43)
const TWO = 't'.repeat(43)
const NEVER = 'n'.repeat(43)
/** The answers the page gives settle on the microtask queue. */
const settled = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }
const dirs: string[] = []
const fresh = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-forget-held-off-')); dirs.push(dir); return join(dir, 'handed-spaces.json') }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

/**
 * A host the pool starts: the browser's end of its channel as the sender sees it, and the page behind the real preload, which keeps `kept` for the spaces it was handed. It answers a call with whatever
 * it still holds for the call's space, and `order` says in which order the page dropped a space and answered a call.
 */
function startedHost (kept: Set<string>, order: string[]): { readonly send: ForgetSend, readonly register: () => void, readonly call: (space: string) => boolean } {
  const runtime = createHostRuntime({})
  const waiting = new Map<number, (heard: boolean) => void>()
  const port: ChannelEnd & { arrive: (data: unknown) => void } = {
    onmessage: null,
    start: () => {},
    close: () => {},
    postMessage: (message) => {
      const { type, id } = message as { type?: string, id?: number }
      if (type === 'forgot' && id !== undefined) { waiting.get(id)?.(true); waiting.delete(id) }
    },
    arrive: (data) => { port.onmessage?.({ data }) }
  }
  runtime.accept(port)
  let next = 1
  return {
    send: (spaces, cleared) => {
      const id = next++
      port.arrive({ type: 'forget', id, partitions: [...spaces], ...(cleared === true ? { all: true } : {}) })
      return new Promise<boolean>((resolve) => { waiting.set(id, resolve) })
    },
    // The page registers its handler as its script starts, before it provides a code: the first call comes after.
    register: () => {
      runtime.bridge.onForget((partitions, cleared) => {
        if (cleared) kept.clear()
        for (const space of partitions) kept.delete(space)
        order.push(cleared ? 'dropped all' : `dropped ${partitions.join(',')}`)
      })
    },
    call: (space) => { order.push('call'); return kept.has(space) }
  }
}

describe('a Delete made while an integration is held Off', () => {
  it('is dropped by its page when it next runs, before it answers a call, across a restart of the browser', async () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.handed(SWARM, ONE, { keeping: true })
    first.handed(SWARM, TWO, { keeping: true })
    // Off: no host runs. The person deletes the site that was handed the first space.
    first.retired([ONE])
    expect(first.owes(ONE)).toBe(true)
    // The browser restarts, still Off: nothing is told, and the retirement is still owed.
    const second = createForgetSender(fileLedger(path))
    expect(second.owes(ONE)).toBe(true)
    // On: the pool starts the host and the sender is attached before the page can be asked anything.
    const kept = new Set([ONE, TWO])
    const order: string[] = []
    const page = startedHost(kept, order)
    second.attach(SWARM, page.send)
    page.register()
    expect(page.call(ONE)).toBe(false)
    expect(page.call(TWO)).toBe(true)
    expect(order).toEqual([`dropped ${ONE}`, 'call', 'call'])
    await settled()
    expect(second.owes(ONE)).toBe(false)
  })

  it('is owed until the page registered its handler, so a page that registers late still drops it before its first call', async () => {
    const sender = createForgetSender()
    sender.handed(SWARM, ONE, { keeping: true })
    sender.retired([ONE])
    const kept = new Set([ONE])
    const order: string[] = []
    const page = startedHost(kept, order)
    sender.attach(SWARM, page.send)
    // The preload holds the forget: the browser still owes it.
    expect(sender.owes(ONE)).toBe(true)
    page.register()
    expect(order).toEqual([`dropped ${ONE}`])
    await settled()
    expect(sender.owes(ONE)).toBe(false)
  })
})

describe('a Clear made while an integration is held Off', () => {
  it('is dropped by its page when it next runs, all of what it kept for any site, before it answers a call', async () => {
    const path = fresh()
    const first = createForgetSender(fileLedger(path))
    first.handed(SWARM, ONE, { keeping: true })
    first.retiredAll()
    const second = createForgetSender(fileLedger(path))
    const kept = new Set([ONE, NEVER])
    const order: string[] = []
    const page = startedHost(kept, order)
    second.attach(SWARM, page.send)
    page.register()
    expect(page.call(ONE)).toBe(false)
    expect(page.call(NEVER)).toBe(false)
    expect(order).toEqual([`dropped ${ONE}`, 'dropped all', 'call', 'call'])
    await settled()
    expect(fileLedger(path).load().owedAll).toBeUndefined()
  })
})
