// What the node's page lets go of for a space the browser retired: a node that cannot be asked leaves the space pending in the page's own storage, and it is let go of when the node is held or
// healthy, or at the page's next start.
import { describe, expect, it } from 'vitest'
import { createForget } from '../forget.js'
import type { ForgetDeps, PendingStore } from '../forget.js'
import { MAX_KEPT_SPACES, createKeptSpaces } from '../kept-spaces.js'

const SPACE = 'a'.repeat(43)
const OTHER = 'b'.repeat(43)

/** A node that holds `pins` for each space and answers only while `up`. */
function node (held: Record<string, string[]>) {
  const state = { up: true, forgot: [] as string[], forgotAll: 0, unpinned: [] as string[] }
  const keeps = {
    pins: async (space: string) => state.up ? { ok: true as const, pins: (held[space] ?? []).map((cid) => ({ cid })) } : { ok: false as const, failure: 'unavailable' as const, reason: 'the node is down' },
    pin: async (space: string, cid: string) => {
      if (!state.up) return { ok: false as const, failure: 'unavailable' as const, reason: 'the node is down' }
      held[space] = (held[space] ?? []).filter((each) => each !== cid)
      state.unpinned.push(cid)
      return { ok: true as const, pin: { cid } }
    }
  }
  const reader = { forget: (space: string) => { state.forgot.push(space) }, forgetAll: () => { state.forgotAll++ } }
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
    await createForget({ keeps, reader: { forget: () => {}, forgetAll: () => {} }, pending }).hear([SPACE])
    expect(pending.stored).toEqual([])
    const broken: PendingStore = { read: () => { throw new Error('gone') }, write: () => { throw new Error('full') } }
    await expect(createForget({ keeps, reader: { forget: () => {}, forgetAll: () => {} }, pending: broken }).hear([SPACE])).resolves.toBeUndefined()
  })
})

describe('a clear of cached data the node page hears', () => {
  const keptIn = (spaces: string[] = []) => { const box = { stored: [...spaces] }; return { box, kept: createKeptSpaces({ read: () => box.stored, write: (next) => { box.stored = [...next] } }) } }

  it('lets go of the pins of every space the page asked the node to keep something in, one the browser never named, and the blocks its reader kept for any', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid2', 'cid3'] })
    const { box, kept } = keptIn()
    kept.note(SPACE)
    kept.note(OTHER)
    const pending = storage()
    await createForget({ keeps: held.keeps, reader: held.reader, pending, kept }).hear([], true)
    expect(held.held).toEqual({ [SPACE]: [], [OTHER]: [] })
    expect(held.state.forgotAll).toBe(1)
    expect(pending.stored).toEqual([])
    expect(box.stored).toEqual([])
  })

  it('leaves the spaces pending when the node cannot be asked, and lets go of them when it can, with the list already emptied', async () => {
    const held = node({ [SPACE]: ['cid1'] })
    held.state.up = false
    const { box, kept } = keptIn([SPACE])
    const pending = storage()
    const forget = createForget({ keeps: held.keeps, reader: held.reader, pending, kept })
    await forget.hear([], true)
    expect(pending.stored).toEqual([SPACE])
    expect(box.stored).toEqual([])
    held.state.up = true
    await createForget({ keeps: held.keeps, reader: held.reader, pending, kept }).retry()
    expect(held.held[SPACE]).toEqual([])
    expect(pending.stored).toEqual([])
  })

  it('drops a space the browser retired from the list, so the list holds only spaces still to be told', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid2'] })
    const { box, kept } = keptIn([SPACE, OTHER])
    await createForget({ keeps: held.keeps, reader: held.reader, pending: storage(), kept }).hear([SPACE])
    expect(box.stored).toEqual([OTHER])
    expect(held.state.forgotAll).toBe(0)
  })
})

