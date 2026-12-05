// What the node's page lets go of for a space the browser retired: a node that cannot be asked leaves the space pending in the page's own storage, and it is let go of when the node is held or
// healthy, or at the page's next start.
import { describe, expect, it } from 'vitest'
import { createForget } from '../forget.js'
import type { ForgetDeps, PendingStore } from '../forget.js'

const SPACE = 'a'.repeat(43)
const OTHER = 'b'.repeat(43)

/** A node that holds `pins` for each space and answers only while `up`. */
function node (held: Record<string, string[]>) {
  const state = { up: true, forgot: [] as string[], unpinned: [] as string[] }
  const keeps = {
    pins: async (space: string) => state.up ? { ok: true as const, pins: (held[space] ?? []).map((cid) => ({ cid })) } : { ok: false as const, failure: 'unavailable' as const, reason: 'the node is down' },
    pin: async (space: string, cid: string) => {
      if (!state.up) return { ok: false as const, failure: 'unavailable' as const, reason: 'the node is down' }
      held[space] = (held[space] ?? []).filter((each) => each !== cid)
      state.unpinned.push(cid)
      return { ok: true as const, pin: { cid } }
    }
  }
  const reader = { forget: (space: string) => { state.forgot.push(space) } }
  return { state, keeps: keeps as unknown as ForgetDeps['keeps'], reader, held }
}

function storage (): PendingStore & { stored: string[] } {
  const box = { stored: [] as string[] }
  return Object.assign(box, { read: () => box.stored, write: (spaces: readonly string[]) => { box.stored = [...spaces] } })
}

describe('a retirement the node page hears while the node cannot be asked', () => {
  it('lets go of the pins once the node answers: when its health check passes again', async () => {
    const held = node({ [SPACE]: ['cid1', 'cid2'] })
    held.state.up = false
    const pending = storage()
    const forget = createForget({ keeps: held.keeps, reader: held.reader, pending })
    await forget.hear([SPACE])
    expect(held.held[SPACE]).toEqual(['cid1', 'cid2'])
    expect(held.state.forgot).toEqual([SPACE])
    expect(pending.stored).toEqual([SPACE])
    held.state.up = true
    await forget.retry()
    expect(held.held[SPACE]).toEqual([])
    expect(held.state.unpinned).toEqual(['cid1', 'cid2'])
    expect(pending.stored).toEqual([])
  })

  it('is let go of at the next start of the page, from what the page wrote down', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid9'] })
    held.state.up = false
    const pending = storage()
    await createForget({ keeps: held.keeps, reader: held.reader, pending }).hear([SPACE, OTHER])
    expect(pending.stored).toEqual([SPACE, OTHER])
    held.state.up = true
    // A new page over the same storage: nothing was told to it, and it asks again as soon as the node is held.
    await createForget({ keeps: held.keeps, reader: held.reader, pending }).retry()
    expect(held.held).toEqual({ [SPACE]: [], [OTHER]: [] })
    expect(pending.stored).toEqual([])
  })

  it('keeps a space pending when the node let go of some pins and failed on one, and does not hold up the others', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid9'] })
    const real = held.keeps.pin
    let failing = true
    const keeps = { pins: held.keeps.pins, pin: async (space: string, cid: string, release: boolean) => failing && space === SPACE ? { ok: false as const, failure: 'unavailable' as const, reason: 'x' } : await real(space, cid, release) } as unknown as ForgetDeps['keeps']
    const pending = storage()
    const forget = createForget({ keeps, reader: held.reader, pending })
    await forget.hear([SPACE, OTHER])
    expect(held.held[OTHER]).toEqual([])
    expect(pending.stored).toEqual([SPACE])
    failing = false
    await forget.retry()
    expect(held.held[SPACE]).toEqual([])
    expect(pending.stored).toEqual([])
  })

  it('treats a space the node refuses to keep in as let go of, and runs on when its storage cannot be written', async () => {
    const keeps = { pins: async () => ({ ok: false as const, failure: 'refused' as const, reason: 'no such space' }), pin: async () => ({ ok: false as const, failure: 'refused' as const, reason: 'x' }) } as unknown as ForgetDeps['keeps']
    const pending = storage()
    await createForget({ keeps, reader: { forget: () => {} }, pending }).hear([SPACE])
    expect(pending.stored).toEqual([])
    const broken: PendingStore = { read: () => { throw new Error('gone') }, write: () => { throw new Error('full') } }
    await expect(createForget({ keeps, reader: { forget: () => {} }, pending: broken }).hear([SPACE])).resolves.toBeUndefined()
  })
})