describe('the spaces the page asked the node to keep something in', () => {
  const spaceNumber = (at: number): string => String(at).padStart(43, '0')

  it('writes a space down once, however often it is asked for', () => {
    let writes = 0
    const kept = createKeptSpaces({ read: () => [], write: () => { writes++ } })
    for (let at = 0; at < 100; at++) expect(kept.note(SPACE)).toBe(true)
    expect(writes).toBe(1)
    expect(kept.all()).toEqual([SPACE])
  })

  it('holds at most the bound, refuses the space past it, and lets go of none to make room', () => {
    const kept = createKeptSpaces({ read: () => [], write: () => {} })
    expect(kept.note(SPACE)).toBe(true)
    for (let at = 1; at < MAX_KEPT_SPACES; at++) expect(kept.note(spaceNumber(at))).toBe(true)
    expect(kept.all()).toHaveLength(MAX_KEPT_SPACES)
    expect(kept.note(OTHER)).toBe(false)
    expect(kept.all()).toHaveLength(MAX_KEPT_SPACES)
    expect(kept.all()[0]).toBe(SPACE)
    expect(kept.all()).not.toContain(OTHER)
    // A space already listed is still one the page may keep in, and a retired one makes room.
    expect(kept.note(SPACE)).toBe(true)
    kept.release([spaceNumber(1)])
    expect(kept.note(OTHER)).toBe(true)
  })

  it('lets go of the pins of the first space at a clear when a 4,097th was refused', async () => {
    const held = node({ [SPACE]: ['cid1'] })
    const box = { stored: [] as string[] }
    const kept = createKeptSpaces({ read: () => box.stored, write: (next) => { box.stored = [...next] } })
    kept.note(SPACE)
    for (let at = 1; at < MAX_KEPT_SPACES; at++) kept.note(spaceNumber(at))
    expect(kept.note(OTHER)).toBe(false)
    const pending = storage()
    expect(createForget({ keeps: held.keeps, reader: held.reader, pending, kept }).record([], true)).toBe(true)
    expect(pending.stored).toContain(SPACE)
    await createForget({ keeps: held.keeps, reader: held.reader, pending, kept }).retry()
    expect(held.held[SPACE]).toEqual([])
    expect(held.state.unpinned).toEqual(['cid1'])
    expect(box.stored).toEqual([])
  })

  it('refuses a space the storage could not write down, and lists it once the storage takes it', () => {
    let refusing = true
    const stored: string[][] = []
    const kept = createKeptSpaces({ read: () => [], write: (next) => { if (refusing) throw new Error('full'); stored.push([...next]) } })
    expect(kept.note(SPACE)).toBe(false)
    expect(kept.all()).toEqual([])
    refusing = false
    expect(kept.note(SPACE)).toBe(true)
    expect(stored).toEqual([[SPACE]])
  })

  it('runs on with a storage that cannot be read, and never throws', () => {
    const kept = createKeptSpaces({ read: () => { throw new Error('gone') }, write: () => { throw new Error('full') } })
    expect(() => { kept.note(SPACE); kept.release([SPACE]); kept.clear() }).not.toThrow()
    expect(kept.note(SPACE)).toBe(false)
  })
})

describe('the spaces the node page writes down before the browser stops owing them', () => {
  it('records them and says so, listing nothing it did not write', () => {
    const held = node({})
    const pending = storage()
    expect(createForget({ keeps: held.keeps, reader: held.reader, pending }).record([SPACE, OTHER])).toBe(true)
    expect(pending.stored).toEqual([SPACE, OTHER])
  })

  it('says false, and forgets nothing it listed, when the storage cannot take them', () => {
    const held = node({})
    const box = { stored: [] as string[] }
    const kept = createKeptSpaces({ read: () => [SPACE], write: (next) => { box.stored = [...next] } })
    const broken: PendingStore = { read: () => [], write: () => { throw new Error('full') } }
    expect(createForget({ keeps: held.keeps, reader: held.reader, pending: broken, kept }).record([], true)).toBe(false)
    expect(kept.all()).toEqual([SPACE])
  })

  it('says false when the list would pass its bound, rather than dropping the oldest unsaid', () => {
    const held = node({})
    const full = Array.from({ length: 4096 }, (_, at) => `s${String(at)}`)
    const pending = storage()
    pending.write(full)
    expect(createForget({ keeps: held.keeps, reader: held.reader, pending }).record([SPACE])).toBe(false)
    expect(pending.stored).toEqual(full)
  })
})
